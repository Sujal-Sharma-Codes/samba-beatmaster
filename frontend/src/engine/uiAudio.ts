/**
 * UI audio manager: the ONE place that plays the menu soundtrack ("Gravity Parade") and the COSMIC GROOVE interface sounds.
 *
 * Design rules (see docs/v5.1-stability-cosmic-audio/AUDIO_NOTES.md):
 *  - It is an application-level singleton, not a component: screens come and go, the soundtrack does not restart.
 *  - It owns its OWN AudioContext. The timing-critical game audio (engine/audio.ts: the song being played, the shared battle start,
 *    hit sounds, voice) is never routed through it, never shares a clock with it, and is never touched by it.
 *  - The context is created lazily and never when it is not needed (music off + no sound played = no context).
 *  - While a run is live (`gameplay`), only the countdown/start/finish cues may sound; clicks and hovers are silent.
 *  - Browsers may refuse to start audio before the first user gesture. That is detected (`blocked`), an "Enable Music" control is
 *    shown, and everything starts on the first permitted gesture. Nothing here tries to bypass that restriction.
 */
import { levelsFromSpectrum } from './menuEnv'
import { SFX_IDS, SFX_META, SFX_RATE, renderSfx } from './sfx'
import type { SfxId } from './sfx'
import { LOOP_START, XFADE, nextStart, positionAt, scheduleCycle } from './musicLoop'
import type { Cycle } from './musicLoop'
import { DEFAULT_PREFS, PREFS_KEY, SCENE_LEVEL, clamp01, parsePrefs, taper } from './audioPrefs'
import type { AudioPrefs, Scene } from './audioPrefs'

export type { Scene, AudioPrefs } from './audioPrefs'
export type AudioSnapshot = { prefs: AudioPrefs; blocked: boolean; musicError: string | null; musicPlaying: boolean; scene: Scene }

export { PREFS_KEY, DEFAULT_PREFS, SCENE_LEVEL, taper, parsePrefs }
export const MUSIC_URL = `${import.meta.env.BASE_URL}audio/gravity_parade.mp3`

const readStore = (k: string): string | null => { try { return localStorage.getItem(k) } catch { return null } }
const DEBUG = (() => { try { return import.meta.env.DEV || localStorage.getItem('sb.audioDebug') === '1' } catch { return false } })()

type Voice = { id: SfxId; kind: 'ui' | 'nav' | 'cue'; priority: number; until: number }
type Listener = () => void

export class UiAudio {
  prefs: AudioPrefs = parsePrefs(readStore(PREFS_KEY))
  scene: Scene = 'menu'
  gameplay = false

  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private musicBus: GainNode | null = null
  private sfxBus: GainNode | null = null
  private analyser: { music: AnalyserNode; sfx: AnalyserNode } | null = null
  private menuAn: AnalyserNode | null = null
  private menuBins: Uint8Array<ArrayBuffer> | null = null

  private musicBuf: AudioBuffer | null = null
  private musicLoading: Promise<void> | null = null
  private musicError: string | null = null
  private cycles: Cycle[] = []
  private playing = false
  private resumePos = 0                    // where in the song to continue after a pause (s)
  private token = 0                        // invalidates callbacks of a stopped playback
  private stopTimer: number | null = null
  private everStarted = false

  private sfxBuf = new Map<SfxId, AudioBuffer>()
  private building = false
  private voices: Voice[] = []
  private lastAt = new Map<SfxId, number>()
  private lastUi = { priority: -1, t: 0 }
  private lastAny = 0
  private lastGesture = 0
  private listeners = new Set<Listener>()
  private snap: AudioSnapshot
  private disposers: Array<() => void> = []
  /** counters for the tests: how many times each thing really happened */
  readonly stats = { musicStarts: 0, cyclesScheduled: 0, sfxPlayed: 0, sfxDropped: 0, ctxCreated: 0 }
  /** the last 300 effects that actually sounded (for the tests and for debugging) */
  readonly log: Array<{ id: SfxId; t: number; gameplay: boolean }> = []

  constructor() { this.snap = this.makeSnap() }

  // ---------------------------------------------------------------------------------------------------------- React binding
  subscribe = (fn: Listener) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getSnapshot = () => this.snap
  private makeSnap(): AudioSnapshot {
    const blocked = this.prefs.musicOn && this.scene !== 'silent' && this.ctx !== null && this.ctx.state !== 'running'
    return { prefs: this.prefs, blocked, musicError: this.musicError, musicPlaying: this.playing, scene: this.scene }
  }
  private changed() {
    const n = this.makeSnap(), o = this.snap
    if (n.prefs !== o.prefs || n.blocked !== o.blocked || n.musicError !== o.musicError || n.musicPlaying !== o.musicPlaying || n.scene !== o.scene) {
      this.snap = n; this.listeners.forEach(f => f())
    }
  }

  // ---------------------------------------------------------------------------------------------------------- context
  /** Create the context on demand. Returns null when the browser has no Web Audio or refuses to create one (never throws). */
  private ensureCtx(): AudioContext | null {
    if (this.ctx) return this.ctx
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AC) return null
      const ctx = new AC({ latencyHint: 'interactive' })
      this.ctx = ctx; this.stats.ctxCreated++
      const master = ctx.createGain(), music = ctx.createGain(), sfx = ctx.createGain()
      master.gain.value = this.prefs.muted ? 0 : 1
      music.gain.value = 0
      sfx.gain.value = taper(this.prefs.sfxVolume)
      music.connect(master); sfx.connect(master); master.connect(ctx.destination)
      this.master = master; this.musicBus = music; this.sfxBus = sfx
      if (DEBUG) {
        const mk = (n: AudioNode) => { const a = ctx.createAnalyser(); a.fftSize = 2048; n.connect(a); return a }
        this.analyser = { music: mk(music), sfx: mk(sfx) }
      }
      ctx.addEventListener('statechange', () => { this.changed(); this.reconcile() })
      void this.buildSfxQueue()
      return ctx
    } catch (e) {
      console.warn('[ui-audio] could not create an AudioContext:', e)
      return null
    }
  }

  /**
   * Try to start audio. Safe to call any time. Called on launch (an attempt) and on every user gesture until the context runs.
   * If the browser refuses (autoplay policy) the context stays suspended, `blocked` becomes true and the Enable Music control shows.
   */
  async unlock(): Promise<void> {
    if (!this.prefs.musicOn && !this.ctx) return                     // music is off: do not create a context just for this
    const ctx = this.ensureCtx()
    if (!ctx) return
    if (ctx.state === 'suspended') {
      try { await Promise.race([ctx.resume(), new Promise<void>(r => setTimeout(r, 400))]) } catch (e) { console.warn('[ui-audio] resume failed:', e) }
    }
    this.changed(); this.reconcile()
  }

  /** The launch attempt: create the context, try to play. Nothing is hidden if the browser says no. */
  attemptOnLaunch() { void this.unlock() }

  // ---------------------------------------------------------------------------------------------------------- music
  private musicTarget(): number {
    return taper(this.prefs.musicVolume) * SCENE_LEVEL[this.scene]
  }
  private wantMusic() { return this.prefs.musicOn && this.scene !== 'silent' }

  private async loadMusic(): Promise<void> {
    if (this.musicBuf || this.musicLoading || this.musicError) return this.musicLoading ?? undefined
    const ctx = this.ctx
    if (!ctx) return
    this.musicLoading = (async () => {
      try {
        const res = await fetch(MUSIC_URL)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        this.musicBuf = await ctx.decodeAudioData(await res.arrayBuffer())
        this.musicError = null
      } catch (e) {
        this.musicError = `The menu music could not be loaded (${(e as Error).message}).`
        console.warn('[ui-audio]', this.musicError)
      } finally { this.musicLoading = null; this.changed(); this.reconcile() }
    })()
    return this.musicLoading
  }

  /**
   * Smoothly move a gain to `target`, about 99% of the way after `sec` seconds. setTargetAtTime starts from wherever the gain is right
   * now, so it needs no read of the (possibly stale) current value and can be interrupted by a new change at any moment.
   */
  private glide(param: AudioParam | undefined, target: number, sec: number) {
    const ctx = this.ctx
    if (!param || !ctx) return
    const t = ctx.currentTime
    param.cancelScheduledValues(t)
    if (sec <= 0) param.setValueAtTime(target, t); else param.setTargetAtTime(target, t, sec / 5)
  }
  private fadeMusic(target: number, sec: number) { this.glide(this.musicBus?.gain, target, sec) }

  private startMusic() {
    const ctx = this.ctx, buf = this.musicBuf, bus = this.musicBus
    if (!ctx || !buf || !bus || this.playing) return                  // exactly one playback at any time
    const token = ++this.token
    const t0 = ctx.currentTime + 0.05
    const first = scheduleCycle(ctx, buf, bus, t0, this.resumePos, false)
    this.cycles = [first]; this.stats.cyclesScheduled++
    this.chain(first, token)
    this.queueNext(first, token)
    this.playing = true; this.stats.musicStarts++
    this.changed()
  }

  /** when a repetition has finished, schedule the one after the next, so there are always two ahead (current + upcoming) */
  private chain(c: Cycle, token: number) {
    c.src.onended = () => {
      if (token !== this.token || !this.playing) return
      this.cycles = this.cycles.filter(x => x !== c)
      try { c.src.disconnect(); c.gain.disconnect() } catch { /* already gone */ }
      const last = this.cycles[this.cycles.length - 1]
      if (last) this.queueNext(last, token)
    }
  }
  private queueNext(after: Cycle, token: number) {
    const ctx = this.ctx, buf = this.musicBuf, bus = this.musicBus
    if (!ctx || !buf || !bus || token !== this.token) return
    const startAt = Math.max(nextStart(after), ctx.currentTime + 0.02)
    const c = scheduleCycle(ctx, buf, bus, startAt, LOOP_START, true)
    this.cycles.push(c); this.stats.cyclesScheduled++
    this.chain(c, token)
  }

  private stopMusic() {
    if (!this.playing) return
    const ctx = this.ctx
    if (ctx) this.resumePos = positionAt(this.cycles, ctx.currentTime) ?? this.resumePos
    this.token++
    for (const c of this.cycles) {
      c.src.onended = null
      try { c.src.stop() } catch { /* not started yet or already stopped */ }
      try { c.src.disconnect(); c.gain.disconnect() } catch { /* ignore */ }
    }
    this.cycles = []; this.playing = false
    this.changed()
  }

  /** Bring playback in line with: preferences, scene, context state. Idempotent: calling it often is harmless and never restarts the song. */
  private reconcile() {
    const ctx = this.ctx
    if (!ctx) return
    if (this.stopTimer !== null) { clearTimeout(this.stopTimer); this.stopTimer = null }
    if (this.wantMusic()) {
      if (ctx.state !== 'running') return
      if (!this.musicBuf) { void this.loadMusic(); return }
      const wasPlaying = this.playing
      if (!wasPlaying) {
        this.fadeMusic(0, 0)
        this.startMusic()
      }
      const fade = !wasPlaying ? (this.everStarted ? 1.0 : 1.8) : this.fadeSeconds
      this.everStarted = true
      this.fadeMusic(this.musicTarget(), fade)
      this.fadeSeconds = 0.6
    } else if (this.playing) {
      this.fadeMusic(0, this.fadeSeconds)
      const ms = this.fadeSeconds * 1000 + 80, tk = this.token
      this.stopTimer = window.setTimeout(() => { this.stopTimer = null; if (tk === this.token && !this.wantMusic()) this.stopMusic() }, ms)
      this.fadeSeconds = 0.6
    }
  }
  private fadeSeconds = 0.6

  // ---------------------------------------------------------------------------------------------------------- scenes
  setScene(scene: Scene, fadeSec = 0.7) {
    if (scene === this.scene) return
    this.scene = scene; this.fadeSeconds = fadeSec
    this.changed(); this.reconcile()
  }
  /** A live run (single-player or battle) is in progress: no interface sounds except the run's own cues. */
  setGameplay(on: boolean) { this.gameplay = on }

  // ---------------------------------------------------------------------------------------------------------- preferences
  private savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs)) } catch { /* storage unavailable: still works for this session */ }
  }
  private setPrefs(p: Partial<AudioPrefs>) {
    this.prefs = { ...this.prefs, ...p }; this.savePrefs(); this.changed()
  }
  setMusicOn(on: boolean) {
    this.setPrefs({ musicOn: on }); this.fadeSeconds = on ? 1.0 : 0.5
    if (on) void this.unlock(); else this.reconcile()
  }
  setMusicVolume(v: number) {
    this.setPrefs({ musicVolume: clamp01(v, this.prefs.musicVolume) })
    if (this.playing) this.fadeMusic(this.musicTarget(), 0.04)       // immediate (a 40 ms ramp avoids zipper noise)
  }
  setSfxVolume(v: number) {
    this.setPrefs({ sfxVolume: clamp01(v, this.prefs.sfxVolume) })
    this.glide(this.sfxBus?.gain, taper(this.prefs.sfxVolume), 0.05)
  }
  setMuted(m: boolean) {
    this.setPrefs({ muted: m })
    this.glide(this.master?.gain, m ? 0 : 1, 0.08)
  }

  // ---------------------------------------------------------------------------------------------------------- sound effects
  /** Render the effects into AudioBuffers a few at a time, yielding to the browser in between: never blocks the main thread. */
  private async buildSfxQueue() {
    if (this.building) return
    this.building = true
    const order = [...SFX_IDS].sort((a, b) => Number(SFX_META[b].preload) - Number(SFX_META[a].preload))
    for (const id of order) {
      this.bufferFor(id)
      await new Promise<void>(r => setTimeout(r, 0))
      if (!this.ctx) break
    }
    this.building = false
  }
  private bufferFor(id: SfxId): AudioBuffer | null {
    const ctx = this.ctx
    if (!ctx) return null
    let b = this.sfxBuf.get(id)
    if (!b) {
      try {
        const data = renderSfx(id)
        b = ctx.createBuffer(1, data.length, SFX_RATE)
        b.copyToChannel(data as Float32Array<ArrayBuffer>, 0)
        this.sfxBuf.set(id, b)
      } catch (e) { console.warn(`[ui-audio] could not prepare sound "${id}":`, e); return null }
    }
    return b
  }

  recentlyPlayed(id: SfxId, withinMs: number) { return performance.now() - (this.lastAt.get(id) ?? -1e9) < withinMs }

  /** Play one interface sound. Returns whether it sounded. Never throws; silently does nothing when audio is unavailable. */
  play(id: SfxId): boolean {
    const meta = SFX_META[id]
    if (this.prefs.muted || this.prefs.sfxVolume <= 0) return this.dropped()
    if (this.gameplay && meta.kind !== 'cue') return this.dropped()
    // during a live run the context is only used if it already exists (never created in the middle of a match)
    const ctx = this.gameplay ? this.ctx : this.ensureCtx()
    if (!ctx || !this.sfxBus) return this.dropped()
    const now = performance.now()
    if (ctx.state !== 'running') {
      if (now - this.lastGesture > 600) return this.dropped()          // only the very first sound after a gesture may wait for the resume
      void ctx.resume().catch(() => undefined)
    }
    if (now - (this.lastAt.get(id) ?? -1e9) < meta.cooldownMs) return this.dropped()
    if (meta.kind === 'ui' && now - this.lastUi.t < 35 && this.lastUi.priority >= meta.priority) return this.dropped()
    if (id === 'hover' && now - this.lastAny < 150) return this.dropped()
    this.voices = this.voices.filter(v => v.until > now)
    if (this.voices.length >= 6 && meta.priority <= 2) return this.dropped()
    const buf = this.bufferFor(id)
    if (!buf) return this.dropped()
    try {
      const src = ctx.createBufferSource(); src.buffer = buf; src.connect(this.sfxBus); src.start()
      src.onended = () => { try { src.disconnect() } catch { /* ignore */ } }
    } catch (e) { console.warn(`[ui-audio] could not play "${id}":`, e); return false }
    this.voices.push({ id, kind: meta.kind, priority: meta.priority, until: now + buf.duration * 1000 })
    this.lastAt.set(id, now); this.lastAny = now
    if (meta.kind === 'ui') this.lastUi = { priority: meta.priority, t: now }
    this.stats.sfxPlayed++
    this.log.push({ id, t: now, gameplay: this.gameplay }); if (this.log.length > 300) this.log.shift()
    return true
  }
  private dropped(): false { this.stats.sfxDropped++; return false }

  /** Countdown cue for 3, 2, 1. */
  countdown(n: number) { return this.play(n >= 3 ? 'count3' : n === 2 ? 'count2' : 'count1') }
  /**
   * Bass and overall level of the menu soundtrack, for the 3D menu backdrop. A read-only tap on the music bus (an AnalyserNode that is not connected to the
   * speakers), created the first time it is asked for, so the sound itself is never touched. Null when the music is not actually playing.
   */
  menuLevels(): { bass: number; level: number } | null {
    const ctx = this.ctx
    if (!ctx || !this.musicBus || !this.playing || ctx.state !== 'running') return null
    if (!this.menuAn) { const a = ctx.createAnalyser(); a.fftSize = 1024; a.smoothingTimeConstant = 0.7; this.musicBus.connect(a); this.menuAn = a; this.menuBins = new Uint8Array(new ArrayBuffer(a.frequencyBinCount)) }
    this.menuAn.getByteFrequencyData(this.menuBins!)
    return levelsFromSpectrum(this.menuBins!, ctx.sampleRate, 1024)
  }
  /** noteGesture(): called by the document listeners so the first click's sound is not lost while the browser resumes the context */
  noteGesture() { this.lastGesture = performance.now() }

  // ---------------------------------------------------------------------------------------------------------- test / debug access
  debug() {
    const rms = (a: AnalyserNode | undefined) => {
      if (!a) return null
      const d = new Float32Array(a.fftSize); a.getFloatTimeDomainData(d)
      let s = 0; for (const v of d) s += v * v
      return Math.sqrt(s / d.length)
    }
    return {
      ctxState: this.ctx?.state ?? 'none', scene: this.scene, gameplay: this.gameplay, musicPlaying: this.playing,
      musicGain: this.musicBus?.gain.value ?? null, sfxGain: this.sfxBus?.gain.value ?? null, masterGain: this.master?.gain.value ?? null,
      liveMusicSources: this.cycles.length, cycles: this.cycles.map(c => ({ start: c.startAt, end: c.endAt, offset: c.offset })),
      now: this.ctx?.currentTime ?? null, position: this.ctx ? positionAt(this.cycles, this.ctx.currentTime) : null,
      musicLoaded: !!this.musicBuf, musicError: this.musicError, prefs: this.prefs, stats: { ...this.stats },
      sfxBuilt: this.sfxBuf.size, musicRms: rms(this.analyser?.music), sfxRms: rms(this.analyser?.sfx), blocked: this.snap.blocked, xfade: XFADE,
    }
  }


  /** Test hook: restart the soundtrack at a given song position (e.g. just before the loop point). */
  debugRestartAt(pos: number) { this.stopMusic(); this.resumePos = pos; this.reconcile() }

  /**
   * Test hook: render the loop seam OFFLINE (faster than real time) with the real file and the real scheduler, and measure it,
   * next to a plain `loop = true` style loop of the whole file for comparison. Returns numbers only.
   */
  async renderSeamReport() {
    const rate = 44100
    const raw = await (await fetch(MUSIC_URL)).arrayBuffer()
    const buf = await new OfflineAudioContext(2, rate, rate).decodeAudioData(raw)
    const mono = (o: AudioBuffer) => { const a = o.getChannelData(0), b = o.getChannelData(1), m = new Float32Array(a.length); for (let i = 0; i < m.length; i++) m[i] = (a[i] + b[i]) / 2; return m }
    const measure = (m: Float32Array, seam: number) => {
      const win = Math.floor(0.01 * rate), db: number[] = []
      const from = Math.max(0, Math.floor((seam - 1.5) * rate)), to = Math.min(m.length - win, Math.floor((seam + 1.5) * rate))
      for (let i = from; i < to; i += win) { let e = 0; for (let k = 0; k < win; k++) e += m[i + k] * m[i + k]; db.push(10 * Math.log10(e / win + 1e-12)) }
      let minDb = 1e9, maxStep = 0
      for (let i = 0; i < db.length; i++) { minDb = Math.min(minDb, db[i]); if (i) maxStep = Math.max(maxStep, Math.abs(db[i] - db[i - 1])) }
      const jump = (a: number, b: number) => { let mx = 0; for (let i = Math.max(1, Math.floor(a * rate)); i < Math.min(m.length, Math.floor(b * rate)); i++) mx = Math.max(mx, Math.abs(m[i] - m[i - 1])); return mx }
      const ref: number[] = []; for (let i = Math.floor((seam - 3) * rate); i < Math.floor((seam - 1) * rate); i++) ref.push(Math.abs(m[i] - m[i - 1]))
      ref.sort((x, y) => x - y)
      return { minDb: +minDb.toFixed(1), maxStepDb: +maxStep.toFixed(1), seamMaxJump: +jump(seam - 0.1, seam + 0.1).toFixed(4), normalMaxJump: +ref[ref.length - 1].toFixed(4), normalP999Jump: +ref[Math.floor(ref.length * 0.999)].toFixed(4), windows: db.length }
    }
    // ours: the 4th-from-last second of the audible music, crossfade into the head
    const off1 = new OfflineAudioContext(2, rate * 14, rate)
    const c1 = scheduleCycle(off1, buf, off1.destination, 0, 58, false)
    const c2 = scheduleCycle(off1, buf, off1.destination, nextStart(c1), LOOP_START, true)
    const ours = measure(mono(await off1.startRendering()), c2.startAt + XFADE / 2)
    // naive: loop the whole 69.4 s file as is
    const off2 = new OfflineAudioContext(2, rate * 16, rate)
    const s1 = off2.createBufferSource(); s1.buffer = buf; s1.connect(off2.destination); s1.start(0, 58)
    const s2 = off2.createBufferSource(); s2.buffer = buf; s2.connect(off2.destination); s2.start(buf.duration - 58)
    const naive = measure(mono(await off2.startRendering()), buf.duration - 58)
    return { fileSeconds: buf.duration, ours, naive }
  }

  // ---------------------------------------------------------------------------------------------------------- document wiring
  /** Install the document-level listeners (button sounds, hover, sliders, switches, first-gesture unlock). Idempotent. */
  install(doc: Document = document) {
    if (this.disposers.length) return
    const on = <K extends keyof DocumentEventMap>(t: K, fn: (e: DocumentEventMap[K]) => void) => {
      doc.addEventListener(t, fn, true); this.disposers.push(() => doc.removeEventListener(t, fn, true))
    }
    const unlockers = ['pointerdown', 'keydown', 'touchend'] as const
    const unlockFn = () => {
      this.noteGesture()
      if (this.ctx?.state === 'running' && (!this.wantMusic() || this.playing || this.musicError)) return
      void this.unlock()
    }
    let pointerHandled = -1e9
    unlockers.forEach(t => on(t, unlockFn))
    on('pointerdown', e => {
      if (e.button !== 0) return
      const s = classify(e.target)
      if (s) this.play(s)
      pointerHandled = performance.now()
    })
    on('click', e => {                                                    // keyboard activation (Enter/Space) has detail 0
      if (e.detail !== 0 || performance.now() - pointerHandled < 400) return
      const s = classify(e.target)
      if (s) this.play(s)
    })
    on('change', e => {
      const t = e.target
      if (t instanceof HTMLInputElement && t.type === 'checkbox') this.play(t.checked ? 'toggleOn' : 'toggleOff')
    })
    on('input', e => {
      const t = e.target
      if (t instanceof HTMLInputElement && t.type === 'range') this.play('tick')
    })
    const fine = typeof matchMedia === 'function' ? matchMedia('(hover: hover) and (pointer: fine)') : null
    on('pointerover', e => {
      if (e.pointerType !== 'mouse' || !fine?.matches) return
      const el = hoverTarget(e.target)
      if (!el || el === hoverTarget(e.relatedTarget)) return
      if (classify(el)) this.play('hover')
    })
  }

  dispose() {
    this.disposers.forEach(f => f()); this.disposers = []
    if (this.stopTimer !== null) clearTimeout(this.stopTimer)
    this.stopMusic()
    void this.ctx?.close().catch(() => undefined)
    this.ctx = null
  }
}

// ------------------------------------------------------------------------------------------------------------ which sound for which element
const CTRL = 'button, [role="button"], summary, [data-sfx]'
function hoverTarget(t: EventTarget | null): Element | null { return t instanceof Element ? t.closest(CTRL) : null }

const BACK_RE = /^\s*(←\s*)?(back|leave|cancel|close|dismiss|exit)\b/i
/** Decide which interface sound an element makes. null = none. Exported for the tests. */
export function classify(target: EventTarget | null): SfxId | null {
  if (!(target instanceof Element)) return null
  const el = target.closest(CTRL) as HTMLElement | null
  if (!el) return null
  if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return null
  const tag = el.dataset.sfx
  if (tag) return tag === 'none' ? null : (tag as SfxId)
  if (el.classList.contains('nav-item')) return el.getAttribute('aria-current') === 'page' ? 'click' : null   // a page change plays its own transition sound
  if (el.closest('.seg')) return 'select'
  const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim()
  if (BACK_RE.test(label)) return 'back'
  return 'click'
}

export const ui = new UiAudio()
if (typeof window !== 'undefined') {
  if (DEBUG) (window as unknown as { __sambaAudio: UiAudio }).__sambaAudio = ui
  const hot = (import.meta as unknown as { hot?: { dispose: (f: () => void) => void } }).hot
  hot?.dispose(() => ui.dispose())
}

export { SFX_IDS }
