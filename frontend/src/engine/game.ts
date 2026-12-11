import type { Analysis, ChartMode, Difficulty, Grade, Judgement, Note, RunResult } from '../types'
import { GRADE_WEIGHT } from './grades'
import { chartBeats, onsetAt, percentile, rowIndex, usesOnsetGrid } from './analysis'
import { intensityCurve, tiersFromCurve, SUBDIV_MIN_GAP, TIER_NAMES as TIERS } from './chartIntensity'

export const LANES = ['A', 'S', 'D', 'F']
export const LANE_COLORS = ['#35e8ff', '#a66cff', '#ff4fc8', '#6ea8ff']
export const LANE_KEYS = ['KeyA', 'KeyS', 'KeyD', 'KeyF']

// Timing windows (ms from the note). ANOMALY and EXCEPTIONAL sit inside the old PERFECT window.
export const WINDOWS_MS = { anomaly: 4, exceptional: 15, perfect: 50, great: 100 }
export const GOOD_MS: Record<Difficulty, number> = { easy: 180, normal: 150, hard: 120 }
export const POINTS: Record<Exclude<Grade, 'MISS'>, number> = { ANOMALY: 180, EXCEPTIONAL: 130, PERFECT: 100, GREAT: 70, GOOD: 40 }
export { GRADE_WEIGHT, GRADES, emptyCounts, GRADE_COLOR, GRADE_RANK } from './grades'
export const START_AFTER = 1.5

export function gradeFor(absMs: number, d: Difficulty): Grade {
  if (absMs <= WINDOWS_MS.anomaly) return 'ANOMALY'
  if (absMs <= WINDOWS_MS.exceptional) return 'EXCEPTIONAL'
  if (absMs <= WINDOWS_MS.perfect) return 'PERFECT'
  if (absMs <= WINDOWS_MS.great) return 'GREAT'
  if (absMs <= GOOD_MS[d]) return 'GOOD'
  return 'MISS'
}

/** Small fast seeded random generator: the same seed always gives the same pattern. */
export function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export const newSeed = () => 1000 + Math.floor(Math.random() * 9000)

// Pattern variety knobs (only used when a seed is given)
export const VARY = { dropSparse: 0.08, dropSteady: 0.12, bonusSteady: 0.2, relane: 0.35, anchorEvery: 4, minLaneGap: 0.12 }

export const SILENCE_FRACTION = 0.05   // below 5% of the song's loud level (95th percentile RMS) = silence
export const TIER_NAMES = TIERS

/** Note density tier at each detected beat, from the song's own K-Means intensity. */
export type ChartPlan = { notes: Note[]; silentBeats: number; tiers: number[] }

/**
 * Build the chart FROM the analysis, so it adapts to any song (V7.1, planchart-2):
 *  - note times: the detected beats (after the half/double-time view is applied)
 *  - density: a continuous intensity curve (engine/chartIntensity.ts) sets a tier at each beat. The curve combines SUSTAINED loudness
 *    (RMS plus band-weighted spectral loudness: a held vocal climax counts) with TRANSIENT bursts (onset peaks, which fade within
 *    seconds). It rises fast, falls slowly (fast on a real drop) and ignores the position in the song.
 *      Sparse = every 2nd beat, Steady = every beat, Dense = every beat plus strong onsets,
 *      Intense = Dense plus the off-beat eighth note after every second beat (on the beat grid, with a minimum spacing per difficulty).
 *    The difficulty shifts the tier by one (Easy -1, Hard +1). A song without usable features gets the tier from the difficulty alone.
 *  - silence: where the smoothed RMS is below 5% of the song's loud level, no notes are placed.
 *  - a tier is held for at least 2 beats before a rise and 4 before a fall (1 after a sudden drop), so the density cannot flicker.
 *  - lane: spectral-centroid quartile at that note (A darkest, F brightest), balanced over this song's notes.
 */
export function planChart(a: Analysis, difficulty: Difficulty, mode: ChartMode, seed: number | null = null): ChartPlan {
  const tl = a.timeline
  const beats = chartBeats(a, mode)
  const loud = percentile(tl.map(r => r.energy), 95)
  const quiet = loud * SILENCE_FRACTION
  const energyAt = (t: number) => {
    const i = rowIndex(tl, t)
    let s = 0, n = 0
    for (let k = Math.max(0, i - 5); k <= Math.min(tl.length - 1, i + 5); k++) { s += tl[k].energy; n++ }
    return n ? s / n : 0
  }
  const isSilent = (t: number) => tl.length > 0 && energyAt(t) < quiet
  const shift = difficulty === 'easy' ? -1 : difficulty === 'hard' ? 1 : 0
  // 1) tier per beat from the intensity curve (fast rise, slower fall, hysteresis, hold)
  const tiers = tiersFromCurve(intensityCurve(a), beats, shift)

  // 2) pick notes
  const picks: { time: number; kind: 'beat' | 'onset'; tier: number }[] = []
  let silentBeats = 0
  beats.forEach((t, i) => {
    if (t < START_AFTER) return
    if (isSilent(t)) { silentBeats++; return }
    if (tiers[i] === 0 && i % 2 !== 0) return
    picks.push({ time: t, kind: 'beat', tier: tiers[i] })
  })

  // 3) in Dense passages add strong onsets between the beats (never closer than 150 ms to anything)
  const beatSet = beats.filter(t => t >= START_AFTER)
  const tierAt = (t: number) => {
    let lo = 0, hi = beats.length - 1
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (beats[m] <= t) lo = m; else hi = m - 1 }
    return tiers[lo] ?? 1
  }
  const onsetGap = SUBDIV_MIN_GAP[difficulty]      // V7.1: the closest any extra note may sit to another one, per difficulty
  let last = -1
  for (const t of a.onsets.times) {
    if (t < START_AFTER || tierAt(t) < 2 || isSilent(t)) continue
    if (t - last < onsetGap) continue
    if (beatSet.some(b => Math.abs(b - t) < onsetGap)) continue
    picks.push({ time: t, kind: 'onset', tier: 2 }); last = t
  }

  // 3a) Intense passages: the off-beat eighth note after every second beat (the "&" of 2 and 4), on the beat grid and only when it
  //     keeps the difficulty's minimum spacing to every other note. A held vocal climax has few onsets of its own.
  if (!usesOnsetGrid(a)) {
    const gapMin = SUBDIV_MIN_GAP[difficulty]
    for (let i = 0; i < beats.length - 1; i++) {
      if (tiers[i] < 3 || i % 2 !== 1 || beats[i] < START_AFTER) continue
      const mid = (beats[i] + beats[i + 1]) / 2
      if ((beats[i + 1] - beats[i]) / 2 < gapMin || isSilent(mid)) continue
      if (picks.some(p => Math.abs(p.time - mid) < gapMin)) continue
      picks.push({ time: mid, kind: 'onset', tier: 3 })
    }
  }
  picks.sort((x, y) => x.time - y.time)

  // 3b) pattern variety (seeded): the TIMING stays on the song's beats/onsets; only choices with no
  //     single right answer in the data change from play to play.
  const rng = seed == null ? null : mulberry32(seed)
  let work = picks
  if (rng) {
    let beatIdx = 0
    work = picks.filter(p => {
      if (p.kind !== 'beat') return true
      const anchor = beatIdx++ % VARY.anchorEvery === 0          // every 4th beat is always kept
      if (anchor || p.tier >= 2) return true
      return rng() >= (p.tier === 0 ? VARY.dropSparse : VARY.dropSteady)
    })
    // occasionally add a strong off-beat onset in Steady passages
    const strengths = a.onsets.times.map(t => onsetAt(tl, t))
    const med = percentile(strengths, 50)
    let lastBonus = -1
    a.onsets.times.forEach((t, i) => {
      if (t < START_AFTER || strengths[i] < med || tierAt(t) !== 1 || isSilent(t)) return
      if (t - lastBonus < 0.3 || work.some(w => Math.abs(w.time - t) < onsetGap)) return
      if (rng() < VARY.bonusSteady) { work.push({ time: t, kind: 'onset', tier: 1 }); lastBonus = t }
    })
    work.sort((x, y) => x.time - y.time)
  }

  // 4) lanes
  const centroids = work.map(p => {
    const i = rowIndex(tl, p.time)
    let s = 0, n = 0
    for (let k = Math.max(0, i - 2); k <= Math.min(tl.length - 1, i + 2); k++) { s += tl[k].spectral_centroid; n++ }
    return n ? s / n : 0
  })
  const sorted = [...centroids].sort((x, y) => x - y)
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0
  const q1 = q(0.25), q2 = q(0.5), q3 = q(0.75)
  const laneOf = (c: number) => (c < q1 ? 0 : c < q2 ? 1 : c < q3 ? 2 : 3)
  const lastInLane = [-9, -9, -9, -9]
  const notes: Note[] = []
  work.forEach((p, i) => {
    let lane = laneOf(centroids[i])
    if (!rng) {
      if (p.time - lastInLane[lane] < 0.12) lane = (lane + 1) % 4
    } else {
      if (rng() < VARY.relane) { const others = [0, 1, 2, 3].filter(l => l !== lane); lane = others[Math.floor(rng() * 3)] }   // uniform over the other lanes keeps all four balanced
      const prev = notes[i - 1], prev2 = notes[i - 2]
      const ok = (l: number) =>
        p.time - lastInLane[l] >= VARY.minLaneGap &&
        !(prev && prev2 && prev.lane === l && prev2.lane === l) &&                 // no 3 identical lanes in a row
        !(prev && p.time - prev.time < 0.25 && Math.abs(prev.lane - l) === 3)       // no edge-to-edge jump at speed
      if (!ok(lane)) {
        const order = [0, 1, -1, 2, -2, 3, -3].map(d => lane + d).filter(l => l >= 0 && l <= 3)
        lane = order.find(ok) ?? lane
      }
    }
    lastInLane[lane] = p.time
    notes.push({ id: i, time: p.time, lane, kind: p.kind, tier: p.tier })
  })
  return { notes, silentBeats, tiers }
}

export const buildChart = (a: Analysis, difficulty: Difficulty, mode: ChartMode, seed: number | null = null): Note[] => planChart(a, difficulty, mode, seed).notes

/** Notes per second in fixed bins, for the density strips. */
export function densityBins(notes: Note[], duration: number, bin = 2): number[] {
  const out = new Array(Math.max(1, Math.ceil(duration / bin))).fill(0)
  for (const n of notes) { const k = Math.min(out.length - 1, Math.floor(n.time / bin)); out[k] += 1 / bin }
  return out
}

export function weightedAccuracy(js: Judgement[]): number {
  if (!js.length) return 0
  const w = js.reduce((s, j) => s + GRADE_WEIGHT[j.grade], 0)
  return (100 * w) / js.length
}

export function letterGrade(acc: number): string {
  return acc >= 95 ? 'S' : acc >= 88 ? 'A' : acc >= 75 ? 'B' : acc >= 60 ? 'C' : 'D'
}

export function summarise(base: Omit<RunResult, 'score' | 'maxCombo' | 'accuracy' | 'grade'>, score: number): RunResult {
  let combo = 0, maxCombo = 0
  for (const j of [...base.judgements].sort((a, b) => a.noteTime - b.noteTime)) {
    if (j.grade === 'MISS') combo = 0
    else { combo++; maxCombo = Math.max(maxCombo, combo) }
  }
  const accuracy = weightedAccuracy(base.judgements)
  return { ...base, score, maxCombo, accuracy, grade: letterGrade(accuracy) }
}

/** Random-ish but reproducible offset for the labelled demo bot. */
export function botOffsetMs(seed: number): number | null {
  const r1 = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1
  const r2 = Math.abs(Math.sin(seed * 78.233 + 1.7) * 12345.6789) % 1
  if (r1 < 0.03) return null // bot misses 3% of notes
  const g = Math.sqrt(-2 * Math.log(Math.max(r1, 1e-6))) * Math.cos(2 * Math.PI * r2)
  return -2 + 32 * g
}
