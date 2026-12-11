// Writes backend/tests/fixtures/chart_golden.json: the notes that the REAL TypeScript planChart() produces for the
// bundled demo analysis (and a few controlled variants of it), so the Python port can be compared note for note.
//   usage: gen_chart_golden <analysis.json> <out.json> [regression-fixtures-dir]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { planChart } from '../src/engine/game'
import { chartChecksum, CHART_GENERATOR_VERSION } from '../src/engine/battle'
import type { Analysis, ChartMode, Difficulty } from '../src/types'

export const VARIANTS: Record<string, (a: Analysis) => void> = {
  base: () => undefined,
  onset_grid: a => { a.tempo.reliable = false },                       // no steady beat: strong onsets are the grid
  pulse_low: a => { a.tempo.pulse_strength = 0.05 },
  flat_intensity: a => { a.intensity.reliable = false },
  silence_gap: a => { for (const r of a.timeline) if (r.timestamp > 12 && r.timestamp < 17) r.energy = 0 },
  no_segments: a => { a.intensity.segments = [] },
}

const [src, out] = process.argv.slice(2)
const base = JSON.parse(readFileSync(src, 'utf8')) as Analysis
const cases: unknown[] = []
for (const [variant, mutate] of Object.entries(VARIANTS)) {
  const a = JSON.parse(JSON.stringify(base)) as Analysis; mutate(a)
  for (const difficulty of ['easy', 'normal', 'hard'] as Difficulty[]) for (const mode of ['half', 'normal', 'double'] as ChartMode[]) for (const seed of [null, 1000, 4821]) {
    const notes = planChart(a, difficulty, mode, seed).notes
    cases.push({ variant, difficulty, mode, seed, checksum: chartChecksum(notes, difficulty, mode, seed), notes: notes.map(n => [n.time, n.lane, n.kind, n.tier ?? 0]) })   // [time, lane, kind, tier]
  }
}
// V7.1: the six synthetic regression songs (backend/tests/fixtures/regression), so the intensity curve is cross-checked on music
// with a known energy plan too (normal mode, seed null, all three difficulties)
const regDir = process.argv[4]
const regression: unknown[] = []
if (regDir) for (const name of readdirSync(regDir).filter(f => f.endsWith('.json')).sort()) {
  const a = JSON.parse(readFileSync(`${regDir}/${name}`, 'utf8')) as Analysis
  for (const difficulty of ['easy', 'normal', 'hard'] as Difficulty[]) {
    const notes = planChart(a, difficulty, 'normal', null).notes
    regression.push({ song: name.replace(/\.json$/, ''), difficulty, checksum: chartChecksum(notes, difficulty, 'normal', null), notes: notes.map(n => [n.time, n.lane, n.kind, n.tier ?? 0]) })
  }
}
writeFileSync(out, JSON.stringify({ generator: CHART_GENERATOR_VERSION, source: 'frontend planChart() via scripts/gen_chart_golden.ts', cases, regression }))
console.log(`wrote ${cases.length} cases`)
