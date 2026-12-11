import type { Grade } from '../types'
import type { Line } from './voice'

/**
 * WHEN a grade word is spoken. The word always appears on screen; the voice is kept for moments so it stays special.
 *
 *   great        spoken on every 8th or 9th GREAT hit (alternating)
 *   perfect      spoken on every 7th or 8th PERFECT hit (alternating)
 *   exceptional  spoken on an EXCEPTIONAL hit only after 9 or 10 hits at PERFECT or better since the last "exceptional"
 *   anomaly      spoken on an ANOMALY hit only after 1, 2 or 3 EXCEPTIONAL-or-better hits since the last "anomaly" (cycles 1, 2, 3)
 *
 * If a higher word is not due yet, the hit falls back to the next lower word's rule, so nothing is spoken twice in a row
 * and every spoken word was earned. Milestone lines (Precision, Unstoppable ...) are handled outside and replace the word.
 * Deterministic (no randomness), so a given run always speaks at the same hits.
 */
const GREAT_NEED = [8, 9], PERFECT_NEED = [7, 8], EXC_NEED = [9, 10], ANOM_NEED = [1, 2, 3]
const rank: Partial<Record<Grade, number>> = { GOOD: 1, GREAT: 2, PERFECT: 3, EXCEPTIONAL: 4, ANOMALY: 5 }

export class Cadence {
  private great = 0; private perfect = 0; private sincePerfectPlus = 0; private sinceExcPlus = 0
  private ig = 0; private ip = 0; private ie = 0; private ia = 0
  reset() { this.great = this.perfect = this.sincePerfectPlus = this.sinceExcPlus = 0; this.ig = this.ip = this.ie = this.ia = 0 }
  /** Call once per hit (not for misses). Returns the grade word to speak, or undefined to stay quiet. */
  next(grade: Grade): Line | undefined {
    const r = rank[grade] ?? 0
    if (r === 0) return undefined
    if (r === 2) this.great++
    if (r === 3) this.perfect++
    if (r >= 3) this.sincePerfectPlus++
    if (r >= 4) this.sinceExcPlus++
    if (r >= 5 && this.sinceExcPlus >= ANOM_NEED[this.ia % ANOM_NEED.length]) { this.ia++; this.sinceExcPlus = 0; return 'anomaly' }
    if (r >= 4 && this.sincePerfectPlus >= EXC_NEED[this.ie % EXC_NEED.length] + 1) { this.ie++; this.sincePerfectPlus = 0; return 'exceptional' }
    if (r >= 3 && this.perfect >= PERFECT_NEED[this.ip % PERFECT_NEED.length]) { this.ip++; this.perfect = 0; return 'perfect' }
    if (r === 2 && this.great >= GREAT_NEED[this.ig % GREAT_NEED.length]) { this.ig++; this.great = 0; return 'great' }
    return undefined
  }
}

/** The line spoken once the song is cleared, or undefined. `total` = notes in the chart. */
export function endLine(c: { MISS: number; ANOMALY: number }, total: number, rankS: boolean): Line | undefined {
  if (total <= 20) return undefined
  if (c.ANOMALY > 5) return 'dominated'                 // more than five Anomalies (checked first: it is the rarer feat)
  if (c.MISS === 0) return 'flawless_victory'           // not a single miss
  if (c.MISS / total >= 0.25) return 'nice_try'         // cleared, but a quarter or more of the notes were missed
  if (rankS) return 'legendary'
  return undefined
}
