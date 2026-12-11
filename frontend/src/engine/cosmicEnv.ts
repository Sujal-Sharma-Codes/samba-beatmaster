/**
 * Cosmic Bioluminescence: the maths of the alien landscape, with no drawing in it (components/CosmicScene.ts draws it; scripts/scene_check.ts tests it).
 *
 * The movement principle is the one that makes Aurora Highway work, reused as it is: every object is a SLOT with a cycle position `u`,
 * its depth is z = treeZ(u, phase) = 1 - SPAN * frac(phase + u). It starts at the horizon (z = 1, invisible), approaches along the road's own
 * perspective, grows, leaves the screen sideways and is recycled back to the horizon. The phase is integrated by the game
 * (phase += dt * speed(level)), so a change of music intensity changes how fast things move, never where they are; a pause freezes it.
 * Each trip of a slot (`pass` = floor(phase + u)) gets its own look and offset from a hash of (slot, pass): deterministic, no Math.random,
 * and the change always happens at the horizon where the object's opacity is 0.
 *
 * Three kinds of flora share that mechanism but have their own rules (they are not snow mounds or snowmen):
 *   PLANT   tall alien plants: 6 silhouettes in 2 colourways. They stand in one of two lateral bands (near the road / far from it) that
 *           alternate along the cycle, so two plants never occupy the same ground.
 *   SHROOM  glowing mushroom clusters: 5 shapes in 2 colourways. Some are companions that grow at the foot of a particular plant, in
 *           front of it, and travel with it.
 *   GROUND  small clusters of glowing vegetation, low to the ground.
 * Spores are a separate particle system: they drift (sideways, up, or towards the viewer) at their own depths and speeds.
 */
import { hash, clamp01, frac, smoothToward } from './environment'
import { TREE_Z_MIN, TREE_SPAN, treeZ, treeAlpha, treeSpeed, farToNearStart, ROAD_CLEAR } from './auroraEnv'

export { treeZ, farToNearStart, TREE_Z_MIN, TREE_SPAN }

// ---- how the music level (0 Low .. 1 High, already smoothed by the game) shapes the scene --------------------------------
export const cosmicGlow = (L: number) => 0.50 + 0.50 * L            // vegetation light: 0.55 Low .. 1 High (Medium 0.78)
export const nebulaGlow = (L: number) => 0.55 + 0.45 * L            // nebula and atmosphere brightness
export const nebulaVariety = (L: number) => 0.40 + 0.60 * L         // how much violet / magenta mixes into the blue
export const nebulaSpeed = (L: number) => 0.30 + 0.60 * L           // nebula time per second: slow when calm, a little livelier when intense

// ---- the nebula follows the beat, gently -----------------------------------------------------------------------------------
// Built on the information the game already has: the beat grid of the chart and the song clock (no audio analysis of its own), the smoothed
// intensity level and the slow bass swell. A beat does not flash anything: it starts a soft swell of light in the nebula that rises over about
// a tenth of a second, peaks near 0.2 s and fades over about 0.6 s. Busy, intense music lifts it more, calm music hardly at all, and the result
// is smoothed again so that nothing can jump from one frame to the next.
export const PULSE_MAX = 0.20                                         // the most extra nebula light a pulse can add (opacity of a second, additive copy of the nebula)
const PT1 = 0.62, PT2 = 0.11                                          // fade and rise time constants (s)
const PEAK = (() => { const t = Math.log(PT1 / PT2) * (PT1 * PT2) / (PT1 - PT2); return Math.exp(-t / PT1) - Math.exp(-t / PT2) })()
/** 0 at the beat, 1 at its peak (about 0.23 s later), under 8 % after 2 s and under 1 % after 4 s. Continuous, with no step. */
export const beatEnvelope = (since: number) => since <= 0 ? 0 : Math.max(0, (Math.exp(-since / PT1) - Math.exp(-since / PT2)) / PEAK)
/** Index of the first element of the sorted list that is > x (so index - 1 is the last one <= x). No allocation. */
export function upperBound(a: ArrayLike<number>, x: number) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m } return lo }
/** Seconds since the last beat at time t (Infinity if there has been none). */
export function beatSince(beats: ArrayLike<number>, t: number) { const i = upperBound(beats, t); return i === 0 ? Infinity : t - beats[i - 1] }
/** The swell of the most recent beats at time t (0..1): the strongest of the last three beats' envelopes, so that when beats come quickly the new swell
 *  starts while the old one is still fading and the total never drops or jumps at a beat. Continuous in t. No allocation. */
export function beatLevel(beats: ArrayLike<number>, t: number) {
  const i = upperBound(beats, t); let m = 0
  for (let k = 1; k <= 3 && i - k >= 0; k++) { const e = beatEnvelope(t - beats[i - k]); if (e > m) m = e }
  return m
}
/** Beat density 0..1 over the last 4 s: about 0.2 for a slow ballad, 0.5 at 115 beats per minute, 1 from about 170. */
export function beatDensity01(beats: ArrayLike<number>, t: number) {
  const n = upperBound(beats, t) - upperBound(beats, t - 4)
  return clamp01((n / 4 - 0.9) / 2.0)
}
/** The pulse the music asks for right now (0..1), before the final smoothing. `env` is beatLevel(). */
export const pulseTarget = (env: number, dens: number, L: number, bass: number) => env * (0.30 + 0.70 * dens) * (0.45 + 0.55 * L) * (0.70 + 0.30 * bass)
/** The nebula's own level: the music level, nudged a little (at most +-0.06) up by dense beats and down by sparse ones. */
export const nebulaLevel = (L: number, dens: number) => clamp01(L + 0.12 * (dens - 0.5))
export const PULSE_TAU = 0.09, DENSITY_TAU = 2.5
/** One frame of the pulse: frame-rate independent (the same at 30 and 144 fps) and frozen when dt = 0 (paused). */
export const pulseStep = (cur: number, target: number, dt: number) => smoothToward(cur, target, dt, PULSE_TAU)
export const floraSpeed = treeSpeed                                  // road lengths per second, the same as the pines (a plant crosses the view in 4 to 7 s)
export const sporeSpeed = (L: number) => 0.55 + 0.45 * L            // spore cycle speed multiplier
export const sporeCount = (L: number) => 30 + 26 * L                // 30 calm .. 56 intense
export const swayAmp = (L: number) => 0.7 + 0.5 * L
export const SPORE_MAX = 60

export const FLORA_PLANT = 0, FLORA_SHROOM = 1, FLORA_GROUND = 2
export const FLORA_KINDS = 3
/** Nothing stands closer to the road edge than this (road half-widths). The road's own safety margin plus a little. */
export const FLORA_ROAD_GAP = ROAD_CLEAR + 0.04

type FloraCfg = {
  H: number                                 // height at scale 1, in road half-widths at the same depth
  scale: [number, number]
  aspect: number[]                          // sprite width / height per variant
  hMul: number[]                            // height multiplier per variant
  sway: number[]                            // how much each variant sways (0 = still)
  ground: number                            // fraction of the sprite height above the ground line
}
export const FLORA_CFG: FloraCfg[] = [
  // 6 silhouettes x 2 colourways: umbrella tree, spire fern, bulb flower, coral tree, broadleaf plant, orb vine
  { H: 0.55, scale: [0.62, 1.30], ground: 0.97,
    aspect: [1.05, 1.05, 0.88, 0.88, 0.62, 0.62, 0.98, 0.98, 1.05, 1.05, 0.56, 0.56],
    hMul: [1.30, 1.30, 1.05, 1.05, 0.85, 0.85, 1.00, 1.00, 0.62, 0.62, 0.88, 0.88],
    sway: [0.4, 0.4, 1.0, 1.0, 0.6, 0.6, 0.3, 0.3, 0.8, 0.8, 1.0, 1.0] },
  // 5 shapes x 2: classic cluster, tall parasol, low button cluster, trumpet, bell
  { H: 0.20, scale: [0.60, 1.50], ground: 0.95,
    aspect: [1.18, 1.18, 0.80, 0.80, 1.85, 1.85, 0.95, 0.95, 1.20, 1.20],
    hMul: [1.00, 1.00, 1.55, 1.55, 0.55, 0.55, 1.25, 1.25, 0.90, 0.90],
    sway: [0.2, 0.2, 0.6, 0.6, 0.0, 0.0, 0.4, 0.4, 0.3, 0.3] },
  // 4 shapes x 2: crystal tuft, bud stalks, glow grass, pod plant
  { H: 0.13, scale: [0.60, 1.40], ground: 0.93,
    aspect: [1.45, 1.45, 1.10, 1.10, 1.55, 1.55, 1.20, 1.20],
    hMul: [1, 1, 1.15, 1.15, 0.8, 0.8, 0.95, 0.95],
    sway: [0, 0, 0.7, 0.7, 0.9, 0.9, 0.2, 0.2] },
]

// ---- clusters (v4.1) ---------------------------------------------------------------------------------------------------------
// The vegetation grows in CLUSTERS, not one by one: a lead plant with medium plants beside it, small ground plants around its foot, a group of
// mushrooms and sometimes a bit of decoration; some clusters are complete, some are only a plant and a few small things, some are a single
// plant standing alone, some are only a patch of mushrooms. Each cluster is a few slots that travel together: the members sit at fixed small depth
// offsets (`du`, in cycle units, always 0 or more: the member with du = 0 is the farthest) and fixed lateral offsets (in half-widths of the lead
// member, + = away from the road), so a cluster keeps its arrangement all the way from the horizon to the edge of the screen. Everything about
// a trip (which members appear, their sizes, looks and exact places) comes from hash(cluster, trip): deterministic, the same for every member
// that asks, and it only changes while the cluster's members are at the horizon (opacity 0) or off the edge of the screen.
// Three tiers give the depth hierarchy: foreground (close to the road, big, full glow), midground (further out, medium, a little dimmer) and
// background (far out, small, dark and soft).
export type Tmpl = { kind: number; du: number; dx: number; chance: number; sMin: number; sMax: number }
type Tier = { x: [number, number]; lead: [number, number]; mul: number; dim: number }
export const TIERS: Tier[] = [
  { x: [1.14, 1.80], lead: [0.95, 1.30], mul: 1.00, dim: 1.00 },
  { x: [1.80, 2.60], lead: [0.72, 1.00], mul: 0.82, dim: 0.80 },
  { x: [3.00, 4.10], lead: [0.50, 0.74], mul: 0.66, dim: 0.58 },
]
export const CLUSTER_DU_MAX = 0.04
type Frame = { T: number; on: boolean; shift: number; mon: Uint8Array; X: Float64Array; scale: Float64Array; variant: Int16Array; flip: Uint8Array }
export type Cluster = { id: number; side: 0 | 1; u: number; tier: 0 | 1 | 2; type: number; chance: number; tmpl: Tmpl[]; fr: Frame }
export type FloraSlot = { u: number; seed: number; cl: Cluster; m: number; wrap: 0 | 1 }
export type FloraInst = { on: boolean; X: number; scale: number; variant: number; aspect: number; height: number; flip: boolean; sway: number; dim: number }
export const makeFloraInst = (): FloraInst => ({ on: false, X: 0, scale: 1, variant: 0, aspect: 1, height: 0, flip: false, sway: 0, dim: 1 })
/** Half-width (px) of the pool of light under a big plant: up to 0.85 of the plant's width, but never so wide that it reaches within 4 % of the road's edge. */
export const poolHalfWidth = (widthPx: number, offPx: number, roadPx: number) => Math.min(widthPx * 0.85, offPx - roadPx * 1.04)
export const floraWidth = (kind: number, inst: FloraInst) => inst.height * inst.aspect

export const CL_DENSE = 0, CL_MEDIUM = 1, CL_SPARSE = 2, CL_SINGLE = 3, CL_PATCH = 4
const CL_WEIGHT = [1.5, 1.1, 0.8, 0.6, 0.9]                // room along the road that each kind of cluster takes
const CL_CHANCE = [0.97, 0.94, 0.90, 0.90, 0.92]           // chance that the cluster shows up at all on a trip
// what each side's road side looks like, in order along the cycle: [type, tier]. The two sides are different on purpose.
const LAYOUT: [number, number][][] = [
  [[CL_DENSE, 0], [CL_SINGLE, 1], [CL_MEDIUM, 0], [CL_PATCH, 0], [CL_SPARSE, 2], [CL_DENSE, 1], [CL_SINGLE, 0], [CL_MEDIUM, 1]],
  [[CL_MEDIUM, 1], [CL_DENSE, 0], [CL_SPARSE, 1], [CL_SINGLE, 0], [CL_PATCH, 1], [CL_MEDIUM, 0], [CL_SPARSE, 2]],
]

function templates(type: number, id: number): Tmpl[] {
  const r = (j: number) => hash(id * 3.7 + j * 1.9 + 61)
  const sgn = r(1) < 0.5 ? -1 : 1
  const T = (kind: number, du: number, dx: number, chance: number, sMin: number, sMax: number): Tmpl => ({ kind, du, dx, chance, sMin, sMax })
  const P = FLORA_PLANT, S = FLORA_SHROOM, G = FLORA_GROUND
  if (type === CL_DENSE) return [
    T(P, 0.014, 0, 1, 1, 1),                                                         // lead plant
    T(P, 0.006, 1.5 + 0.4 * r(2), 0.92, 0.55, 0.80),                                 // medium plants either side
    T(P, 0.002, -(1.4 + 0.4 * r(3)), 0.60, 0.50, 0.72),
    T(G, 0.018 + 0.006 * r(4), -1.3 + 0.3 * r(5), 0.88, 0.60, 1.00),                 // ground plants around the foot
    T(G, 0.026 + 0.008 * r(6), -0.45 + 0.4 * r(7), 0.85, 0.55, 0.95),
    T(G, 0.022 + 0.008 * r(8), 0.55 + 0.4 * r(9), 0.85, 0.55, 0.95),
    T(G, 0.030 + 0.008 * r(10), 1.2 + 0.4 * r(11), 0.80, 0.60, 1.05),
    T(S, 0.028, sgn * (0.95 + 0.3 * r(12)), 0.92, 0.65, 1.00),                       // a group of mushrooms
    T(S, 0.032, sgn * (1.45 + 0.3 * r(13)), 0.80, 0.40, 0.75),
    T(G, 0.010, 2.5 + 0.5 * r(14), 0.50, 0.70, 1.10),                                // decoration
  ]
  if (type === CL_MEDIUM) return [
    T(P, 0.012, 0, 1, 1, 1),
    T(P, 0.004, sgn * (1.5 + 0.4 * r(2)), 0.80, 0.55, 0.78),
    T(G, 0.020 + 0.008 * r(4), -sgn * (0.8 + 0.4 * r(5)), 0.85, 0.60, 1.00),
    T(G, 0.028 + 0.006 * r(6), sgn * (0.3 + 0.4 * r(7)), 0.80, 0.55, 0.95),
    T(G, 0.024 + 0.008 * r(8), -sgn * 1.5, 0.70, 0.55, 0.90),
    T(S, 0.030, sgn * (1.0 + 0.3 * r(12)), 0.88, 0.60, 0.95),
    T(S, 0.034, sgn * (1.5 + 0.3 * r(13)), 0.65, 0.40, 0.70),
  ]
  if (type === CL_SPARSE) return [
    T(P, 0.010, 0, 1, 1, 1),
    T(G, 0.020 + 0.008 * r(4), sgn * (0.9 + 0.5 * r(5)), 0.80, 0.55, 0.95),
    T(G, 0.028, -sgn * (0.6 + 0.4 * r(6)), 0.60, 0.55, 0.90),
    T(S, 0.032, -sgn * (1.3 + 0.3 * r(12)), 0.60, 0.50, 0.85),
  ]
  if (type === CL_SINGLE) return [T(P, 0.010, 0, 1, 1, 1), T(G, 0.024, sgn * (0.7 + 0.4 * r(5)), 0.45, 0.55, 0.85)]
  return [                                                                           // a patch of mushrooms on open ground: no plant
    T(S, 0.020, 0, 1, 0.85, 1.20),
    T(S, 0.028, sgn * (0.75 + 0.2 * r(2)), 0.90, 0.55, 0.90),
    T(S, 0.034, -sgn * (0.8 + 0.2 * r(3)), 0.75, 0.45, 0.80),
    T(G, 0.030, sgn * (1.35 + 0.3 * r(4)), 0.75, 0.55, 0.95),
    T(G, 0.012, -sgn * (1.5 + 0.3 * r(5)), 0.55, 0.60, 1.00),
  ]
}
const makeFrame = (n: number): Frame => ({ T: NaN, on: false, shift: 0, mon: new Uint8Array(n), X: new Float64Array(n), scale: new Float64Array(n), variant: new Int16Array(n), flip: new Uint8Array(n) })

let _clusters: Cluster[][] | null = null
/** The clusters of one side, in order along the cycle. Their spacing follows each kind's own width plus a seeded irregularity. */
export function makeClusters(side: 0 | 1): Cluster[] {
  if (!_clusters) _clusters = [0, 1].map(sd => {
    const lay = LAYOUT[sd], tot = lay.reduce((a, [t]) => a + CL_WEIGHT[t], 0), out: Cluster[] = []
    let at = sd * 0.37
    lay.forEach(([type, tier], i) => {
      const id = 7000 + sd * 100 + i
      const w = CL_WEIGHT[type] / tot
      const u = frac(at + 0.5 * w * (0.4 + 0.2 * hash(id + 0.5)) - CLUSTER_DU_MAX * 0.3)
      at += w
      const tm = templates(type, id)
      out.push({ id, side: sd as 0 | 1, u, tier: tier as 0 | 1 | 2, type, chance: CL_CHANCE[type], tmpl: tm, fr: makeFrame(tm.length) })
    })
    return out
  })
  return _clusters[side]
}

/** All slots of one kind on one side: the members of every cluster that are of that kind, sorted along the cycle (the draw merges the three kinds by depth). `plants` is unused (kept for the old signature). */
export function makeFlora(kind: number, side: 0 | 1, _plants?: FloraSlot[]): FloraSlot[] {
  const out: FloraSlot[] = []
  for (const cl of makeClusters(side)) cl.tmpl.forEach((t, m) => {
    if (t.kind !== kind) return
    out.push({ u: frac(cl.u + t.du), seed: cl.id * 31 + m * 7, cl, m, wrap: cl.u + t.du >= 1 ? 1 : 0 })
  })
  out.sort((a, b) => a.u - b.u)
  return out
}

/** The look of one trip of a whole cluster, made once and reused by all of its members (memoised by trip number; pure in (cluster, trip)). */
function clusterFrame(cl: Cluster, T: number): Frame {
  const f = cl.fr
  if (f.T === T) return f
  f.T = T
  const r = (j: number) => hash(cl.id * 7.13 + T * 13.37 + j * 3.1), tier = TIERS[cl.tier], tm = cl.tmpl
  f.on = r(0) < cl.chance
  let hp = 0.3
  for (let m = 0; m < tm.length; m++) {
    const t = tm[m], cfg = FLORA_CFG[t.kind], j = 10 + m * 6
    const nv = cfg.aspect.length, v = Math.min(nv - 1, Math.floor(r(j + 1) * nv))
    const sc = m === 0 ? tier.lead[0] + (tier.lead[1] - tier.lead[0]) * r(j + 2) : (t.sMin + (t.sMax - t.sMin) * r(j + 2)) * tier.mul
    f.variant[m] = v; f.scale[m] = sc; f.flip[m] = r(j + 3) < 0.5 ? 1 : 0
    f.mon[m] = m === 0 ? 1 : r(j) < t.chance ? 1 : 0
    if (m === 0) hp = 0.5 * cfg.H * cfg.hMul[v] * sc * cfg.aspect[v]
  }
  // place: the lead's inner edge somewhere in the tier's band, the others relative to it; then, if any member's inner edge is closer to the
  // road than allowed, the whole cluster moves out together (the arrangement never changes)
  const xin = tier.x[0] + (tier.x[1] - tier.x[0]) * r(1)
  let minEdge = 1e9
  for (let m = 0; m < tm.length; m++) {
    const t = tm[m], cfg = FLORA_CFG[t.kind], v = f.variant[m]
    const half = 0.5 * cfg.H * cfg.hMul[v] * f.scale[m] * cfg.aspect[v]
    f.X[m] = xin + hp + t.dx * hp + (m ? (r(11 + m * 6 + 4) - 0.5) * 0.30 * hp : 0)
    if (f.mon[m] && f.X[m] - half < minEdge) minEdge = f.X[m] - half
  }
  f.shift = minEdge < 1 + FLORA_ROAD_GAP ? 1 + FLORA_ROAD_GAP - minEdge : 0
  return f
}

/** The look of one trip of one member slot. Deterministic in (slot, pass); no allocation. */
export function floraInstance(kind: number, slot: FloraSlot, pass: number, out: FloraInst): FloraInst {
  const cl = slot.cl, f = clusterFrame(cl, pass + slot.wrap), m = slot.m, cfg = FLORA_CFG[kind]
  out.on = f.on && f.mon[m] === 1
  out.variant = f.variant[m]; out.scale = f.scale[m]; out.aspect = cfg.aspect[out.variant]
  out.height = cfg.H * cfg.hMul[out.variant] * out.scale
  out.flip = f.flip[m] === 1; out.sway = cfg.sway[out.variant]; out.dim = TIERS[cl.tier].dim
  out.X = f.X[m] + f.shift
  return out
}

/** Opacity of a plant, mushroom or cluster: the same fade-in as a tree, plus a short fade-out right before it is recycled (it is off screen by then anyway). */
export const floraAlpha = (z: number) => treeAlpha(z) * clamp01((z - TREE_Z_MIN) * 12)

// ---- spores -------------------------------------------------------------------------------------------------------------
/**
 * A spore lives in the same perspective as everything else (x = lateral offset in road half-widths, y = height above the ground, z = depth),
 * but has its own cycle speed, so spores at different depths do not move in lockstep. Three behaviours: rising, drifting sideways, and
 * floating gently towards the viewer. All of it is a pure function of (cycle phase, clock): nothing is stored per spore.
 */
export type Spore = { u: number; side: 0 | 1; X: number; Y0: number; rise: number; drift: number; speed: number; size: number; hue: number; w: number; ph: number; kind: 0 | 1 | 2 | 3 }
export function makeSpores(): Spore[] {
  return Array.from({ length: SPORE_MAX }, (_, i) => {
    const r = (j: number) => hash(9000 + i * 13 + j * 2.9)
    const kind = (i % 4) as 0 | 1 | 2 | 3
    return {
      u: (i + 0.5 * r(1)) / SPORE_MAX, side: (r(2) < 0.5 ? 0 : 1) as 0 | 1, X: 1.55 + 2.1 * r(3), Y0: 0.07 + 0.9 * r(4),
      rise: kind === 0 ? 0.5 + 0.7 * r(5) : 0.05 * r(5), drift: kind === 1 ? (r(6) < 0.5 ? -1 : 1) * (0.6 + 0.9 * r(6)) : 0.15 * (r(6) - 0.5),
      speed: 0.35 + 0.55 * r(7), size: 0.55 + 1.35 * r(8), hue: Math.floor(r(9) * 3), w: 0.25 + 0.55 * r(10), ph: r(11) * 6.2832, kind,
    }
  })
}
export type SporePos = { z: number; X: number; Y: number; size: number; alpha: number }
/** Where a spore is, as a function of the spore phase and the clock. X is the signed lateral offset from the road centre (negative = left). */
export function sporeAt(sp: Spore, phase: number, clock: number, out: SporePos): SporePos {
  const c = frac(phase * sp.speed + sp.u)                                  // this spore's own cycle 0 (horizon) .. 1 (recycled)
  out.z = 1 - TREE_SPAN * c
  const lat = sp.X + sp.drift * (c - 0.5) * 1.4 + 0.22 * Math.sin(clock * sp.w + sp.ph)
  out.X = sp.side ? lat : -lat
  out.Y = sp.Y0 + sp.rise * c * 0.9 + 0.05 * Math.sin(clock * sp.w * 1.7 + sp.ph * 2)          // starts at its own height and only rises: never below the ground
  out.size = sp.size
  const tw = sp.kind === 3 ? 0.55 + 0.45 * Math.sin(clock * (0.9 + sp.w) + sp.ph) : 1      // a few tiny points twinkle
  out.alpha = floraAlpha(out.z) * tw
  return out
}
export const SPORE_ALPHA = 0.62

// ---- the starfield (v4.1) ---------------------------------------------------------------------------------------------------
// Three layers, about 300 stars, placed once by a seeded "best candidate" rule (each new star goes to the best of several seeded tries: the one
// farthest from every star already placed), so the sky has no grid, no lines and no clumps, and is identical on every run and every screen
// shape. Positions are 0..1 across the sky and from the top to the horizon.
//   background  many, one pixel, faint, almost still; a few of them twinkle very gently
//   midground   medium, a little brighter, a soft twinkle, drift a little with the camera and across the sky
//   bright      a few big ones with a restrained glow, a rare twinkle, the most movement
// Depth is shown by different speeds only. Music reaches a handful of the midground and bright stars (each answers in its own moments, so
// they never all light at once); a star's own twinkle never depends on anything but time.
export const STAR_BG = 185, STAR_MID = 90, STAR_BRIGHT = 25, STAR_N = STAR_BG + STAR_MID + STAR_BRIGHT
export const STAR_ASPECT = 5                                          // the sky strip is about 5 times as wide as it is tall (spacing is measured with this)
export const STAR_MOON = { x: 0.83, y: 0.30, r: 0.075 }              // the moon's place in star coordinates (r is in sky heights): the stars keep away from it
export type Starfield = {
  n: number
  layer: Uint8Array                                                   // 0 background, 1 midground, 2 bright
  x: Float32Array; y: Float32Array                                    // 0..1 across, 0..1 down to the horizon
  size: Float32Array                                                  // css pixels
  a: Float32Array                                                     // base opacity
  ph: Float32Array; period: Float32Array                              // twinkle phase (0..1) and period (s)
  win: Float32Array; depth: Float32Array                              // fraction of the period that a twinkle lasts, and how much it dims (0 = never)
  tint: Uint8Array                                                    // 0 blue-white, 1 violet-white, 2 cyan-white
  mus: Uint8Array                                                     // 1 = answers the music
  live: Uint8Array                                                    // 1 = drawn every frame (everything but the still background stars)
}
let _sf: Starfield | null = null
export function makeStarfield(fresh = false): Starfield {
  if (_sf && !fresh) return _sf
  const n = STAR_N
  const sf: Starfield = {
    n, layer: new Uint8Array(n), x: new Float32Array(n), y: new Float32Array(n), size: new Float32Array(n), a: new Float32Array(n),
    ph: new Float32Array(n), period: new Float32Array(n), win: new Float32Array(n), depth: new Float32Array(n),
    tint: new Uint8Array(n), mus: new Uint8Array(n), live: new Uint8Array(n),
  }
  const R = (i: number, j: number) => hash(i * 12.9898 + j * 78.233 + 4100)
  let placed = 0
  const moonOk = (x: number, y: number) => { const dx = (x - STAR_MOON.x) * STAR_ASPECT, dy = y - STAR_MOON.y; return dx * dx + dy * dy > (STAR_MOON.r * 1.7) ** 2 }
  // brightest first, so that they get the widest spacing; then the midground; then the background fills what is left
  const plan: [number, number][] = [[2, STAR_BRIGHT], [1, STAR_MID], [0, STAR_BG]]
  for (const [layer, count] of plan) {
    const tries = layer === 2 ? 14 : layer === 1 ? 10 : 7
    for (let k = 0; k < count; k++, placed++) {
      const i = placed
      let bx = 0.5, by = 0.5, bd = -1
      for (let t = 0; t < tries; t++) {
        const x = R(i, t * 3 + 1), y = 0.012 + 0.91 * Math.pow(R(i, t * 3 + 2), 1.25)         // thinner toward the haze at the horizon
        if (!moonOk(x, y)) continue
        let md = 1e9
        for (let j = 0; j < placed; j++) { const dx = (x - sf.x[j]) * STAR_ASPECT, dy = y - sf.y[j]; const d = dx * dx + dy * dy; if (d < md) md = d }
        md *= 1 - 0.55 * y                                                      // a candidate low in the sky has to be roomier to win: the stars thin out toward the haze
        if (md > bd) { bd = md; bx = x; by = y }
      }
      sf.layer[i] = layer; sf.x[i] = bx; sf.y[i] = by
      sf.tint[i] = R(i, 90) < 0.5 ? 0 : R(i, 90) < 0.78 ? 1 : 2
      sf.ph[i] = R(i, 91)
      if (layer === 0) {
        sf.size[i] = 1.0 + 0.2 * R(i, 92); sf.a[i] = 0.14 + 0.26 * R(i, 93)
        const twinkles = R(i, 94) < 0.12; sf.live[i] = twinkles ? 1 : 0; sf.depth[i] = twinkles ? 0.55 : 0
        sf.period[i] = 8 + 12 * R(i, 95); sf.win[i] = 0.10
      } else if (layer === 1) {
        sf.size[i] = 1.2 + 0.7 * R(i, 92); sf.a[i] = 0.34 + 0.30 * R(i, 93); sf.live[i] = 1
        sf.depth[i] = 0.25 + 0.30 * R(i, 94); sf.period[i] = 6 + 10 * R(i, 95); sf.win[i] = 0.15
        sf.mus[i] = R(i, 96) < 0.22 ? 1 : 0
      } else {
        sf.size[i] = 2.0 + 1.0 * R(i, 92); sf.a[i] = 0.72 + 0.26 * R(i, 93); sf.live[i] = 1
        sf.depth[i] = R(i, 94) < 0.45 ? 0.55 : 0.2; sf.period[i] = 9 + 13 * R(i, 95); sf.win[i] = 0.09
        sf.mus[i] = R(i, 96) < 0.40 ? 1 : 0
      }
    }
  }
  return (_sf = sf)
}
/** Sideways drift of a layer's stars, in css pixels, after nebula time t (stops when t stops: paused or reduced motion). Background stars do not move. */
export const STAR_DRIFT = [0, 1.1, 2.4]
export const starDrift = (layer: number, t: number) => STAR_DRIFT[layer] * t
/** Share of the camera's sideways sway that reaches each layer (the nearer the stars, the more). */
export const STAR_CAM = [0.15, 0.6, 1.0]
/** A star's twinkle: 1 most of the time; once a period it dims smoothly by `depth` and returns (a raised cosine: no step). */
export function starTwinkle(clock: number, ph: number, period: number, win: number, depth: number) {
  const u = frac(clock / period + ph)
  return u >= win ? 1 : 1 - depth * (0.5 - 0.5 * Math.cos((u / win) * Math.PI * 2))
}
/** How strongly the beat lights this star right now (0..1): only while its own slow turn comes round (about half of the time, at a different moment for every star), squared so
 *  that it rises and falls gently, times the smoothed beat swell and the music level. */
export function starMusic(t: number, ph: number, pulse: number, L: number) {
  const g = Math.sin(t * 0.37 + ph * Math.PI * 2); if (g <= 0) return 0
  return g * g * pulse * (0.35 + 0.65 * L)
}
export const STAR_MUSIC_GAIN = 0.55                                   // at most +55 % of a star's brightness
