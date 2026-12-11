import { GRADE_WEIGHT } from './grades'
import type { Analysis, ChartMode, Judgement, Segment, TimelineRow } from '../types'

export const fmtTime = (s: number) => {
  const t = Math.max(0, s)
  return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
}
export const fmt = (n: number | null | undefined, d = 1) => (n == null || !Number.isFinite(n) ? '—' : n.toFixed(d))

export function median(a: number[]): number {
  if (!a.length) return NaN
  const s = [...a].sort((x, y) => x - y)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
export const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN)
export const std = (a: number[]) => {
  if (a.length < 2) return NaN
  const m = mean(a)
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1))
}

/** Index of the timeline row nearest to time t (rows are evenly spaced). */
export function rowIndex(tl: TimelineRow[], t: number): number {
  if (tl.length < 2) return 0
  const t0 = tl[0].timestamp
  const hop = (tl[tl.length - 1].timestamp - t0) / (tl.length - 1)
  return Math.min(tl.length - 1, Math.max(0, Math.round((t - t0) / hop)))
}

export function onsetAt(tl: TimelineRow[], t: number): number {
  const i = rowIndex(tl, t)
  let m = 0
  for (let k = Math.max(0, i - 2); k <= Math.min(tl.length - 1, i + 2); k++) m = Math.max(m, tl[k].onset_strength)
  return m
}

/**
 * Below this pulse strength (onset autocorrelation at the beat period) the song has no steady pulse and the
 * chart uses strong onsets instead. Real songs measured 0.29-0.67, an irregular click clip 0.04; the cut-off
 * is based on those few examples. Beat regularity is NOT used: the tracker forces even spacing, so it stays high.
 */
export const PULSE_MIN = 0.15

export const usesOnsetGrid = (a: Analysis): boolean =>
  !a.tempo.reliable || a.beats.length < 8 || (a.tempo.pulse_strength != null && a.tempo.pulse_strength < PULSE_MIN)

const onsetGridCache = new WeakMap<Analysis, number[]>()

/**
 * Fallback grid for songs without a steady beat: the strongest onsets (drum hits, note attacks),
 * at most one every 0.3 s, keeping the stronger of any two that are close.
 */
export function onsetGrid(a: Analysis): number[] {
  const hit = onsetGridCache.get(a)
  if (hit) return hit
  const ranked = a.onsets.times.map(t => ({ t, s: onsetAt(a.timeline, t) })).sort((x, y) => y.s - x.s)
  const floor = ranked.length ? ranked[Math.floor(ranked.length * 0.5)].s : 0
  const kept: number[] = []
  for (const r of ranked) {
    if (r.s < floor) break
    if (kept.every(k => Math.abs(k - r.t) >= 0.3)) kept.push(r.t)
  }
  kept.sort((x, y) => x - y)
  onsetGridCache.set(a, kept)
  return kept
}

/**
 * Half-time / double-time views of the detected beat grid.
 *  - half: keep every 2nd beat. Which of the two possible phases to keep is
 *          decided by the data: the parity whose beats carry more onset
 *          strength (stronger "downbeat-like" hits) wins.
 *  - double: insert a midpoint between consecutive beats.
 * Songs with an unreliable beat grid use the onset grid instead (the mode is ignored).
 */
export function chartBeats(a: Analysis, mode: ChartMode): number[] {
  if (usesOnsetGrid(a)) return onsetGrid(a)
  const b = a.beats
  if (mode === 'normal' || b.length < 3) return b
  if (mode === 'double') {
    const out: number[] = []
    for (let i = 0; i < b.length; i++) {
      out.push(b[i])
      if (i < b.length - 1) out.push((b[i] + b[i + 1]) / 2)
    }
    return out
  }
  let even = 0, odd = 0
  b.forEach((t, i) => { const s = onsetAt(a.timeline, t); if (i % 2 === 0) even += s; else odd += s })
  const keep = even >= odd ? 0 : 1
  return b.filter((_, i) => i % 2 === keep)
}

/**
 * Warning (not a correction): trackers often lock onto half or double the felt tempo.
 * We tested whether onset features can tell the cases apart on three real songs and they could not,
 * so this only flags BPM values where the 2x or 1/2x tempo is also a common musical tempo.
 */
export function tempoAmbiguity(bpm: number | null): { kind: 'double' | 'half'; alt: number } | null {
  if (!bpm) return null
  if (bpm >= 60 && bpm <= 92) return { kind: 'double', alt: bpm * 2 }
  if (bpm >= 150 && bpm / 2 >= 75) return { kind: 'half', alt: bpm / 2 }
  return null
}

/** Chart mode implied by the tempo the user tapped earlier for this track. */
export function modeFromTap(detected: number | null, tapped: number | null): ChartMode {
  const v = compareTempo(detected, tapped).verdict
  return v === 'double' ? 'double' : v === 'half' ? 'half' : 'normal'
}

export const modeBpm = (bpm: number | null, mode: ChartMode) =>
  bpm == null ? null : mode === 'half' ? bpm / 2 : mode === 'double' ? bpm * 2 : bpm

/** Tap tempo: BPM from the median gap of the last 8 taps; null until 3 taps. */
export function tapBpm(taps: number[]): number | null {
  if (taps.length < 3) return null
  const last = taps.slice(-9)
  const gaps = last.slice(1).map((t, i) => t - last[i])
  const m = median(gaps)
  return m > 0 ? 60 / m : null
}

/** Compare a tapped tempo to the detected one and say, in plain words, what it means. */
export function compareTempo(detected: number | null, tapped: number | null): { verdict: 'match' | 'double' | 'half' | 'other' | 'none'; text: string } {
  if (!detected || !tapped) return { verdict: 'none', text: 'Tap along with the music (at least 3 taps) to compare with the detected tempo.' }
  const r = tapped / detected
  if (Math.abs(r - 1) < 0.05) return { verdict: 'match', text: 'Your taps agree with the detected tempo (within 5%).' }
  if (Math.abs(r - 2) < 0.1) return { verdict: 'double', text: 'You tap about 2× faster than detected, so the analysis probably locked onto half-time. Use the 2.0× chart mode.' }
  if (Math.abs(r - 0.5) < 0.05) return { verdict: 'half', text: 'You tap about half as fast as detected, so the analysis probably locked onto double-time. Use the 0.5× chart mode.' }
  return { verdict: 'other', text: `Your tempo is ${(r * 100).toFixed(0)}% of the detected one, which is not a simple 2× or ½ relationship. Tap a few more bars to be sure.` }
}

/** Accuracy (0-100) of judgements inside each K-Means intensity segment. */
export function sectionAccuracy(js: Judgement[], segments: Segment[], duration: number, binSec = 20) {
  const weight = (j: Judgement) => GRADE_WEIGHT[j.grade]
  const bins: { start: number; end: number; acc: number | null; n: number }[] = []
  for (let s = 0; s < duration; s += binSec) {
    const e = Math.min(duration, s + binSec)
    const inBin = js.filter(j => j.noteTime >= s && j.noteTime < e)
    bins.push({ start: s, end: e, n: inBin.length, acc: inBin.length ? (100 * inBin.reduce((x, j) => x + weight(j), 0)) / inBin.length : null })
  }
  const bySeg = segments.map(seg => {
    const inSeg = js.filter(j => j.noteTime >= seg.start && j.noteTime < seg.end)
    return { ...seg, n: inSeg.length, acc: inSeg.length ? (100 * inSeg.reduce((x, j) => x + weight(j), 0)) / inSeg.length : null }
  })
  return { bins, bySeg }
}

export const intensityAt = (a: Analysis, t: number): string | null => {
  for (const s of a.intensity.segments) if (t >= s.start && t < s.end) return s.label
  return null
}

/** Normalising constants (95th percentile) so band bars use the whole height. */
export function percentile(vals: number[], p: number): number {
  if (!vals.length) return 1
  const s = [...vals].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] || 1
}
