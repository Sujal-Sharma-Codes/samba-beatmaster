/**
 * Pure helpers for the living environment (no canvas, no DOM, no audio): wind, parallax,
 * road light bands, level smoothing. Highway.tsx draws with them; scripts/scene_check.ts tests them.
 *
 * Nothing in here touches note timing, the chart, input or scoring. The only song-derived input is the
 * smoothed intensity level (0.2 Low, 0.55 Medium, 1 High) that Play.tsx already computes from the K-Means result.
 */

/** Cheap deterministic hash in [0, 1). */
export const hash = (i: number) => Math.abs(Math.sin(i * 91.17) * 43758.5453) % 1
export const clamp01 = (x: number) => Math.max(0, Math.min(1, x))
export const frac = (x: number) => x - Math.floor(x)

/** Frame-rate independent smoothing: the same result at 20 fps and at 144 fps. */
export const smoothToward = (cur: number, target: number, dt: number, tau: number) => cur + (target - cur) * (1 - Math.exp(-dt / tau))

/** Seconds the scene takes to glide between intensity levels (about 63% of a step in this time, 95% in three times this). */
export const LEVEL_TAU = 1.2

// ---------------------------------------------------------------------------------------------
// Wind. One global wind with a consistent direction (towards +x, i.e. to the right). The strength
// drifts slowly, and about every 22 s a gentle gust travels left to right, reaching each tree a little
// later than the one before, so trees never move in step. Wind is independent of the music.
// ---------------------------------------------------------------------------------------------
export const WIND_DIR = 1
export const GUST_PERIOD = 22          // s between gust opportunities
export const GUST_TRAVEL = 1.6         // s for a gust to cross the screen

/** Wind strength at time `clock` (s) and horizontal position `x01` (0 left .. 1 right). About 0.34 to 0.9 normally, up to about 1.25 in a gust. */
export const windBase = (clock: number) => 0.62 + 0.18 * Math.sin(clock * 0.11) + 0.10 * Math.sin(clock * 0.047 + 1.7)
export function windAt(clock: number, x01: number): number {
  const base = windBase(clock)
  const tt = clock - x01 * GUST_TRAVEL
  const k = Math.floor(tt / GUST_PERIOD), u = tt / GUST_PERIOD - k
  const centre = 0.26 + 0.45 * hash(k), sigma = 0.055
  const gust = Math.exp(-0.5 * ((u - centre) / sigma) ** 2) * (0.5 + 0.5 * hash(k + 7))
  return base + 0.35 * gust
}

// ---------------------------------------------------------------------------------------------
// Parallax: a very slow camera drift (periods of 1 to 3 minutes). Near layers move a few pixels,
// the skyline less than a pixel.
// ---------------------------------------------------------------------------------------------
export function parallax(clock: number, reduced: boolean) {
  const cam = reduced ? 0 : Math.sin(clock * 0.07) + 0.6 * Math.sin(clock * 0.031 + 1.3)   // about -1.6 .. 1.6
  return { foreground: cam * 3.5, midground: cam * 1.8, skyline: cam * 0.5, stars: cam * 0.2 }
}

// ---------------------------------------------------------------------------------------------
// Music-linked amounts, all driven by the smoothed level L (0.2 Low, 0.55 Medium, 1 High).
// ---------------------------------------------------------------------------------------------

// Travelling things (road light, floor lines, edge pulses) use a PHASE that is advanced by dt * speed(L),
// never clock * speed(L). Multiplying the whole clock by a speed that changes with the intensity makes the position
// jump every time the level eases; integrating the speed only ever changes how fast things move.
export const bandSpeed = (L: number) => 0.16 + 0.14 * L            // road light bands, in road lengths per second
export const edgePulseSpeed = (L: number) => 0.10 + 0.16 * L
export const floorSpeed = (L: number, quiet: number) => 0.05 + 0.16 * L * (1 - quiet)

/**
 * Soft bands of light that travel down the road towards the player (z: 1 at the horizon, 0 at the hit line).
 * They fade in near the horizon and fade out before the hit zone so they never sit under the judgement area.
 * `phase` is the integrated band phase (see above). Pass `out` to reuse the array.
 */
export type RoadBand = { z: number; alpha: number; thick: number }
export function roadBands(phase: number, L: number, reduced: boolean, out: RoadBand[] = []): RoadBand[] {
  out.length = 0
  if (reduced) return out
  const n = 3
  for (let k = 0; k < n; k++) {
    const z = 1 - frac(phase + k / n)
    const fadeIn = clamp01((1 - z) * 5), fadeOut = clamp01((z - 0.1) * 5)
    out.push({ z, alpha: (0.03 + 0.07 * L) * fadeIn * fadeOut, thick: 0.1 })
  }
  return out
}

/** Neon lane-boundary brightness: a base that rises with intensity plus a slow shimmer. Never below 0.5, so the lanes always stay readable. */
export const laneEdgeAlpha = (L: number, clock: number, phase: number, reduced: boolean) =>
  Math.min(1, 0.5 + 0.38 * L + (reduced ? 0 : 0.05 * Math.sin(clock * 0.9 + phase)))

/** Hit-zone response in the lane that was just hit: expands slightly (to 1.3x) while fading over `ms`. */
export function laneResponse(ageMs: number, strength: number, ms = 450) {
  const a = ageMs / ms
  if (a < 0 || a >= 1) return { alpha: 0, scale: 1 }
  return { alpha: strength * (1 - a) ** 1.5, scale: 1 + 0.3 * a }
}
