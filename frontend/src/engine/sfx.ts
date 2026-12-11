/**
 * COSMIC GROOVE — the UI sound set, synthesised in code (no samples, nothing downloaded, so it works offline and is original).
 *
 * Character: about 70% futuristic cosmic electronic (soft sine/triangle synth voices, filtered-noise whooshes, shimmering bells,
 * a little echo) and about 30% Brazilian samba colour (a soft surdo thump, tamborim-style resonant ticks, shaker flicks).
 * Everything is deliberately quiet and short: no square-wave "arcade" bleeps, no harsh transients, peaks well below full scale.
 *
 * This file is pure DSP. It touches no browser API, so the sounds can be rendered and measured in Node (scripts/audio_check.ts).
 * The manager (uiAudio.ts) renders each one once into an AudioBuffer and plays it through its own AudioContext.
 */
export const SFX_RATE = 44100

export type SfxId =
  | 'click' | 'hover' | 'back' | 'select' | 'select2' | 'toggleOn' | 'toggleOff' | 'tick'
  | 'navCosmic' | 'navEnergetic' | 'navSweep' | 'navComplete' | 'navHome' | 'navSoft'
  | 'shuffle' | 'analysisStart' | 'analysisDone'
  | 'count3' | 'count2' | 'count1' | 'gameStart' | 'victory' | 'gameOver'

export type SfxKind = 'ui' | 'nav' | 'cue'
export type SfxMeta = { kind: SfxKind; priority: number; cooldownMs: number; peak: number; preload: boolean }

/** peak = the sample peak the rendered effect is normalised to (0..1). kind/priority/cooldown drive the "no overlapping duplicates" rules. */
export const SFX_META: Record<SfxId, SfxMeta> = {
  click:        { kind: 'ui',  priority: 2, cooldownMs: 45,  peak: 0.30, preload: true },
  hover:        { kind: 'ui',  priority: 0, cooldownMs: 70,  peak: 0.07, preload: true },
  back:         { kind: 'ui',  priority: 3, cooldownMs: 90,  peak: 0.28, preload: true },
  select:       { kind: 'ui',  priority: 3, cooldownMs: 70,  peak: 0.30, preload: true },
  select2:      { kind: 'ui',  priority: 3, cooldownMs: 70,  peak: 0.30, preload: true },
  toggleOn:     { kind: 'ui',  priority: 3, cooldownMs: 90,  peak: 0.28, preload: true },
  toggleOff:    { kind: 'ui',  priority: 3, cooldownMs: 90,  peak: 0.24, preload: true },
  tick:         { kind: 'ui',  priority: 1, cooldownMs: 55,  peak: 0.10, preload: true },
  navCosmic:    { kind: 'nav', priority: 4, cooldownMs: 250, peak: 0.30, preload: true },
  navEnergetic: { kind: 'nav', priority: 4, cooldownMs: 250, peak: 0.34, preload: true },
  navSweep:     { kind: 'nav', priority: 4, cooldownMs: 250, peak: 0.28, preload: true },
  navComplete:  { kind: 'nav', priority: 5, cooldownMs: 250, peak: 0.34, preload: false },
  navHome:      { kind: 'nav', priority: 4, cooldownMs: 250, peak: 0.24, preload: true },
  navSoft:      { kind: 'nav', priority: 3, cooldownMs: 250, peak: 0.20, preload: true },
  shuffle:      { kind: 'ui',  priority: 3, cooldownMs: 200, peak: 0.28, preload: true },
  analysisStart:{ kind: 'cue', priority: 5, cooldownMs: 300, peak: 0.26, preload: true },
  analysisDone: { kind: 'cue', priority: 5, cooldownMs: 300, peak: 0.34, preload: false },
  count3:       { kind: 'cue', priority: 6, cooldownMs: 150, peak: 0.28, preload: true },
  count2:       { kind: 'cue', priority: 6, cooldownMs: 150, peak: 0.32, preload: true },
  count1:       { kind: 'cue', priority: 6, cooldownMs: 150, peak: 0.38, preload: true },
  gameStart:    { kind: 'cue', priority: 7, cooldownMs: 300, peak: 0.50, preload: true },
  victory:      { kind: 'cue', priority: 6, cooldownMs: 500, peak: 0.38, preload: false },
  gameOver:     { kind: 'cue', priority: 6, cooldownMs: 500, peak: 0.30, preload: false },
}
export const SFX_IDS = Object.keys(SFX_META) as SfxId[]

// ----------------------------------------------------------------------------------------------------------------
// tiny DSP toolkit
// ----------------------------------------------------------------------------------------------------------------
const TAU = Math.PI * 2
const alloc = (sec: number) => new Float32Array(Math.max(1, Math.ceil(sec * SFX_RATE)))

/** deterministic noise (the same sound every time, so it can be tested) */
function rng(seed: number) {
  let s = seed >>> 0
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s / 4294967296) * 2 - 1 }
}

type Wave = 'sine' | 'tri' | 'saw'
function wave(type: Wave, ph: number): number {
  const x = ph - Math.floor(ph)
  if (type === 'sine') return Math.sin(TAU * x)
  if (type === 'tri') return 4 * Math.abs(x - 0.5) - 1
  return 2 * x - 1                                   // saw (always low-passed by the callers)
}

type Voice = {
  t0: number; dur: number; f0: number; f1?: number; type?: Wave; gain: number
  attack?: number; decay?: number            // attack seconds; exponential decay time constant (seconds)
  harm?: number[]                            // extra partial gains (2nd, 3rd, ...) for bell/pluck timbres
  vib?: [number, number]                     // [rate Hz, depth in semitone fraction]
  lp?: number                                // one-pole low-pass cutoff (Hz) to soften the voice
  swell?: boolean                            // amplitude grows instead of decaying (for risers)
}

/** add one oscillator voice (optionally gliding exponentially from f0 to f1) into the buffer */
function addVoice(buf: Float32Array, v: Voice) {
  const n0 = Math.floor(v.t0 * SFX_RATE), n = Math.floor(v.dur * SFX_RATE)
  const att = Math.max(0.0008, v.attack ?? 0.004), dec = v.decay ?? v.dur / 3
  const f1 = v.f1 ?? v.f0, type = v.type ?? 'sine'
  let ph = 0, y = 0
  const a = v.lp ? 1 - Math.exp(-TAU * v.lp / SFX_RATE) : 1
  for (let i = 0; i < n && n0 + i < buf.length; i++) {
    const t = i / SFX_RATE, u = n > 1 ? i / (n - 1) : 0
    let f = v.f0 * Math.pow(f1 / v.f0, u)
    if (v.vib) f *= Math.pow(2, (v.vib[1] / 12) * Math.sin(TAU * v.vib[0] * t))
    ph += f / SFX_RATE
    let s = wave(type, ph)
    if (v.harm) for (let h = 0; h < v.harm.length; h++) s += v.harm[h] * Math.sin(TAU * ph * (h + 2))
    y += a * (s - y)
    const e = v.swell
      ? Math.min(1, t / att) * Math.pow(Math.min(1, t / v.dur), 1.6) * (1 - Math.pow(Math.max(0, (t - (v.dur - 0.05)) / 0.05), 1))
      : Math.min(1, t / att) * Math.exp(-t / dec)
    buf[n0 + i] += v.gain * y * e
  }
}

/** band-passed noise whose centre frequency sweeps (state-variable filter): the "cosmic whoosh" body */
function addWhoosh(buf: Float32Array, o: { t0: number; dur: number; c0: number; c1: number; cMid?: number; q: number; gain: number; seed: number; shape?: number }) {
  const n0 = Math.floor(o.t0 * SFX_RATE), n = Math.floor(o.dur * SFX_RATE), r = rng(o.seed)
  let low = 0, band = 0
  for (let i = 0; i < n && n0 + i < buf.length; i++) {
    const u = i / Math.max(1, n - 1)
    // centre: c0 -> cMid (at 50%) -> c1 on a log scale
    const m = o.cMid ?? Math.sqrt(o.c0 * o.c1)
    const c = u < 0.5 ? o.c0 * Math.pow(m / o.c0, u * 2) : m * Math.pow(o.c1 / m, (u - 0.5) * 2)
    const f = 2 * Math.sin(Math.PI * Math.min(0.45, c / SFX_RATE))
    const x = r()
    low += f * band
    const high = x - low - band / o.q
    band += f * high
    const env = Math.pow(Math.sin(Math.PI * Math.pow(u, o.shape ?? 1)), 2)       // smooth bell: no clicks at either end
    buf[n0 + i] += o.gain * band * env
  }
}

/** shaker flick: high-passed noise, very short */
function addShaker(buf: Float32Array, t0: number, gain: number, seed: number, len = 0.045) {
  const n0 = Math.floor(t0 * SFX_RATE), n = Math.floor(len * SFX_RATE), r = rng(seed)
  let prev = 0
  for (let i = 0; i < n && n0 + i < buf.length; i++) {
    const x = r(), hp = x - prev; prev = x                                    // first-difference high-pass
    const t = i / SFX_RATE
    buf[n0 + i] += gain * hp * Math.min(1, t / 0.003) * Math.exp(-t / (len / 3.2)) * 0.5
  }
}

/** tamborim-style tick: a short, resonant, high-pitched knock */
function addTamborim(buf: Float32Array, t0: number, gain: number, f = 2300) {
  addVoice(buf, { t0, dur: 0.07, f0: f, f1: f * 0.86, gain, attack: 0.0008, decay: 0.012, harm: [0.35] })
}

/** soft surdo (bass drum) thump */
function addSurdo(buf: Float32Array, t0: number, gain: number, f = 120, f1 = 52, dur = 0.26) {
  addVoice(buf, { t0, dur, f0: f, f1, gain, attack: 0.002, decay: dur / 3.2, harm: [0.28] })
}

/** a little feedback echo: gives the cosmic "space" without a reverb engine. out = dry + mix * (feedback delay line) */
function addEcho(buf: Float32Array, delay: number, fb: number, mix: number, tail: number): Float32Array {
  const d = Math.floor(delay * SFX_RATE), len = buf.length + Math.floor(tail * SFX_RATE)
  const line = new Float32Array(len), out = new Float32Array(len)
  for (let i = 0; i < len; i++) {
    const x = i < buf.length ? buf[i] : 0
    line[i] = x + (i >= d ? fb * line[i - d] : 0)
    out[i] = x + (i >= d ? mix * line[i - d] : 0)
  }
  return out
}

/** cut leading/trailing silence margins, fade the edges (no clicks), normalise to the target peak */
function finish(buf: Float32Array, peak: number, trailFade = 0.012): Float32Array {
  let max = 0
  for (let i = 0; i < buf.length; i++) {
    const v = Math.tanh(buf[i] * 1.2) / Math.tanh(1.2)                       // very gentle soft clip: rounds the rare spike
    buf[i] = v
    if (Math.abs(v) > max) max = Math.abs(v)
  }
  const nIn = Math.floor(0.002 * SFX_RATE), nOut = Math.floor(trailFade * SFX_RATE)
  // find the end of the audible part so the file is not padded with silence
  let end = buf.length
  while (end > 1 && Math.abs(buf[end - 1]) < max * 0.0015) end--
  const out = buf.slice(0, Math.min(buf.length, end + nOut))
  const g = max > 0 ? peak / max : 1
  for (let i = 0; i < out.length; i++) {
    let m = g
    if (i < nIn) m *= i / nIn
    const tail = out.length - 1 - i
    if (tail < nOut) m *= 0.5 - 0.5 * Math.cos(Math.PI * tail / nOut)
    out[i] *= m
  }
  return out
}

// Notes (Hz) used by the melodic sounds: an A-minor-pentatonic / D-major-add9 colour that sits well with a cosmic pad
const N = { A3: 220, C4: 261.63, D4: 293.66, E4: 329.63, G4: 392, A4: 440, B4: 493.88, C5: 523.25, D5: 587.33, E5: 659.25, Fs5: 739.99, G5: 783.99, A5: 880, B5: 987.77, Cs6: 1108.73, D6: 1174.66, E6: 1318.51, G6: 1567.98 }

// ----------------------------------------------------------------------------------------------------------------
// the sounds
// ----------------------------------------------------------------------------------------------------------------
const RENDER: Record<SfxId, () => Float32Array> = {
  /** Button click: a soft electronic pop (a quick pitch-drop sine with a whisper of air) */
  click() {
    const b = alloc(0.12)
    addVoice(b, { t0: 0, dur: 0.09, f0: 1150, f1: 360, gain: 1, attack: 0.001, decay: 0.022 })
    addVoice(b, { t0: 0, dur: 0.05, f0: 2300, f1: 1100, gain: 0.18, attack: 0.001, decay: 0.008 })
    addShaker(b, 0, 0.10, 11, 0.02)
    return finish(b, SFX_META.click.peak)
  },
  /** Hover: a very quiet digital tick */
  hover() {
    const b = alloc(0.05)
    addVoice(b, { t0: 0, dur: 0.03, f0: 2700, gain: 1, attack: 0.0008, decay: 0.007 })
    return finish(b, SFX_META.hover.peak, 0.006)
  },
  /** Back: soft descending synth */
  back() {
    const b = alloc(0.3)
    addVoice(b, { t0: 0, dur: 0.2, f0: N.E5, f1: N.A4 * 0.92, type: 'tri', gain: 0.9, attack: 0.006, decay: 0.07, lp: 2600 })
    addVoice(b, { t0: 0.045, dur: 0.18, f0: N.A4, f1: N.D4, type: 'sine', gain: 0.7, attack: 0.006, decay: 0.07 })
    return finish(addEcho(b, 0.07, 0.4, 0.3, 0.12), SFX_META.back.peak)
  },
  /** Selection: tiny two-tone digital confirmation */
  select() {
    const b = alloc(0.22)
    addVoice(b, { t0: 0, dur: 0.1, f0: N.E5, gain: 0.9, type: 'tri', attack: 0.003, decay: 0.03, lp: 3800 })
    addVoice(b, { t0: 0.065, dur: 0.14, f0: N.B5, gain: 0.8, type: 'sine', attack: 0.003, decay: 0.045, harm: [0.2] })
    return finish(addEcho(b, 0.09, 0.35, 0.25, 0.1), SFX_META.select.peak)
  },
  /** Change difficulty: the same blip, one step brighter, so it reads as "a different choice" */
  select2() {
    const b = alloc(0.22)
    addVoice(b, { t0: 0, dur: 0.1, f0: N.G5, gain: 0.9, type: 'tri', attack: 0.003, decay: 0.03, lp: 4200 })
    addVoice(b, { t0: 0.065, dur: 0.14, f0: N.D6, gain: 0.8, type: 'sine', attack: 0.003, decay: 0.045, harm: [0.2] })
    return finish(addEcho(b, 0.09, 0.35, 0.25, 0.1), SFX_META.select2.peak)
  },
  /** Toggle on: short rising pair */
  toggleOn() {
    const b = alloc(0.18)
    addVoice(b, { t0: 0, dur: 0.07, f0: N.C5, gain: 0.9, attack: 0.002, decay: 0.022 })
    addVoice(b, { t0: 0.05, dur: 0.11, f0: N.G5, gain: 0.9, attack: 0.002, decay: 0.035, harm: [0.15] })
    return finish(b, SFX_META.toggleOn.peak)
  },
  /** Toggle off: the pair reversed and a little darker */
  toggleOff() {
    const b = alloc(0.18)
    addVoice(b, { t0: 0, dur: 0.07, f0: N.G5 * 0.9, gain: 0.9, attack: 0.002, decay: 0.022, lp: 2800 })
    addVoice(b, { t0: 0.05, dur: 0.11, f0: N.C5 * 0.9, gain: 0.9, attack: 0.002, decay: 0.035, lp: 2800 })
    return finish(b, SFX_META.toggleOff.peak)
  },
  /** Slider tick */
  tick() {
    const b = alloc(0.03)
    addVoice(b, { t0: 0, dur: 0.02, f0: 1700, gain: 1, attack: 0.0006, decay: 0.005 })
    return finish(b, SFX_META.tick.peak, 0.005)
  },
  /** Home -> Analysis: atmospheric cosmic whoosh with a soft rising fifth underneath */
  navCosmic() {
    const b = alloc(0.9)
    addWhoosh(b, { t0: 0, dur: 0.7, c0: 220, c1: 900, cMid: 2600, q: 5, gain: 1.4, seed: 21 })
    addVoice(b, { t0: 0.05, dur: 0.6, f0: N.A3, f1: N.A3 * 1.5, gain: 0.35, attack: 0.18, decay: 0.25, type: 'sine' })
    addVoice(b, { t0: 0.1, dur: 0.55, f0: N.E5 * 2, gain: 0.05, attack: 0.15, decay: 0.2, vib: [6, 0.15] })
    return finish(addEcho(b, 0.11, 0.35, 0.3, 0.2), SFX_META.navCosmic.peak, 0.02)
  },
  /** Home -> Battle: the whoosh, quicker, with a samba pulse (surdo, tamborim, shaker) */
  navEnergetic() {
    const b = alloc(0.8)
    addWhoosh(b, { t0: 0, dur: 0.46, c0: 300, c1: 1500, cMid: 3200, q: 4.5, gain: 1.3, seed: 31 })
    addSurdo(b, 0.0, 0.8)
    addTamborim(b, 0.15, 0.22); addTamborim(b, 0.30, 0.18, 2600)
    for (let k = 0; k < 4; k++) addShaker(b, 0.08 + k * 0.075, 0.08, 40 + k)
    addVoice(b, { t0: 0.18, dur: 0.4, f0: N.E5, f1: N.A5, gain: 0.12, attack: 0.05, decay: 0.2, type: 'tri', lp: 3000 })
    return finish(addEcho(b, 0.1, 0.3, 0.25, 0.15), SFX_META.navEnergetic.peak, 0.02)
  },
  /** Analysis -> Gameplay: short rising electronic sweep */
  navSweep() {
    const b = alloc(0.6)
    addVoice(b, { t0: 0, dur: 0.46, f0: 200, f1: 2400, type: 'saw', gain: 0.5, attack: 0.04, swell: true, lp: 1800 })
    addVoice(b, { t0: 0, dur: 0.46, f0: N.A4, f1: N.A5 * 1.5, type: 'sine', gain: 0.4, attack: 0.04, swell: true })
    addWhoosh(b, { t0: 0.05, dur: 0.4, c0: 500, c1: 3600, cMid: 1500, q: 6, gain: 0.7, seed: 51 })
    return finish(b, SFX_META.navSweep.peak, 0.02)
  },
  /** Gameplay -> Results: cinematic completion flourish */
  navComplete() {
    const b = alloc(2.0)
    const notes = [N.A4, N.C5, N.E5, N.B5, N.E6]
    notes.forEach((f, i) => addVoice(b, { t0: i * 0.085, dur: 0.9, f0: f, gain: 0.5, attack: 0.004, decay: 0.28, harm: [0.3, 0.12] }))
    addVoice(b, { t0: 0.12, dur: 1.2, f0: N.A3, gain: 0.35, attack: 0.25, decay: 0.55 })                // soft pad under it
    addVoice(b, { t0: 0.12, dur: 1.2, f0: N.E4, gain: 0.25, attack: 0.25, decay: 0.55 })
    addSurdo(b, 0, 0.55, 95, 48, 0.3)
    addTamborim(b, 0.34, 0.12, 2500)
    return finish(addEcho(b, 0.19, 0.45, 0.4, 0.5), SFX_META.navComplete.peak, 0.04)
  },
  /** Returning home: soft descending transition */
  navHome() {
    const b = alloc(0.6)
    addWhoosh(b, { t0: 0, dur: 0.45, c0: 1800, c1: 260, cMid: 900, q: 3.5, gain: 1.1, seed: 61, shape: 1.2 })
    addVoice(b, { t0: 0, dur: 0.4, f0: N.C5, f1: N.C5 / 2, gain: 0.4, attack: 0.02, decay: 0.14, lp: 2200 })
    return finish(addEcho(b, 0.1, 0.3, 0.25, 0.12), SFX_META.navHome.peak, 0.02)
  },
  /** any other screen change: a short, soft cosmic breath */
  navSoft() {
    const b = alloc(0.4)
    addWhoosh(b, { t0: 0, dur: 0.3, c0: 400, c1: 1100, cMid: 1700, q: 3.5, gain: 1, seed: 71 })
    return finish(b, SFX_META.navSoft.peak, 0.02)
  },
  /** New pattern: digital shuffle (a quick run of pentatonic blips and a shaker flick) */
  shuffle() {
    const b = alloc(0.6)
    const run = [N.E5, N.A4, N.G5, N.D5, N.A5, N.E5, N.B5]
    run.forEach((f, i) => addVoice(b, { t0: i * 0.052, dur: 0.07, f0: f, gain: 0.7, type: 'tri', attack: 0.002, decay: 0.02, lp: 3600 }))
    addShaker(b, 0.02, 0.1, 81); addShaker(b, 0.2, 0.1, 82); addTamborim(b, 0.37, 0.12, 2700)
    return finish(addEcho(b, 0.08, 0.35, 0.25, 0.1), SFX_META.shuffle.peak)
  },
  /** Analysis started: subtle rising synth sweep */
  analysisStart() {
    const b = alloc(1.2)
    addVoice(b, { t0: 0, dur: 0.95, f0: 170, f1: 1500, type: 'tri', gain: 0.6, attack: 0.15, swell: true, vib: [5.5, 0.12], lp: 2400 })
    addVoice(b, { t0: 0.1, dur: 0.85, f0: 340, f1: 2250, type: 'sine', gain: 0.25, attack: 0.15, swell: true })
    return finish(addEcho(b, 0.14, 0.4, 0.3, 0.25), SFX_META.analysisStart.peak, 0.03)
  },
  /** Analysis complete: a cosmic chime (a D-major add9 arpeggio of soft bells) */
  analysisDone() {
    const b = alloc(2.2)
    ;[N.D5, N.Fs5, N.A5, N.Cs6, N.E6].forEach((f, i) => addVoice(b, { t0: i * 0.1, dur: 1.4, f0: f, gain: 0.5, attack: 0.003, decay: 0.34, harm: [0.42, 0.14] }))
    addVoice(b, { t0: 0.05, dur: 1.4, f0: N.D4, gain: 0.22, attack: 0.2, decay: 0.6 })
    return finish(addEcho(b, 0.21, 0.5, 0.45, 0.6), SFX_META.analysisDone.peak, 0.04)
  },
  /** Countdown 3: calm, low */
  count3() {
    const b = alloc(0.4)
    addVoice(b, { t0: 0, dur: 0.3, f0: N.G4, gain: 0.9, attack: 0.008, decay: 0.09, harm: [0.2] })
    addSurdo(b, 0, 0.35, 100, 60, 0.18)
    return finish(b, SFX_META.count3.peak)
  },
  /** Countdown 2: a step higher, a tamborim tick joins */
  count2() {
    const b = alloc(0.4)
    addVoice(b, { t0: 0, dur: 0.3, f0: N.B4, gain: 0.9, attack: 0.006, decay: 0.09, harm: [0.3] })
    addSurdo(b, 0, 0.5, 105, 58, 0.18)
    addTamborim(b, 0.0, 0.14)
    return finish(b, SFX_META.count2.peak)
  },
  /** Countdown 1: highest and brightest, with a shaker, the most energy */
  count1() {
    const b = alloc(0.45)
    addVoice(b, { t0: 0, dur: 0.34, f0: N.E5, gain: 0.9, attack: 0.005, decay: 0.1, harm: [0.4, 0.15] })
    addVoice(b, { t0: 0, dur: 0.34, f0: N.E5 * 1.5, gain: 0.25, attack: 0.005, decay: 0.08 })
    addSurdo(b, 0, 0.7, 110, 55, 0.2)
    addTamborim(b, 0, 0.18, 2400); addShaker(b, 0.06, 0.12, 91)
    return finish(b, SFX_META.count1.peak)
  },
  /** Gameplay start: a deep cinematic pulse (sub boom with a short reversed-air swell into it) */
  gameStart() {
    const b = alloc(1.3)
    addWhoosh(b, { t0: 0, dur: 0.22, c0: 300, c1: 2400, cMid: 1200, q: 3, gain: 0.5, seed: 101, shape: 0.6 })
    addVoice(b, { t0: 0.2, dur: 1.0, f0: 82, f1: 41, gain: 1.0, attack: 0.006, decay: 0.3, harm: [0.45, 0.25, 0.1] })      // harmonics: audible on laptop speakers too
    addSurdo(b, 0.2, 0.6, 130, 55, 0.4)
    addVoice(b, { t0: 0.2, dur: 0.9, f0: N.E5 * 2, gain: 0.05, attack: 0.002, decay: 0.3 })
    return finish(b, SFX_META.gameStart.peak, 0.05)
  },
  /** Victory: a bright rising arpeggio with a samba tail (surdo + tamborim roll) */
  victory() {
    const b = alloc(2.4)
    ;[N.C5, N.E5, N.G5, N.C5 * 2, N.E6, N.G6].forEach((f, i) => addVoice(b, { t0: i * 0.075, dur: 1.0, f0: f, gain: 0.45, attack: 0.003, decay: 0.3, harm: [0.35, 0.12] }))
    const chord = 0.46
    ;[N.C5, N.E5, N.G5].forEach(f => addVoice(b, { t0: chord, dur: 1.1, f0: f, gain: 0.32, attack: 0.02, decay: 0.45, vib: [5.2, 0.08], harm: [0.2] }))
    addSurdo(b, chord, 0.6, 110, 50, 0.3)
    for (let k = 0; k < 5; k++) addTamborim(b, chord + 0.07 + k * 0.06, 0.1 + k * 0.012, 2300 + k * 90)
    return finish(addEcho(b, 0.18, 0.45, 0.35, 0.5), SFX_META.victory.peak, 0.04)
  },
  /** Game over: a short atmospheric ending (a slow minor fall, a closing air sweep, one soft thump) */
  gameOver() {
    const b = alloc(2.2)
    addVoice(b, { t0: 0, dur: 1.5, f0: N.A4, f1: N.E4 * 0.92, type: 'tri', gain: 0.5, attack: 0.05, decay: 0.6, lp: 1800, vib: [4.5, 0.1] })
    addVoice(b, { t0: 0.03, dur: 1.5, f0: N.C5, f1: N.G4 * 0.95, type: 'sine', gain: 0.35, attack: 0.05, decay: 0.6 })
    addWhoosh(b, { t0: 0.1, dur: 1.3, c0: 1600, c1: 180, cMid: 700, q: 3, gain: 0.5, seed: 111, shape: 1.3 })
    addSurdo(b, 0.0, 0.45, 90, 44, 0.35)
    return finish(addEcho(b, 0.23, 0.5, 0.4, 0.5), SFX_META.gameOver.peak, 0.05)
  },
}

const cache = new Map<SfxId, Float32Array>()
/** Render (and memoise) one effect. Pure and deterministic. */
export function renderSfx(id: SfxId): Float32Array {
  let r = cache.get(id)
  if (!r) { r = RENDER[id](); cache.set(id, r) }
  return r
}
