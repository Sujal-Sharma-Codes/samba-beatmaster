/**
 * YOUR MATCH TAKEAWAY: one measured observation about the viewer's own match, and at most one suggested practice focus.
 *
 * Built ONLY from what the server sent (`BattleResult` / `ResultRow`) and from `explainResult()`, the same function that draws
 * "WHY THE WINNER WON", so the card can never disagree with the explanation above it:
 *  - no score formula of its own; every point figure is a factor the server's breakdown produced;
 *  - accuracy is only ever described, never presented as something that earned points (the scoring has no accuracy term);
 *  - a number of misses / strays / hits is only quoted when the server recorded it;
 *  - the practice focus is a SUGGESTION and is returned separately (`focus`), so the screen can label it as one, not as a measurement;
 *  - forfeits, incomplete matches, missing optional statistics and zero-note data are handled; when nothing honest can be said, null.
 */
import type { BattleResult, ResultRow } from './battleNet'
import { explainResult } from './battleResults'
import type { Factor } from './battleResults'

export type TakeawayKind = 'win' | 'loss' | 'draw' | 'forfeit' | 'incomplete'
export type Takeaway = {
  kind: TakeawayKind
  icon: 'trophy' | 'target' | 'chart'
  /** the strongest observation, a measured fact */
  lead: string
  /** the numbers behind it, all from the server's record */
  detail?: string
  /** a suggested practice focus (not a measurement); the screen labels it as a suggestion */
  focus?: string
  /** what the observation is about (for tests and styling) */
  basis: Factor['key'] | 'misses' | 'combo' | 'accuracy' | 'score' | 'progress'
}

const n0 = (x: number) => x.toLocaleString('en-US')
const pts = (x: number) => `${n0(Math.abs(x))} point${Math.abs(x) === 1 ? '' : 's'}`
const morePts = (x: number) => `${n0(Math.abs(x))} more point${Math.abs(x) === 1 ? '' : 's'}`
const fewerPts = (x: number) => `${n0(Math.abs(x))} fewer point${Math.abs(x) === 1 ? '' : 's'}`
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const tier = (r: ResultRow, ts: string[]) => ts.reduce((a, t) => a + (r.counts?.[t] ?? 0), 0)
const valid = (r: ResultRow | undefined): r is ResultRow => !!r && num(r.score) && num(r.total) && r.total > 0 && num(r.hits) && num(r.misses) && num(r.max_combo) && num(r.accuracy)

/** the same four parts explainResult uses, in plain words */
const PART = {
  hits: { noun: 'the number of notes hit' },
  quality: { noun: 'judgment quality' },
  combo: { noun: 'combo scoring' },
  strays: { noun: 'stray key presses' },
} as const

/** what the player did better, as measured and quoted from the record (`a` = the player this sentence is about, `b` = the other) */
function wonDetail(key: Factor['key'], points: number, a: ResultRow, b: ResultRow, subject: 'You' | 'Your opponent'): string {
  // a recorded number is quoted as supporting evidence only when it actually points the same way as the points do
  const TOP = ['ANOMALY', 'EXCEPTIONAL', 'PERFECT']
  switch (key) {
    case 'quality': return `${subject} gained ${morePts(points)} through higher-quality hits${tier(a, TOP) > tier(b, TOP) ? ` (Perfect-or-better hits: ${tier(a, TOP)} against ${tier(b, TOP)})` : ''}.`
    case 'combo': return `${subject} earned ${morePts(points)} from the combo bonus ${subject === 'You' ? 'than your opponent' : 'than you'}${a.max_combo > b.max_combo ? ` (best combo ${a.max_combo} against ${b.max_combo})` : ''}.`
    case 'hits': return `${subject} hit ${Math.abs(a.hits - b.hits)} more note${Math.abs(a.hits - b.hits) === 1 ? '' : 's'} (${a.hits} against ${b.hits} of ${a.total}), worth about ${pts(points)}.`
    case 'strays': return `${subject} lost ${fewerPts(points)} to stray key presses (${a.strays ?? 0} stray presses against ${b.strays ?? 0}).`
  }
}

/** suggested practice, per scoring part, for the player who was behind in it (a suggestion, never a claim about why it happened) */
const PRACTICE: Record<Factor['key'], string> = {
  quality: 'work on the consistency of your note timing, so more hits land in the top judgment tiers.',
  combo: 'work on keeping your combo going: one miss or stray press ends it.',
  hits: 'try to attempt every note, including the dense sections, so fewer pass without a hit.',
  strays: 'press a key only when a note reaches the line; each stray press costs points.',
}

export function matchTakeaway(r: BattleResult, me: string): Takeaway | null {
  const mine = r.players?.[me]
  const oppId = Object.keys(r.players ?? {}).find(i => i !== me)
  const opp = oppId ? r.players[oppId] : undefined
  if (!valid(mine) || !valid(opp)) return null                         // missing or zero-note data: say nothing rather than guess

  // ---- ended early: forfeit or an unfinished match. The scores only cover the notes played so far, so nothing is compared as a skill. ----
  const forfeit = r.reason !== 'completed' && r.forfeiter != null
  const unfinished = !mine.finished || !opp.finished
  if (forfeit || unfinished) {
    const played = `You had played ${mine.judged} of ${mine.total} notes when the match ended${num(opp.judged) ? `, your opponent ${opp.judged}` : ''}.`
    return {
      kind: forfeit ? 'forfeit' : 'incomplete', icon: 'chart', basis: 'progress',
      lead: forfeit ? 'The match ended early, so this result only covers the notes played so far.' : 'This match was not played to the end, so the comparison is partial.',
      detail: mine.max_combo > 0 ? `${played} Your best combo up to then was ${mine.max_combo}.` : played,
    }
  }

  const outcome = r.draw || !r.winner ? 'draw' : r.winner === me ? 'win' : 'loss'
  const ex = explainResult(r, id => id)

  // ---- a draw: same score, so describe how the two players differed, using only recorded numbers ----
  if (outcome === 'draw') {
    const bits: string[] = []
    const acc = Math.round(mine.accuracy * 10) - Math.round(opp.accuracy * 10)
    if (acc !== 0) bits.push(`your accuracy was ${acc > 0 ? 'higher' : 'lower'} (${mine.accuracy.toFixed(1)}% against ${opp.accuracy.toFixed(1)}%)`)
    if (mine.max_combo !== opp.max_combo) bits.push(`${mine.max_combo > opp.max_combo ? 'you' : 'your opponent'} kept the stronger best combo (${mine.max_combo} against ${opp.max_combo})`)
    if (mine.misses !== opp.misses) bits.push(`${mine.misses < opp.misses ? 'you' : 'your opponent'} recorded fewer misses (${mine.misses} against ${opp.misses})`)
    const detail = bits.length ? `${bits[0][0].toUpperCase()}${bits[0].slice(1)}${bits.length > 1 ? `, while ${bits.slice(1).join(' and ')}` : ''}.` : 'Accuracy, best combo and misses were identical as well.'
    return { kind: 'draw', icon: 'target', basis: 'score', lead: 'Both players finished with the same final score.', detail }
  }

  // ---- win or loss: the server's own score breakdown, from the viewer's side ----
  const youWon = outcome === 'win'
  const mineFirst = (f: Factor) => (youWon ? f.points : -f.points)            // positive: this part worked for the viewer
  const forMe = ex.factors.filter(f => mineFirst(f) > 0).sort((a, b) => mineFirst(b) - mineFirst(a))
  const againstMe = ex.factors.filter(f => mineFirst(f) < 0).sort((a, b) => mineFirst(a) - mineFirst(b))

  if (ex.factors.length === 0) {
    // the server sent no breakdown: fall back to the plain recorded statistics, never to points
    const better = (a: number, b: number, lowIsBetter = false) => (lowIsBetter ? a < b : a > b)
    const checks: { key: 'misses' | 'combo' | 'accuracy'; mineBetter: boolean; oppBetter: boolean; text: string }[] = [
      { key: 'misses', mineBetter: better(mine.misses, opp.misses, true), oppBetter: better(opp.misses, mine.misses, true), text: `${mine.misses} misses against ${opp.misses}` },
      { key: 'combo', mineBetter: better(mine.max_combo, opp.max_combo), oppBetter: better(opp.max_combo, mine.max_combo), text: `best combo ${mine.max_combo} against ${opp.max_combo}` },
      { key: 'accuracy', mineBetter: Math.round(mine.accuracy * 10) > Math.round(opp.accuracy * 10), oppBetter: Math.round(opp.accuracy * 10) > Math.round(mine.accuracy * 10), text: `accuracy ${mine.accuracy.toFixed(1)}% against ${opp.accuracy.toFixed(1)}%` },
    ]
    const pick = checks.find(c => (youWon ? c.mineBetter : c.oppBetter))
    if (!pick) return { kind: outcome, icon: youWon ? 'trophy' : 'target', basis: 'score', lead: `The final score was ${n0(mine.score)} to ${n0(opp.score)}.`, detail: 'The server did not send a score breakdown for this match.' }
    const lead = youWon
      ? { misses: 'You recorded fewer missed notes.', combo: 'You held the longer combo.', accuracy: 'Your accuracy was higher.' }[pick.key]
      : { misses: 'Your opponent recorded fewer missed notes.', combo: 'Your opponent held the longer combo.', accuracy: 'Your opponent’s accuracy was higher.' }[pick.key]
    return { kind: outcome, icon: youWon ? 'trophy' : 'target', basis: pick.key, lead, detail: `${pick.text[0].toUpperCase()}${pick.text.slice(1)}. The server did not send a score breakdown for this match.` }
  }

  if (youWon) {
    const top = forMe[0]
    if (!top) return { kind: 'win', icon: 'trophy', basis: 'score', lead: `You won ${n0(mine.score)} to ${n0(opp.score)}.` }
    const behind = againstMe[0]
    return {
      kind: 'win', icon: 'trophy', basis: top.key,
      lead: `Your biggest advantage was ${top.key === 'combo' ? 'combo scoring' : PART[top.key].noun}.`,
      // measured: the one part where the opponent was ahead; suggested: what to practise for it (kept in its own field)
      detail: `${wonDetail(top.key, mineFirst(top), mine, opp, 'You')}${behind ? ` Your opponent was ahead on ${PART[behind.key].noun} by ${pts(mineFirst(behind))}.` : ''}`,
      focus: behind ? PRACTICE[behind.key][0].toUpperCase() + PRACTICE[behind.key].slice(1) : undefined,
    }
  }
  const big = againstMe[0]                                                  // the part that cost the viewer most
  if (!big) return { kind: 'loss', icon: 'target', basis: 'score', lead: `You lost ${n0(mine.score)} to ${n0(opp.score)}.` }
  return {
    kind: 'loss', icon: 'target', basis: big.key,
    lead: `Your biggest scoring gap was ${PART[big.key].noun}.`,
    detail: wonDetail(big.key, -mineFirst(big), opp, mine, 'Your opponent'),
    focus: PRACTICE[big.key][0].toUpperCase() + PRACTICE[big.key].slice(1),
  }
}
