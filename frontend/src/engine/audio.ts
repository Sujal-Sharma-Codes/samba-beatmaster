/**
 * Audio engine built on the Web Audio clock.
 *
 * Why not <audio>.currentTime? It updates in coarse steps and ignores output
 * latency, which makes rhythm-game timing feel off. AudioContext time is
 * sample-accurate, and getOutputTimestamp() tells us which context time is
 * actually leaving the speakers right now, so "heard position" = what the
 * player is hearing, not what has merely been queued.
 */

type Listener = () => void

export class AudioEngine {
  ctx: AudioContext | null = null
  buffer: AudioBuffer | null = null
  duration = 0
  loadedId: string | null = null

  private source: AudioBufferSourceNode | null = null
  private startCtx = 0        // context time when playback (re)started
  private startOffset = 0     // song position at that moment
  private _playing = false
  private pausedAt = 0
  private listeners = new Set<Listener>()
  private clickTimer: number | null = null
  private clickBeats: number[] = []
  private clickIdx = 0
  private songGain: GainNode | null = null
  private loadSeq = 0
  private noiseBuffer: AudioBuffer | null = null

  /** Must be called from a user gesture at least once. */
  ensure(): AudioContext {
    if (!this.ctx) this.ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  onChange(fn: Listener) { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  private emit() { this.listeners.forEach(f => f()) }

  get playing() { return this._playing }

  async load(id: string, url: string): Promise<void> {
    if (this.loadedId === id && this.buffer) return
    const seq = ++this.loadSeq
    this.stop()
    const ctx = this.ensure()
    const res = await fetch(url)
    if (!res.ok) throw new Error('Could not fetch the audio for this track.')
    const data = await res.arrayBuffer()
    if (seq !== this.loadSeq) return
    const buf = await ctx.decodeAudioData(data)
    if (seq !== this.loadSeq) return
    this.buffer = buf
    this.duration = buf.duration
    this.loadedId = id
    this.pausedAt = 0
    this.emit()
  }

  unload() { this.stop(); this.buffer = null; this.loadedId = null; this.duration = 0 }

  /** Context-time -> "what is being heard" conversion, using the output timestamp when available. */
  private outputCtxTime(perfNow: number): number {
    const ctx = this.ctx
    if (!ctx) return 0
    if (typeof ctx.getOutputTimestamp === 'function') {
      const ts = ctx.getOutputTimestamp()
      if (ts.contextTime !== undefined && ts.performanceTime !== undefined && ts.performanceTime > 0) {
        return ts.contextTime + (perfNow - ts.performanceTime) / 1000
      }
    }
    const lat = (ctx.outputLatency ?? 0) || ctx.baseLatency || 0
    return ctx.currentTime - lat + (perfNow - performance.now()) / 1000
  }

  /** Song position (s) being heard at performance.now()-style timestamp. */
  heardAt(perfNow: number = performance.now()): number {
    if (!this._playing || !this.ctx) return this.pausedAt
    const pos = this.startOffset + (this.outputCtxTime(perfNow) - this.startCtx)
    return Math.min(Math.max(pos, 0), this.duration)
  }

  /** Same as heardAt but for the song position where playback is paused/seeked. */
  get position() { return this.heardAt() }

  play(from?: number) {
    if (!this.buffer) return
    const ctx = this.ensure()
    this.killSource()
    const start = Math.min(Math.max(from ?? this.pausedAt, 0), Math.max(0, this.duration - 0.05))
    const src = ctx.createBufferSource()
    src.buffer = this.buffer
    if (!this.songGain) { this.songGain = ctx.createGain(); this.songGain.connect(ctx.destination) }
    src.connect(this.songGain)
    const when = ctx.currentTime + 0.06
    src.start(when, start)
    src.onended = () => {
      if (this.source === src && this._playing) {
        this._playing = false
        this.pausedAt = this.duration
        this.stopClicks()
        this.emit()
      }
    }
    this.source = src
    this.startCtx = when
    this.startOffset = start
    this._playing = true
    this.restartClicks()
    this.emit()
  }

  /**
   * Online Battle: start the song so that song position 0 is HEARD at `perfZero` (a performance.now() value derived from the
   * server's shared start time). It uses the same output-timestamp mapping as heardAt(), so what the player hears and the
   * position the game logic reads agree by construction, whatever the output latency the browser reports.
   * Returns how far in the future the start could still be queued (`leadSec`, negative when `perfZero` is already past).
   * If the start is still in the future the audio is simply scheduled; if it is past and `allowLate` is true (a reconnect
   * or reload in the middle of a match) playback begins at the position the shared timeline is at. Otherwise nothing starts.
   */
  scheduleAtPerf(perfZero: number, allowLate = false, base = 0, len: number | null = null): { started: boolean; leadSec: number; ctxRunning: boolean } {
    const ctx = this.ensure()
    const running = ctx.state === 'running'
    if (!this.buffer) return { started: false, leadSec: NaN, ctxRunning: running }
    const whenZero = this.outputCtxTime(perfZero)          // context time at which sample 0 must be rendered
    const lead = whenZero - ctx.currentTime
    if (!running || (lead < 0.02 && !allowLate)) return { started: false, leadSec: lead, ctxRunning: running }
    this.killSource()
    const src = ctx.createBufferSource()
    src.buffer = this.buffer
    if (!this.songGain) { this.songGain = ctx.createGain(); this.songGain.connect(ctx.destination) }
    src.connect(this.songGain)
    const when = Math.max(whenZero, ctx.currentTime + 0.06)
    const into = when - whenZero                            // 0 for an on-time start, else how far into the part we join
    const offset = base + into                              // `base`: where the shared part begins inside the song (0 = whole song)
    if (offset >= this.duration - 0.05 || (len != null && into >= len - 0.05)) return { started: false, leadSec: lead, ctxRunning: running }
    src.start(when, offset)
    if (len != null) src.stop(when + Math.max(0.05, len - into))   // a battle part ends where the part ends
    src.onended = () => {
      if (this.source === src && this._playing) { this._playing = false; this.pausedAt = this.duration; this.stopClicks(); this.emit() }
    }
    this.source = src
    this.startCtx = when
    this.startOffset = offset
    this._playing = true
    this.emit()
    return { started: true, leadSec: lead, ctxRunning: running }
  }

  /** Context-time of what is leaving the speakers at `perfNow`, as the game reads it (exposed for the sync measurements). */
  ctxTimeAtPerf(perfNow: number): number { return this.outputCtxTime(perfNow) }
  get ctxState(): string { return this.ctx?.state ?? 'none' }

  pause() {
    if (!this._playing) return
    this.pausedAt = this.heardAt()
    this.killSource()
    this._playing = false
    this.stopClicks()
    this.emit()
  }

  toggle() { this._playing ? this.pause() : this.play() }

  seek(t: number) {
    const clamped = Math.min(Math.max(t, 0), this.duration)
    if (this._playing) this.play(clamped)
    else { this.pausedAt = clamped; this.emit() }
  }

  stop() {
    this.killSource()
    this._playing = false
    this.pausedAt = 0
    this.stopClicks()
    this.emit()
  }

  private killSource() {
    if (this.source) {
      this.source.onended = null
      try { this.source.stop() } catch { /* already stopped */ }
      this.source.disconnect()
      this.source = null
    }
  }

  // ---- short synthesized sounds ------------------------------------------
  private blip(atCtx: number, freq: number, dur: number, gain: number, type: OscillatorType = 'square') {
    const ctx = this.ensure()
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = type
    osc.frequency.value = freq
    g.gain.setValueAtTime(0, atCtx)
    g.gain.linearRampToValueAtTime(gain, atCtx + 0.002)
    g.gain.exponentialRampToValueAtTime(0.0001, atCtx + dur)
    osc.connect(g).connect(ctx.destination)
    osc.start(atCtx)
    osc.stop(atCtx + dur + 0.02)
  }

  /** Dip the song under a spoken line, then bring it back. */
  duck(seconds: number) {
    const ctx = this.ensure()
    if (!this.songGain) return
    const g = this.songGain.gain, t = ctx.currentTime
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t)
    g.linearRampToValueAtTime(0.45, t + 0.05)
    g.setValueAtTime(0.45, t + 0.05 + seconds)
    g.linearRampToValueAtTime(1, t + 0.05 + seconds + 0.35)
  }

  /** A pitch glide on one oscillator (used for the deep drops and the rising shimmer). */
  private glide(atCtx: number, f0: number, f1: number, dur: number, gain: number, type: OscillatorType = 'sine') {
    const ctx = this.ensure()
    const osc = ctx.createOscillator(), g = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(f0, atCtx)
    osc.frequency.exponentialRampToValueAtTime(f1, atCtx + dur)
    g.gain.setValueAtTime(0, atCtx)
    g.gain.linearRampToValueAtTime(gain, atCtx + 0.015)
    g.gain.exponentialRampToValueAtTime(0.0001, atCtx + dur)
    osc.connect(g).connect(ctx.destination)
    osc.start(atCtx); osc.stop(atCtx + dur + 0.03)
  }

  /** Hit sound per grade. The two top grades add a deep sub drop under a high shimmer. */
  hitSound(grade: 'ANOMALY' | 'EXCEPTIONAL' | 'PERFECT' | 'GREAT' | 'GOOD') {
    const t = this.ensure().currentTime
    if (grade === 'ANOMALY') {
      this.glide(t, 90, 32, 0.9, 0.3)                       // deep drop
      this.glide(t, 300, 3400, 0.4, 0.05, 'sawtooth')       // rising sweep
      this.blip(t + 0.05, 2637, 0.5, 0.06, 'triangle'); this.blip(t + 0.12, 3520, 0.6, 0.05, 'sine'); this.blip(t + 0.2, 4186, 0.7, 0.04, 'sine')
    } else if (grade === 'EXCEPTIONAL') {
      this.glide(t, 110, 45, 0.6, 0.25)
      this.blip(t, 1568, 0.3, 0.07, 'triangle'); this.blip(t + 0.07, 2093, 0.4, 0.06, 'triangle'); this.blip(t + 0.14, 2637, 0.5, 0.05, 'sine')
    } else if (grade === 'PERFECT') {
      this.blip(t, 1568, 0.12, 0.07, 'triangle'); this.glide(t, 140, 70, 0.18, 0.12)
    } else {
      this.blip(t, grade === 'GREAT' ? 1318 : 988, 0.07, 0.07, 'triangle')
    }
  }
  /** Soft musical "pluck" on every hit. Pentatonic (C D E G A, also A-minor), so it blends with almost any song; one note per lane, climbing with the combo. */
  keyTones = (() => { try { return localStorage.getItem('sb_keytones') !== '0' } catch { return true } })()
  setKeyTones(on: boolean) { this.keyTones = on; try { localStorage.setItem('sb_keytones', on ? '1' : '0') } catch { /* ignore */ } }
  keyTone(lane: number, combo: number) {
    if (!this.keyTones) return
    const ctx = this.ensure(), t = ctx.currentTime
    const PENT = [0, 2, 4, 7, 9]                       // semitones above C
    const idx = lane + (combo >= 25 ? 2 : 0) + (combo >= 50 ? 2 : 0)   // rises as the combo grows
    const semis = PENT[idx % 5] + 12 * Math.floor(idx / 5)
    const f = 523.25 * Math.pow(2, semis / 12)         // C5 and up
    const g = ctx.createGain(), lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'; lp.frequency.value = 3800
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.085, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3)
    g.connect(lp).connect(ctx.destination)
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), g2 = ctx.createGain()
    o1.type = 'sine'; o1.frequency.value = f
    o2.type = 'triangle'; o2.frequency.value = f * 2; g2.gain.value = 0.3     // a little shimmer on top
    o1.connect(g); o2.connect(g2).connect(g)
    o1.start(t); o2.start(t); o1.stop(t + 0.32); o2.stop(t + 0.32)
  }
  private whoosh(atCtx: number, dur: number, f0: number, f1: number, gain: number) {
    const ctx = this.ensure()
    if (!this.noiseBuffer) {
      const len = Math.floor(ctx.sampleRate * 0.8)
      const buf = ctx.createBuffer(1, len, ctx.sampleRate)
      const ch = buf.getChannelData(0)
      let seed = 0x5a17ba
      for (let i = 0; i < len; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        ch[i] = (seed / 4294967296) * 2 - 1
      }
      this.noiseBuffer = buf
    }
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuffer
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = 3.2
    filter.frequency.setValueAtTime(f0, atCtx)
    filter.frequency.exponentialRampToValueAtTime(f1, atCtx + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, atCtx)
    g.gain.linearRampToValueAtTime(gain, atCtx + dur * 0.25)
    g.gain.exponentialRampToValueAtTime(0.0001, atCtx + dur)
    src.connect(filter).connect(g).connect(ctx.destination)
    src.start(atCtx)
    src.stop(atCtx + dur + 0.02)
  }

  /** Dramatic combo-milestone arrival sound at 10, 20, 30, 40, 50, 75, 100. */
  comboMilestoneSound(combo: number) {
    const ctx = this.ensure()
    const t = ctx.currentTime
    if (combo === 10) {
      this.glide(t, 125, 52, 0.26, 0.16, 'sine')
      this.blip(t, 659.25, 0.18, 0.08, 'triangle')
      this.blip(t + 0.06, 987.77, 0.28, 0.09, 'sine')
      this.blip(t + 0.12, 1318.5, 0.34, 0.07, 'sine')
    } else if (combo === 20) {
      this.glide(t, 140, 48, 0.34, 0.20, 'sine')
      this.whoosh(t, 0.25, 600, 2800, 0.06)
      ;[440, 659.25, 880].forEach((f, i) => this.blip(t + i * 0.04, f, 0.36, 0.075, 'triangle'))
      this.blip(t + 0.1, 1760, 0.42, 0.06, 'sine')
    } else if (combo === 30) {
      this.glide(t, 135, 42, 0.48, 0.24, 'sine')
      this.glide(t, 280, 2200, 0.32, 0.055, 'sawtooth')
      this.whoosh(t, 0.36, 420, 3600, 0.08)
      ;[523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.blip(t + i * 0.045, f, 0.42, 0.08, 'triangle'))
    } else if (combo === 40) {
      this.glide(t, 150, 40, 0.52, 0.25, 'sine')
      this.glide(t, 360, 2800, 0.35, 0.06, 'triangle')
      this.whoosh(t, 0.42, 500, 4200, 0.09)
      ;[587.33, 880, 1174.66, 1760].forEach((f, i) => this.blip(t + i * 0.045, f, 0.48, 0.08, 'triangle'))
    } else if (combo === 50) {
      this.glide(t, 118, 34, 0.65, 0.28, 'sine')
      this.glide(t, 220, 3200, 0.42, 0.07, 'sawtooth')
      this.whoosh(t, 0.52, 340, 5200, 0.11)
      ;[440, 523.25, 659.25, 880, 1318.5, 1760].forEach((f, i) => this.blip(t + i * 0.042, f, 0.55, 0.075, i % 2 ? 'sine' : 'triangle'))
    } else if (combo === 75) {
      this.glide(t, 105, 32, 0.78, 0.30, 'sine')
      this.whoosh(t, 0.62, 280, 5800, 0.12)
      ;[587.33, 739.99, 880, 1108.73, 1318.51, 1760].forEach((f, i) => this.blip(t + i * 0.048, f, 0.68, 0.075, 'sine'))
      ;[587.33, 880, 1318.51].forEach(f => this.blip(t + 0.14, f, 0.72, 0.055, 'triangle'))
    } else if (combo >= 100) {
      this.glide(t, 96, 28, 0.92, 0.32, 'sine')
      this.glide(t, 180, 3800, 0.55, 0.075, 'sawtooth')
      this.whoosh(t, 0.75, 240, 6800, 0.13)
      ;[440, 554.37, 659.25, 830.61, 987.77, 1318.51, 1760, 2637.02].forEach((f, i) =>
        this.blip(t + i * 0.045, f, 0.85, 0.072, i < 4 ? 'triangle' : 'sine'),
      )
      ;[880, 1318.51, 1760].forEach(f => this.blip(t + 0.22, f, 0.9, 0.05, 'sine'))
    }
  }
  missSound() { this.blip(this.ensure().currentTime, 150, 0.12, 0.05, 'sawtooth') }

  /** Schedule a metronome click for a context time (used by calibration). */
  clickAtCtx(ctxTime: number, accent = false) { this.blip(ctxTime, accent ? 1760 : 1200, 0.045, 0.22) }

  // ---- beat-click verification: clicks on the DETECTED beats --------------
  setClickBeats(beats: number[] | null) {
    this.clickBeats = beats ?? []
    if (!beats) this.stopClicks()
    else this.restartClicks()
  }

  private restartClicks() {
    this.stopClicks()
    if (!this._playing || this.clickBeats.length === 0) return
    const now = this.heardAt()
    this.clickIdx = this.clickBeats.findIndex(b => b >= now - 0.0)
    if (this.clickIdx < 0) return
    this.clickTimer = window.setInterval(() => this.pumpClicks(), 40)
  }

  private pumpClicks() {
    if (!this._playing || !this.ctx) return
    const ctx = this.ctx
    // song time that is about to be *queued*, i.e. ~120 ms ahead of the schedule point
    const nowSong = this.startOffset + (ctx.currentTime - this.startCtx)
    const horizon = nowSong + 0.12
    while (this.clickIdx < this.clickBeats.length && this.clickBeats[this.clickIdx] <= horizon) {
      const t = this.clickBeats[this.clickIdx]
      if (t >= nowSong - 0.01) this.clickAtCtx(this.startCtx + (t - this.startOffset), this.clickIdx % 4 === 0)
      this.clickIdx++
    }
  }

  private stopClicks() { if (this.clickTimer !== null) { clearInterval(this.clickTimer); this.clickTimer = null } }

  /** Context-time -> performance-time mapping for input events (calibration). */
  eventOutputTime(eventTimeStamp: number): number { return this.outputCtxTime(eventTimeStamp) }
}

export const engine = new AudioEngine()
