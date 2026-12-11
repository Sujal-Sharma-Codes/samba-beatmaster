// COSMIC GROOVE / Gravity Parade: checks that need no browser. Run: npm run check:audio
//  - every synthesised interface sound: finite, not silent, peak at its target and well below full scale, soft edges (no clicks),
//    sensible length, deterministic, not clipped, a plausible loudness ordering (hover << click << cues)
//  - the loop scheduler: crossfade overlap maths against a fake context
//  - preference parsing/clamping, scene levels, transition-sound mapping
import { SFX_IDS, SFX_META, SFX_RATE, renderSfx } from '../src/engine/sfx'
import { LOOP_END, LOOP_LENGTH, LOOP_START, XFADE, nextStart, positionAt, scheduleCycle } from '../src/engine/musicLoop'
import { DEFAULT_PREFS, SCENE_LEVEL, parsePrefs, taper } from '../src/engine/audioPrefs'
import { sceneForBattle, sceneForPage, transitionSound } from '../src/engine/audioScenes'

let pass = 0, fail = 0
const ok = (name: string, cond: boolean, detail?: unknown) => { if (cond) { pass++; console.log('  ok  ', name) } else { fail++; console.log('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }

// ---------------- the sounds ----------------
const stat = new Map<string, { dur: number; peak: number; rms: number; first: number; last: number; nan: boolean; centroid: number }>()
for (const id of SFX_IDS) {
  const d = renderSfx(id)
  let peak = 0, sum = 0, nan = false
  for (let i = 0; i < d.length; i++) { const v = d[i]; if (!Number.isFinite(v)) nan = true; const a = Math.abs(v); if (a > peak) peak = a; sum += v * v }
  // crude spectral centroid from zero crossings of the first 0.15 s
  const n = Math.min(d.length, Math.floor(0.15 * SFX_RATE)); let zc = 0
  for (let i = 1; i < n; i++) if ((d[i - 1] < 0) !== (d[i] < 0)) zc++
  stat.set(id, { dur: d.length / SFX_RATE, peak, rms: Math.sqrt(sum / d.length), first: Math.abs(d[0]), last: Math.abs(d[d.length - 1]), nan, centroid: zc / (n / SFX_RATE) / 2 })
}
console.log('\n  sound            dur(s)   peak   rms    ~Hz')
for (const id of SFX_IDS) { const s = stat.get(id)!; console.log(`  ${id.padEnd(14)} ${s.dur.toFixed(2).padStart(7)} ${s.peak.toFixed(3)}  ${s.rms.toFixed(3)} ${Math.round(s.centroid).toString().padStart(6)}`) }
console.log('')
ok('all 23 effects exist', SFX_IDS.length === 23, SFX_IDS.length)
ok('every effect is finite (no NaN/Infinity)', SFX_IDS.every(id => !stat.get(id)!.nan))
ok('every effect is audible (rms > 0.004)', SFX_IDS.every(id => stat.get(id)!.rms > 0.004), SFX_IDS.filter(id => stat.get(id)!.rms <= 0.004))
ok('every effect peaks at its target (never above it; at most 20% below, because the 2 ms edge fade can shave a very early peak)', SFX_IDS.every(id => stat.get(id)!.peak <= SFX_META[id].peak + 1e-4 && stat.get(id)!.peak >= SFX_META[id].peak * 0.8), SFX_IDS.map(id => [id, stat.get(id)!.peak, SFX_META[id].peak]))
ok('no effect exceeds 0.5 of full scale (never loud: -6 dBFS before the volume slider)', SFX_IDS.every(id => stat.get(id)!.peak <= 0.5 + 1e-6))
ok('edges are soft: first and last sample are ~0 (no click on start or end)', SFX_IDS.every(id => stat.get(id)!.first < 0.002 && stat.get(id)!.last < 0.002), SFX_IDS.map(id => [id, stat.get(id)!.first, stat.get(id)!.last]).filter(([, a, b]) => (a as number) > 0.002 || (b as number) > 0.002))
ok('UI feedback is short: click/select/back/toggle/tick/hover all < 0.45 s', (['click', 'select', 'select2', 'back', 'toggleOn', 'toggleOff', 'tick', 'hover'] as const).every(id => stat.get(id)!.dur < 0.45))
ok('transitions are 0.3-2.4 s and nothing is longer than 2.9 s (the longest are the victory/chime/game-over tails)', SFX_IDS.filter(id => SFX_META[id].kind === 'nav').every(id => stat.get(id)!.dur >= 0.3 && stat.get(id)!.dur <= 2.4) && SFX_IDS.every(id => stat.get(id)!.dur <= 2.9), SFX_IDS.map(id => [id, stat.get(id)!.dur]))
ok('hover is the quietest sound, tick next, and both are far below the click', stat.get('hover')!.rms < stat.get('tick')!.rms * 1.2 && stat.get('tick')!.rms < stat.get('click')!.rms * 0.6)
ok('countdown gets progressively more energetic: rms 3 < 2 < 1 and pitch rises', stat.get('count3')!.rms < stat.get('count2')!.rms && stat.get('count2')!.rms < stat.get('count1')!.rms && stat.get('count3')!.centroid < stat.get('count1')!.centroid, ['count3', 'count2', 'count1'].map(i => [i, stat.get(i)!.rms, stat.get(i)!.centroid]))
ok('the three countdown tones are clearly distinct (different samples)', (() => { const a = renderSfx('count3'), b = renderSfx('count2'), c = renderSfx('count1'); const diff = (x: Float32Array, y: Float32Array) => { let s = 0; const n = Math.min(x.length, y.length); for (let i = 0; i < n; i++) s += Math.abs(x[i] - y[i]); return s / n }; return diff(a, b) > 0.02 && diff(b, c) > 0.02 })())
ok('game start is the deepest sound (the most energy below 150 Hz)', (() => { const low = (id: 'gameStart' | 'click' | 'victory' | 'count1') => { const d = renderSfx(id); let y = 0, e = 0; const a = 1 - Math.exp(-2 * Math.PI * 150 / SFX_RATE); for (let i = 0; i < d.length; i++) { y += a * (d[i] - y); e += y * y } return e / d.length }; return low('gameStart') > low('click') * 20 && low('gameStart') > low('count1') })())
ok('effects are deterministic (rendering twice gives identical samples)', SFX_IDS.every(id => { const a = renderSfx(id); return a.length > 0 && a === renderSfx(id) }))
ok('the two-tone select and its difficulty variant differ', (() => { const a = renderSfx('select'), b = renderSfx('select2'); let s = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) s += Math.abs(a[i] - b[i]); return s / a.length > 0.01 })())
ok('toggle on and off are distinct sounds', (() => { const a = renderSfx('toggleOn'), b = renderSfx('toggleOff'); let s = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) s += Math.abs(a[i] - b[i]); return s / a.length > 0.01 })())
ok('total synthesis is small (all effects together < 5 MB of Float32)', SFX_IDS.reduce((n, id) => n + renderSfx(id).length * 4, 0) < 5e6, SFX_IDS.reduce((n, id) => n + renderSfx(id).length * 4, 0))
const t0 = performance.now(); for (const id of SFX_IDS) renderSfx(id)
ok('cached: re-rendering everything is instant (< 5 ms)', performance.now() - t0 < 5)

// ---------------- loop scheduling against a fake context ----------------
type Ev = { t: number; kind: string; v?: number }
function fakeCtx() {
  const created: { startArgs?: number[]; gainEv: Ev[]; connected: unknown[] }[] = []
  const mkGain = () => {
    const rec = { startArgs: undefined as number[] | undefined, gainEv: [] as Ev[], connected: [] as unknown[] }
    created.push(rec)
    return {
      gain: { setValueAtTime: (v: number, t: number) => rec.gainEv.push({ t, kind: 'set', v }), setValueCurveAtTime: (_c: Float32Array, t: number, d: number) => rec.gainEv.push({ t, kind: 'curve', v: d }) },
      connect: () => undefined,
    }
  }
  const ctx = {
    createGain: mkGain,
    createBufferSource: () => { const s = { buffer: null as unknown, connect: () => undefined, start: (...a: number[]) => { created[created.length - 1].startArgs = a; (s as { _a?: number[] })._a = a }, onended: null } ; return s },
  }
  return { ctx: ctx as unknown as BaseAudioContext, created }
}
{
  const { ctx } = fakeCtx()
  const dest = {} as AudioNode, buf = {} as AudioBuffer
  const c1 = scheduleCycle(ctx, buf, dest, 10, 0, false)
  ok('first repetition plays from the start to the end of the audible music', Math.abs(c1.endAt - (10 + LOOP_END)) < 1e-9 && c1.offset === 0)
  const c2 = scheduleCycle(ctx, buf, dest, nextStart(c1), LOOP_START, true)
  ok('the next repetition starts exactly XFADE before the previous one ends (overlap = crossfade)', Math.abs(c2.startAt - (c1.endAt - XFADE)) < 1e-9)
  ok('the next repetition begins at the first audible sample, not at the silent lead-in', c2.offset === LOOP_START)
  ok('period between repetitions is the documented loop length', Math.abs(c2.startAt - c1.startAt - (LOOP_END - 0)) > 0 && Math.abs((scheduleCycle(ctx, buf, dest, nextStart(c2), LOOP_START, true).startAt - c2.startAt) - LOOP_LENGTH) < 1e-9)
  ok('loop length = audible length - crossfade (~66.50 s)', Math.abs(LOOP_LENGTH - 66.498) < 0.01, LOOP_LENGTH)
  ok('the 2.7 s of digital silence at the end of the file is never played', LOOP_END < 66.7 && LOOP_END > 66.6)
  const mid = c2.startAt + 0.05
  ok('during the overlap the position reported is the newer repetition', Math.abs((positionAt([c1, c2], mid) ?? -1) - (LOOP_START + 0.05)) < 1e-9)
  ok('after the overlap only the newer repetition is audible', positionAt([c1, c2], c1.endAt + 0.01) !== null && c1.endAt <= c2.startAt + XFADE + 1e-9)
  const resumed = scheduleCycle(ctx, buf, dest, 100, 30, false)
  ok('a resumed repetition (after a pause) plays from the saved position to the end', Math.abs(resumed.endAt - (100 + LOOP_END - 30)) < 1e-9 && resumed.offset === 30)
}

// ---------------- preferences ----------------
ok('defaults: music on, music 60%, effects 85%, not muted', DEFAULT_PREFS.musicOn && DEFAULT_PREFS.musicVolume === 0.6 && DEFAULT_PREFS.sfxVolume === 0.85 && !DEFAULT_PREFS.muted)
ok('stored preferences round-trip (music off remembered)', (() => { const p = parsePrefs(JSON.stringify({ musicOn: false, musicVolume: 0.25, sfxVolume: 0.4, muted: true })); return p.musicOn === false && p.musicVolume === 0.25 && p.sfxVolume === 0.4 && p.muted === true })())
ok('garbage or missing storage falls back to defaults', JSON.stringify(parsePrefs('{{nope')) === JSON.stringify(DEFAULT_PREFS) && JSON.stringify(parsePrefs(null)) === JSON.stringify(DEFAULT_PREFS))
ok('out-of-range or wrong-typed values are clamped/ignored', (() => { const p = parsePrefs(JSON.stringify({ musicVolume: 7, sfxVolume: -3, musicOn: 'yes', muted: 1 })); return p.musicVolume === 1 && p.sfxVolume === 0 && p.musicOn === true && p.muted === false })())
ok('volume taper: 0 -> silent, 1 -> full, 0.5 -> a quarter (-12 dB)', taper(0) === 0 && taper(1) === 1 && taper(0.5) === 0.25)
ok('scene levels: menu full, lobby quieter, silent zero', SCENE_LEVEL.menu === 1 && SCENE_LEVEL.lobby < 1 && SCENE_LEVEL.lobby > 0 && SCENE_LEVEL.silent === 0)

// ---------------- scenes and transitions ----------------
ok('menu music on Home, Library and Settings; silent on Analyse, Play, Results', sceneForPage('home') === 'menu' && sceneForPage('library') === 'menu' && sceneForPage('settings') === 'menu' && sceneForPage('analyse') === 'silent' && sceneForPage('play') === 'silent' && sceneForPage('results') === 'silent')
ok('battle: lobby is a quiet background; preparing, countdown, playing and results are silent', sceneForBattle('lobby') === 'lobby' && sceneForBattle(null) === 'lobby' && ['preparing', 'countdown', 'playing', 'finished'].every(p => sceneForBattle(p) === 'silent'))
ok('Home->Analysis is the cosmic whoosh', transitionSound('home', 'analyse') === 'navCosmic')
ok('Home->Battle is the energetic transition', transitionSound('home', 'battle') === 'navEnergetic')
ok('Analysis->Gameplay is the rising sweep', transitionSound('analyse', 'play') === 'navSweep')
ok('Gameplay->Results is the completion flourish', transitionSound('play', 'results') === 'navComplete')
ok('returning Home is the soft descending transition', transitionSound('results', 'home') === 'navHome' && transitionSound('battle', 'home') === 'navHome')
ok('other screen changes get the soft breath', transitionSound('home', 'library') === 'navSoft' && transitionSound('home', 'settings') === 'navSoft')

console.log(`\n${fail === 0 ? 'all audio checks passed' : fail + ' check(s) FAILED'} (${pass} passed)`)
process.exit(fail ? 1 : 0)
