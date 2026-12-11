/**
 * Rewards: stars, "new best" and badges. Pure frontend, kept in this browser's localStorage (key sb_rewards_v1).
 * It only READS a finished result; it never changes scoring, grading or the server's saved best score.
 * Demo-bot runs (auto) get stars for show but are never recorded and never earn badges.
 */
import type { RunResult } from '../types'
import { mean, std } from './analysis'

export type Badge = { id: string; name: string; hint: string; icon: string }
export const BADGES: Badge[] = [
  { id: 'first',      name: 'First Run',      hint: 'Finish any song',                        icon: '🎵' },
  { id: 'fullcombo',  name: 'Full Combo',     hint: 'Finish with zero misses',                icon: '🔥' },
  { id: 'metronome',  name: 'Metronome',      hint: 'Timing spread (σ) under 30 ms',          icon: '⏱️' },
  { id: 'anomaly',    name: 'Anomaly Hunter', hint: 'Land 3 or more Anomaly hits',            icon: '⚡' },
  { id: 'centurion',  name: 'Centurion',      hint: 'Reach a 100 combo',                      icon: '💯' },
  { id: 'threestar',  name: 'Three Stars',    hint: 'Get 3 stars on any song',                icon: '⭐' },
]

/** 1 star: 60%+, 2 stars: 80%+, 3 stars: 92%+ accuracy. 0 below 60. */
export const starsFor = (acc: number) => (acc >= 92 ? 3 : acc >= 80 ? 2 : acc >= 60 ? 1 : 0)

type Store = { best: Record<string, { acc: number; stars: number; seed?: number | null }>; badges: string[] }
const KEY = 'sb_rewards_v1'
const load = (): Store => { try { const s = JSON.parse(localStorage.getItem(KEY) || ''); return { best: s.best ?? {}, badges: s.badges ?? [] } } catch { return { best: {}, badges: [] } } }
const save = (s: Store) => { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* private mode: rewards just don't persist */ } }

export type Reward = { stars: number; newBest: boolean; earned: string[]; newBadges: string[] }
const cache = new WeakMap<RunResult, Reward>()

/** Idempotent per result object (safe under React re-renders / StrictMode). */
export function rewardFor(r: RunResult): Reward {
  const hit = cache.get(r); if (hit) return hit
  const stars = starsFor(r.accuracy)
  const hits = r.judgements.filter(j => j.grade !== 'MISS')
  const offs = r.judgements.map(j => j.offsetMs).filter((x): x is number => x != null)
  const earned: string[] = []
  if (r.judgements.length >= 20) {
    earned.push('first')
    if (r.judgements.every(j => j.grade !== 'MISS')) earned.push('fullcombo')
    if (offs.length >= 30 && Number.isFinite(std(offs)) && std(offs) < 30 && Math.abs(mean(offs)) < 40) earned.push('metronome')
    if (r.judgements.filter(j => j.grade === 'ANOMALY').length >= 3) earned.push('anomaly')
    if (r.maxCombo >= 100) earned.push('centurion')
    if (stars === 3) earned.push('threestar')
  }
  void hits
  let out: Reward
  if (r.auto) out = { stars, newBest: false, earned: [], newBadges: [] }
  else {
    const s = load(), k = `${r.trackId}|${r.difficulty}|${r.mode}${r.highlight ? '|hl' : ''}`   // a highlight run keeps its own best
    const prev = s.best[k]
    // Compare ACCURACY, not score: every run gets a new pattern with a different note count, so raw scores are not comparable.
    const prevAcc = prev?.acc ?? -1
    const newBest = !!prev && r.accuracy > prevAcc + 0.005
    if (!prev || r.accuracy > prevAcc) s.best[k] = { acc: r.accuracy, stars: Math.max(stars, prev?.stars ?? 0), seed: r.seed }
    else s.best[k].stars = Math.max(s.best[k].stars, stars)
    const newBadges = earned.filter(b => !s.badges.includes(b))
    s.badges = Array.from(new Set([...s.badges, ...earned]))
    save(s)
    out = { stars, newBest, earned, newBadges }
  }
  cache.set(r, out); return out
}

/** The pattern (seed) of your best run on this song / difficulty / tempo mode, so it can be played again. */
export function bestPattern(trackId: string, difficulty: string, mode: string): { seed: number; acc: number } | null {
  const b = load().best[`${trackId}|${difficulty}|${mode}`]
  return b && typeof b.seed === 'number' ? { seed: b.seed, acc: b.acc } : null
}

/** NEW BEST = higher accuracy than your previous best on the same song, difficulty and tempo mode.
 *  Best stars for a track across all difficulties (for the Library cards). */
export function bestStars(trackId: string): number {
  const b = load().best; let m = 0
  for (const k of Object.keys(b)) if (k.startsWith(trackId + '|') && !k.endsWith('|hl')) m = Math.max(m, b[k].stars)
  return m
}
export const allBadges = (): string[] => load().badges
