/**
 * Online Battle results: what the results screen says about WHY someone won. Pure functions over the server's result; nothing here
 * invents a number or recomputes the score. The server builds the score from three parts, and sends them:
 *
 *     score = base_points  (what each judgment is worth: POINTS[grade])
 *           + combo_bonus  (min(30, combo / 2) for every hit)
 *           - stray_penalty (5 points for each key press that hit no note, never taking the score below 0)
 *
 * so the points gap between the two players is exactly the gap in those three parts, and that is the explanation: a quantity that
 * really decided the result, with its real size. Accuracy, best combo and misses are shown as a plain performance comparison:
 * they are not added to the score (they act through it: a miss earns nothing and ends the combo), and the text says so.
 */
import type { BattleResult, ResultRow } from './battleNet'

export const TIERS = ['ANOMALY', 'EXCEPTIONAL', 'PERFECT', 'GREAT', 'GOOD', 'MISS'] as const
export type Tier = typeof TIERS[number]
export const TIER_LABEL: Record<Tier, string> = { ANOMALY: 'Anomaly', EXCEPTIONAL: 'Exceptional', PERFECT: 'Perfect', GREAT: 'Great', GOOD: 'Good', MISS: 'Miss' }

export type Factor = {
  key: 'hits' | 'quality' | 'combo' | 'strays'
  title: string
  noun: string                            // the same part as a short noun phrase, for sentences
  /** signed points in the WINNER's favour that this part contributed to the gap (negative: it worked for the other player) */
  points: number
  text: string
}
export type Comparison = { label: string; winner: string; loser: string; note?: string }
export type Explanation = {
  kind: 'completed' | 'draw' | 'forfeit'
  winnerId: string | null
  loserId: string | null
  margin: number                          // winner score - loser score (0 for a draw); can be negative on a forfeit the leader lost
  factors: Factor[]                       // scoring parts, largest effect first
  compared: Comparison[]                  // descriptive comparison (not scoring inputs)
  summary: string
  breakdownExact: boolean                 // true when the factor points add up to the score gap exactly
}

const n0 = (x: number) => x.toLocaleString('en-US')
const pts = (x: number) => `${n0(Math.abs(x))} point${Math.abs(x) === 1 ? '' : 's'}`
const tierHits = (r: ResultRow, tiers: Tier[]) => tiers.reduce((a, t) => a + (r.counts[t] ?? 0), 0)
const has = (r: ResultRow) => typeof r.base_points === 'number' && typeof r.combo_bonus === 'number' && typeof r.stray_penalty === 'number'

/** The components of a score gap from `a`'s side (a - b). Returns null if the server did not send the breakdown. */
export function scoreParts(a: ResultRow, b: ResultRow): { hits: number; quality: number; combo: number; strays: number } | null {
  if (!has(a) || !has(b)) return null
  const dBase = (a.base_points as number) - (b.base_points as number)
  // the base-points gap, split into "more notes hit" and "better judgments on them" (the two parts add up to the gap exactly)
  const avgB = b.hits > 0 ? (b.base_points as number) / b.hits : a.hits > 0 ? (a.base_points as number) / a.hits : 0
  const hits = Math.round((a.hits - b.hits) * avgB)
  return { hits, quality: dBase - hits, combo: (a.combo_bonus as number) - (b.combo_bonus as number), strays: (b.stray_penalty as number) - (a.stray_penalty as number) }
}

export function explainResult(r: BattleResult, name: (id: string) => string): Explanation {
  const ids = Object.keys(r.players)
  const [x, y] = ids
  const forfeit = r.reason !== 'completed' && r.forfeiter != null
  if (r.draw || !r.winner) {
    const px = r.players[x], py = r.players[y]
    const parts = scoreParts(px, py)
    let summary = `Both players finished on exactly ${n0(px.score)} points. There is no tie-break, so the match is a draw.`
    const compared: Comparison[] = []
    if (parts && (parts.hits || parts.quality || parts.combo || parts.strays)) {
      const bits: string[] = []
      if (parts.hits + parts.quality) bits.push(`${name(parts.hits + parts.quality > 0 ? x : y)} earned ${pts(parts.hits + parts.quality)} more from judgments`)
      if (parts.combo) bits.push(`${name(parts.combo > 0 ? x : y)} earned ${pts(parts.combo)} more combo bonus`)
      if (parts.strays) bits.push(`${name(parts.strays > 0 ? x : y)} lost ${pts(parts.strays)} fewer to stray presses`)
      summary += ` They got there differently: ${bits.join(', ')}.`
    } else if (parts) summary += ' Their judgments, combo bonus and stray presses were identical, so they cancelled out exactly.'
    compared.push({ label: 'Accuracy', winner: `${px.accuracy.toFixed(1)}%`, loser: `${py.accuracy.toFixed(1)}%` })
    return { kind: 'draw', winnerId: null, loserId: null, margin: 0, factors: [], compared, summary, breakdownExact: true }
  }
  const w = r.winner, l = ids.find(i => i !== w)!
  const W = r.players[w], L = r.players[l]
  const margin = W.score - L.score
  const parts = scoreParts(W, L)
  const factors: Factor[] = []
  if (parts) {
    const hitsGap = W.hits - L.hits
    factors.push({ key: 'hits', noun: 'the number of notes hit', title: hitsGap >= 0 ? 'More notes hit' : 'Fewer notes hit', points: parts.hits,
      text: `${name(w)} hit ${W.hits} of ${W.total} notes, ${name(l)} hit ${L.hits} of ${L.total}. ${hitsGap === 0 ? 'The same number of hits, so this part is even.' : `${Math.abs(hitsGap)} ${hitsGap > 0 ? 'more' : 'fewer'} hit${Math.abs(hitsGap) === 1 ? '' : 's'} at ${name(l)}'s average of ${Math.round(L.hits ? (L.base_points as number) / L.hits : 0)} points each is worth ${pts(parts.hits)}.`}` })
    const topW = tierHits(W, ['ANOMALY', 'EXCEPTIONAL', 'PERFECT']), topL = tierHits(L, ['ANOMALY', 'EXCEPTIONAL', 'PERFECT'])
    factors.push({ key: 'quality', noun: 'hit quality', title: parts.quality >= 0 ? 'Higher-quality hits' : 'Lower-quality hits', points: parts.quality,
      text: `Judgments were worth ${n0(W.base_points as number)} points for ${name(w)} and ${n0(L.base_points as number)} for ${name(l)}. Perfect-or-better hits: ${topW} against ${topL}. The remaining ${pts(parts.quality)} of the judgment gap comes from how precisely the hits landed.` })
    factors.push({ key: 'combo', noun: 'combo bonus', title: parts.combo >= 0 ? 'Stronger combos' : 'Weaker combos', points: parts.combo,
      text: `Combo bonus (up to +30 per hit): ${n0(W.combo_bonus as number)} for ${name(w)} (best combo ${W.max_combo}) against ${n0(L.combo_bonus as number)} for ${name(l)} (best combo ${L.max_combo}).` })
    factors.push({ key: 'strays', noun: 'stray key presses', title: parts.strays >= 0 ? 'Fewer stray presses' : 'More stray presses', points: parts.strays,
      text: (W.strays ?? 0) === 0 && (L.strays ?? 0) === 0 ? 'Neither player pressed a key with no note to hit.' :
        `Key presses with no note cost 5 points each: ${name(w)} lost ${pts(W.stray_penalty as number)} (${W.strays ?? 0} press${W.strays === 1 ? '' : 'es'}), ${name(l)} lost ${pts(L.stray_penalty as number)} (${L.strays ?? 0} press${L.strays === 1 ? '' : 'es'}).` })
    factors.sort((a, b) => Math.abs(b.points) - Math.abs(a.points))
  }
  const exact = !parts || factors.reduce((a, f) => a + f.points, 0) === margin
  const compared: Comparison[] = [
    { label: 'Accuracy', winner: `${W.accuracy.toFixed(1)}%`, loser: `${L.accuracy.toFixed(1)}%`, note: 'Weighted by judgment tier over all notes. It is not added to the score.' },
    { label: 'Best combo', winner: String(W.max_combo), loser: String(L.max_combo) },
    { label: 'Misses', winner: String(W.misses), loser: String(L.misses) },
  ]
  if (forfeit) {
    const fid = r.forfeiter as string
    const why = r.reason === 'left' ? 'left the match' : 'lost their connection and did not return within 15 seconds'
    const leader = margin < 0 ? ` ${name(l)} was actually ahead on points (${n0(L.score)} to ${n0(W.score)}), but a forfeit decides the match whatever the score was.` : ''
    return { kind: 'forfeit', winnerId: w, loserId: l, margin, factors, compared, breakdownExact: exact,
      summary: `${name(fid)} ${why}, so ${name(w)} wins by forfeit.${leader} The numbers below are the scores at that moment, ${W.judged} and ${L.judged} of ${W.total} notes judged.` }
  }
  const lead = factors.filter(f => f.points > 0)
  const top = lead[0]
  const behind = factors.filter(f => f.points < 0)
  const summary = `${name(w)} won by ${pts(margin)} (${n0(W.score)} to ${n0(L.score)}).` +
    (top ? ` The biggest part of the gap was ${top.noun}, worth ${pts(top.points)}${lead[1] ? `, then ${lead[1].noun} (${pts(lead[1].points)})` : ''}.` : '') +
    (behind.length ? ` ${name(l)} was ahead on ${behind.map(f => f.noun).join(' and ')}, but not by enough.` : '')
  return { kind: 'completed', winnerId: w, loserId: l, margin, factors, compared, summary, breakdownExact: exact }
}

/** Both devices must read the same outcome: derived only from the server's result and the viewer's id. */
export function outcomeFor(r: BattleResult, me: string): 'win' | 'loss' | 'draw' { return r.draw || !r.winner ? 'draw' : r.winner === me ? 'win' : 'loss' }

/** Points for the score-over-time chart: [seconds, score] per player, as the server recorded them. null when the server sent none. */
export function scoreSeries(row: ResultRow): [number, number][] | null {
  const h = row.history
  return Array.isArray(h) && h.length >= 2 ? h.map(p => [p[0], p[1]] as [number, number]) : null
}
