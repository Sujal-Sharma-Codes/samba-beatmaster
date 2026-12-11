/**
 * Global leaderboard, client side: builds the submission for a COMPLETED run and keeps one-submission-per-run state.
 * Pure functions (no React, no network) so they are checked in node (scripts/leaderboard_check.ts).
 * The server (backend/leaderboard/store.py) validates again and owns the rankings; nothing here is a source of truth.
 */
import type { Difficulty, RunResult } from '../types'
import type { Profile } from './profile'

/** Must equal CHART_VERSION in backend/leaderboard/store.py and the "planchart-N" note in engine/game.ts. Bump both when the chart generator changes. */
export const CHART_VERSION = 'planchart-2'

export type SectionType = 'full' | 'highlight'
export type BoardKind = 'global' | 'difficulty' | 'song' | 'personal'

export type Submission = {
  player_id: string; display_name: string; run_id: string
  song_id: string; song_name: string; difficulty: Difficulty; mode: string; chart_version: string
  section_type: SectionType; highlight_start?: number; highlight_end?: number; seed: number | null
  score: number; accuracy: number; max_combo: number; notes: number; grade: string; completed: true; auto: false
}

export const DIFF_LABEL: Record<Difficulty, string> = { easy: 'Easy', normal: 'Medium', hard: 'Hard' }

/** "Song (Highlight)" -> "Song": the board shows the song's own name; the Highlight badge is separate. */
export const baseSongName = (r: Pick<RunResult, 'name' | 'highlight'>) => (r.highlight ? r.name.replace(/ \(Highlight\)$/, '') : r.name)

/** Which runs may be ranked: a finished, real (not Auto-play) run of a saved song with a usable profile. Abandoned runs never produce a RunResult at all. */
export function rankable(r: RunResult | null | undefined, profile: Profile | null | undefined): boolean {
  return !!r && !!profile && !r.auto && !!r.runId && !!r.trackId && r.judgements.length >= 10
}

export function buildSubmission(r: RunResult, profile: Profile): Submission | null {
  if (!rankable(r, profile)) return null
  const hl = r.highlight
  return {
    player_id: profile.id, display_name: profile.name, run_id: r.runId!,
    song_id: r.trackId, song_name: baseSongName(r), difficulty: r.difficulty, mode: r.mode, chart_version: CHART_VERSION,
    section_type: hl ? 'highlight' : 'full', ...(hl ? { highlight_start: hl.start, highlight_end: hl.end } : {}),
    seed: r.seed, score: Math.max(0, Math.round(r.score)), accuracy: Math.round(r.accuracy * 100) / 100,
    max_combo: r.maxCombo, notes: r.judgements.length, grade: String(r.grade).replace(/[^A-Za-z0-9+]/g, '').slice(0, 8) || 'X', completed: true, auto: false,
  }
}

/** The pattern / section keys exactly as the server forms them, so the screen can ask for the board a run belongs to. */
export const patternKey = (seed: number | null) => (seed == null ? 'fixed' : `seed-${seed}`)
export const sectionKey = (hl?: { start: number; end: number }) => (hl ? `hl-${hl.start.toFixed(1)}-${hl.end.toFixed(1)}` : 'full')

export type SubmitState =
  | { phase: 'sending' }
  | { phase: 'saved'; duplicate: boolean; improved: boolean; rank: number | null; total: number | null; score: number | null }
  | { phase: 'error'; message: string; retryable: boolean }

export type SubmitResponse = { accepted: boolean; duplicate: boolean; improved: boolean; personal_best: { rank: number; total: number; score: number } | null }

/**
 * One submission per run id. A second call while one is in flight, or after it was saved, does nothing (double clicks, re-renders and
 * React StrictMode cannot send twice). A failed one may be retried; the server also treats a repeated run id as a duplicate.
 */
export function createSubmitter(send: (s: Submission) => Promise<SubmitResponse>, onChange: (runId: string, st: SubmitState) => void) {
  const state = new Map<string, SubmitState>()
  const set = (id: string, st: SubmitState) => { state.set(id, st); onChange(id, st) }
  return {
    get: (id: string) => state.get(id),
    async submit(r: RunResult, profile: Profile | null | undefined): Promise<void> {
      const sub = profile ? buildSubmission(r, profile) : null
      if (!sub) return
      const cur = state.get(sub.run_id)
      if (cur && cur.phase !== 'error') return
      set(sub.run_id, { phase: 'sending' })
      try {
        const res = await send(sub)
        set(sub.run_id, { phase: 'saved', duplicate: res.duplicate, improved: res.improved, rank: res.personal_best?.rank ?? null, total: res.personal_best?.total ?? null, score: res.personal_best?.score ?? null })
      } catch (e) {
        const m = (e as Error).message
        const offline = m === 'Failed to fetch' || /NetworkError|Load failed/i.test(m)
        set(sub.run_id, { phase: 'error', message: offline ? 'The leaderboard server could not be reached.' : m, retryable: offline || /unavailable|could not be saved|Too many/i.test(m) })
      }
    },
  }
}
