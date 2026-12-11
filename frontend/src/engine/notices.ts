/**
 * Online Battle notifications: a tiny, dependency-free model with an explicit lifecycle.
 *
 * Every notification has a stable CODE (never matched by its text), a severity and a policy that says how it ends:
 *
 *   auto    temporary information; it removes itself after `ttlMs` (an invitation was copied, the opponent is back).
 *   state   it describes a condition; it goes away by itself the moment that condition is no longer true
 *           (the "both players must be ready" warning once both are ready, "connection lost" once we are online again).
 *   sticky  an error the player must have time to read; it stays until they dismiss it, retry successfully, or the
 *           situation it describes is replaced by a new one. Nothing times it out.
 *
 * Rules the NoticeCenter enforces:
 *  - posting the SAME code with the SAME text again changes nothing (no flicker, no restarted timer);
 *  - a timer only ever removes the notification it was started for (it checks the id), so an old timer can never dismiss a newer one;
 *  - `reconcile()` removes a `state` notification only when ITS OWN resolution condition is met: an unrelated change never clears it;
 *  - `dispose()` cancels the pending timer (the page leaving, the room being reset).
 */
import type { Conn, Phase, PublicRoom } from './battleNet'
import { statusOf } from './roomStatus'

export type Severity = 'info' | 'success' | 'warning' | 'error'
export type NoticeCode =
  | 'not_ready' | 'connection_lost' | 'opponent_away' | 'opponent_back' | 'invitation_copied' | 'left_room'
  | 'server_unreachable' | 'join_failed' | 'rejoin_failed' | 'reconnect_gave_up' | 'room_closed' | 'match_aborted' | 'sync_failed'
  | 'audio_blocked' | 'action_failed'

export type Notice = { id: number; code: NoticeCode; kind: Severity; text: string }

/** What the "has it been resolved?" rules may look at: the actual current state, never the message text. */
export type NoticeContext = { conn: Conn; phase: Phase; room: PublicRoom | null; me: string | null }

type Policy = { kind: Severity; mode: 'auto' | 'state' | 'sticky'; ttlMs?: number; resolved?: (c: NoticeContext) => boolean }

const opponentOf = (c: NoticeContext) => (c.room && c.me ? c.room.players.find(p => p.id !== c.me) : undefined)

export const NOTICE_POLICY: Record<NoticeCode, Policy> = {
  // A start was refused because someone was not ready. It only stays true while BOTH players are connected and at least one is genuinely not ready
  // (server status both_connected / one_not_ready). It is dropped as soon as that stops being the case: the opponent left (waiting_opponent) or lost
  // their connection (player_disconnected: the connection guidance takes over), both are ready, or the match is starting or over.
  not_ready: {
    kind: 'warning', mode: 'state',
    resolved: c => {
      const r = c.room
      if (!r || r.state !== 'lobby') return true
      const status = statusOf(r)
      if (status !== 'both_connected' && status !== 'one_not_ready') return true
      return r.players.length < 2 || r.players.some(p => !p.connected) || r.players.every(p => p.ready)       // the players' own flags must agree with the status
    },
  },
  connection_lost: { kind: 'warning', mode: 'state', resolved: c => c.conn === 'online' },
  opponent_away: { kind: 'warning', mode: 'state', resolved: c => { const o = opponentOf(c); return !o || o.connected || c.room?.state !== 'playing' } },
  opponent_back: { kind: 'success', mode: 'auto', ttlMs: 3000 },
  invitation_copied: { kind: 'success', mode: 'auto', ttlMs: 2000 },
  left_room: { kind: 'info', mode: 'auto', ttlMs: 5000 },
  // critical: never time out
  server_unreachable: { kind: 'error', mode: 'state', resolved: c => c.conn === 'online' },       // also dismissible; gone once a retry reaches the server
  join_failed: { kind: 'error', mode: 'sticky' },
  rejoin_failed: { kind: 'error', mode: 'sticky' },
  reconnect_gave_up: { kind: 'error', mode: 'sticky' },
  room_closed: { kind: 'info', mode: 'sticky' },
  match_aborted: { kind: 'error', mode: 'sticky' },
  sync_failed: { kind: 'error', mode: 'sticky' },
  audio_blocked: { kind: 'warning', mode: 'sticky' },
  action_failed: { kind: 'error', mode: 'sticky' },
}

/** Map a server reply's error code (stable) to a notification code. Never looks at the message text. */
export function codeForServerError(error: string | undefined, fallback: NoticeCode = 'action_failed'): NoticeCode {
  if (error === 'not_ready') return 'not_ready'
  return fallback
}

export type Timers = { set: (fn: () => void, ms: number) => unknown; clear: (h: unknown) => void }
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: h => clearTimeout(h as ReturnType<typeof setTimeout>) }

export class NoticeCenter {
  private seq = 0
  private timer: unknown = null
  private cur: Notice | null = null
  constructor(private readonly onChange: (n: Notice | null) => void, private readonly timers: Timers = realTimers) {}

  get current(): Notice | null { return this.cur }

  /** Show a notification. Returns false (and does nothing) when the identical one is already on screen. */
  post(code: NoticeCode, text: string): boolean {
    const policy = NOTICE_POLICY[code]
    if (this.cur && this.cur.code === code && this.cur.text === text) return false
    this.cancelTimer()
    const n: Notice = { id: ++this.seq, code, kind: policy.kind, text }
    this.cur = n
    if (policy.mode === 'auto' && policy.ttlMs) {
      this.timer = this.timers.set(() => { if (this.cur && this.cur.id === n.id) this.clear() }, policy.ttlMs)     // only THIS notification
    }
    this.onChange(n)
    return true
  }

  /** The player dismissed it, or the app cleared it. */
  dismiss() { if (this.cur) this.clear() }
  /** Clear only when the current notification has this code (e.g. a successful retry clears the matching failure). */
  dismissCode(...codes: NoticeCode[]) { if (this.cur && codes.includes(this.cur.code)) this.clear() }

  /** Remove the current notification if (and only if) ITS resolution condition now holds. Returns whether it was removed. */
  reconcile(ctx: NoticeContext): boolean {
    const n = this.cur
    if (!n) return false
    const policy = NOTICE_POLICY[n.code]
    if (policy.resolved && policy.resolved(ctx)) { this.clear(); return true }
    return false
  }

  /** Cancel the pending timer and drop the notification without telling listeners (the owner is going away). */
  dispose() { this.cancelTimer(); this.cur = null }

  private clear() { this.cancelTimer(); this.cur = null; this.onChange(null) }
  private cancelTimer() { if (this.timer != null) { this.timers.clear(this.timer); this.timer = null } }
}
