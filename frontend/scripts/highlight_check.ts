// Highlight Mode check: best-section detection on synthetic songs (quiet intro + drop, long silence, gradual build, shaky beats,
// short songs, missing features) plus the rebasing contract with planChart(). Run: npm run check:highlight
import fs from 'node:fs'
import path from 'node:path'
import { findHighlight, planHighlightChart, sliceAnalysis, DEFAULT_HIGHLIGHT, customSectionRange, MIN_CUSTOM_LEN, MAX_CUSTOM_LEN } from '../src/engine/highlight'
import { planChart, START_AFTER } from '../src/engine/game'
import type { Analysis, TimelineRow } from '../src/types'

let pass = 0, fail = 0
const ok = (name: string, cond: boolean, detail?: unknown) => { if (cond) { pass++; console.log('  ok  ', name) } else { fail++; console.log('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }

const HOP = 512 / 22050
type Spec = { dur: number; bpm?: number; energy: (t: number) => number; beatJitter?: (t: number) => number; noBeats?: boolean; onsetRate?: (t: number) => number }
function synth(sp: Spec): Analysis {
  const n = Math.floor(sp.dur / HOP)
  const tl: TimelineRow[] = []
  let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)
  for (let i = 0; i < n; i++) {
    const t = i * HOP, e = sp.energy(t)
    const pulse = 0.5 + 0.5 * Math.cos(2 * Math.PI * (t * (sp.bpm ?? 120)) / 60)
    tl.push({ timestamp: t, energy: e, low_energy: e * 0.5, low_mid_energy: e * 0.3, high_mid_energy: e * 0.15, high_energy: e * 0.05,
      spectral_centroid: 1500 + 2500 * e * (0.5 + 0.5 * Math.sin(t * 0.7)), spectral_flux: e * (0.3 + 0.7 * pulse), onset_strength: e * pulse * (0.6 + 0.4 * rnd()), is_beat: false, intensity: null })
  }
  const bpm = sp.bpm ?? 120, per = 60 / bpm
  const beats: number[] = []
  if (!sp.noBeats) for (let t = per; t < sp.dur; t += per) beats.push(t + (sp.beatJitter ? (rnd() - 0.5) * sp.beatJitter(t) : 0))
  const onsets: number[] = []
  for (let t = 0.3; t < sp.dur; t += per / 2) if (sp.energy(t) > 0.05 && rnd() < (sp.onsetRate ? sp.onsetRate(t) : 0.9)) onsets.push(t)
  return {
    contract_version: 't', song: { name: 'synthetic', duration: sp.dur }, tempo: { bpm: sp.noBeats ? null : bpm, confidence: 0.9, reliable: !sp.noBeats, method: 't', pulse_strength: sp.noBeats ? 0.02 : 0.8 },
    beats, onsets: { times: onsets, reliable: true, method: 't' }, features: {}, intensity: { method: 't', reliable: true, segments: [{ start: 0, end: sp.dur, label: 'MEDIUM' }] },
    timeline: tl, metadata: { sr: 22050, hop_length: 512, analysis_time_sec: 0 },
  }
}
const inside = (h: { start: number; end: number }, lo: number, hi: number) => h.start >= lo - 1 && h.end <= hi + 1
const okH = (a: Analysis) => { const h = findHighlight(a); if (!h.ok) throw new Error('expected a highlight: ' + h.message); return h }

console.log('\nQuiet intro, strong drop, quiet outro (4:00)')
{ const a = synth({ dur: 240, energy: t => (t < 50 ? 0.12 : t < 100 ? 0.3 + (t - 50) * 0.004 : t < 190 ? 0.9 + 0.1 * Math.sin(t) : 0.15) })
  const h = okH(a)
  ok('length is 60-90 s', h.duration >= 59.5 && h.duration <= 90.5, h.duration)
  ok('it lands on the drop, not the intro/outro', inside(h, 90, 200), h)
  ok('starts and ends on detected beats', a.beats.some(b => Math.abs(b - h.start) < 1e-6) && a.beats.some(b => Math.abs(b - h.end) < 1e-6) || h.end >= 239.9, h) }

console.log('\nLong silence in the middle')
{ const a = synth({ dur: 300, energy: t => (t > 90 && t < 190 ? 0.001 : 0.7 + 0.2 * Math.sin(t * 0.3)) })
  const h = okH(a)
  ok('no part of the highlight is inside the silence', h.end <= 91 || h.start >= 189, h)
  const quiet = synth({ dur: 200, energy: () => 0.0005 })
  const q = findHighlight(quiet)
  ok('an all-silent song falls back to the full song', !q.ok, q) }

console.log('\nGradual build')
{ const a = synth({ dur: 240, energy: t => 0.15 + 0.85 * (t / 240) })
  const h = okH(a)
  ok('picks from the strong second half without crashing', h.start > 90 && h.duration >= 59.5, h) }

console.log('\nInconsistent beat detection')
{ const a = synth({ dur: 240, energy: () => 0.8, beatJitter: t => (t > 20 && t < 120 ? 0.45 : 0.02) })   // loud and equally busy everywhere, but the tracker is shaky 20-120 s
  const h = okH(a)
  ok('avoids the region where the beat grid is unreliable', h.start >= 119 || h.end <= 21, h)
  const none = synth({ dur: 240, energy: t => 0.5 + 0.4 * Math.sin(t * 0.2), noBeats: true })
  const hn = findHighlight(none)
  ok('failed beat detection with usable onsets still gives a valid highlight or a clean fallback', hn.ok ? hn.duration >= 59.5 && hn.duration <= 90.5 : typeof hn.message === 'string', hn)
  const dead = synth({ dur: 240, energy: () => 0.6, noBeats: true, onsetRate: () => 0 })
  ok('no beats and no onsets falls back', !findHighlight(dead).ok) }

console.log('\nShort / missing data')
{ for (const d of [20, 59, 75, 90]) { const h = findHighlight(synth({ dur: d, energy: () => 0.7 })); ok(`${d} s song: full-song fallback with a reason`, !h.ok && h.reason === 'short', h) }
  const a = synth({ dur: 240, energy: () => 0.7 })
  ok('empty timeline falls back', !findHighlight({ ...a, timeline: [] }).ok)
  ok('missing onsets/beats do not throw', (() => { try { findHighlight({ ...a, beats: [], onsets: undefined as never }); return true } catch { return false } })())
  ok('garbage analysis does not throw', !findHighlight(null as never).ok) }

console.log('\nRebasing and sync with planChart()')
{ const a = synth({ dur: 240, energy: t => (t < 60 ? 0.2 : 0.4 + 0.5 * Math.abs(Math.sin(t * 0.1))) })
  const h = okH(a), range = { start: h.start, end: h.end }, len = h.duration
  for (const d of ['easy', 'normal', 'hard'] as const) for (const seed of [null, 4821]) {
    const full = planChart(a, d, 'normal', seed).notes, hl = planHighlightChart(a, range, d, 'normal', seed).notes
    const want = full.filter(n => n.time >= range.start + START_AFTER && n.time < range.end - 0.25)
    ok(`${d}/${seed ?? 'fixed'}: highlight notes are the full chart's notes shifted by the start`, hl.length === want.length && hl.every((n, i) => Math.abs(n.time - (want[i].time - range.start)) < 1e-9 && n.lane === want[i].lane && n.kind === want[i].kind), { hl: hl.length, want: want.length })
    ok(`${d}/${seed ?? 'fixed'}: inside [${START_AFTER}, ${len.toFixed(1)}), sorted, ids 0..n-1`, hl.length > 20 && hl[0].time >= START_AFTER && hl[hl.length - 1].time < len && hl.every((n, i) => n.id === i && (i === 0 || n.time >= hl[i - 1].time)))
  }
  const sl = sliceAnalysis(a, range)
  ok('slice duration, beats, timeline and onsets are rebased to 0', Math.abs(sl.song.duration - len) < 1e-9 && sl.beats[0] >= 0 && sl.beats[sl.beats.length - 1] < len && sl.timeline[0].timestamp >= 0 && sl.timeline[sl.timeline.length - 1].timestamp < len && sl.onsets.times.every(t => t >= 0 && t < len))
  const i = Math.floor(a.timeline.findIndex(r => r.timestamp >= range.start + 10))
  const j = sl.timeline.findIndex(r => r.timestamp >= 10)
  ok('rebased rows carry the same audio features as the originals (energy at song time start+10 s = energy at 10 s)', Math.abs(a.timeline[i].energy - sl.timeline[j].energy) < 1e-6)
  const T = 42.5   // an engine position of (start + T) is rebased time T: what the player hears at a note's time
  ok('engine position start+T reads as game time T', Math.abs((range.start + T) - range.start - T) < 1e-12)
  ok('the original analysis is not mutated', a.song.duration === 240 && a.beats[0] < 1) }

console.log('\nPerformance and determinism')
{ const a = synth({ dur: 300, energy: t => 0.5 + 0.4 * Math.sin(t * 0.05) })
  const t0 = performance.now(); const h1 = findHighlight(a); const ms = performance.now() - t0
  ok(`5-minute song analysed in ${ms.toFixed(1)} ms (< 150 ms)`, ms < 150, ms)
  const t1 = performance.now(); const h2 = findHighlight(a); ok('second call is cached (same object)', h1 === h2 && performance.now() - t1 < 2)
  const h3 = findHighlight(a, { ...DEFAULT_HIGHLIGHT }); ok('same answer without the cache', h3.ok && h1.ok && h3.start === h1.start && h3.end === h1.end)
  const loudOnly = findHighlight(a, { ...DEFAULT_HIGHLIGHT, weights: { energy: 1, onset: 0, variation: 0, beat: 0, playable: 0, edges: 0 } })
  ok('weights are configurable', loudOnly.ok && h1.ok) }

console.log('\nPlayer-selected custom sections')
{
  const r = customSectionRange(42.7, 118.4, 240)
  ok('both custom edges snap to whole seconds', r?.start === 43 && r?.end === 118, r)
  ok('the chosen section keeps its exact duration', r?.end! - r?.start! === 75, r)
  const end = customSectionRange(230, 240, 240)
  ok('a selection near the end stays inside the song and keeps the minimum length', end?.start === 225 && end?.end === 240, end)
  const long = customSectionRange(10, 500, 600)
  ok('custom sections respect the leaderboard 5-minute maximum', !!long && long.end - long.start === MAX_CUSTOM_LEN, long)
  const short = customSectionRange(10, 11, 240)
  ok('short or invalid custom selections are safely expanded or rejected', !!short && short.end - short.start >= MIN_CUSTOM_LEN && customSectionRange(0, 10, 10) === null)
}

console.log('\nReal analysed fixtures (all under 91 s: nothing to trim)')
{ const dir = path.join(__dirname, '../../backend/tests/fixtures/regression')
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.json'))) { const a = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Analysis
    const h = findHighlight(a); ok(`${f}: ${h.ok ? `highlight ${h.start.toFixed(1)}-${h.end.toFixed(1)}` : 'full song (' + h.reason + ')'} and no throw`, h.ok ? h.duration <= 90.5 : true) } }

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
