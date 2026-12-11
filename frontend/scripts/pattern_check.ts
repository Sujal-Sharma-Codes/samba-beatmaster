/**
 * Checks the seeded pattern variety on saved analyses.
 * Run: npm run check:chart -- <folder with analysis JSON files, or backend/data/library>
 */
import fs from 'fs'
import path from 'path'
import { planChart } from '../src/engine/game'
import type { Analysis, Note } from '../src/types'

const dir = process.argv[2]
if (!dir) { console.error('usage: npm run check:chart -- <folder>'); process.exit(1) }
const files: string[] = []
for (const e of fs.readdirSync(dir)) {
  const p = path.join(dir, e)
  if (fs.statSync(p).isDirectory()) { const j = path.join(p, 'analysis.json'); if (fs.existsSync(j)) files.push(j) }
  else if (e.endsWith('.json')) files.push(p)
}

const key = (n: Note) => `${n.time.toFixed(3)}:${n.lane}`
const overlap = (x: Note[], y: Note[]) => {
  const tx = new Map(x.map(n => [n.time.toFixed(3), n.lane]))
  let sameTime = 0, sameTimeLane = 0
  for (const n of y) { const l = tx.get(n.time.toFixed(3)); if (l !== undefined) { sameTime++; if (l === n.lane) sameTimeLane++ } }
  return { sameTime: sameTime / Math.max(1, y.length), sameTimeLane: sameTimeLane / Math.max(1, y.length) }
}
const violations = (ns: Note[]) => {
  let triple = 0, gap = 0, jump = 0
  const last = [-9, -9, -9, -9]
  ns.forEach((n, i) => {
    if (i >= 2 && ns[i - 1].lane === n.lane && ns[i - 2].lane === n.lane) triple++
    if (n.time - last[n.lane] < 0.12) gap++
    if (i >= 1 && n.time - ns[i - 1].time < 0.25 && Math.abs(ns[i - 1].lane - n.lane) === 3) jump++
    last[n.lane] = n.time
  })
  return { triple, gap, jump }
}

let bad = 0
for (const f of files) {
  const a = JSON.parse(fs.readFileSync(f, 'utf8')) as Analysis
  console.log(`\n${a.song.name}  (${a.song.duration.toFixed(0)} s)`)
  for (const d of ['easy', 'normal', 'hard'] as const) {
    const fixed = planChart(a, d, 'normal', null).notes
    const A = planChart(a, d, 'normal', 1111).notes
    const A2 = planChart(a, d, 'normal', 1111).notes
    const B = planChart(a, d, 'normal', 2222).notes
    const same = JSON.stringify(A.map(key)) === JSON.stringify(A2.map(key))
    const o = overlap(A, B), vA = violations(A), vB = violations(B)
    const lanes = [0, 1, 2, 3].map(l => ((100 * B.filter(n => n.lane === l).length) / Math.max(1, B.length)).toFixed(0)).join('/')
    const segDens = ['LOW', 'MEDIUM', 'HIGH'].map(L => {
      const segs = a.intensity.segments.filter(s => s.label === L); const t = segs.reduce((x, s) => x + s.end - s.start, 0)
      const n = B.filter(nt => segs.some(s => nt.time >= s.start && nt.time < s.end)).length
      return t ? `${L[0]}:${(n / t).toFixed(2)}` : `${L[0]}:-`
    }).join(' ')
    if (!same || vA.triple + vA.gap + vA.jump + vB.triple + vB.gap + vB.jump > 0) bad++
    console.log(` ${d.padEnd(6)} notes fixed/A/B = ${fixed.length}/${A.length}/${B.length}  same seed identical: ${same}  A vs B: same time ${(o.sameTime * 100).toFixed(0)}%, same time+lane ${(o.sameTimeLane * 100).toFixed(0)}%  rule violations A/B: ${JSON.stringify(vA)}/${JSON.stringify(vB)}  lanes% ${lanes}  notes/s by intensity ${segDens}`)
  }
}
console.log(bad ? `\n${bad} CHECK(S) FAILED` : '\nall checks passed')
process.exit(bad ? 1 : 0)
