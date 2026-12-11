/**
 * Pure helpers for the Aurora Highway environment (no canvas, no DOM, no audio, no Math.random).
 * AuroraScene.ts draws with them; scripts/scene_check.ts tests them.
 *
 * Like engine/environment.ts, nothing here touches the chart, input or scoring. The only song-derived input is the
 * smoothed intensity level L (0.2 Low, 0.55 Medium, 1 High) that Play.tsx already computes from the K-Means result.
 * Anything that travels (trees, snow, aurora flow) is advanced as a PHASE: phase += dt * speed(L), so a change of
 * level changes how fast things move, never where they are.
 */
import { hash, clamp01, frac } from './environment'

// ---- music-linked amounts (all smooth in L; none is beat-driven) ----------------------------------------------------
export const auroraGlow = (L: number) => 0.45 + 0.55 * L            // curtain brightness: 0.56 Low .. 1 High
export const auroraHeight = (L: number) => 0.9 + 0.2 * L            // how tall the curtains reach
export const auroraVariety = (L: number) => 0.35 + 0.65 * L        // colour variety and fold richness: 0.48 Low .. 1 High (Medium 0.71)
export const auroraSpeed = (L: number) => 0.85 + 0.35 * L           // flow speed multiplier
/**
 * Three.js sky: the shader's time is `phAur * AURORA_FLOW_3D`. phAur is already an integrated phase (it advances at auroraSpeed(L) per second), so this
 * factor IS the animation speed. v6 used 6.0, which made the curtains race; v7 uses 2.1 (65 % less) and the curtain shader's own rates were slowed too.
 */
export const AURORA_FLOW_V6 = 6.0
export const AURORA_FLOW_3D = 2.1
export const treeSpeed = (L: number) => 0.13 + 0.14 * L             // road lengths per second (a tree crosses the view in about 7 s calm, 4 s intense)
export const snowSpeed = (L: number) => 0.85 + 0.3 * L
export const snowCount = (L: number) => 56 + 40 * L                 // 56 flakes calm .. 96 intense
export const rimLight = (L: number) => 0.18 + 0.55 * L              // aurora light on the snowy side of the trees
export const fogAlpha = (L: number, clock: number) => 0.16 + 0.05 * L + 0.02 * Math.sin(clock * 0.15)

// ---- smooth 1D value noise, used for the mountain ridges ------------------------------------------------------------
const sstep = (t: number) => t * t * (3 - 2 * t)
export function vnoise1(x: number, seed: number): number {
  const i = Math.floor(x), f = x - i
  return hash(i * 7.31 + seed) * (1 - sstep(f)) + hash((i + 1) * 7.31 + seed) * sstep(f)
}

/** Ridge height in 0..1 at x01 (0 left .. 1 right). `layer` 0 is the far range, 1 the nearer hills. The centre is lower so the road runs into a valley. */
export function ridge(x01: number, layer: number): number {
  const seed = 11 + layer * 53
  let h = 0, amp = 0.5, fr = layer === 0 ? 3.2 : 4.6, norm = 0
  for (let o = 0; o < 5; o++) { h += amp * vnoise1(x01 * fr + seed, seed + o * 3); norm += amp; amp *= 0.5; fr *= 2.05 }
  h /= norm
  const side = clamp01(Math.abs(2 * x01 - 1) * 1.25)                // 0 at the centre, 1 near the edges
  const env = layer === 0 ? 0.30 + 0.70 * side : 0.40 + 0.60 * side
  return clamp01(h * env * 1.35)
}

// ---- pine trees along the road --------------------------------------------------------------------------------------
export const TREE_H = 0.60            // tree height at the hit-line distance, in units of the road half-width there
export const TREE_ASPECT = 0.52       // sprite width / height
export const TREE_Z_MIN = -0.08       // a tree is recycled when it is this close (past the hit line it would be off screen anyway)
export const TREE_SPAN = 1 - TREE_Z_MIN
export const TREE_VARIANTS = 4
export const ROAD_CLEAR = 0.08        // minimum gap between a tree's widest branch and the road edge, in road half-widths

export type TreeSlot = { u: number; X: number; scale: number; variant: number }

/**
 * Trees for one side. `u` (0..1) is where the tree sits in the cycle, X its distance from the road centre in road half-widths
 * (1 = the road edge, so every tree stands well outside it at every depth), scale a size jitter. Spacing is irregular, and the
 * two sides use different counts, so passing trees never form a regular rhythm that could be mistaken for the beat.
 */
export function makeTrees(side: 0 | 1): TreeSlot[] {
  const n = side === 0 ? 11 : 9
  const out: TreeSlot[] = []
  for (let i = 0; i < n; i++) {
    const r = (j: number) => hash(side * 211 + i * 17 + j * 3.7)
    out.push({
      u: (i + 0.15 + 0.7 * r(1)) / n,
      X: 1.32 + 0.62 * r(2) * r(3) + (i % 3 === 0 ? 0.0 : 0.12 * r(4)),
      scale: 0.82 + 0.40 * r(5),
      variant: Math.floor(r(6) * TREE_VARIANTS) % TREE_VARIANTS,
    })
  }
  return out.sort((a, b) => a.u - b.u)
}

/** Depth of a tree: 1 at the horizon, TREE_Z_MIN when it is recycled. */
export const treeZ = (u: number, phase: number) => 1 - TREE_SPAN * frac(phase + u)

/** Index in a u-sorted list from which to draw far-to-near. */
export function farToNearStart(trees: { u: number }[], phase: number): number {
  const lim = 1 - frac(phase)
  for (let i = 0; i < trees.length; i++) if (trees[i].u >= lim) return i
  return 0
}

/** Gap (in road half-widths) between a tree's widest branch and the road edge. Must stay >= ROAD_CLEAR at every depth. */
export const treeClearance = (t: TreeSlot) => t.X - 1 - 0.5 * TREE_ASPECT * TREE_H * t.scale

/** Opacity of a tree: fades in over the first part of the way from the horizon, where the fog band hides the arrival. */
export const treeAlpha = (z: number) => clamp01((1 - z) * 7)

// ---- recycled ground props: rolling hills, wind drifts and snowmen -----------------------------------------------------
/**
 * One mechanism for everything that stands on the snow beside the road and travels past the viewer, the same way the pines do:
 * a fixed set of SLOTS per side and kind, each with a cycle position `u`. Its depth is treeZ(u, phTree), so it starts small at
 * the horizon (z = 1, invisible), approaches along the road's own perspective, grows, leaves the screen sideways and is recycled
 * to the horizon again. Each trip ("pass" = floor(phase + u)) gets its own look and offset, derived from a hash of (slot, pass):
 * deterministic, no Math.random, and the change happens exactly when the object is at the horizon, where its opacity is 0.
 * Because every prop advances with the same integrated phase as the trees, nothing depends on the frame rate and a pause freezes them.
 */
export const PROP_MOUND = 0, PROP_DRIFT = 1, PROP_SNOWMAN = 2
export const PROP_KINDS = 3
export type PropSlot = { u: number; seed: number }
export type PropInst = { on: boolean; X: number; scale: number; variant: number; aspect: number }
type PropCfg = {
  counts: [number, number]                  // slots on the left / right
  chance: number                            // probability that a given pass shows the object at all (snowmen are rare)
  H: number                                 // height at scale 1, in road half-widths at the same depth
  scale: [number, number]
  aspect: number[]                          // sprite width / height, per variant
  spread: number                            // how far beyond the road edge the object may stand, in road half-widths
  ground: number                            // fraction of the sprite height above the ground line (the rest is soft skirt / shadow)
}
export const PROP_CFG: PropCfg[] = [
  { counts: [9, 8], chance: 1.00, H: 0.27, scale: [0.45, 1.55], aspect: [3.0, 3.9, 2.3, 4.4], spread: 2.1, ground: 0.84 },
  { counts: [10, 9], chance: 1.00, H: 0.055, scale: [0.55, 1.30], aspect: [6.0, 8.0, 10.0], spread: 2.6, ground: 0.80 },
  { counts: [2, 2], chance: 0.55, H: 0.32, scale: [0.80, 1.22], aspect: [0.62, 0.62, 0.62, 0.62, 0.62, 0.62], spread: 1.0, ground: 0.93 },
]
export const SNOWMAN_VARIANTS = 6
export const PROP_ROAD_GAP = 0.06          // minimum gap between any prop and the road edge, in road half-widths (the banks end at 1.17 and are part of the ground)
const circGap = (a: number, b: number) => { const d = Math.abs(a - b); return Math.min(d, 1 - d) }

/** Slots of one kind and side. u is irregular; snowmen are also kept away from the trees' positions in the cycle. */
export function makeProps(kind: number, side: 0 | 1, trees: TreeSlot[]): PropSlot[] {
  const cfg = PROP_CFG[kind], n = cfg.counts[side]
  const out: PropSlot[] = []
  for (let i = 0; i < n; i++) {
    const seed = 1000 + kind * 337 + side * 101 + i * 19
    let u = (i + 0.10 + 0.80 * hash(seed + 1)) / n
    if (kind === PROP_SNOWMAN) {
      for (let t = 0; t < 40; t++) {                                       // rejection: not in the same stretch of the cycle as a tree or another snowman
        u = frac((i + 0.2 + 0.6 * hash(seed + 1 + t * 0.77)) / n + (side ? 0.31 : 0.0))
        if (trees.every(tr => circGap(tr.u, u) > 0.045) && out.every(o => circGap(o.u, u) > 0.2)) break
      }
    }
    out.push({ u, seed })
  }
  return out.sort((a, b) => a.u - b.u)
}

/** The look of one pass of a slot. `trees` is only used to keep snowmen from standing in a tree. No allocation. */
export function propInstance(kind: number, slot: PropSlot, pass: number, trees: TreeSlot[], out: PropInst): PropInst {
  const cfg = PROP_CFG[kind]
  const r = (j: number) => hash(slot.seed * 7.13 + pass * 13.37 + j * 3.1)
  out.on = r(0) < cfg.chance
  out.scale = cfg.scale[0] + (cfg.scale[1] - cfg.scale[0]) * r(1)
  out.variant = Math.min(cfg.aspect.length - 1, Math.floor(r(2) * cfg.aspect.length))
  out.aspect = cfg.aspect[out.variant]
  const half = 0.5 * cfg.H * out.scale * out.aspect                        // half width in road half-widths
  const lim = kind === PROP_SNOWMAN ? 6 : 1
  for (let t = 0; t < lim; t++) {
    out.X = 1 + PROP_ROAD_GAP + 0.04 + half + cfg.spread * Math.pow(r(3 + t * 4), kind === PROP_SNOWMAN ? 1 : 1.35)
    if (kind !== PROP_SNOWMAN) return out
    let clash = false
    for (let i = 0; i < trees.length; i++) { const tr = trees[i]; if (circGap(tr.u, slot.u) < 0.06 && Math.abs(tr.X - out.X) < 0.6) { clash = true; break } }
    if (!clash) return out
  }
  out.on = false                                                             // no free spot this pass: skip it (snowmen are meant to be rare)
  return out
}

/** Opacity of a prop: the same fade-in as a tree, plus a short fade-out right before it is recycled (it is already off screen by then; this is a safety margin for very wide stages). */
export const propAlpha = (z: number) => treeAlpha(z) * clamp01((z - TREE_Z_MIN) * 12)

// ---- snow -----------------------------------------------------------------------------------------------------------
export const SNOW_MAX = 96
export type Flake = { x0: number; y0: number; vx: number; vy: number; sway: number; sw: number; ph: number; d: number }
export const makeFlakes = (): Flake[] => Array.from({ length: SNOW_MAX }, (_, i) => {
  const r = (j: number) => hash(i * 29 + j * 5.3 + 400)
  const d = r(1) ** 1.5                                      // depth: 0 far .. 1 near; most flakes are far
  return { x0: r(2), y0: r(3), vx: 0.004 + 0.012 * d, vy: 0.035 + 0.115 * d, sway: 0.004 + 0.010 * d, sw: 0.5 + r(4) * 1.1, ph: r(5) * 6.283, d }
})
/** Position (0..1 of the stage), size in px and opacity of one flake. `phase` is the integrated snow phase. */
export function flakeAt(f: Flake, phase: number, clock: number, out: { x: number; y: number; size: number; alpha: number }) {
  const y = frac(f.y0 + f.vy * phase)
  out.x = frac(f.x0 + f.vx * phase + f.sway * Math.sin(clock * f.sw + f.ph))
  out.y = y
  out.size = 1.0 + 2.6 * f.d
  out.alpha = (0.16 + 0.55 * f.d) * Math.min(1, y * 8) * Math.min(1, (1 - y) * 8)
}

// ---- 2D fallback aurora (used only when WebGL is unavailable) -------------------------------------------------------
export type Curtain = { cx: number; wid: number; y0: number; hgt: number; hue: 0 | 1 | 2; a: number; f1: number; s1: number; ph1: number; f2: number; s2: number; f3: number; s3: number; ph3: number; rf: number; rs: number; rph: number }
export const CURTAINS: Curtain[] = [
  { cx: 0.46, wid: 0.62, y0: 0.50, hgt: 0.80, hue: 0, a: 1.00, f1: 1.3, s1: 0.020, ph1: 0.0, f2: 3.1, s2: -0.031, f3: 2.2, s3: 0.017, ph3: 1.0, rf: 23, rs: 0.045, rph: 0.3 },
  { cx: 0.76, wid: 0.40, y0: 0.44, hgt: 0.70, hue: 1, a: 0.80, f1: 1.7, s1: -0.024, ph1: 2.0, f2: 3.7, s2: 0.027, f3: 2.9, s3: -0.021, ph3: 2.2, rf: 27, rs: -0.052, rph: 1.7 },
  { cx: 0.16, wid: 0.36, y0: 0.42, hgt: 0.62, hue: 0, a: 0.70, f1: 2.1, s1: 0.026, ph1: 4.1, f2: 4.3, s2: -0.019, f3: 3.3, s3: 0.023, ph3: 3.9, rf: 25, rs: 0.039, rph: 2.9 },
  { cx: 0.55, wid: 0.85, y0: 0.30, hgt: 0.40, hue: 2, a: 0.50, f1: 1.1, s1: -0.015, ph1: 5.0, f2: 2.6, s2: 0.022, f3: 1.8, s3: 0.013, ph3: 0.6, rf: 19, rs: -0.034, rph: 4.4 },
]
const sin2pi = (x: number) => Math.sin(6.283185307 * x)
/** Lower edge of a curtain as a fraction of the sky height measured up from the horizon, at x01 and aurora time tA. */
export const curtainBase = (c: Curtain, x01: number, tA: number) => c.y0 + 0.06 * sin2pi(x01 * c.f1 + tA * c.s1 + c.ph1) + 0.035 * sin2pi(x01 * c.f2 + tA * c.s2)
/** Height of a curtain above its lower edge (fraction of the sky height). */
export const curtainHeight = (c: Curtain, x01: number, tA: number, H: number) => c.hgt * H * (0.62 + 0.38 * sin2pi(x01 * c.f3 + tA * c.s3 + c.ph3))
/** Brightness (0..1) of one ray: a soft envelope over the curtain's width times a slowly moving ray pattern. */
export function curtainRay(c: Curtain, x01: number, tA: number): number {
  const d = (x01 - c.cx) / c.wid
  const env = Math.exp(-d * d * 2.2)
  const r = 0.5 + 0.5 * sin2pi(x01 * c.rf + tA * c.rs + c.rph)
  const r2 = 0.5 + 0.5 * sin2pi(x01 * c.rf * 0.37 - tA * c.rs * 0.6 + c.rph * 1.7)
  return env * (0.42 + 0.58 * r * (0.40 + 0.60 * r2))   // softer contrast than before: the fallback should read as glowing curtains, not a picket fence
}
