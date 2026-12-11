/** Checks WHEN voice lines are spoken (engine/voiceRules.ts). Run: npm run check:voice */
import { Cadence, endLine } from '../src/engine/voiceRules'
import type { Grade } from '../src/types'
let ok = 0, bad = 0
const check = (n: string, c: boolean, d = '') => { c ? ok++ : bad++; console.log(`${c ? '  ok  ' : ' FAIL '} ${n}${d ? '  — ' + d : ''}`) }
const run = (gs: Grade[]) => { const c = new Cadence(); return gs.map(g => c.next(g)) }
const rep = (g: Grade, n: number) => Array<Grade>(n).fill(g)

let o = run(rep('PERFECT', 100))
const said = o.filter(Boolean)
check('100 PERFECT hits: spoken only now and then (not every hit)', said.length >= 8 && said.length <= 25, `${said.length} of 100`)
check('100 PERFECT hits: nothing spoken on two hits in a row', o.every((x, i) => !(x && o[i - 1])))
const gaps = o.map((x, i) => x ? i : -1).filter(i => i >= 0).map((i, k, a) => i - (a[k - 1] ?? -1))
check('"Perfect" comes every 7th or 8th PERFECT hit', gaps.every(g => g === 7 || g === 8), gaps.join(','))
o = run(rep('GREAT', 90))
const gg = o.map((x, i) => x ? i + 1 : 0).filter(Boolean)
const gd = gg.map((v, i) => v - (gg[i - 1] ?? 0))
check('GREAT: spoken on every 8th or 9th GREAT hit', gd.every(d => d === 8 || d === 9) && o.every(x => x === undefined || x === 'great'), gg.join(','))
check('GOOD and the wrong grades never speak', run(rep('GOOD', 30)).every(x => !x))

// 9 or 10 perfect hits, then one exceptional
const seq: Grade[] = [...rep('PERFECT', 9), 'EXCEPTIONAL']
o = run(seq)
check('9 PERFECT then an EXCEPTIONAL hit: "Exceptional" is spoken', o[9] === 'exceptional', JSON.stringify(o.slice(8)))
o = run([...rep('PERFECT', 3), 'EXCEPTIONAL'])
check('an EXCEPTIONAL hit too early does not speak "Exceptional"', o[3] !== 'exceptional', String(o[3]))
// one to three exceptional then anomaly
o = run([...rep('PERFECT', 9), 'EXCEPTIONAL', 'ANOMALY'])
check('after an Exceptional was spoken, an ANOMALY hit speaks "Anomaly"', o[10] === 'anomaly', String(o[10]))
o = run(['ANOMALY'])
check('the very first ANOMALY of a run is spoken (needs only 1)', o[0] === 'anomaly')
o = run(['ANOMALY', 'ANOMALY', 'ANOMALY', 'ANOMALY'])
check('anomalies come in waves of 1, 2, 3 EXCEPTIONAL-or-better hits', o.map(x => x ? 1 : 0).join('') === '1010', JSON.stringify(o))

// a realistic player: timing errors ~ N(0, 32 ms), 1000 hits
let s = 12345; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd())
const grade = (ms: number): Grade => ms <= 4 ? 'ANOMALY' : ms <= 15 ? 'EXCEPTIONAL' : ms <= 50 ? 'PERFECT' : ms <= 100 ? 'GREAT' : 'GOOD'
const hits = Array.from({ length: 1000 }, () => grade(Math.abs(gauss() * 32)))
const o2 = run(hits), tally: Record<string, number> = {}
o2.forEach(x => { if (x) tally[x] = (tally[x] ?? 0) + 1 })
const total = Object.values(tally).reduce((a, b) => a + b, 0)
check('a very precise player (timing error ~32 ms, 1000 hits): voice on well under a third of hits', total / 1000 > 0.08 && total / 1000 < 0.32, `${total} spoken: ${JSON.stringify(tally)}`)
const hits2 = Array.from({ length: 1000 }, () => grade(Math.abs(gauss() * 55)))
const o3 = run(hits2), n3 = o3.filter(Boolean).length
check('a typical good player (timing error ~55 ms, 1000 hits): voice on about 1 hit in 6 or fewer', n3 / 1000 < 0.2, `${n3} spoken`)
check('deterministic: the same hits give the same words', JSON.stringify(run(hits)) === JSON.stringify(o2))

// end lines
const c = (MISS: number, ANOMALY: number) => ({ MISS, ANOMALY })
check('no misses -> "Flawless victory"', endLine(c(0, 2), 300, false) === 'flawless_victory')
check('more than 5 anomalies -> "Dominated"', endLine(c(3, 6), 300, false) === 'dominated')
check('exactly 5 anomalies is not enough for "Dominated"', endLine(c(3, 5), 300, false) !== 'dominated')
check('no misses AND more than 5 anomalies -> "Dominated" (the rarer feat)', endLine(c(0, 12), 300, true) === 'dominated')
check('a quarter or more missed -> "Nice try"', endLine(c(80, 0), 300, false) === 'nice_try')
check('a few misses and no big feat -> nothing', endLine(c(10, 1), 300, false) === undefined)
check('S rank with a few misses -> "Legendary" (as before)', endLine(c(4, 1), 300, true) === 'legendary')
check('very short charts speak no end line', endLine(c(0, 9), 12, false) === undefined)
console.log(bad ? `\n${bad} FAILED, ${ok} passed` : `\nall ${ok} checks passed`)
process.exit(bad ? 1 : 0)
