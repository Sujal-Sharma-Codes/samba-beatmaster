/**
 * Online Battle: the pure parts shared by the lobby, the match and the tests.
 * (No React, no sockets, no audio: everything here can be checked in Node.)
 */
import type { ReactNode } from 'react'
import type { Analysis, ChartMode, Difficulty, Note } from '../types'

/** Must equal CHART_GENERATOR_VERSION in backend/multiplayer/chart.py. Bump BOTH (and regenerate the golden files)
 *  if planChart() in game.ts ever changes; the server refuses a client whose version differs. */
export const CHART_GENERATOR_VERSION = 'planchart-2'

const fnv1a32 = (s: string, basis: number) => {
  let h = basis >>> 0
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i) & 0xff; h = Math.imul(h, 0x01000193) >>> 0 }
  return h >>> 0
}
const hex8 = (n: number) => n.toString(16).padStart(8, '0')

/** 16 hex characters over the exact chart; the same function as chart_checksum() in the backend. */
export function chartChecksum(notes: Note[], difficulty: string, mode: string, seed: number | null): string {
  const parts = [`${CHART_GENERATOR_VERSION}|${difficulty}|${mode}|${seed == null ? 'null' : seed}|${notes.length}`]
  for (const n of notes) parts.push(`${Math.round(n.time * 1000)}:${n.lane}:${n.kind[0]}:${n.tier ?? 0}`)
  const s = parts.join(',')
  return hex8(fnv1a32(s, 0x811c9dc5)) + hex8(fnv1a32(s, 0x1b873593))
}

// ---------------------------------------------------------------------------------------------------------------
// Clock estimation
// ---------------------------------------------------------------------------------------------------------------

/**
 * Estimates the offset between this browser's performance.now() clock and the server's wall clock (epoch ms), from
 * ping/pong round trips. Each sample: the browser noted t0 (performance.now) when it sent, t1 when the reply arrived, and
 * the server wrote its epoch time `ts` into the reply. Assuming the reply was generated half way through the round trip,
 *      offset = ts - (t0 + (t1 - t0) / 2)           (server epoch ms minus local perf ms)
 * That assumption is wrong by at most half the difference between the up and down delays, never by more than rtt/2. So the
 * sample with the SMALLEST round trip is the most trustworthy; the estimate is the mean offset of the few best samples among the
 * most recent ones, and `uncertaintyMs` is the best sample's rtt/2: a hard bound on the error if the path is symmetric enough.
 */
export type SyncSample = { rtt: number; offset: number; at: number }
export class ClockSync {
  private samples: SyncSample[] = []
  constructor(private readonly keep = 24, private readonly best = 4) {}

  add(t0: number, t1: number, serverMs: number): boolean {
    const rtt = t1 - t0
    if (!(rtt >= 0) || !Number.isFinite(serverMs) || rtt > 5000) return false      // a reply that took 5 s tells us nothing
    this.samples.push({ rtt, offset: serverMs - (t0 + rtt / 2), at: t1 })
    if (this.samples.length > this.keep) this.samples.shift()
    return true
  }
  reset() { this.samples = [] }
  get count() { return this.samples.length }
  private top(): SyncSample[] { return [...this.samples].sort((a, b) => a.rtt - b.rtt).slice(0, this.best) }
  get ready() { return this.samples.length >= 3 }
  /** server epoch ms minus local performance.now() ms */
  get offsetMs(): number { const t = this.top(); return t.length ? t.reduce((s, x) => s + x.offset, 0) / t.length : 0 }
  get rttMs(): number { const t = this.top(); return t.length ? Math.min(...t.map(x => x.rtt)) : 0 }
  get uncertaintyMs(): number { return this.rttMs / 2 }
  /** how far apart the best samples disagree: a measure of how steady the link is */
  get spreadMs(): number { const t = this.top().map(x => x.offset); return t.length > 1 ? Math.max(...t) - Math.min(...t) : 0 }
  serverNow(perfNow: number): number { return perfNow + this.offsetMs }
  /** the local performance.now() at which the server clock shows `serverMs` */
  perfAt(serverMs: number): number { return serverMs - this.offsetMs }
}

// ---------------------------------------------------------------------------------------------------------------
// Is the clock estimate good enough to place a shared start? (V5.1: a match is never scheduled without a valid estimate)
// ---------------------------------------------------------------------------------------------------------------
export type SyncLimits = { minSamples: number; maxRttMs: number; maxSpreadMs: number; timeoutMs: number; pollMs: number }
export const SYNC_LIMITS: SyncLimits = { minSamples: 3, maxRttMs: 800, maxSpreadMs: 150, timeoutMs: 3000, pollMs: 100 }
export type SyncReason = 'insufficient' | 'slow_link' | 'unstable'
export type SyncVerdict = { ok: boolean; reason?: SyncReason; message?: string; samples: number; rttMs: number; spreadMs: number }
type SyncView = { count: number; rttMs: number; spreadMs: number }

/** Judge the current clock samples. Pure: it only reads the numbers it is given. */
export function syncVerdict(sync: SyncView, limits: SyncLimits = SYNC_LIMITS): SyncVerdict {
  const base = { samples: sync.count, rttMs: sync.rttMs, spreadMs: sync.spreadMs }
  if (sync.count < limits.minSamples) {
    return { ok: false, reason: 'insufficient', ...base, message: `The clock check did not finish (${sync.count} of ${limits.minSamples} replies from the server)` }
  }
  if (!(sync.rttMs <= limits.maxRttMs)) {
    return { ok: false, reason: 'slow_link', ...base, message: `The connection to the server is too slow for a fair start (${Math.round(sync.rttMs)} ms round trip, limit ${limits.maxRttMs} ms)` }
  }
  if (!(sync.spreadMs <= limits.maxSpreadMs)) {
    return { ok: false, reason: 'unstable', ...base, message: `The connection to the server is too unsteady for a fair start (clock readings vary by ${Math.round(sync.spreadMs)} ms, limit ${limits.maxSpreadMs} ms)` }
  }
  return { ok: true, ...base }
}

/**
 * Wait (up to the timeout) for a clock estimate that passes `syncVerdict`. Returns the last verdict, ok or not: callers MUST check
 * `.ok` and must not schedule anything when it is false. `sleep` and `now` are injectable so the timing can be tested without waiting.
 */
export async function awaitSync(
  sync: SyncView, limits: SyncLimits = SYNC_LIMITS,
  sleep: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms)),
  now: () => number = () => performance.now(),
): Promise<SyncVerdict> {
  const deadline = now() + limits.timeoutMs
  let v = syncVerdict(sync, limits)
  while (!v.ok && now() < deadline) { await sleep(limits.pollMs); v = syncVerdict(sync, limits) }
  return v
}

// ---------------------------------------------------------------------------------------------------------------
// Event outbox: events are numbered, kept until the server acknowledges them, and resent after a reconnection
// ---------------------------------------------------------------------------------------------------------------
export type NoteEvent =
  | { q: number; k: 'h'; n: number; l: number; o: number }
  | { q: number; k: 'm'; n: number }
  | { q: number; k: 's'; l: number; t: number }
export type EventBody = { k: 'h'; n: number; l: number; o: number } | { k: 'm'; n: number } | { k: 's'; l: number; t: number }

export class Outbox {
  private pending: NoteEvent[] = []
  private sentUpTo = 0          // highest q already handed to the socket (not yet acked)
  lastQ = 0
  acked = 0

  push(ev: EventBody): NoteEvent { const e = { ...ev, q: ++this.lastQ } as NoteEvent; this.pending.push(e); return e }
  /** Server says it has processed everything up to and including q. */
  ack(q: number) { if (q > this.acked) this.acked = q; this.pending = this.pending.filter(e => e.q > this.acked); if (this.sentUpTo < this.acked) this.sentUpTo = this.acked }
  /** The next batch to send: everything not yet acked and not yet in flight (or everything unacked when `resend`). */
  next(max = 64, resend = false): NoteEvent[] {
    const out = this.pending.filter(e => resend || e.q > this.sentUpTo).slice(0, max)
    if (out.length) this.sentUpTo = Math.max(this.sentUpTo, out[out.length - 1].q)
    return out
  }
  /** After a dropped connection nothing in flight can be trusted: send from the last ack again. */
  rewind() { this.sentUpTo = this.acked }
  /** Continue numbering from a server snapshot (page reload). */
  restore(ack: number) { this.pending = []; this.lastQ = ack; this.acked = ack; this.sentUpTo = ack }
  get size() { return this.pending.length }
}

// ---------------------------------------------------------------------------------------------------------------
// Scheduling the shared start
// ---------------------------------------------------------------------------------------------------------------

/** What the countdown shows `remainingSec` before the shared start: a quiet "get ready" first, then 3-2-1. */
export function countdownLabel(remainingSec: number, countdown = 3): string | number | null {
  if (remainingSec <= 0) return null
  if (remainingSec > countdown) return 'Get ready'
  return Math.max(1, Math.ceil(remainingSec - 1e-9))
}

/** Is a scheduled start reliable enough? `leadSec` is how far in the future the audio could still be queued. */
export function scheduleVerdict(leadSec: number, ctxRunning: boolean, minLead = 0.15): { ok: boolean; reason?: string } {
  if (!ctxRunning) return { ok: false, reason: 'The browser has blocked audio until you interact with the page' }
  if (!Number.isFinite(leadSec)) return { ok: false, reason: 'Audio timing is unavailable in this browser' }
  if (leadSec < minLead) return { ok: false, reason: `Only ${Math.round(leadSec * 1000)} ms were left to start the audio (needs ${Math.round(minLead * 1000)} ms)` }
  return { ok: true }
}

/** Song position (s) that a late joiner (page reload mid-match) must start from, `lead` seconds from now. */
export function lateJoinPosition(serverNowMs: number, serverStartMs: number, leadSec = 0.1): number {
  return Math.max(0, (serverNowMs - serverStartMs) / 1000 + leadSec)
}

/** Grade letter for a result's accuracy (the same cut-offs as game.ts letterGrade). */
export const battleLetter = (acc: number) => acc >= 95 ? 'S' : acc >= 88 ? 'A' : acc >= 75 ? 'B' : acc >= 60 ? 'C' : 'D'

// ---------------------------------------------------------------------------------------------------------------
// What the lobby hands to the game page so the single-player engine can run a battle
// ---------------------------------------------------------------------------------------------------------------
export type Restore = { status: string; score: number; combo: number; maxCombo: number; counts: Record<string, number> }
export type BattleBridge = {
  /** the shared song's analysis and id (the store's current song is not used or changed) */
  analysis: Analysis
  trackId: string
  /** chart settings fixed by the server; the single-player settings in the store are not touched */
  config: { difficulty: Difficulty; mode: ChartMode; seed: number }
  /** the host-chosen part of the song both players play (null = the whole song) */
  clip?: { start: number; end: number } | null
  /** performance.now() at which song position 0 is heard (from the shared start time) */
  startPerf: number
  /** set after a page reload in the middle of a match: what the server already counted */
  restore: Restore | null
  report: (ev: EventBody) => void
  finish: () => void
  /** the opponent's live panel and the overlay shown after finishing / on connection trouble (rendered by the lobby code) */
  panel: ReactNode
  overlay: ReactNode
}
