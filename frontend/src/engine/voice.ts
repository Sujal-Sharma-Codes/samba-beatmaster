import { engine } from './audio'
import type { Grade } from '../types'

/**
 * Voice lines: 15 recorded clips (public/voice/*.mp3, a deep English voice) played through the same Web Audio
 * context as the game, so they start instantly and the song dips slightly while a word is spoken.
 *
 * Grade words: Great, Perfect, Exceptional, Anomaly. Milestone lines replace the grade word when they fire.
 * Priority keeps a quick GREAT from cutting off an ANOMALY, and PERFECT / GREAT are rate-limited so the voice
 * never turns into a stream of words.
 */
export type Line =
  | 'great' | 'perfect' | 'exceptional' | 'anomaly'
  | 'extraordinary' | 'precision' | 'flawless' | 'unstoppable' | 'dominance' | 'something_else' | 'legendary' | 'silence'
  | 'flawless_victory' | 'dominated' | 'nice_try'   // end-of-song lines

export const LINE_TEXT: Record<Line, string> = {
  great: 'Great', perfect: 'Perfect', exceptional: 'Exceptional', anomaly: 'Anomaly',
  extraordinary: 'Extraordinary', precision: 'Incredible precision', flawless: 'Absolutely flawless', unstoppable: 'Unstoppable',
  dominance: 'Dominance', something_else: 'You are something else', legendary: 'Legendary', silence: 'Silence speaks volumes',
  flawless_victory: 'Flawless victory', dominated: 'Dominated', nice_try: 'Nice try',
}
const PRIORITY: Record<Line, number> = {
  great: 1, perfect: 2, exceptional: 4, anomaly: 5,
  extraordinary: 6, precision: 6, flawless: 6, unstoppable: 6, dominance: 6, something_else: 6, legendary: 6, silence: 6,
  flawless_victory: 7, dominated: 7, nice_try: 7,
}
export const GRADE_LINE: Partial<Record<Grade, Line>> = { GREAT: 'great', PERFECT: 'perfect', EXCEPTIONAL: 'exceptional', ANOMALY: 'anomaly' }

class Voice {
  enabled = true
  private buffers = new Map<Line, AudioBuffer>()
  private loading: Promise<void> | null = null
  private current: { src: AudioBufferSourceNode; prio: number; endsAt: number } | null = null
  private lastWordAt = -9
  private lastMilestoneAt = -99
  private lastTopAt = -9
  private lastLineAt = -99
  private lastLinePrio = 0
  get ready() { return this.buffers.size > 0 }

  load(): Promise<void> {
    if (this.loading) return this.loading
    const ctx = engine.ensure()
    this.loading = Promise.all((Object.keys(LINE_TEXT) as Line[]).map(async l => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}voice/${l}.mp3`)
        if (!res.ok) return
        this.buffers.set(l, await ctx.decodeAudioData(await res.arrayBuffer()))
      } catch { /* a missing clip just stays silent */ }
    })).then(() => undefined)
    return this.loading
  }

  /** Play a line. `force` ignores the on/off setting and the limits (used by the test buttons). */
  play(line: Line, force = false) {
    if (!this.enabled && !force) return
    const buf = this.buffers.get(line)
    if (!buf) { void this.load(); return }
    const ctx = engine.ensure()
    const now = ctx.currentTime
    const prio = PRIORITY[line]
    const milestone = prio >= 6
    const ending = prio >= 7                                                   // song-end lines always play
    if (!force) {
      // Voice stays rare: any two lines are at least 5 s apart, unless the new one outranks the last and 2.5 s have passed
      if (!ending) { const gap = now - this.lastLineAt; if (gap < 5 && !(prio > this.lastLinePrio && gap >= 2.5)) return }
      if (milestone && !ending && now - this.lastMilestoneAt < 6) return                  // at most one milestone line per 6 s
      if (!milestone && prio <= 2 && now - this.lastWordAt < 2.5) return      // PERFECT / GREAT: at most one per 2.5 s
      if (line === 'exceptional' && now - this.lastTopAt < 1.6) return        // EXCEPTIONAL: at most one per 1.6 s
      if (line === 'anomaly' && now - this.lastTopAt < 0.8) return            // ANOMALY: at most one per 0.8 s
      if (!ending && this.current && this.current.endsAt > now && this.current.prio >= prio) return
    }
    if (import.meta.env.DEV) { const w = globalThis as unknown as { __sbVoiceLog?: unknown[] }; (w.__sbVoiceLog ??= []).push({ line, epoch: performance.timeOrigin + performance.now(), songT: engine.position, dur: buf.duration }) }   // dev-only log for tests
    if (this.current) { try { this.current.src.stop() } catch { /* already ended */ } }
    const src = ctx.createBufferSource(), gain = ctx.createGain()
    src.buffer = buf; gain.gain.value = 1.15
    src.connect(gain).connect(ctx.destination)
    src.start()
    this.current = { src, prio, endsAt: now + buf.duration }
    this.lastWordAt = now; this.lastLineAt = now; this.lastLinePrio = prio
    if (milestone) this.lastMilestoneAt = now
    if (line === 'exceptional' || line === 'anomaly') this.lastTopAt = now
    engine.duck(buf.duration)
  }
  stop() { if (this.current) { try { this.current.src.stop() } catch { /* ended */ } this.current = null } }
}
export const voice = new Voice()
