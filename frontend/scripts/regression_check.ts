// V7.1 chart-density regression check for the BROWSER generator (planChart in engine/game.ts). Same six scenarios and rules as
// backend/tests/test_chart_regression.py, on the same analysed fixtures (backend/tests/fixtures/regression). The exact note-for-note
// equality with the server is checked by backend/tests/test_mp_chart.py; this check keeps the browser honest on its own.
import fs from 'node:fs'
import path from 'node:path'
import { planChart } from '../src/engine/game'
import { SUBDIV_MIN_GAP } from '../src/engine/chartIntensity'
import type { Analysis, Difficulty } from '../src/types'

let pass = 0, fail = 0
const ok = (name: string, cond: boolean, detail?: unknown) => { if (cond) { pass++; console.log('  ok  ', name) } else { fail++; console.log('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }

const DIR = path.join(__dirname, '../../backend/tests/fixtures/regression')
type Fx = Analysis & { regression: { sections: { name: string; start: number; end: number }[] } }
const load = (n: string) => JSON.parse(fs.readFileSync(path.join(DIR, n + '.json'), 'utf8')) as Fx
const chart = (a: Analysis, d: Difficulty = 'normal') => planChart(a, d, 'normal', null).notes
const sec = (a: Fx, n: string) => { const s = a.regression.sections.find(x => x.name === n)!; return [s.start, s.end] as const }
const dens = (notes: { time: number }[], lo: number, hi: number) => notes.filter(n => n.time >= lo && n.time < hi).length / (hi - lo)
const dsec = (a: Fx, notes: { time: number }[], n: string) => dens(notes, ...sec(a, n))

console.log('\nLate energetic climax')
{ const a = load('late_climax'), n = chart(a)
  const climax = dsec(a, n, 'climax'), chorus = dsec(a, n, 'chorus'), verse = dsec(a, n, 'verse'), brk = dsec(a, n, 'break')
  ok('the climax is at least as dense as the loudest earlier part', climax >= chorus - 0.05, { climax, chorus })
  ok('and clearly denser than the quiet parts', climax > 1.5 * brk && climax > 1.5 * verse, { climax, brk, verse })
  const e = load('early_climax'), ce = dsec(e, chart(e), 'climax')
  ok('position in the song does not matter (80 % vs 20 %)', Math.abs(climax - ce) <= 0.25 * Math.max(climax, ce), { climax, ce }) }

console.log('\nSustained vocal passage')
{ const a = load('sustained_vocal')
  for (const d of ['easy', 'normal'] as Difficulty[]) { const n = chart(a, d), held = dsec(a, n, 'held_climax'), calm = dsec(a, n, 'calm_vocal')
    ok(`${d}: the held climax is denser than the calm vocal part`, held >= 1.3 * calm, { held, calm }) }
  const n = chart(a), after = dens(n, sec(a, 'calm_again')[0] + 5, sec(a, 'calm_again')[1])
  ok('it falls back after the passage ends', after < 0.75 * dsec(a, n, 'held_climax'), after) }

console.log('\nSudden instrumental burst')
{ const a = load('sudden_burst'), n = chart(a), before = dens(n, 10, 40), burst = dens(n, 40, 43), after = dens(n, 49, 90)
  ok('a 3 s burst is followed', burst >= 1.5 * before, { before, burst })
  ok('and leaves nothing behind', Math.abs(after - before) <= 0.25 * before, { before, after }) }

console.log('\nAlternating quiet and loud')
{ const a = load('alternating'), n = chart(a)
  const loud = ['loud1', 'loud2', 'loud3'].map(s => dsec(a, n, s)), quiet = ['quiet1', 'quiet2', 'quiet3'].map(s => dsec(a, n, s))
  ok('every loud part is clearly denser than every quiet part', Math.min(...loud) > 2 * Math.max(...quiet), { loud, quiet }) }

console.log('\nGradual fade-out')
{ const a = load('fade_out'), n = chart(a), [s, e] = sec(a, 'fade'), th = (e - s) / 3
  const d = [0, 1, 2].map(i => dens(n, s + i * th, s + (i + 1) * th)), chorus = dsec(a, n, 'chorus')
  ok('density never rises while the music fades', d[0] >= d[1] && d[1] >= d[2], d)
  ok('the end is clearly sparser, without a cliff', d[2] < 0.6 * chorus && d[2] > 0, { d, chorus }) }

console.log('\nConsistent energy')
{ const a = load('consistent'), n = chart(a), parts = [0, 1, 2, 3].map(i => dens(n, 10 + 20 * i, 30 + 20 * i))
  ok('no tier flicker on a flat song', Math.max(...parts) - Math.min(...parts) < 0.3, parts) }

console.log('\nRules for every chart')
for (const name of ['fade_out', 'late_climax', 'early_climax', 'sustained_vocal', 'sudden_burst', 'alternating', 'consistent']) {
  const a = load(name)
  for (const d of ['easy', 'normal', 'hard'] as Difficulty[]) {
    const t = chart(a, d).map(x => x.time), gaps = t.slice(1).map((x, i) => x - t[i])
    ok(`${name}/${d}: sorted, never simultaneous, spacing >= ${SUBDIV_MIN_GAP[d]} s`, gaps.every(g => g >= SUBDIV_MIN_GAP[d] - 1e-9) && t.every((x, i) => i === 0 || x > t[i - 1]), Math.min(...gaps))
  }
  ok(`${name}: hard stays under 4 notes/s`, chart(a, 'hard').length / a.song.duration < 4)
}

console.log(`\n${fail ? `${pass} of ${pass + fail} checks passed, ${fail} FAILED` : `all ${pass} checks passed`}`)
process.exit(fail ? 1 : 0)
