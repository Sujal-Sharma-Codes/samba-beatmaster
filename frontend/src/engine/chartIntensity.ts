import type { Analysis, Difficulty, TimelineRow } from '../types'
import { percentile } from './analysis'

/**
 * V7.1 intensity curve for the chart generator (planchart-2). Ported line for line to backend/multiplayer/chart.py: the server
 * rebuilds every chart, so both sides must agree to the last bit. That is why only + - * / sqrt, sorting and comparisons are used
 * (no Math.exp/log/pow, whose last digit may differ between JavaScript and Python).
 *
 * Two layers, because they answer different questions:
 *  - MACRO (sustained): RMS plus band-weighted spectral loudness relative to the song's own median, smoothed over ~1.3 s, then
 *    followed with a fast attack and a slow release (a real drop is still followed quickly). It sets the broad density envelope.
 *    A held vocal climax has no sharp onsets and still raises it. It never looks at the position in the song.
 *  - MICRO (transients): onset peaks far above their local 4 s average add a small boost that decays within ~2 s, so a drum fill
 *    or instrumental hit lifts the density for a moment and leaves nothing behind.
 */
export const CTRL_DT = 0.1
export const BAND_KEYS = ['low_energy', 'low_mid_energy', 'high_mid_energy', 'high_energy'] as const
export const BAND_W = [0.15, 0.35, 0.35, 0.15]
export const RMS_W = 0.6, BAND_CAP = 4.0, SMOOTH_WIN = 6
export const TAU_ATTACK = 0.4, TAU_RELEASE = 2.0, TAU_DROP = 0.6, DROP_FULL = 0.6
export const SPREAD_FLOOR = 0.5, MACRO_GAIN = 0.6
export const BURST_WIN = 20, BURST_START = 1.8, BURST_SPAN = 1.5, BURST_GAIN = 0.16, TAU_BURST = 1.2
export const TIER_UP = [0.28, 0.64, 0.82]
export const TIER_DOWN_MARGIN = 0.06
export const HOLD_UP = 2, HOLD_DOWN = 4, HOLD_DROP = 1
export const SUDDEN = 0.25
export const SUBDIV_MIN_GAP: Record<Difficulty, number> = { easy: 0.26, normal: 0.2, hard: 0.17 }
export const TIER_NAMES = ['Sparse', 'Steady', 'Dense', 'Intense']

export type IntensityCurve = { t0: number; dt: number; macro: number[]; i: number[] }

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const band = (r: TimelineRow, q: number) => (r[BAND_KEYS[q]] as number | undefined) ?? 0

export function intensityCurve(a: Analysis): IntensityCurve | null {
  const tl = a.timeline
  const n = tl.length
  if (n < 20) return null
  const t0 = tl[0].timestamp
  const hop = (tl[n - 1].timestamp - t0) / (n - 1)
  if (!(hop > 0)) return null
  const m = Math.max(1, Math.floor(CTRL_DT / hop + 0.5))
  const dt = m * hop
  const kN = Math.ceil(n / m)
  const refE = percentile(tl.map(r => r.energy), 50)
  const refB = BAND_KEYS.map((_, q) => percentile(tl.map(r => band(r, q)), 50))
  let loud: number[] = []
  const onm: number[] = []
  for (let k = 0; k < kN; k++) {
    const lo = k * m, hi = Math.min(n, (k + 1) * m)
    let e = 0, om = 0
    const b = [0, 0, 0, 0]
    for (let j = lo; j < hi; j++) {
      const r = tl[j]
      e += r.energy
      for (let q = 0; q < 4; q++) b[q] += band(r, q)
      if (r.onset_strength > om) om = r.onset_strength
    }
    const c = hi - lo
    let bl = 0
    for (let q = 0; q < 4; q++) {
      const rb = (b[q] / c) / refB[q]
      bl += BAND_W[q] * Math.sqrt(Math.min(BAND_CAP, Math.max(0, rb)))
    }
    loud.push(RMS_W * Math.sqrt(Math.max(0, (e / c) / refE)) + (1 - RMS_W) * bl)
    onm.push(om)
  }
  const pl = [0]
  for (const v of loud) pl.push(pl[pl.length - 1] + v)
  loud = loud.map((_, k) => (pl[Math.min(kN, k + SMOOTH_WIN + 1)] - pl[Math.max(0, k - SMOOTH_WIN)]) / (Math.min(kN, k + SMOOTH_WIN + 1) - Math.max(0, k - SMOOTH_WIN)))
  const aUp = dt / (TAU_ATTACK + dt), aSlow = dt / (TAU_RELEASE + dt), aFast = dt / (TAU_DROP + dt)
  const y = [loud[0]]
  for (let k = 1; k < kN; k++) {
    const prev = y[k - 1], x = loud[k]
    let al: number
    if (x > prev) al = aUp
    else { const f = (prev - x) / DROP_FULL; al = aSlow + (aFast - aSlow) * (f > 1 ? 1 : f) }
    y.push(prev + al * (x - prev))
  }
  const srt = [...y].sort((p, q) => p - q)
  const pick = (p: number) => srt[Math.min(srt.length - 1, Math.floor(p * srt.length))]
  const med = pick(0.5), spread = pick(0.9) - pick(0.1)
  const eff = spread > SPREAD_FLOOR ? spread : SPREAD_FLOOR
  const macro = y.map(v => clamp01(0.5 + MACRO_GAIN * (v - med) / eff))

  const pre = [0]
  for (const v of onm) pre.push(pre[pre.length - 1] + v)
  const decay = 1 / (1 + dt / TAU_BURST)
  let bo = 0
  const out: number[] = []
  for (let k = 0; k < kN; k++) {
    const lo = Math.max(0, k - BURST_WIN), hi = Math.min(kN, k + BURST_WIN + 1)
    const base = (pre[hi] - pre[lo]) / (hi - lo)
    const burst = clamp01((onm[k] / (base + 1e-9) - BURST_START) / BURST_SPAN)
    bo = burst > bo * decay ? burst : bo * decay
    out.push(clamp01(macro[k] + BURST_GAIN * bo))
  }
  return { t0, dt, macro, i: out }
}

export function curveAt(c: IntensityCurve, t: number): number {
  const pos = (t - c.t0) / c.dt - 0.5
  const arr = c.i
  if (pos <= 0) return arr[0]
  const k0 = Math.floor(pos)
  if (k0 >= arr.length - 1) return arr[arr.length - 1]
  const f = pos - k0
  return arr[k0] * (1 - f) + arr[k0 + 1] * f
}

/**
 * The density tier (0 Sparse, 1 Steady, 2 Dense, 3 Intense) at each chart beat: a fast rise, a slower fall, hysteresis and a hold,
 * so the density follows the music without flickering. `shift` is the difficulty (Easy -1, Hard +1).
 */
export function tiersFromCurve(curve: IntensityCurve | null, beats: number[], shift: number): number[] {
  if (!curve) return beats.map(() => Math.min(3, Math.max(0, 1 + shift)))
  const tiers: number[] = []
  let cur = -1, since = 99
  for (const t of beats) {
    const v = curveAt(curve, t)
    const before = curveAt(curve, t - 1.0)
    const raw = TIER_UP.reduce((s, u) => s + (v >= u ? 1 : 0), 0)
    if (cur < 0) cur = raw
    else if (raw > cur) {
      if (since >= HOLD_UP) { cur = v - before >= SUDDEN ? raw : cur + 1; since = 0 }
    } else {
      const keep = TIER_UP.reduce((s, u) => s + (v >= u - TIER_DOWN_MARGIN ? 1 : 0), 0)
      if (keep < cur && since >= (before - v >= SUDDEN ? HOLD_DROP : HOLD_DOWN)) { cur -= 1; since = 0 }
    }
    since++
    tiers.push(Math.min(3, Math.max(0, cur + shift)))
  }
  return tiers
}
