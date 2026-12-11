/**
 * Checks the Auto-play demo performance model (engine/botPerformance.ts) and that GENUINE scoring is untouched.
 * Run: npm run check:bot
 */
import fs from 'fs'
import path from 'path'
import { GOOD_MS, GRADE_WEIGHT, POINTS, WINDOWS_MS, gradeFor, planChart, weightedAccuracy } from '../src/engine/game'
import { BOT_MISS_RATE, SPECIAL_MAX, botGrades, botOffsets, botSeed, buildBotPerformance, specialBudget } from '../src/engine/botPerformance'
import { mulberry32 } from '../src/engine/game'
import type { Analysis, Difficulty, Grade, Judgement, Note } from '../src/types'

let ok = 0, bad = 0
const check = (n: string, c: boolean, d = '') => { c ? ok++ : bad++; console.log(`${c ? '  ok  ' : ' FAIL '} ${n}${d ? '  — ' + d : ''}`) }

/** A chart of `n` notes: steady beats with a few pauses, starting at 1.5 s (like the real chart builder). */
function chart(n: number, period = 0.31): Note[] {
  const out: Note[] = []
  let t = 1.5
  for (let i = 0; i < n; i++) { out.push({ id: i, time: t, lane: i % 4, kind: 'beat', tier: 1 }); t += period * (i % 37 === 36 ? 3 : 1) }
  return out
}
const SEEDS = Array.from({ length: 40 }, (_, i) => 1000 + i * 137)
const count = (gs: Grade[], g: Grade) => gs.filter(x => x === g).length
const gradesOf = (notes: Note[], seed: number | null, d: Difficulty = 'hard') => botGrades(buildBotPerformance(notes, seed, d), gradeFor, d)
const specialIdx = (gs: Grade[]) => gs.map((g, i) => (g === 'ANOMALY' || g === 'EXCEPTIONAL' ? i : -1)).filter(i => i >= 0)

// ---------------------------------------------------------------- 651 notes (Blinding Lights, Hard)
const N651 = chart(651)
const totals: number[] = [], anoms: number[] = []
let allTop = true, allExtra = true, allSpread = true, allApart = true, allLead = true, allEarly30 = true, allMiss = true, allMix = true, allSigns = true, allVaried = true, allAnom = true
let hits = 0, miss = 0, perf = 0, great = 0, good = 0
for (const seed of SEEDS) {
  const perfm = buildBotPerformance(N651, seed, 'hard')
  const gs = botGrades(perfm, gradeFor, 'hard')
  const sp = specialIdx(gs)
  const flagged = perfm.map((h, i) => (h.special ? i : -1)).filter(i => i >= 0)
  totals.push(sp.length); anoms.push(count(gs, 'ANOMALY'))
  allTop = allTop && sp.length >= 8 && sp.length <= 9
  allExtra = allExtra && JSON.stringify(sp) === JSON.stringify(flagged) &&                        // every top grade is a budgeted one ...
    perfm.every((h, i) => !h.special || gs[i] === h.special)                                     // ... and gets exactly the grade it was budgeted for
  allAnom = allAnom && count(gs, 'ANOMALY') >= 1 && count(gs, 'ANOMALY') <= 2
  const thirds = [0, 0, 0]; sp.forEach(i => thirds[Math.min(2, Math.floor((3 * i) / 651))]++)
  allSpread = allSpread && thirds.every(x => x >= 2)
  allApart = allApart && sp.every((v, k) => k === 0 || v - sp[k - 1] >= 20)
  allLead = allLead && sp[0] >= Math.floor(651 * 0.05)
  allEarly30 = allEarly30 && sp.filter(i => N651[i].time <= 30).length <= 2
  const h = gs.filter(g => g !== 'MISS').length, m = 651 - h
  hits += h; miss += m; perf += count(gs, 'PERFECT'); great += count(gs, 'GREAT'); good += count(gs, 'GOOD')
  allMiss = allMiss && m / 651 <= 0.07 && m >= 3
  allMix = allMix && count(gs, 'PERFECT') > 0 && count(gs, 'GREAT') > 0 && count(gs, 'GOOD') > 0
  const ord = perfm.filter(x => !x.special && x.offsetMs != null).map(x => x.offsetMs as number)
  allSigns = allSigns && ord.some(x => x < 0) && ord.some(x => x > 0)
  allVaried = allVaried && new Set(ord.map(x => x.toFixed(2))).size >= ord.length * 0.95
}
check('651 notes, 40 seeds: combined Exceptional + Anomaly is always 8 or 9', allTop, [...new Set(totals)].sort().join('/'))
check('651 notes: both 8 and 9 occur across seeds (the budget varies a little with the seed)', totals.includes(8) && totals.includes(9))
check('651 notes: every top grade comes from the budget, with exactly the grade it was budgeted for (no accidental ones)', allExtra)
check('651 notes: 1 or 2 Anomaly on every seed, the rest Exceptional', allAnom, `Anomaly counts ${[...new Set(anoms)].join('/')}`)
check('651 notes: both Anomaly counts (1 and 2) occur across seeds', anoms.includes(1) && anoms.includes(2))
check('651 notes: every third of the song holds at least 2 special hits', allSpread)
check('651 notes: special hits are at least 20 notes apart (no clusters)', allApart)
check('651 notes: the first special hit is never in the opening 5% of the chart', allLead)
check('651 notes: at most 2 special hits in the first 30 seconds (the recording had 32)', allEarly30)
check('651 notes: miss count stays reasonable on every seed (3..7%)', allMiss, `average ${(100 * miss / (651 * SEEDS.length)).toFixed(1)}%`)
check('651 notes: the configured miss rate is the previous 3%', BOT_MISS_RATE === 0.03)
check('ordinary hits: Perfect, Great and Good all occur on every seed', allMix)
const hs = perf + great + good
check('ordinary mix is believable: mostly Perfect, a good share of Great, some Good', perf / hs > 0.55 && perf / hs < 0.75 && great / hs > 0.18 && great / hs < 0.34 && good / hs > 0.04 && good / hs < 0.16,
  `P ${(100 * perf / hs).toFixed(0)}% G ${(100 * great / hs).toFixed(0)}% Good ${(100 * good / hs).toFixed(0)}%`)
check('ordinary hits are both early and late on every seed', allSigns)
check('ordinary offsets all differ (no machine-identical timing)', allVaried)

// ---------------------------------------------------------------- determinism
const a1 = JSON.stringify(buildBotPerformance(N651, 4821, 'hard')), a2 = JSON.stringify(buildBotPerformance(chart(651), 4821, 'hard'))
check('same seed and chart -> identical performance', a1 === a2)
check('another seed -> a different performance', a1 !== JSON.stringify(buildBotPerformance(N651, 4822, 'hard')))
check('the special positions move with the seed', new Set(SEEDS.map(s => specialIdx(gradesOf(N651, s)).join(','))).size >= 30)
check('seed null (fixed pattern) is deterministic too', JSON.stringify(buildBotPerformance(N651, null)) === JSON.stringify(buildBotPerformance(N651, null)))
check('the same seed on a different chart gives a different mix', botSeed(1, N651) !== botSeed(1, chart(500)))
check('botOffsets matches the performance offsets', JSON.stringify(botOffsets(N651, 7, 'hard')) === JSON.stringify(buildBotPerformance(N651, 7, 'hard').map(h => h.offsetMs)))

// ---------------------------------------------------------------- other lengths
for (const [label, n, lo, hi] of [['short (60 notes)', 60, 0, 1], ['medium (200 notes)', 200, 2, 3], ['long (1500 notes)', 1500, 9, 9], ['very long (4000 notes)', 4000, 9, 9]] as [string, number, number, number][]) {
  const notes = chart(n)
  const tot = SEEDS.map(s => specialIdx(gradesOf(notes, s)).length)
  check(`${label}: special budget scales (${lo}..${hi}) and never exceeds ${SPECIAL_MAX}`, tot.every(x => x >= lo && x <= hi && x <= SPECIAL_MAX), `${[...new Set(tot)].sort().join('/')}`)
  const ok2 = SEEDS.every(s => {
    const gs = gradesOf(notes, s), sp = specialIdx(gs)
    const noExtra = gs.every((g, i) => sp.includes(i) || (g !== 'ANOMALY' && g !== 'EXCEPTIONAL'))
    const apart = sp.every((v, k) => k === 0 || v - sp[k - 1] >= Math.max(2, Math.floor(n * 0.03)))
    const wide = sp.length < 3 || (sp[0] <= n * 0.4 && sp[sp.length - 1] >= n * 0.6)
    return noExtra && apart && wide && sp.every(i => i >= n * 0.05)
  })
  check(`${label}: spread across the song, no clusters, nothing at the very start`, ok2)
  if (n >= 200) {
    const an = SEEDS.map(s => count(gradesOf(notes, s), 'ANOMALY'))
    check(`${label}: at most 2 Anomaly, and at least 1 where the budget allows`, an.every(x => x >= 1 && x <= 2), [...new Set(an)].join('/'))
  }
}
check('budget: fewer than 20 notes -> no special hits at all', specialBudget(19, mulberry32(1)).special === 0)
check('budget: never above 9 for any length', [10, 100, 651, 1000, 10000, 1e6].every(n => specialBudget(n, mulberry32(3)).special <= 9))
check('budget: 651 notes asks for 8 or 9', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].every(s => { const b = specialBudget(651, mulberry32(s)).special; return b === 8 || b === 9 }))

// ---------------------------------------------------------------- small and empty charts
check('empty chart -> empty performance, no crash', buildBotPerformance([], 1).length === 0)
let crashed = false
try { for (const n of [1, 2, 3, 4, 5, 8, 19, 20, 21, 25, 40]) for (const d of ['easy', 'normal', 'hard'] as Difficulty[]) for (const s of [null, 0, 1, 99999]) { const p = buildBotPerformance(chart(n), s, d); if (p.length !== n) crashed = true } } catch { crashed = true }
check('charts of 1..40 notes, every difficulty and seed: no crash, one entry per note', !crashed)
check('a 1-note chart has no special hit', specialIdx(gradesOf(chart(1), 5)).length === 0)

// ---------------------------------------------------------------- difficulty windows
for (const d of ['easy', 'normal', 'hard'] as Difficulty[]) {
  const gs = SEEDS.flatMap(s => botGrades(buildBotPerformance(N651, s, d), gradeFor, d))
  const goodMax = Math.max(...SEEDS.flatMap(s => buildBotPerformance(N651, s, d).filter(h => h.offsetMs != null).map(h => Math.abs(h.offsetMs as number))))
  check(`${d}: every bot hit lands inside that difficulty's Good window (${GOOD_MS[d]} ms); the only misses are the planned ones`, goodMax < GOOD_MS[d] && count(gs, 'MISS') > 0)
}

// ---------------------------------------------------------------- the real chart builder, on the bundled demo analysis
try {
  const a = JSON.parse(fs.readFileSync(path.join(process.cwd(), '..', 'backend', 'data', 'analysis', 'demo_synthetic_100bpm.json'), 'utf8')) as Analysis
  const real = planChart(a, 'hard', 'normal', 4821).notes
  const gs = gradesOf(real, 4821)
  const sp = specialIdx(gs)
  check(`real chart from the demo analysis (${real.length} notes): budget respected and no extra top grades`, sp.length <= 9 && gs.every((g, i) => sp.includes(i) || (g !== 'ANOMALY' && g !== 'EXCEPTIONAL')), `${sp.length} special`)
} catch (e) { check('real chart from the demo analysis', false, String(e)) }

// ---------------------------------------------------------------- GENUINE scoring is unchanged
check('WINDOWS_MS is exactly 4 / 15 / 50 / 100', JSON.stringify(WINDOWS_MS) === JSON.stringify({ anomaly: 4, exceptional: 15, perfect: 50, great: 100 }))
check('GOOD_MS is exactly 180 / 150 / 120', JSON.stringify(GOOD_MS) === JSON.stringify({ easy: 180, normal: 150, hard: 120 }))
check('POINTS unchanged', JSON.stringify(POINTS) === JSON.stringify({ ANOMALY: 180, EXCEPTIONAL: 130, PERFECT: 100, GREAT: 70, GOOD: 40 }))
check('GRADE_WEIGHT unchanged', JSON.stringify(GRADE_WEIGHT) === JSON.stringify({ ANOMALY: 1, EXCEPTIONAL: 1, PERFECT: 1, GREAT: 0.7, GOOD: 0.4, MISS: 0 }))
const g = (ms: number, d: Difficulty = 'normal') => gradeFor(Math.abs(ms), d)
check('manual: +-4 ms is Anomaly, 4.01 ms is Exceptional', g(4) === 'ANOMALY' && g(-4) === 'ANOMALY' && g(0) === 'ANOMALY' && g(4.01) === 'EXCEPTIONAL' && g(-4.01) === 'EXCEPTIONAL')
check('manual: +-15 ms is Exceptional, 15.01 ms is Perfect', g(15) === 'EXCEPTIONAL' && g(-15) === 'EXCEPTIONAL' && g(15.01) === 'PERFECT')
check('manual: +-50 ms is Perfect, 50.01 ms is Great', g(50) === 'PERFECT' && g(-50) === 'PERFECT' && g(50.01) === 'GREAT')
check('manual: +-100 ms is Great, 100.01 ms is Good', g(100) === 'GREAT' && g(-100) === 'GREAT' && g(100.01) === 'GOOD')
check('manual: Good window per difficulty (Easy 180, Normal 150, Hard 120)', g(180, 'easy') === 'GOOD' && g(180.01, 'easy') === 'MISS' && g(150) === 'GOOD' && g(150.01) === 'MISS' && g(120, 'hard') === 'GOOD' && g(120.01, 'hard') === 'MISS')
const js: Judgement[] = (['ANOMALY', 'EXCEPTIONAL', 'PERFECT', 'GREAT', 'GOOD', 'MISS'] as Grade[]).map((gr, i) => ({ id: i, lane: 0, noteTime: i, offsetMs: 0, grade: gr }))
check('accuracy calculation unchanged', Math.abs(weightedAccuracy(js) - (100 * (1 + 1 + 1 + 0.7 + 0.4 + 0)) / 6) < 1e-9)

// the server's copy of the same rules (backend/multiplayer/chart.py) still has the same numbers
const py = fs.readFileSync(path.join(process.cwd(), '..', 'backend', 'multiplayer', 'chart.py'), 'utf8')
const grab = (name: string) => { const m = py.match(new RegExp(`^${name} = (\\{[^}]*\\})`, 'm')); return m ? (JSON.parse(m[1].replace(/'/g, '"')) as Record<string, number>) : null }
const sw = grab('WINDOWS_MS'), sg = grab('GOOD_MS'), sp2 = grab('POINTS'), sgw = grab('GRADE_WEIGHT')
check('backend WINDOWS_MS equals the browser WINDOWS_MS', JSON.stringify(sw) === JSON.stringify(WINDOWS_MS))
check('backend GOOD_MS equals the browser GOOD_MS', JSON.stringify(sg) === JSON.stringify(GOOD_MS))
check('backend POINTS equals the browser POINTS', JSON.stringify(sp2) === JSON.stringify(POINTS))
check('backend GRADE_WEIGHT equals the browser GRADE_WEIGHT', JSON.stringify(sgw) === JSON.stringify(GRADE_WEIGHT))

// the bot never leaks into the human path: Play.tsx keeps grading key presses with gradeFor and uses the bot only for auto-play
const play = fs.readFileSync(path.join(process.cwd(), 'src', 'pages', 'Play.tsx'), 'utf8')
check('Play.tsx: key presses are still graded by gradeFor(Math.abs(offMs), difficulty)', play.includes('judge(best, offMs, gradeFor(Math.abs(offMs), difficulty))'))
check('Play.tsx: the bot performance is used only for the auto-play path', play.includes('s.bot = botOffsets(') && (play.match(/botOffsets/g) ?? []).length === 2)

console.log(bad ? `\n${bad} FAILED, ${ok} passed` : `\nall ${ok} checks passed`)
process.exit(bad ? 1 : 0)
