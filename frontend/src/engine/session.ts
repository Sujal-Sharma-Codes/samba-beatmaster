/**
 * Run session state machine and end-of-run rules (pure, no React, no audio: tested by scripts/session_check.ts).
 *
 *   NOT_STARTED -> COUNTDOWN -> PLAYING -> COMPLETED
 *                                  |  ^
 *                                  v  | (resume goes through a short COUNTDOWN)
 *                               PAUSED
 *   any live state -> ABANDONED   (End run, or leaving the page mid-run)
 *
 * The rules this file enforces (they used to be scattered through Play.tsx):
 *   1. Only a run that reached the end of the song is COMPLETED. "End run" is always ABANDONED.
 *   2. An abandoned run produces no result, no saved score, no end-of-song voice line.
 *   3. The miss counter is DERIVED from the judgement record (`tally`), never kept as a second copy that can drift from it.
 *   4. "Flawless victory" needs a COMPLETED run, every note judged, and zero misses.
 */
import type { Grade, Judgement } from '../types'
import { letterGrade, weightedAccuracy } from './game'
import { emptyCounts } from './grades'
import { endLine } from './voiceRules'
import type { Line } from './voice'

export type SessionState = 'NOT_STARTED' | 'COUNTDOWN' | 'PLAYING' | 'PAUSED' | 'COMPLETED' | 'ABANDONED'

const NEXT: Record<SessionState, readonly SessionState[]> = {
  NOT_STARTED: ['COUNTDOWN', 'ABANDONED'],
  COUNTDOWN: ['PLAYING', 'ABANDONED'],
  PLAYING: ['PAUSED', 'COMPLETED', 'ABANDONED'],
  PAUSED: ['COUNTDOWN', 'ABANDONED'],
  COMPLETED: [],
  ABANDONED: [],
}
export const canTransition = (from: SessionState, to: SessionState) => NEXT[from].includes(to)
/** The state after trying to move `from` -> `to`: an illegal move leaves the state unchanged (a stale timer can never revive a finished run). */
export const transition = (from: SessionState, to: SessionState): SessionState => (canTransition(from, to) ? to : from)
export const isLive = (s: SessionState) => s === 'COUNTDOWN' || s === 'PLAYING' || s === 'PAUSED'
export const isTerminal = (s: SessionState) => s === 'COMPLETED' || s === 'ABANDONED'

/** Why a run ended. Only 'song-end' can complete it. */
export type EndReason = 'song-end' | 'manual' | 'leave'
export const outcomeOf = (reason: EndReason): 'COMPLETED' | 'ABANDONED' => (reason === 'song-end' ? 'COMPLETED' : 'ABANDONED')

/**
 * Did the song genuinely end? `engineStopped`: the audio engine is no longer playing.
 * - the clock reached the end of the song, or
 * - the audio stopped while the clock is within a second of the end (the engine ended itself), or
 * - every note of the chart has been judged and the last one is more than 1.5 s behind us (the song's outro may still be playing).
 * An engine that stopped for another reason mid-song (not near the end) is NOT a completion.
 */
export function songEnded(o: { t: number; duration: number; engineStopped: boolean; cursor: number; total: number; lastNoteTime: number }): boolean {
  if (o.t >= o.duration - 0.05) return true
  if (o.engineStopped && o.t > 0.5 && o.t >= o.duration - 1) return true
  return o.total > 0 && o.cursor >= o.total && o.t > o.lastNoteTime + 1.5
}

/** Counts per grade, computed from the judgement record itself (so counts, records and the results page always agree). */
export function tally(js: readonly Judgement[]): Record<Grade, number> {
  const c = emptyCounts()
  for (const j of js) c[j.grade]++
  return c
}

/** Every unjudged note becomes a MISS in the record (returns how many were added). Used only when a run is COMPLETED. */
export function settleUnjudged(notes: readonly { id: number; lane: number; time: number }[], status: Uint8Array, js: Judgement[]): number {
  let n = 0
  notes.forEach((note, i) => {
    if (status[i] === 0) { status[i] = 2; js.push({ id: note.id, lane: note.lane, noteTime: note.time, offsetMs: null, grade: 'MISS' }); n++ }
  })
  return n
}

/**
 * The end-of-song voice line. Undefined unless the run was COMPLETED and every note has a judgement.
 * `counts` must come from `tally()` of that same record.
 */
export function endOfRunLine(o: { state: SessionState; counts: { MISS: number; ANOMALY: number }; judged: number; total: number; rankS: boolean }): Line | undefined {
  if (o.state !== 'COMPLETED') return undefined
  if (o.judged !== o.total) return undefined
  return endLine(o.counts, o.total, o.rankS)
}

export type EndDecision = {
  /** the session state after this end */ state: 'COMPLETED' | 'ABANDONED'
  /** the judgement record to keep (unjudged notes settled as misses only when COMPLETED) */ judgements: Judgement[]
  /** per-grade counts, derived from `judgements` */ counts: Record<Grade, number>
  /** a result exists and the Results page opens */ showResults: boolean
  /** the score may be written to the library (never for an abandoned run, the auto-play demo or a battle) */ saveScore: boolean
  /** the end-of-song voice line, if one is earned */ line: Line | undefined
}

/**
 * Everything that follows from a run ending, as one pure decision (Play.tsx just carries it out).
 * `state`: the session state when the end was requested; only a live run can end. `reason`: see EndReason.
 * `battle`: the Online Battle keeps its own contract (the server decides, so a battle end is always a completion).
 */
export function decideEnd(o: {
  state: SessionState; reason: EndReason; notes: readonly { id: number; lane: number; time: number }[]
  status: Uint8Array; judgements: readonly Judgement[]; auto: boolean; battle?: boolean; voiceForBot?: boolean
}): EndDecision | null {
  if (!isLive(o.state)) return null                         // never started, or already over: nothing to end (no result, no voice, no score)
  const state = o.battle ? 'COMPLETED' : outcomeOf(o.reason)
  if (state === 'ABANDONED') return { state, judgements: [...o.judgements], counts: tally(o.judgements), showResults: false, saveScore: false, line: undefined }
  const js = [...o.judgements], status = Uint8Array.from(o.status)
  settleUnjudged(o.notes, status, js)
  const counts = tally(js)
  const grade = letterGrade(weightedAccuracy(js))
  const line = !o.auto || o.voiceForBot ? endOfRunLine({ state, counts, judged: js.length, total: o.notes.length, rankS: grade === 'S' }) : undefined
  return { state, judgements: js, counts, showResults: true, saveScore: !o.auto && !o.battle, line }
}
