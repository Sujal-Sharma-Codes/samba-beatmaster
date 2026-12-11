/**
 * Online Battle: the connection and the match state machine. One instance (`battle`) for the whole app.
 *
 * It owns the Socket.IO connection (loaded lazily, so single-player never downloads or runs any of this), keeps the
 * clock estimate, numbers and resends note events, schedules the shared audio start, and holds what the screens show.
 * Everything that decides a match (rooms, scores, who won) lives on the server; this file only reports and displays.
 */
import { MP_URL } from '../api'
import { engine } from './audio'
import { profileStore } from './profileStore'
import { planChart } from './game'
import { planHighlightChart } from './highlight'
import { CHART_GENERATOR_VERSION, ClockSync, Outbox, SYNC_LIMITS, awaitSync, chartChecksum, scheduleVerdict, lateJoinPosition } from './battle'
import { NoticeCenter, codeForServerError } from './notices'
import type { Notice, NoticeCode } from './notices'
export type { Notice, NoticeCode, Severity } from './notices'
import type { SyncVerdict } from './battle'
import type { EventBody, Restore } from './battle'
export type { Restore } from './battle'
import type { ReactionId } from './vibe'
import type { Analysis, ChartMode, Difficulty } from '../types'


export type PublicPlayer = { id: string; name: string; role: 'host' | 'guest'; ready: boolean; connected: boolean; rematch?: boolean; reconnect_deadline_ms: number | null }
export type RoomStatus = 'waiting_opponent' | 'both_connected' | 'one_not_ready' | 'both_ready' | 'starting' | 'in_progress' | 'completed' | 'player_disconnected'
export type PublicRoom = {
  code: string; state: 'lobby' | 'preparing' | 'countdown' | 'playing' | 'finished'; host_id: string
  /** decided by the server, so both players read the same words; `rev` grows with every change */
  status?: RoomStatus; rev?: number
  config: { song_id: string; song_name: string; duration: number; difficulty: Difficulty; mode: ChartMode; analysis_id: string; clip_start?: number | null; clip_end?: number | null }
  players: PublicPlayer[]; match_id: string | null
}
export type MatchInfo = {
  match_id: string; song_id: string; analysis_id: string; difficulty: Difficulty; mode: ChartMode; seed: number
  generator_version: string; duration: number; start_at_ms: number | null; countdown: number; notes: number
  clip_start?: number | null; clip_end?: number | null
}
export type Board = { score: number; accuracy: number; combo: number; max_combo: number; hits: number; misses: number; judged: number; total: number; finished: boolean; connected?: boolean }
export type ResultRow = {
  score: number; accuracy: number; grade: string; max_combo: number; hits: number; misses: number; counts: Record<string, number>
  finished: boolean; completion_time: number | null; rejected_events: number; judged: number; total: number
  /** the score taken apart exactly: score = base_points + combo_bonus - stray_penalty (sent by the V5.1 server) */
  base_points?: number; combo_bonus?: number; stray_penalty?: number; strays?: number
  /** [song seconds, score] at every change of the score */
  history?: [number, number][]
}
export type BattleResult = {
  match_id: string; reason: 'completed' | 'disconnected' | 'left'; winner: string | null; draw: boolean; forfeiter: string | null
  players: Record<string, ResultRow>; names?: Record<string, string>; notes: number
  config: { song_id: string; difficulty: string; mode: string; seed: number }
  duration?: number; points?: Record<string, number>; combo_bonus_cap?: number; stray_cost?: number
}
export type Phase = 'menu' | 'lobby' | 'preparing' | 'countdown' | 'playing' | 'finished' | 'closed'
export type Conn = 'offline' | 'connecting' | 'online' | 'reconnecting'
/** The clock numbers the lobby shows, copied from the ONE ClockSync after each reply (no second ping loop). */
export type ClockView = { count: number; rttMs: number; spreadMs: number }
export type Measure = { offsetMs: number; rttMs: number; uncertaintyMs: number; spreadMs: number; leadMs: number; outputLatencyMs: number; baseLatencyMs: number; samples: number }

export type RoomReaction = { player_id: string; name: string; reaction: ReactionId; seq: number; at: number }

export type BattleState = {
  conn: Conn; phase: Phase; notice: Notice | null
  room: PublicRoom | null; me: string | null
  match: MatchInfo | null; startPerf: number | null
  boards: Record<string, Board>
  result: BattleResult | null
  localFinished: boolean
  measure: Measure | null
  clock: ClockView
  restore: Restore | null
  busy: boolean
  lastReaction: RoomReaction | null
}

const SESSION_KEY = 'sb.battleSession'
const RECONNECT_GIVE_UP_MS = 20_000
type Session = { code: string; playerId: string; token: string }
type Reply = { ok: boolean; error?: string; message?: string; [k: string]: unknown }
type Sock = {
  connected: boolean; on: (ev: string, fn: (...a: never[]) => void) => unknown; connect: () => unknown; disconnect: () => unknown
  timeout: (ms: number) => { emit: (ev: string, data: unknown, cb: (err: Error | null, res: Reply) => void) => unknown }
}

const initial = (): BattleState => ({
  conn: 'offline', phase: 'menu', notice: null, room: null, me: null, match: null, startPerf: null, boards: {}, result: null,
  localFinished: false, measure: null, clock: { count: 0, rttMs: 0, spreadMs: 0 }, restore: null, busy: false, lastReaction: null,
})

const lsGet = (k: string): string | null => { try { return localStorage.getItem(k) } catch { return null } }
const DEBUG = (() => { try { return !!import.meta.env.DEV || localStorage.getItem('sb.battleDebug') === '1' } catch { return false } })()

class BattleController {
  state: BattleState = initial()
  private listeners = new Set<() => void>()
  private sio: Sock | null = null
  private connecting: Promise<void> | null = null
  private sync = new ClockSync()
  private notices = new NoticeCenter(n => { this.state = { ...this.state, notice: n }; if (!this.settingState) this.emit() })
  private settingState = false
  private outbox = new Outbox()
  private session: Session | null = null
  private syncTimer = 0
  private flushTimer = 0
  private inflight = 0
  private lostAt = 0
  private giveUpTimer = 0
  private finishing = false
  getAnalysis: () => Analysis | null = () => null
  loadedSongId: () => string | null = () => null
  ensureSong: ((songId: string) => Promise<Analysis | null>) | null = null
  private reactionSeq = 0
  /** measurements for the test harness (only filled when debugging is on) */
  debug = { reports: [] as { q: number; epochMs: number }[], opponent: [] as { score: number; judged: number; epochMs: number }[], zeroEpochMs: [] as number[] }

  constructor() {
    try { const raw = sessionStorage.getItem(SESSION_KEY); if (raw) this.session = JSON.parse(raw) as Session } catch { /* no storage */ }
    if (DEBUG && typeof window !== 'undefined') (window as unknown as { __sambaBattle: unknown }).__sambaBattle = this
  }

  // ---------------- store plumbing ----------------
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getSnapshot = () => this.state
  private emit() { this.listeners.forEach(f => f()) }
  /** One state change = one notification to the screens. A `state` notification whose condition no longer holds is dropped in the same step
   *  (so a stale warning never shows even for a frame). Notifications themselves go through `notify`; here `notice: null` only clears. */
  private set(p: Partial<Omit<BattleState, 'notice'>> & { notice?: null }) {
    this.settingState = true
    try {
      const { notice, ...rest } = p
      if (notice === null) this.notices.dispose()
      this.state = { ...this.state, ...rest, ...(notice === null ? { notice: null } : {}) }
      this.notices.reconcile({ conn: this.state.conn, phase: this.state.phase, room: this.state.room, me: this.state.me })
    } finally { this.settingState = false }
    this.emit()
  }
  /** Show a notification by its stable code. The same code with the same text twice is a no-op. */
  private notify(code: NoticeCode, text: string) { this.notices.post(code, text) }
  /** For an action that the server refused: show why (by the server's error code); the matching success clears it. */
  private failed(r: Reply, fallback = 'That did not work.') { this.notify(codeForServerError(r.error), r.message ?? fallback) }
  private succeeded() { this.notices.dismissCode('action_failed', 'not_ready') }
  /** The invitation was copied (called by the lobby after a copy that really worked). Disappears by itself. */
  notifyInvitationCopied() { this.notify('invitation_copied', 'Invitation copied!') }
  /** The page is going away: cancel any pending notification timer. */
  disposeNotices() { this.notices.dispose(); this.state = { ...this.state, notice: null } }

  get hasSession() { return this.session !== null }
  get inRoom() { return this.state.room !== null }
  get clock() { return this.sync }
  dismissNotice() { this.notices.dismiss() }

  private saveSession(s: Session | null) {
    this.session = s
    try { if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)); else sessionStorage.removeItem(SESSION_KEY) } catch { /* ignore */ }
  }

  // ---------------- connection ----------------
  async connect(): Promise<boolean> {
    if (this.sio?.connected) return true
    if (this.connecting) { await this.connecting; return !!this.sio?.connected }
    this.set({ conn: 'connecting' })
    this.connecting = (async () => {
      const { io } = await import('socket.io-client')
      if (!this.sio) {
        const s = io(MP_URL, { transports: ['websocket'], reconnection: true, reconnectionDelay: 300, reconnectionDelayMax: 1500, timeout: 4000, autoConnect: false }) as unknown as Sock
        this.sio = s
        this.wire(s)
      }
      await new Promise<void>(resolve => {
        const s = this.sio!
        const done = () => resolve()
        const t = window.setTimeout(done, 5000)
        const check = window.setInterval(() => { if (s.connected) { clearTimeout(t); clearInterval(check); done() } }, 50)
        window.setTimeout(() => clearInterval(check), 5100)
        s.connect()
      })
    })()
    try { await this.connecting } finally { this.connecting = null }
    const ok = !!this.sio?.connected
    if (!ok && !this.session) {
      this.sio?.disconnect()
      this.set({ conn: 'offline' })
      this.notify('server_unreachable', `Cannot reach the battle server at ${MP_URL}. Start the game with run_web.bat / run_web.sh (two-device mode is on by default; the battle server listens on port 8001), allow ports 5173, 8000 and 8001 in the host's firewall, and open the game on BOTH devices using the host's http://<ip>:5173 address.`)
    }
    return ok
  }

  private wire(s: Sock) {
    const on = s.on.bind(s) as (ev: string, fn: (...a: never[]) => void) => unknown
    on('connect', (() => {
      this.set({ conn: 'online' })
      window.clearTimeout(this.giveUpTimer)
      this.startSync()
      if (this.session && (this.lostAt || !this.state.room)) void this.rejoin()
      this.lostAt = 0
    }) as () => void)
    on('disconnect', ((reason: string) => {
      this.stopSync()
      this.inflight = 0
      this.outbox.rewind()
      if (!this.session) { this.set({ conn: 'offline' }); return }
      this.lostAt = performance.now()
      this.set({ conn: 'reconnecting' })
      this.notify('connection_lost', 'Connection lost. Reconnecting…')
      if (reason === 'io server disconnect') this.sio?.connect()          // the server closed it (e.g. rate limit): try again
      window.clearTimeout(this.giveUpTimer)
      this.giveUpTimer = window.setTimeout(() => this.giveUp(), RECONNECT_GIVE_UP_MS)
    }) as () => void)
    on('connect_error', (() => { /* socket.io retries by itself; the give-up timer decides when to stop */ }) as () => void)
    on('hello', (() => { /* protocol greeting: nothing to do */ }) as () => void)
    on('room_state', ((room: PublicRoom) => this.onRoom(room)) as () => void)
    on('match_prepare', ((m: MatchInfo) => void this.onPrepare(m)) as () => void)
    on('match_start', ((m: MatchInfo) => void this.onStart(m)) as () => void)
    on('match_playing', (() => { if (this.state.phase === 'countdown') this.set({ phase: 'playing' }) }) as () => void)
    on('scoreboard', ((d: { match_id: string; boards: Record<string, Board> }) => this.onBoards(d)) as () => void)
    on('match_result', ((r: BattleResult) => this.onResult(r)) as () => void)
    on('match_aborted', ((a: { reason: string; message: string }) => this.onAborted(a)) as () => void)
    on('room_closed', ((c: { reason: string; message: string }) => this.onClosed(c.message)) as () => void)
    on('replaced', ((r: { message: string }) => { this.saveSession(null); this.onClosed(r.message) }) as () => void)
    on('room_reaction', ((d: { player_id: string; name: string; reaction: ReactionId }) => {
      this.set({ lastReaction: { ...d, seq: ++this.reactionSeq, at: performance.now() } })
    }) as () => void)
  }

  private giveUp() {
    if (this.state.conn === 'online') return
    engine.stop()
    this.saveSession(null)
    this.sio?.disconnect()
    this.stopFlush()
    this.set({ conn: 'offline', phase: 'closed' })
    this.notify('reconnect_gave_up', 'Could not reconnect in time, so the battle ended for you. If your opponent was still playing, they are credited the win.')
  }

  private call(ev: string, data: unknown = {}, ms = 5000): Promise<Reply> {
    return new Promise(resolve => {
      const s = this.sio
      if (!s || !s.connected) { resolve({ ok: false, error: 'offline', message: 'Not connected to the battle server.' }); return }
      s.timeout(ms).emit(ev, data, (err, res) => resolve(err || !res ? { ok: false, error: 'timeout', message: 'The server did not answer in time.' } : res))
    })
  }

  // ---------------- clock ----------------
  private ping() {
    const s = this.sio
    if (!s?.connected) return
    if (DEBUG && (this.blockSync || lsGet('sb.blockSync') === '1')) return                              // test hook: pretend the server never answers clock pings
    const t0 = performance.now()
    s.timeout(2000).emit('ping_t', { t0 }, (err, res) => {
      if (err || !res?.ok) return
      this.sync.add(t0, performance.now(), res.ts as number)
      this.publishClock()
      // The reply says which version of our room the server holds. If it is newer than ours we missed an update (a broadcast lost on a
      // flaky link): fetch the room again instead of showing an outdated lobby. Heals within a couple of seconds.
      const have = this.state.room?.rev ?? 0
      if (typeof res.room_rev === 'number' && have > 0 && res.room_rev > have) void this.syncRoom()
    })
  }
  /** Copy the numbers of the ONE clock estimator into the state the lobby reads, only while a lobby/menu is showing and only when they changed. */
  private publishClock() {
    if (this.state.phase !== 'lobby' && this.state.phase !== 'menu') return
    const c: ClockView = { count: this.sync.count, rttMs: Math.round(this.sync.rttMs), spreadMs: Math.round(this.sync.spreadMs) }
    const o = this.state.clock
    if (c.count !== o.count || c.rttMs !== o.rttMs || c.spreadMs !== o.spreadMs) this.set({ clock: c })
  }
  private startSync() {
    this.stopSync()
    this.sync.reset()
    this.publishClock()
    let n = 0
    const burst = window.setInterval(() => { this.ping(); if (++n >= 8) clearInterval(burst) }, 120)
    this.syncTimer = window.setInterval(() => this.ping(), 2000)
    this.burst = burst
  }
  private burst = 0
  private blockSync = false
  /** Test hook (debug builds only): drop all clock samples and ignore new ones, to exercise the clock-sync failure path. */
  debugBlockSync(on: boolean) { this.blockSync = on; if (on) this.sync.reset() }
  private stopSync() { window.clearInterval(this.syncTimer); window.clearInterval(this.burst) }
  /** Wait for a usable clock estimate. Never returns "ok" for a missing or poor one: callers must check `.ok` before scheduling. */
  private async waitForSync(timeoutMs?: number): Promise<SyncVerdict> {
    if (this.sio?.connected) this.ping()                              // one more sample right now, on top of the periodic ones
    return awaitSync(this.sync, timeoutMs ? { ...SYNC_LIMITS, timeoutMs } : SYNC_LIMITS)
  }

  // ---------------- lobby actions ----------------
  async createRoom(name: string, profileId?: string, songId?: string): Promise<boolean> {
    if (!(await this.connect())) return false
    this.set({ busy: true })
    engine.ensure()
    const r = await this.call('create_room', { name, profile_id: profileId ?? profileStore.current()?.id, ...(songId ? { song_id: songId } : {}) })
    this.set({ busy: false })
    return this.entered(r)
  }
  async joinRoom(code: string, name: string, profileId?: string): Promise<boolean> {
    if (!(await this.connect())) return false
    this.set({ busy: true })
    engine.ensure()
    const r = await this.call('join_room', { code, name, profile_id: profileId ?? profileStore.current()?.id })
    this.set({ busy: false })
    return this.entered(r)
  }
  private entered(r: Reply): boolean {
    if (!r.ok) { this.notify('join_failed', r.message ?? 'Could not enter the room.'); return false }
    const room = r.room as PublicRoom
    this.saveSession({ code: room.code, playerId: r.player_id as string, token: r.token as string })
    // the server may already have sent a NEWER room_state (the joiner is told before it gets this reply): never go back to an older one
    const newer = this.state.room && this.state.room.code === room.code && (this.state.room.rev ?? 0) > (room.rev ?? 0) ? this.state.room : room
    this.set({ me: r.player_id as string, room: newer, phase: 'lobby', notice: null, result: null, match: null, boards: {}, lastReaction: null })
    return true
  }
  async setReady(ready: boolean) { engine.ensure(); const r = await this.call('set_ready', { ready }); if (!r.ok) this.failed(r); else this.succeeded() }
  async setConfig(p: { difficulty?: Difficulty; mode?: ChartMode; song_id?: string; clip_start?: number; clip_full?: boolean }) { const r = await this.call('set_config', p); if (!r.ok) this.failed(r); else this.succeeded() }
  async sendReaction(reaction: ReactionId) { if (this.sio?.connected && this.inRoom) await this.call('send_reaction', { reaction }, 2000) }
  async startBattle() { engine.ensure(); const r = await this.call('start_battle', {}); if (!r.ok) this.failed(r); else this.succeeded() }
  /** REMATCH: ask for another match. Nothing moves until BOTH players have asked; then the room returns to the lobby, un-readied. */
  async rematch(want = true) { const r = await this.call('rematch_vote', { want }); if (!r.ok) this.failed(r) }
  /** RETURN TO LOBBY: take the room (both players) back to the lobby, un-readied. Nothing starts by itself. */
  async returnToLobby() { const r = await this.call('rematch', {}); if (!r.ok) this.failed(r) }
  /** Ask the server for our room as it is now (used when a ping shows we missed an update). */
  async syncRoom() {
    if (this.syncing) return
    this.syncing = true
    try {
      const r = await this.call('room_sync', {}, 3000)
      if (!r.ok) return
      const room = r.room as PublicRoom
      const result = (r.result as BattleResult | null) ?? null
      if (this.state.phase !== 'closed') this.onRoom(room)
      if (result && this.state.phase !== 'finished') this.onResult(result)        // we missed the result broadcast too
    } finally { this.syncing = false }
  }
  private syncing = false
  /** `quiet`: the page is closing, so there is nobody to show "You left the room" to. */
  async leave(quiet = false) {
    engine.stop()
    if (this.sio?.connected) await this.call('leave_room', {}, 2000)
    this.reset(quiet ? undefined : 'You left the room.')
  }
  /** Back to the menu, forgetting the room. */
  reset(text?: string) {
    this.saveSession(null); this.stopFlush(); this.stopSync(); window.clearTimeout(this.giveUpTimer)
    this.outbox = new Outbox(); this.finishing = false; this.lostAt = 0
    this.sio?.disconnect()
    this.notices.dispose()
    this.state = initial()
    if (text) this.notify('left_room', text)        // posts and tells the screens
    else this.emit()
  }

  // ---------------- reconnection ----------------
  /** Called after a dropped connection or a page reload: take the old place back with the token the server gave us. */
  private rejoining: Promise<void> | null = null
  rejoin(): Promise<void> {
    if (!this.rejoining) this.rejoining = this.doRejoin().finally(() => { this.rejoining = null })      // the 'connect' event and the page may both ask
    return this.rejoining
  }
  private async doRejoin(): Promise<void> {
    const s = this.session
    if (!s) return
    if (!this.sio?.connected && !(await this.connect())) return
    const r = await this.call('reconnect_room', { code: s.code, player_id: s.playerId, token: s.token, profile_id: profileStore.current()?.id })
    if (!r.ok) {
      this.saveSession(null); this.stopFlush(); engine.stop()
      const why = r.error === 'reconnect_expired' ? 'The reconnection window (15 seconds) passed, so your place was given up.' : 'That room no longer exists (it ended or expired).'
      this.set({ phase: 'closed', room: null })
      this.notify('rejoin_failed', `Could not rejoin: ${why}`)
      return
    }
    window.clearTimeout(this.giveUpTimer)
    const room = r.room as PublicRoom
    const match = (r.match as MatchInfo | null) ?? null
    const result = (r.result as BattleResult | null) ?? null
    const you = r.you as { ack: number; finished: boolean; status: string; counts: Record<string, number>; combo: number; max_combo: number; board: Board } | undefined
    // Do we still hold this match's timeline in memory (a dropped connection), or is it gone (a page reload)?
    const hasTimeline = this.state.startPerf != null && match != null && this.state.match?.match_id === match.match_id
    const patch: Partial<Omit<BattleState, 'notice'>> & { notice?: null } = { me: r.player_id as string, room, match, result, notice: null, conn: 'online' }
    if (result) { engine.stop(); patch.phase = 'finished'; this.stopFlush() }
    else if (room.state === 'playing' && match && you) {
      this.outbox.rewind()
      if (this.outbox.lastQ < you.ack) this.outbox.restore(you.ack); else this.outbox.ack(you.ack)
      if (!hasTimeline) {                         // a page reload: the screen state is gone, so rebuild it from the server's record
        const sv = await this.waitForSync(6000)
        if (!sv.ok) {
          // Without a trustworthy clock this page would place the song at the wrong position. Do not start anything; say so and let the
          // player retry (the room and their place in it stay valid on the server for as long as they are connected).
          engine.stop(); this.stopFlush()
          this.set({ me: r.player_id as string, room, match, result: null, conn: 'online', phase: 'playing', startPerf: null, restore: null, notice: null })
          this.notify('rejoin_failed', `Could not rejoin the song: ${sv.message}. Press "Try again" once your connection is steady.`)
          return
        }
        if (this.loadedSongId() !== match.song_id && this.ensureSong) await this.ensureSong(match.song_id)
        const zero = this.sync.perfAt((match.start_at_ms ?? 0))
        const res = engine.scheduleAtPerf(zero, true, match.clip_start ?? 0, match.clip_start != null ? match.duration : null)
        if (!res.started && !res.ctxRunning) {
          // a reloaded page has had no click yet, so the browser keeps audio blocked: resume it on the first click or key press
          this.notify('audio_blocked', 'Click anywhere (or press a key) to turn the audio back on and rejoin the song.')
          const retry = () => {
            window.removeEventListener('pointerdown', retry); window.removeEventListener('keydown', retry)
            void engine.ensure().resume().then(() => { if (engine.scheduleAtPerf(this.sync.perfAt(match.start_at_ms ?? 0), true, match.clip_start ?? 0, match.clip_start != null ? match.duration : null).started) this.dismissNotice() })
          }
          window.addEventListener('pointerdown', retry); window.addEventListener('keydown', retry)
        } else if (!res.started) { this.notify('rejoin_failed', 'Could not resume the song after reloading.'); engine.stop() }
        patch.startPerf = zero
        patch.restore = { status: you.status, score: you.board.score, combo: you.combo, maxCombo: you.max_combo, counts: you.counts }
      }
      patch.phase = 'playing'; patch.localFinished = you.finished
      patch.boards = { ...this.state.boards, [r.player_id as string]: you.board }
      const opp = r.opponent as Board | undefined
      const other = room.players.find(p => p.id !== r.player_id)
      if (opp && other) patch.boards = { ...patch.boards, [other.id]: opp }
      this.startFlush()
    } else patch.phase = ({ lobby: 'lobby', preparing: 'preparing', countdown: 'countdown', playing: 'playing', finished: 'finished' } as const)[room.state]
    this.set(patch)
    if (patch.phase === 'playing') {
      void this.flush()
      if (this.state.localFinished === false && this.finishing) void this.sendFinish()
      else if (you?.finished) this.set({ localFinished: true })
    }
  }

  // ---------------- server events ----------------
  private onRoom(room: PublicRoom) {
    const prev = this.state.room
    if (prev && prev.code === room.code && room.rev != null && prev.rev != null && room.rev < prev.rev) return      // an older update arriving late
    if (room.state === 'lobby' && prev && prev.state !== 'lobby') this.set({ result: null, match: null, boards: {}, localFinished: false, startPerf: null, restore: null })
    const phase = this.state.phase === 'closed' ? 'closed' : ({ lobby: 'lobby', preparing: 'preparing', countdown: 'countdown', playing: 'playing', finished: 'finished' } as const)[room.state]
    // keep "countdown" local: the room says countdown the moment the server fixed the time, ours begins once audio is scheduled
    this.set({ room, phase: this.state.phase === 'countdown' && room.state === 'countdown' ? 'countdown' : phase })
    const opp = prev && this.state.me ? room.players.find(p => p.id !== this.state.me) : undefined
    const was = prev?.players.find(p => p.id === opp?.id)
    if (opp && was && was.connected && !opp.connected && room.state === 'playing') this.notify('opponent_away', `${opp.name} lost their connection. Waiting up to 15 seconds for them to come back…`)
    if (opp && was && !was.connected && opp.connected) this.notify('opponent_back', `${opp.name} is back.`)           // opponent_away was already dropped by set() above
  }

  private async onPrepare(m: MatchInfo) {
    this.set({ match: m, phase: 'preparing', result: null, boards: {}, localFinished: false, startPerf: null, restore: null, notice: null })
    this.outbox = new Outbox(); this.finishing = false
    let a = this.loadedSongId() === m.song_id ? this.getAnalysis() : null
    if (!a && this.ensureSong) a = await this.ensureSong(m.song_id)
    let checksum = ''
    try {
      if (!a) throw new Error('The shared song is not loaded in this browser.')
      const notes = m.clip_start != null && m.clip_end != null                  // the SAME planChart / highlight chart single-player uses
        ? planHighlightChart(a, { start: m.clip_start, end: m.clip_end }, m.difficulty, m.mode, m.seed).notes
        : planChart(a, m.difficulty, m.mode, m.seed).notes
      checksum = chartChecksum(notes, m.difficulty, m.mode, m.seed)
    } catch (e) { this.notify('match_aborted', (e as Error).message) }
    const r = await this.call('chart_report', { match_id: m.match_id, checksum, version: CHART_GENERATOR_VERSION })
    if (!r.ok && r.error !== undefined && !['wrong_state'].includes(r.error)) this.notify('match_aborted', r.message ?? 'The chart check failed.')
  }

  private async onStart(m: MatchInfo) {
    this.set({ match: m })
    if (m.start_at_ms == null) return
    engine.ensure()
    if (this.loadedSongId() !== m.song_id && this.ensureSong) await this.ensureSong(m.song_id)
    const sv = await this.waitForSync()                               // a few good clock samples are needed to place the start
    if (!sv.ok) {                                                     // never start a competitive match on a guessed clock
      engine.stop()
      await this.call('schedule_ack', { match_id: m.match_id, ok: false, reason: `clock sync failed: ${sv.message ?? 'unknown'}` })
      this.notify('sync_failed', `Synchronized start failed: ${sv.message}. The battle was not started. Check your connection and try again.`)
      return
    }
    const zero = this.sync.perfAt(m.start_at_ms)
    const res = engine.scheduleAtPerf(zero, false, m.clip_start ?? 0, m.clip_start != null ? m.duration : null)
    const verdict = scheduleVerdict(res.leadSec, res.ctxRunning)
    if (!res.started || !verdict.ok) {
      engine.stop()
      const why = verdict.reason ?? 'The song could not be scheduled'
      await this.call('schedule_ack', { match_id: m.match_id, ok: false, reason: why })
      this.notify('sync_failed', `Synchronized start failed: ${why}. The battle was not started.`)
      return
    }
    const ctx = (engine as unknown as { ctx: AudioContext | null }).ctx
    this.set({
      startPerf: zero, phase: 'countdown', notice: null,
      measure: { offsetMs: this.sync.offsetMs, rttMs: this.sync.rttMs, uncertaintyMs: this.sync.uncertaintyMs, spreadMs: this.sync.spreadMs, leadMs: res.leadSec * 1000,
                 outputLatencyMs: (ctx?.outputLatency ?? 0) * 1000, baseLatencyMs: (ctx?.baseLatency ?? 0) * 1000, samples: this.sync.count },
    })
    this.startFlush()
    await this.call('schedule_ack', { match_id: m.match_id, ok: true, margin_ms: Math.round(res.leadSec * 1000) })
  }

  private onBoards(d: { match_id: string; boards: Record<string, Board> }) {
    if (!this.state.match || d.match_id !== this.state.match.match_id) return
    if (DEBUG) {
      const opp = Object.keys(d.boards).find(id => id !== this.state.me)
      if (opp) {
        const prev = this.state.boards[opp]
        if (!prev || prev.score !== d.boards[opp].score) this.debug.opponent.push({ score: d.boards[opp].score, judged: d.boards[opp].judged, epochMs: performance.timeOrigin + performance.now() })
      }
    }
    this.set({ boards: d.boards })
  }

  private onResult(r: BattleResult) {
    engine.stop(); this.stopFlush()
    this.set({ result: r, phase: 'finished', notice: null, localFinished: true })
  }

  private onAborted(a: { reason: string; message: string }) {
    engine.stop(); this.stopFlush()
    this.outbox = new Outbox(); this.finishing = false
    this.set({ match: null, startPerf: null, boards: {}, localFinished: false, restore: null, phase: 'lobby', notice: null })
    this.notify('match_aborted', a.message)
  }

  private onClosed(text: string) {
    engine.stop(); this.stopFlush(); this.stopSync(); window.clearTimeout(this.giveUpTimer)
    this.saveSession(null)
    this.sio?.disconnect()
    this.set({ phase: 'closed', room: null, match: null, conn: 'offline', notice: null })
    this.notify('room_closed', text)
  }

  // ---------------- reporting play ----------------
  /** Called by the game for every judgement and stray press. Local feedback has already happened; this only tells the server. */
  report(ev: EventBody) {
    const e = this.outbox.push(ev)
    if (DEBUG) this.debug.reports.push({ q: e.q, epochMs: performance.timeOrigin + performance.now() })
  }
  private startFlush() { this.stopFlush(); this.flushTimer = window.setInterval(() => void this.flush(), 100) }
  private stopFlush() { window.clearInterval(this.flushTimer); this.inflight = 0 }
  private async flush() {
    const m = this.state.match
    if (!m || !this.sio?.connected || this.inflight >= 3) return
    const batch = this.outbox.next(64)
    if (!batch.length) return
    this.inflight++
    const r = await this.call('events', { match_id: m.match_id, events: batch }, 4000)
    this.inflight = Math.max(0, this.inflight - 1)
    if (r.ok && typeof r.ack === 'number') {
      this.outbox.ack(r.ack)
      if (batch[batch.length - 1].q > r.ack) this.outbox.rewind()        // the server saw a gap: it asked for a resend from ack + 1
    } else if (!r.ok) this.outbox.rewind()
  }

  /** The player has judged every note. Tell the server, once it has all the events. */
  async finishLocal() {
    if (this.finishing || !this.state.match) return
    this.finishing = true
    this.set({ localFinished: true })
    await this.sendFinish()
  }
  private async sendFinish() {
    for (let i = 0; i < 80 && this.finishing && this.state.phase === 'playing'; i++) {
      await this.flush()
      const m = this.state.match
      if (!m) return
      const r = await this.call('finish', { match_id: m.match_id, q: this.outbox.lastQ })
      if (r.ok && r.why === 'ok') return
      if (typeof r.ack === 'number') this.outbox.ack(r.ack)
      if (r.why === 'resend') this.outbox.rewind()
      await new Promise(res => setTimeout(res, r.why === 'early' ? 300 : 150))
    }
  }

  // ---------------- test-harness helpers (debug only) ----------------
  /** Simulates a dropped network link (the transport closes; socket.io then reconnects by itself). */
  debugDrop() { (this.sio as unknown as { io: { engine: { close: () => void } } } | null)?.io.engine.close() }
  /** Heard song position vs. the position the shared timeline says it should be (both seconds). */
  heardVsExpected() { const sp = this.state.startPerf; return { heard: engine.heardAt() - (this.state.match?.clip_start ?? 0), expected: sp == null ? null : (performance.now() - sp) / 1000 } }
  /** The wall-clock instant (epoch ms) at which the heard song position was 0, from the current heard position. */
  zeroEpochNow(): number | null {
    const t = engine.heardAt() - (this.state.match?.clip_start ?? 0)
    if (!(t > 0.2)) return null
    return performance.timeOrigin + performance.now() - t * 1000
  }
  get lateJoinSeconds() { return this.state.match?.start_at_ms ? lateJoinPosition(this.sync.serverNow(performance.now()), this.state.match.start_at_ms) : 0 }
}

export const battle = new BattleController()
