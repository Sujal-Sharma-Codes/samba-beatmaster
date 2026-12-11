import type { Difficulty, Grade, Note } from '../types'
import { GOOD_MS, WINDOWS_MS, mulberry32 } from './game'

/**
 * Automated demo player ("Auto-play demo") performance model.
 *
 * SCOPE: this file only decides what the scripted bot does. It never touches how a genuine player's keypress is
 * graded (gradeFor / WINDOWS_MS / POINTS / GRADE_WEIGHT stay exactly as they are), and the online server never sees it.
 *
 * Why a generator instead of one random draw per note: with an independent Gaussian offset per note, about a third of
 * the hits land inside the 15 ms Exceptional window and about a tenth inside the 4 ms Anomaly window, so a demo
 * showed 6 Anomaly and 26 Exceptional within the first 30 seconds. Those grades are meant to be rare, so the demo now
 * gets a small, fixed BUDGET of special hits that is spread across the whole song, and every other hit is generated
 * so that it can NOT fall in either window.
 */

/** Target number of Exceptional + Anomaly hits for a chart of 651 notes (the reference song). Charts scale from it. */
export const SPECIAL_PER_651 = 8.5
export const SPECIAL_MAX = 9
export const REFERENCE_NOTES = 651

/** Share of ordinary notes the bot does not hit (the previous model also missed 3%). */
export const BOT_MISS_RATE = 0.03
/** Mix of ordinary hits: Perfect / Great / Good. Good is the leftover share. */
export const BOT_MIX = { perfect: 0.64, great: 0.27 }

/** Ordinary offsets stay at least this far outside the Exceptional window, and this far inside each outer window. */
const SAFE = 1.5
const SPECIAL_LEAD = 0.06       // no special hit in the first 6% of the notes (never right at the start)
const SPECIAL_TAIL = 0.03       // ... nor in the last 3%

export type BotSpecial = 'ANOMALY' | 'EXCEPTIONAL' | null
export type BotHit = {
  /** Signed offset in ms (negative = early) or null when the bot does not play the note (a miss). */
  offsetMs: number | null
  /** The special grade this note was budgeted for, or null for an ordinary note. */
  special: BotSpecial
}

/** Mix a user-visible seed with the chart so the same seed on a different chart gives a different (but fixed) result. */
export function botSeed(seed: number | null, notes: readonly Note[]): number {
  const n = notes.length
  const last = n ? Math.round(notes[n - 1].time * 1000) : 0
  let h = ((seed ?? 7919) | 0) ^ Math.imul(n + 1, 0x9e3779b1) ^ Math.imul(last + 1, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return (h ^ (h >>> 15)) >>> 0
}

/** How many special hits (and how many of them Anomaly) a chart of `total` notes gets. */
export function specialBudget(total: number, rng: () => number): { special: number; anomaly: number } {
  if (total < 20) return { special: 0, anomaly: 0 }               // a tiny chart has no room for a "rare" grade
  const exact = Math.min(SPECIAL_MAX, (total * SPECIAL_PER_651) / REFERENCE_NOTES)
  const base = Math.floor(exact)
  const special = Math.min(SPECIAL_MAX, base + (rng() < exact - base ? 1 : 0))   // 651 notes -> 8 or 9, depending on the seed
  const anomaly = special >= 6 ? 1 + (rng() < 0.5 ? 1 : 0) : special >= 2 ? 1 : 0   // 1 or 2 Anomaly where the budget allows; a lone special is Exceptional
  return { special, anomaly }
}

/**
 * Pick `count` note indices spread over the song: the usable range is cut into `count` equal parts and one note is chosen
 * inside the middle 60% of each part (seeded). Two special notes are therefore always far apart.
 */
export function pickSpecialIndices(total: number, count: number, rng: () => number): number[] {
  if (count <= 0 || total <= 0) return []
  const lo = Math.max(2, Math.floor(total * SPECIAL_LEAD))
  const hi = Math.max(lo, total - 1 - Math.floor(total * SPECIAL_TAIL))
  const span = hi - lo + 1
  const out: number[] = []
  for (let k = 0; k < count; k++) {
    const a = lo + (span * k) / count, w = span / count
    const idx = Math.floor(a + w * (0.2 + 0.6 * rng()))
    out.push(Math.min(hi, Math.max(lo, idx)))
  }
  return out
}

const between = (rng: () => number, a: number, b: number) => a + (b - a) * rng()

/**
 * Build the full bot performance for a chart. Deterministic: the same `seed`, chart and difficulty always give the same result.
 *
 *  - the special budget is placed first (positions spread over the song, 1 or 2 of them Anomaly, the rest Exceptional);
 *  - every other note becomes a miss (about 3%) or a Perfect / Great / Good hit whose offset is at least 16.5 ms away from
 *    the note, so it can never be graded Exceptional or Anomaly by chance.
 */
export function buildBotPerformance(notes: readonly Note[], seed: number | null, difficulty: Difficulty = 'normal'): BotHit[] {
  const n = notes.length
  if (n === 0) return []
  const rng = mulberry32(botSeed(seed, notes))
  const { special, anomaly } = specialBudget(n, rng)
  const idx = pickSpecialIndices(n, special, rng)

  // which of the (time-ordered) special slots are Anomaly: never the first, and two of them are kept well apart
  const anomSlots = new Set<number>()
  if (anomaly === 1) anomSlots.add(1 + Math.floor(rng() * (special - 1)))
  else if (anomaly === 2) {
    const mid = Math.ceil(special / 2)
    anomSlots.add(1 + Math.floor(rng() * (mid - 1)))                       // first half, but not slot 0
    anomSlots.add(mid + 1 + Math.floor(rng() * (special - mid - 1)))       // second half, never next to the mid point
  }
  const specialAt = new Map<number, BotSpecial>()
  idx.forEach((i, slot) => specialAt.set(i, anomSlots.has(slot) ? 'ANOMALY' : 'EXCEPTIONAL'))

  // a little personal lean (some players are slightly early, others slightly late), fixed for the whole run
  const pEarly = between(rng, 0.4, 0.6)
  const sign = () => (rng() < pEarly ? -1 : 1)
  const good = GOOD_MS[difficulty]

  const out: BotHit[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const sp = specialAt.get(i) ?? null
    if (sp === 'ANOMALY') { out[i] = { offsetMs: sign() * between(rng, 0.3, WINDOWS_MS.anomaly - 0.6), special: sp }; continue }
    if (sp === 'EXCEPTIONAL') { out[i] = { offsetMs: sign() * between(rng, WINDOWS_MS.anomaly + 1.5, WINDOWS_MS.exceptional - 1.5), special: sp }; continue }
    if (rng() < BOT_MISS_RATE) { out[i] = { offsetMs: null, special: null }; continue }
    const r = rng()
    let mag: number
    if (r < BOT_MIX.perfect) mag = between(rng, WINDOWS_MS.exceptional + SAFE, WINDOWS_MS.perfect - SAFE)
    else if (r < BOT_MIX.perfect + BOT_MIX.great) mag = between(rng, WINDOWS_MS.perfect + SAFE, WINDOWS_MS.great - SAFE)
    else mag = between(rng, WINDOWS_MS.great + SAFE, good - SAFE)
    out[i] = { offsetMs: sign() * mag, special: null }
  }
  return out
}

/** The offsets only, in the shape the game loop already uses (`null` = the bot does not play that note). */
export const botOffsets = (notes: readonly Note[], seed: number | null, difficulty: Difficulty = 'normal'): (number | null)[] =>
  buildBotPerformance(notes, seed, difficulty).map(h => h.offsetMs)

/** Convenience for tests: the grade the existing judge gives each generated hit. */
export function botGrades(perf: readonly BotHit[], gradeFor: (absMs: number, d: Difficulty) => Grade, d: Difficulty): Grade[] {
  return perf.map(h => (h.offsetMs == null ? 'MISS' : gradeFor(Math.abs(h.offsetMs), d)))
}
