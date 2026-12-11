import type { Analysis, ChartMode, Difficulty } from '../types'
import { percentile, usesOnsetGrid } from './analysis'
import { planChart, SILENCE_FRACTION, START_AFTER } from './game'
import type { ChartPlan } from './game'

/**
 * Highlight Mode: find the most engaging, playable 60-90 s section of a song from the features the analysis already holds
 * (timeline RMS / bands / flux / onset strength, beats, onsets). Nothing is decoded or analysed again, and the detector is a
 * single pass over ~0.5 s bins with prefix sums, so it takes a few milliseconds for a full song.
 *
 * Every candidate window gets six components in 0..1 and a weighted sum (weights are configurable):
 *   energy     sustained loudness, rank-normalised over this song's candidates (loudest is NOT automatically best: it is one of six)
 *   onset      note-attack density and strength
 *   variation  spectral flux + loudness contrast + brightness movement (something is happening, not a drone)
 *   beat       steadiness of the beat gaps and how much of the window the beat tracker actually covers
 *   playable   a note rate a player can follow, and no silent stretches
 *   edges      the window starts/ends at a real change in the music (or the song's own start/end), not in the middle of a flow
 * Hard gates throw out windows with silence, quiet edges or too few attacks. If nothing passes, `ok` is false and the caller plays
 * the full song.
 */

export type HighlightWeights = { energy: number; onset: number; variation: number; beat: number; playable: number; edges: number }
export type HighlightConfig = {
  weights: HighlightWeights
  minLen: number; maxLen: number; targetLen: number     // seconds
  hop: number                                           // candidate start spacing, seconds
  maxSilentFraction: number                             // gate: share of a window that may be silent
  minMeanEnergy: number                                 // gate: mean loudness / song's loud level
  minOnsetRate: number                                  // gate: onsets per second
  edgeEnergy: number                                    // gate: loudness of the first and last second
  minScore: number                                      // gate: final weighted score
}
export const DEFAULT_HIGHLIGHT: HighlightConfig = {
  weights: { energy: 0.2, onset: 0.2, variation: 0.18, beat: 0.2, playable: 0.14, edges: 0.08 },
  minLen: 60, maxLen: 90, targetLen: 75, hop: 1,
  maxSilentFraction: 0.08, minMeanEnergy: 0.2, minOnsetRate: 0.8, edgeEnergy: 0.15, minScore: 0.35,
}

export type HighlightRange = { start: number; end: number; custom?: boolean }
export type HighlightResult =
  | { ok: true; start: number; end: number; duration: number; fullDuration: number; score: number; parts: Record<keyof HighlightWeights, number> }
  | { ok: false; reason: 'short' | 'no-features' | 'no-rhythm' | 'no-window' | 'error'; message: string; fullDuration: number }

const BIN = 0.5
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const prefix = (v: ArrayLike<number>) => { const p = new Float64Array(v.length + 1); for (let i = 0; i < v.length; i++) p[i + 1] = p[i] + v[i]; return p }
const lowerBound = (arr: number[], x: number) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m } return lo }
const nearest = (arr: number[], x: number, maxDist: number) => {
  if (!arr.length) return x
  const i = lowerBound(arr, x)
  let best = x, d = maxDist
  for (const j of [i - 1, i]) if (j >= 0 && j < arr.length && Math.abs(arr[j] - x) <= d) { d = Math.abs(arr[j] - x); best = arr[j] }
  return best
}

const cache = new WeakMap<Analysis, HighlightResult>()

export function findHighlight(a: Analysis, cfg: HighlightConfig = DEFAULT_HIGHLIGHT): HighlightResult {
  if (!a || typeof a !== 'object') return { ok: false, reason: 'error', message: 'There is no analysis to pick a highlight from, so the full song is used.', fullDuration: 0 }
  const useCache = cfg === DEFAULT_HIGHLIGHT
  if (useCache) { const hit = cache.get(a); if (hit) return hit }
  let r: HighlightResult
  try { r = detect(a, cfg) } catch { r = { ok: false, reason: 'error', message: 'The highlight could not be worked out for this song, so the full song is used.', fullDuration: a?.song?.duration ?? 0 } }
  if (useCache) cache.set(a, r)
  return r
}

function detect(a: Analysis, cfg: HighlightConfig): HighlightResult {
  const full = a.song.duration
  const fail = (reason: Exclude<HighlightResult, { ok: true }>['reason'], message: string): HighlightResult => ({ ok: false, reason, message, fullDuration: full })
  if (!(full > cfg.maxLen + 5)) return fail('short', `This song is only ${Math.round(full)} s long, so there is nothing to trim: play the full song.`)
  const tl = a.timeline
  if (!tl || tl.length < 40) return fail('no-features', 'The analysis has too little data to pick a highlight, so the full song is used.')
  const nb = Math.ceil(full / BIN)

  // ---- per-bin features (one pass over the existing timeline) ----
  const cnt = new Float64Array(nb), E = new Float64Array(nb), F = new Float64Array(nb), O = new Float64Array(nb), C = new Float64Array(nb), N = new Float64Array(nb)
  for (const r of tl) {
    const k = Math.floor(r.timestamp / BIN)
    if (k < 0 || k >= nb) continue
    cnt[k]++; E[k] += r.energy || 0; F[k] += r.spectral_flux || 0; O[k] += r.onset_strength || 0; C[k] += r.spectral_centroid || 0
  }
  for (const t of a.onsets?.times ?? []) { const k = Math.floor(t / BIN); if (k >= 0 && k < nb) N[k]++ }
  for (let k = 0; k < nb; k++) if (cnt[k]) { E[k] /= cnt[k]; F[k] /= cnt[k]; O[k] /= cnt[k]; C[k] /= cnt[k] }
  const covered = Array.from(cnt).filter(c => c > 0).length
  if (covered < nb * 0.8) return fail('no-features', 'The analysis has gaps, so the full song is used.')
  const loud = percentile(Array.from(E), 95)
  if (!(loud > 0)) return fail('no-features', 'The song has no measurable loudness, so the full song is used.')
  const fRef = percentile(Array.from(F), 95), oRef = percentile(Array.from(O), 95), cRef = percentile(Array.from(C), 95)
  const e01 = Array.from(E, v => Math.min(1, v / loud))
  const f01 = Array.from(F, v => Math.min(1, v / (fRef || 1)))
  const o01 = Array.from(O, v => Math.min(1, v / (oRef || 1)))
  const c01 = Array.from(C, v => Math.min(1, v / (cRef || 1)))
  const sil = e01.map(v => (v < SILENCE_FRACTION ? 1 : 0))
  const pE = prefix(e01), pE2 = prefix(e01.map(v => v * v)), pF = prefix(f01), pO = prefix(o01), pC = prefix(c01), pC2 = prefix(c01.map(v => v * v)), pS = prefix(sil), pN = prefix(N)

  // ---- beats ----
  const onsetGrid = usesOnsetGrid(a)
  const beats = onsetGrid ? [] : a.beats
  if (onsetGrid && (a.onsets?.times.length ?? 0) < 30) return fail('no-rhythm', 'No steady beat or usable onsets were found, so the full song is used.')
  const gaps = beats.slice(1).map((b, i) => b - beats[i])
  const pG = prefix(gaps), pG2 = prefix(gaps.map(g => g * g))

  // ---- candidates: start every `hop` s, snapped to a beat, with several lengths ----
  const lens: number[] = []
  for (let L = cfg.minLen; L <= cfg.maxLen + 1e-6; L += 7.5) lens.push(L)
  type Cand = { s: number; e: number; raw: Record<'energy' | 'onset' | 'variation', number>; beat: number; playable: number; edges: number }
  const cands: Cand[] = []
  const seen = new Set<string>()
  const meanOf = (p: Float64Array, i0: number, i1: number) => (p[i1] - p[i0]) / Math.max(1, i1 - i0)
  const novelty = (t: number) => {
    const k = Math.round(t / BIN), w = Math.round(2 / BIN)
    if (k - w < 0 || k + w > nb) return null
    return Math.abs(meanOf(pE, k, k + w) - meanOf(pE, k - w, k)) + 0.5 * Math.abs(meanOf(pF, k, k + w) - meanOf(pF, k - w, k))
  }
  for (let s0 = 0; s0 + cfg.minLen <= full + 1e-6; s0 += cfg.hop) {
    const s = beats.length ? nearest(beats, s0, 0.6) : s0
    for (const L of lens) {
      let e = s + L
      if (e > full) { if (s + cfg.minLen > full) continue; e = full }
      if (beats.length && e < full) e = nearest(beats, e, 0.6)
      const len = e - s
      if (len < cfg.minLen - 0.01 || len > cfg.maxLen + 0.01) continue
      const key = `${s.toFixed(2)}-${e.toFixed(2)}`
      if (seen.has(key)) continue
      seen.add(key)
      const i0 = Math.floor(s / BIN), i1 = Math.min(nb, Math.ceil(e / BIN)), n = i1 - i0
      // hard gates
      if (meanOf(pS, i0, i1) > cfg.maxSilentFraction) continue
      const meanE = meanOf(pE, i0, i1)
      if (meanE < cfg.minMeanEnergy) continue
      const onsetRate = (pN[i1] - pN[i0]) / len
      if (onsetRate < cfg.minOnsetRate) continue
      const w = Math.round(1 / BIN)
      if (s > 0.01 && meanOf(pE, i0, i0 + w) < cfg.edgeEnergy) continue            // starts in a quiet / fading part
      if (e < full - 0.01 && meanOf(pE, i1 - w, i1) < cfg.edgeEnergy) continue      // ends in one
      // components
      const varE = Math.max(0, (pE2[i1] - pE2[i0]) / n - meanE * meanE), meanC = meanOf(pC, i0, i1), varC = Math.max(0, (pC2[i1] - pC2[i0]) / n - meanC * meanC)
      const variation = 0.5 * meanOf(pF, i0, i1) + 0.3 * Math.min(1, Math.sqrt(varE) / 0.3) + 0.2 * Math.min(1, Math.sqrt(varC) / 0.2)
      const onset = 0.5 * Math.min(1, onsetRate / 4) + 0.5 * meanOf(pO, i0, i1)
      // beat consistency: steady gaps, and the beat tracker really covers the window (unreliable regions score low)
      let beat = 0.35
      if (beats.length) {
        const b0 = lowerBound(beats, s), b1 = lowerBound(beats, e)
        const g0 = b0, g1 = Math.max(g0, b1 - 1)                    // gaps inside the window
        const ng = g1 - g0
        if (ng >= 8) {
          const mg = (pG[g1] - pG[g0]) / ng, vg = Math.max(0, (pG2[g1] - pG2[g0]) / ng - mg * mg)
          const cv = mg > 0 ? Math.sqrt(vg) / mg : 1
          const cover = clamp01((ng * mg) / len)
          beat = clamp01(1 - cv / 0.25) * clamp01((cover - 0.6) / 0.35)
        } else beat = 0
      }
      // playable: notes per second the player can follow (about 1.2-3.5), and no silence
      const rate = beats.length ? (lowerBound(beats, e) - lowerBound(beats, s)) / len : onsetRate * 0.5
      const rateScore = rate < 1.2 ? clamp01(rate / 1.2) : rate <= 3.5 ? 1 : clamp01(1 - (rate - 3.5) / 2.5)
      const playable = 0.7 * rateScore + 0.3 * (1 - meanOf(pS, i0, i1) / Math.max(1e-9, cfg.maxSilentFraction))
      // edges: a window that starts/ends at a real change (or the song's own start/end) feels intentional
      const nv = (t: number, atSongEdge: boolean) => (atSongEdge ? 1 : clamp01((novelty(t) ?? 0) / 0.25))
      const edges = 0.5 * nv(s, s <= 0.01) + 0.5 * nv(e, e >= full - 0.01)
      cands.push({ s, e, raw: { energy: meanE, onset, variation }, beat, playable, edges })
    }
  }
  if (!cands.length) return fail('no-window', 'No stretch of this song is reliably playable as a highlight, so the full song is used.')

  // ---- normalise the relative components over this song's own candidates, then weight ----
  const norm = (vals: number[]) => { const lo = percentile(vals, 10), hi = percentile(vals, 90); return (v: number) => (hi - lo > 1e-9 ? clamp01((v - lo) / (hi - lo)) : 0.5) }
  const nE = norm(cands.map(c => c.raw.energy)), nO = norm(cands.map(c => c.raw.onset)), nV = norm(cands.map(c => c.raw.variation))
  const W = cfg.weights
  const wsum = W.energy + W.onset + W.variation + W.beat + W.playable + W.edges
  let best: { c: Cand; score: number; parts: Record<keyof HighlightWeights, number> } | null = null
  for (const c of cands) {
    const parts = { energy: nE(c.raw.energy), onset: nO(c.raw.onset), variation: nV(c.raw.variation), beat: c.beat, playable: c.playable, edges: c.edges }
    const lenPref = 1 - Math.abs(c.e - c.s - cfg.targetLen) / (cfg.targetLen - cfg.minLen + 1e-9) * 0.5   // a small pull towards the target length
    const score = (W.energy * parts.energy + W.onset * parts.onset + W.variation * parts.variation + W.beat * parts.beat + W.playable * parts.playable + W.edges * parts.edges) / wsum * (0.95 + 0.05 * clamp01(lenPref))
    if (!best || score > best.score) best = { c, score, parts }
  }
  if (!best || best.score < cfg.minScore) return fail('no-window', 'No section of this song stood out as reliably playable, so the full song is used.')
  const { c } = best
  return { ok: true, start: c.s, end: c.e, duration: c.e - c.s, fullDuration: full, score: best.score, parts: best.parts }
}

/**
 * The analysis of one section, rebased so the section starts at 0 s. Used for everything the Play page DRAWS (energy, beat lines,
 * intensity segments, duration). Features that need the whole song (waveform / spectrogram images) are dropped.
 */
export function sliceAnalysis(a: Analysis, range: HighlightRange): Analysis {
  const { start, end } = range
  const inR = (t: number) => t >= start && t < end
  const segments = a.intensity.segments
    .filter(s => s.end > start && s.start < end)
    .map(s => ({ ...s, start: Math.max(s.start, start) - start, end: Math.min(s.end, end) - start }))
  return {
    ...a,
    song: { ...a.song, duration: end - start, truncated: false, full_duration: a.song.duration },
    beats: a.beats.filter(inR).map(t => t - start),
    onsets: { ...a.onsets, times: a.onsets.times.filter(inR).map(t => t - start) },
    features: {},
    intensity: { ...a.intensity, segments, reliable: a.intensity.reliable && segments.length > 0 },
    timeline: a.timeline.filter(r => inR(r.timestamp)).map(r => ({ ...r, timestamp: r.timestamp - start })),
    visuals: undefined,
  }
}

/**
 * The highlight chart. The chart is planned on the WHOLE song by the unchanged planChart() (so intensity tiers, lanes and the seeded
 * pattern keep their song-wide context: a drop stays Dense), then the notes inside [start, end) are rebased to start at 0 s.
 * Like a full song, no note is placed in the first START_AFTER seconds; none within 0.25 s of the end.
 */
export function planHighlightChart(a: Analysis, range: HighlightRange, difficulty: Difficulty, mode: ChartMode, seed: number | null = null): ChartPlan {
  const plan = planChart(a, difficulty, mode, seed)
  const notes = plan.notes
    .filter(n => n.time >= range.start + START_AFTER && n.time < range.end - 0.25)
    .map((n, i) => ({ ...n, id: i, time: n.time - range.start }))
  return { notes, silentBeats: 0, tiers: plan.tiers }
}

/** Default length used when the player first opens the custom-section selector. */
export const CUSTOM_LEN = 60
export const MIN_CUSTOM_LEN = 15
export const MAX_CUSTOM_LEN = 300
export function customRange(start: number, duration: number, len: number = CUSTOM_LEN): HighlightRange | null {
  if (!Number.isFinite(start) || !Number.isFinite(duration) || duration < len + 1) return null
  const s = Math.min(Math.max(0, Math.round(start)), Math.floor(duration - len))
  return { start: s, end: s + len }
}

/** A player-defined section. Both edges snap to whole seconds for stable, comparable leaderboard boards. */
export function customSectionRange(start: number, end: number, duration: number, minLen: number = MIN_CUSTOM_LEN, maxLen: number = MAX_CUSTOM_LEN): HighlightRange | null {
  if (![start, end, duration, minLen, maxLen].every(Number.isFinite) || duration < minLen || minLen <= 0 || maxLen < minLen) return null
  const max = Math.floor(duration)
  const s = Math.min(Math.max(0, Math.round(start)), max - Math.ceil(minLen))
  const e = Math.min(max, s + Math.floor(maxLen), Math.max(s + Math.ceil(minLen), Math.round(end)))
  return e > s ? { start: s, end: e } : null
}
