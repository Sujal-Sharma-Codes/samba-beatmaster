/**
 * Seamless looping for "Gravity Parade" (the main-menu soundtrack).
 *
 * The file is 69.4 s long, but its music ends at 66.66 s on an abrupt cut (about -34 dB, a reverb tail chopped off) and the last
 * ~2.7 s are digital silence; it also starts with 37 ms of silence. Playing the file in a plain loop would therefore leave a dead
 * gap and a soft click at the seam. The original file is never edited. Instead the player loops the AUDIBLE region
 * [LOOP_START, LOOP_END] and overlaps each repetition with the next one by a short equal-power crossfade, so the tail melts into
 * the head. (measured with ffmpeg + numpy on the supplied file, see docs/v5.1-stability-cosmic-audio/AUDIO_NOTES.md)
 *
 * This module only schedules AudioBufferSourceNodes on whatever AudioContext it is given (a real one or an OfflineAudioContext),
 * so the seam can be rendered and measured offline. It has no state of its own.
 */
export const LOOP_START = 0.037          // first audible sample of the file (s)
export const LOOP_END = 66.655           // last audible sample of the file (s)
export const XFADE = 0.12                // equal-power overlap between one repetition and the next (s)
export const LOOP_LENGTH = LOOP_END - LOOP_START - XFADE   // seconds from one repetition's start to the next one's

export type Cycle = {
  src: AudioBufferSourceNode; gain: GainNode
  /** context time at which this repetition starts / stops being audible (including its crossfade) */
  startAt: number; endAt: number
  /** where in the song (s) it began; 0..LOOP_END for the first (possibly resumed) one, LOOP_START for the rest */
  offset: number
}

const FADE_IN: Float32Array = (() => { const c = new Float32Array(64); for (let i = 0; i < 64; i++) c[i] = Math.sin((i / 63) * Math.PI / 2); return c })()
const FADE_OUT: Float32Array = (() => { const c = new Float32Array(64); for (let i = 0; i < 64; i++) c[i] = Math.cos((i / 63) * Math.PI / 2); return c })()

/**
 * Schedule one repetition: it starts at `startAt`, plays the song from `offset` to LOOP_END and fades out over the last XFADE.
 * `fadeIn` is true for every repetition after the first (the previous one is fading out underneath it).
 */
export function scheduleCycle(ctx: BaseAudioContext, buffer: AudioBuffer, dest: AudioNode, startAt: number, offset: number, fadeIn: boolean): Cycle {
  const src = ctx.createBufferSource(); src.buffer = buffer
  const gain = ctx.createGain()
  src.connect(gain); gain.connect(dest)
  const off = Math.min(Math.max(offset, 0), LOOP_END - 0.05)
  const dur = LOOP_END - off
  const endAt = startAt + dur
  gain.gain.setValueAtTime(fadeIn ? 0 : 1, startAt)
  if (fadeIn) gain.gain.setValueCurveAtTime(FADE_IN, startAt, XFADE)
  const fadeOutAt = Math.max(startAt + (fadeIn ? XFADE : 0), endAt - XFADE)
  gain.gain.setValueAtTime(1, fadeOutAt)
  gain.gain.setValueCurveAtTime(FADE_OUT, fadeOutAt, Math.max(0.01, endAt - fadeOutAt))
  src.start(startAt, off, dur)
  return { src, gain, startAt, endAt, offset: off }
}

/** When must the repetition after `c` start so that it overlaps `c`'s fade-out by exactly XFADE? */
export const nextStart = (c: Cycle) => c.endAt - XFADE

/** Song position (s) being played at context time `t`, or null if `t` is outside every cycle given. */
export function positionAt(cycles: Cycle[], t: number): number | null {
  // the most recently started cycle that has begun wins (its fade-in is already audible)
  let best: Cycle | null = null
  for (const c of cycles) if (t >= c.startAt && t < c.endAt && (!best || c.startAt > best.startAt)) best = c
  return best ? best.offset + (t - best.startAt) : null
}
