/** The browser's leaderboard submissions as a tiny observable store (React: useSyncExternalStore). Rules live in leaderboard.ts. */
import { useSyncExternalStore } from 'react'
import * as api from '../api'
import type { RunResult } from '../types'
import { createSubmitter } from './leaderboard'
import type { SubmitState } from './leaderboard'
import { profileStore } from './profileStore'

let snap: Record<string, SubmitState> = {}
const subs = new Set<() => void>()
const submitter = createSubmitter(api.submitScore, (id, st) => { snap = { ...snap, [id]: st }; subs.forEach(f => f()) })

export const leaderboardSubmit = {
  /** Called once when a real run completes; safe to call again (retry after an error). */
  submit: (r: RunResult) => submitter.submit(r, profileStore.current()),
}
export const useSubmitState = (runId: string | undefined): SubmitState | undefined =>
  useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => snap, () => snap)[runId ?? '']
