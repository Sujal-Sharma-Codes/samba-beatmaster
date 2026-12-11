/**
 * Aurora Highway: a winter-night backdrop, drawn behind the road and the notes (Highway.tsx draws those afterwards).
 *
 * Layers, far to near:  sky + stars  ->  aurora curtains (WebGL shader, 2D fallback)  ->  far mountains  ->  fog
 *   ->  nearer hills with a distant tree line  ->  fog  ->  pine trees along the road  ->  falling snow.
 * Everything that does not move (sky, snow banks beside the road, mountains, tree sprites) is pre-rendered once into
 * canvases when the size or the theme changes. Per frame we only blit them, so the cost stays small and nothing is allocated.
 *
 * Nothing here can reach the lanes: the trees stand at a fixed distance beyond the road edge at every depth (see
 * engine/auroraEnv.ts) and are drawn before the road, which covers anything that might overlap. Snow is behind the road too.
 */
import { hash, clamp01, frac } from '../engine/environment'
import {
  TREE_H, TREE_ASPECT, TREE_VARIANTS, SNOW_MAX, makeTrees, treeZ, treeAlpha, farToNearStart, PROP_KINDS, PROP_CFG, PROP_MOUND, PROP_SNOWMAN, makeProps, propInstance, propAlpha, makeFlakes, flakeAt, snowCount, rimLight, fogAlpha,
  auroraGlow, auroraHeight, auroraVariety, ridge, CURTAINS, curtainBase, curtainHeight, curtainRay,
} from '../engine/auroraEnv'
import type { TreeSlot, Flake, PropSlot, PropInst } from '../engine/auroraEnv'
import { AuroraShader, shaderCounts } from './auroraShader'

export type Geo = { horizon: number; hitY: number; cx: number; bottomHalf: number; K: number; sFar: number }
/** Per-frame inputs from Highway.tsx (one object, reused every frame). */
export type AuroraFrame = {
  L: number; alive: number; clock: number; reduced: boolean
  parStars: number; parSkyline: number
  phAur: number; phTree: number; phSnow: number
}
/** The aurora's colour seen along the horizon (LN columns), measured from its own picture a few times a second. */
const LN = 16
type Light = { col: Float32Array; lum: Float32Array; tiny: HTMLCanvasElement; far: HTMLCanvasElement; near: HTMLCanvasElement; ground: HTMLCanvasElement; glow: HTMLCanvasElement; n: number; has: boolean }
type Tree = { body: HTMLCanvasElement; rim: HTMLCanvasElement }
type PropSprite = { body: HTMLCanvasElement; rim: HTMLCanvasElement | null }
export type AuroraLayers = {
  kind: 'aurora'
  dpr: number                                    // device pixels per css pixel: the sky, mountains and aurora are drawn at device resolution so they stay sharp on high-DPI screens
  base: HTMLCanvasElement
  far: HTMLCanvasElement; farH: number
  near: HTMLCanvasElement; nearH: number
  trees: Tree[]
  dot: HTMLCanvasElement; fog: HTMLCanvasElement; glowStrip: HTMLCanvasElement; spill: HTMLCanvasElement
  stars: { x: number; y: number; ph: number; period: number; a: number }[]
  slots: [TreeSlot[], TreeSlot[]]
  props: [PropSlot[][], PropSlot[][]]            // [side][kind] recycled hills, drifts and snowmen (engine/auroraEnv.ts)
  propSpr: PropSprite[][]                        // [kind][variant]
  flakes: Flake[]
  light: Light                                   // the aurora's colour along the horizon, smoothed; tints the mountains, the snow and the trees
  src: HTMLCanvasElement                         // a 2D canvas holding the latest aurora; blitted every frame (the shader result is copied in only when it re-renders)
  fb: { rays: HTMLCanvasElement[] } | null       // 2D fallback only (no WebGL)
  lastAur: number; lastGlow: number
  q: number; cost: number; since: number          // adaptive quality (0 best): resolution divisor and update rate follow how long a re-render takes
  all: HTMLCanvasElement[]
}

const PAD = 12
/** Aurora quality steps: the shader canvas is the stage size in DEVICE pixels divided by `div` (1 = full sharpness), re-rendered every `dt` seconds of aurora time (its motion is about 1 px/s, so this is smooth). */
export const QUALITY = [{ div: 1, dt: 1 / 15 }, { div: 2, dt: 1 / 15 }, { div: 3, dt: 1 / 12 }, { div: 4, dt: 1 / 10 }]
const SLOW_MS = 5                       // a re-render slower than this (average) steps the quality down, once per second at most
/** Dev builds only: running average (ms) of each part of the backdrop, to see where the time goes. */
export const timing = { base: 0, aurora: 0, mountains: 0, trees: 0, snow: 0 }
const DEV = import.meta.env.DEV
const tick = () => (DEV ? performance.now() : 0)
const lap = (k: keyof typeof timing, t0: number) => { if (DEV) timing[k] += (performance.now() - t0 - timing[k]) * 0.05 }

export const auroraStats = { mode: 'none' as 'none' | 'webgl' | '2d', quality: 0, shaderRenders: 0, fallbackRenders: 0, trees: 0, props: 0, snowmen: 0, flakes: 0, minGapPx: Infinity, propMinGapPx: Infinity, get contexts() { return { ...shaderCounts } } }

let shader: AuroraShader | null = null
let shaderTried = false
/** The GPU context lives for as long as the Aurora theme is on screen and is released when it is left. */
export function releaseAuroraShader() { shader?.dispose(); shader = null; shaderTried = false }

const mkCanvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c }

// ---------------------------------------------------------------------------------------------------------------------
// building (once per size / theme)
// ---------------------------------------------------------------------------------------------------------------------
function drawRidge(c: HTMLCanvasElement, dpr: number, layer: 0 | 1, top: string, bottom: string, edge: string, spikes: boolean) {
  const g = c.getContext('2d')!
  g.scale(dpr, dpr)
  const W = c.width / dpr, H = c.height / dpr
  const N = Math.ceil(W / 2) + 1
  const xs = new Float32Array(N), ys = new Float32Array(N)
  for (let i = 0; i < N; i++) { xs[i] = i * 2; ys[i] = H - 3 - ridge(Math.min(1, (i * 2) / W), layer) * (H - 5) }
  const fill = g.createLinearGradient(0, 0, 0, H); fill.addColorStop(0, top); fill.addColorStop(1, bottom)
  g.fillStyle = fill
  g.beginPath(); g.moveTo(0, H); for (let i = 0; i < N; i++) g.lineTo(xs[i], ys[i]); g.lineTo(W, H); g.closePath(); g.fill()
  if (!spikes) {
    // shaded right-hand faces give the peaks some relief
    g.fillStyle = 'rgba(3,12,32,.34)'
    for (let i = 1; i < N - 2; i++) {
      if (!(ys[i] < ys[i - 1] && ys[i] <= ys[i + 1])) continue
      let j = i + 1; while (j + 1 < N && ys[j + 1] >= ys[j]) j++
      if (ys[j] - ys[i] < 6) continue
      g.beginPath(); g.moveTo(xs[i], ys[i]); for (let k = i + 1; k <= j; k++) g.lineTo(xs[k], ys[k]); g.lineTo(xs[i] - 0.18 * (xs[j] - xs[i]), ys[j]); g.closePath(); g.fill()
    }
  }
  g.strokeStyle = edge; g.lineWidth = 1
  g.beginPath(); for (let i = 0; i < N; i++) (i ? g.lineTo(xs[i], ys[i] - 0.5) : g.moveTo(xs[i], ys[i] - 0.5)); g.stroke()
  if (spikes) {
    // a distant line of frozen trees along the nearer hills
    g.fillStyle = bottom
    let x = 3, i = 0
    while (x < W - 3) {
      const y = ys[Math.min(N - 1, Math.round(x / 2))], th = 3 + hash(i * 3.3 + 9) * 7
      g.beginPath(); g.moveTo(x - 2.2, y + 1); g.lineTo(x, y - th); g.lineTo(x + 2.2, y + 1); g.closePath(); g.fill()
      x += 3.5 + hash(i * 5.1 + 2) * 5; i++
    }
  }
}

/** One snowy pine, drawn once at full size: a dark body with snow on every tier, and a separate rim-light layer added on top at run time. */
function drawPine(variant: number, H: number): Tree {
  const W = Math.round(H * TREE_ASPECT)
  const body = mkCanvas(W, H), rim = mkCanvas(W, H)
  const g = body.getContext('2d')!, r = rim.getContext('2d')!
  const R = (j: number) => hash(variant * 131 + j * 7.7)
  const cx = W / 2, n = 6 + (variant % 2)
  const lean = (R(1) - 0.5) * 0.03 * W
  g.fillStyle = 'rgba(2,6,16,.55)'; g.beginPath(); g.ellipse(cx, H * 0.985, W * 0.26, H * 0.016, 0, 0, Math.PI * 2); g.fill()   // contact shadow
  g.fillStyle = '#071423'; g.fillRect(cx - H * 0.022, H * 0.86, H * 0.044, H * 0.135)                                            // trunk
  for (let j = 0; j < n; j++) {
    const k = j / (n - 1)
    const yTop = H * (0.02 + 0.70 * k * (n === 7 ? 0.97 : 1)), th = H * (0.205 + 0.03 * k), yb = Math.min(H * 0.94, yTop + th)
    const hw = W * 0.5 * (0.20 + 0.80 * Math.pow((j + 1) / n, 0.85)) * (0.94 + 0.12 * R(10 + j))
    const ax = cx + lean * (1 - k * 0.4)
    const pts: [number, number][] = [[ax, yTop]]
    pts.push([ax + hw * 0.42, yTop + th * 0.45 + (R(20 + j) - 0.5) * th * 0.06])      // right slope
    pts.push([ax + hw, yb])
    const seg = 5                                                                      // drooping branch tips along the lower edge
    for (let s = 1; s < seg; s++) { const u = 1 - s / seg; pts.push([ax + hw * (2 * u - 1) * 0.98, yb - (s % 2 ? 0.018 : -0.006) * H * (0.6 + R(30 + j * 5 + s) * 0.8)]) }
    pts.push([ax - hw, yb])
    pts.push([ax - hw * 0.42, yTop + th * 0.45 + (R(40 + j) - 0.5) * th * 0.06])      // left slope
    const poly = (ctx: CanvasRenderingContext2D) => { ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]); ctx.closePath() }
    const bg = g.createLinearGradient(0, yTop, 0, yb); bg.addColorStop(0, '#0e2f3d'); bg.addColorStop(1, '#061421')
    g.fillStyle = bg; poly(g); g.fill()
    // snow lying on the upper part of the tier, with a scalloped lower edge
    const sy = yTop + th * 0.62
    g.beginPath(); g.moveTo(ax, yTop + 0.5)
    g.lineTo(ax + hw * 0.42 * 0.92, yTop + th * 0.45)
    g.lineTo(ax + hw * 0.66, sy)
    for (let s = 1; s <= 4; s++) { const x1 = ax + hw * 0.66 - (hw * 1.32) * (s / 4); g.quadraticCurveTo(x1 + hw * 0.18, sy + th * (0.10 + 0.06 * R(50 + j * 4 + s)), x1, sy - th * 0.02) }
    g.lineTo(ax - hw * 0.42 * 0.92, yTop + th * 0.45)
    g.closePath()
    const sg = g.createLinearGradient(0, yTop, 0, sy + th * 0.1); sg.addColorStop(0, '#e2f6ff'); sg.addColorStop(0.6, '#8fc4de'); sg.addColorStop(1, '#4d7fa6')
    g.fillStyle = sg; g.globalAlpha = 0.92; g.fill(); g.globalAlpha = 1
    g.fillStyle = 'rgba(6,20,44,.30)'                                                   // the right half sits in shade
    g.beginPath(); g.moveTo(ax, yTop); g.lineTo(ax + hw * 0.66, sy); g.lineTo(ax + hw, yb); g.lineTo(ax + hw * 0.2, yb); g.closePath(); g.fill()
    // rim light from the aurora along the upper slopes
    r.strokeStyle = 'rgba(120,255,200,.95)'; r.lineWidth = Math.max(1, H * 0.006); r.lineJoin = 'round'
    r.beginPath(); r.moveTo(ax - hw * 0.42, yTop + th * 0.45); r.lineTo(ax, yTop); r.lineTo(ax + hw * 0.42, yTop + th * 0.45); r.lineTo(ax + hw * 0.66, sy); r.stroke()
  }
  return { body, rim }
}


/** A rolling snow mound, drawn once. Lit crown, blue shade on the far side, a soft skirt that melts into the ground (no hard bottom edge). The rim layer is the aurora's light on the crown. */
export function drawMound(variant: number, W: number): PropSprite {
  const aspect = PROP_CFG[PROP_MOUND].aspect[variant], H = Math.max(24, Math.round(W / aspect)), gr = PROP_CFG[PROP_MOUND].ground
  const body = mkCanvas(W, H), rim = mkCanvas(W, H)
  const g = body.getContext('2d')!, r = rim.getContext('2d')!
  const gy = H * gr                                                              // ground line
  const R = (j: number) => hash(variant * 71 + j * 5.9 + 300)
  // silhouette: a smooth hump (or two), skewed a little so no two look alike
  const hump = (x: number) => {                                                 // x in -1..1 -> height 0..1
    const a = Math.abs(x); if (a >= 1) return 0
    const base = Math.pow(1 - a * a, 1.5)
    if (variant === 1) return Math.min(1, base * 0.78 + 0.62 * Math.pow(Math.max(0, 1 - ((x - 0.42) / 0.5) ** 2), 1.5))     // twin hump
    if (variant === 3) return base * (0.55 + 0.25 * Math.sin(x * 4.2 + 1)) + 0.30 * Math.pow(Math.max(0, 1 - ((x + 0.5) / 0.28) ** 2), 1.6)   // long ridge with a knob
    return base * (1 + 0.10 * Math.sin(x * 3 + R(1) * 6))
  }
  const top = H * 0.04, hh = gy - top
  const pts: [number, number][] = []
  const N = 64
  for (let i = 0; i <= N; i++) { const x = -1 + (2 * i) / N; pts.push([W * (0.5 + 0.5 * x), gy - hump(x) * hh]) }
  const path = (c: CanvasRenderingContext2D) => { c.beginPath(); c.moveTo(0, H); for (const [x, y] of pts) c.lineTo(x, y); c.lineTo(W, H); c.closePath() }
  // body: pale lit snow on top, shaded blue below; the skirt below the ground line fades out
  const fill = g.createLinearGradient(0, top, 0, H)
  fill.addColorStop(0, '#e6f5ff'); fill.addColorStop(0.30, '#a9cbe4'); fill.addColorStop(0.62, '#5f8bb4'); fill.addColorStop(0.86, '#3c6591'); fill.addColorStop(1, 'rgba(46,82,120,0)')
  g.fillStyle = fill; path(g); g.fill()
  // the side turned away from the light sits in deeper blue shade
  g.save(); path(g); g.clip()
  const sh = g.createLinearGradient(W * 0.45, 0, W * 1.0, 0); sh.addColorStop(0, 'rgba(18,40,86,0)'); sh.addColorStop(1, 'rgba(18,40,86,.50)')
  g.fillStyle = sh; g.fillRect(0, 0, W, H)
  const sh2 = g.createLinearGradient(0, gy * 0.35, 0, gy); sh2.addColorStop(0, 'rgba(20,44,90,0)'); sh2.addColorStop(1, 'rgba(20,44,90,.38)')
  g.fillStyle = sh2; g.fillRect(0, 0, W, H)
  // a few faint wind ripples on the lit side
  g.strokeStyle = 'rgba(255,255,255,.16)'; g.lineWidth = Math.max(1, H * 0.012)
  for (let k = 0; k < 3; k++) { g.beginPath(); const y0 = gy - hh * (0.25 + 0.17 * k); g.moveTo(W * (0.22 + 0.04 * k), y0 + hh * 0.05); g.quadraticCurveTo(W * 0.42, y0 - hh * 0.07, W * (0.62 - 0.05 * k), y0 + hh * 0.03); g.stroke() }
  g.restore()
  // melt the whole bottom into the ground
  g.globalCompositeOperation = 'destination-out'
  const melt = g.createLinearGradient(0, gy - hh * 0.10, 0, H); melt.addColorStop(0, 'rgba(0,0,0,0)'); melt.addColorStop(1, 'rgba(0,0,0,.92)')
  g.fillStyle = melt; g.fillRect(0, gy - hh * 0.10, W, H); g.globalCompositeOperation = 'source-over'
  // soft edges at the left and right where the mound runs into the flat snow
  const ed = g.createLinearGradient(0, 0, W, 0); ed.addColorStop(0, 'rgba(0,0,0,.85)'); ed.addColorStop(0.10, 'rgba(0,0,0,0)'); ed.addColorStop(0.90, 'rgba(0,0,0,0)'); ed.addColorStop(1, 'rgba(0,0,0,.85)')
  g.globalCompositeOperation = 'destination-out'; g.fillStyle = ed; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over'
  // rim: the aurora's colour along the crown
  r.strokeStyle = 'rgba(130,255,205,.9)'; r.lineWidth = Math.max(1.2, H * 0.03); r.lineJoin = 'round'; r.lineCap = 'round'
  r.beginPath(); for (let i = 6; i <= N - 6; i++) (i === 6 ? r.moveTo : r.lineTo).call(r, pts[i][0], pts[i][1] + r.lineWidth * 0.5); r.stroke()
  r.globalCompositeOperation = 'destination-in'
  const rm = r.createLinearGradient(0, 0, W, 0); rm.addColorStop(0, 'rgba(0,0,0,0)'); rm.addColorStop(0.2, 'rgba(0,0,0,1)'); rm.addColorStop(0.65, 'rgba(0,0,0,.8)'); rm.addColorStop(1, 'rgba(0,0,0,0)')
  r.fillStyle = rm; r.fillRect(0, 0, W, H)
  return { body, rim }
}

/** A low wind-sculpted drift: a long flat swell with a bright crest line and a blue shadow under it. */
export function drawDrift(variant: number, W: number): PropSprite {
  const aspect = PROP_CFG[1].aspect[variant], H = Math.max(10, Math.round(W / aspect))
  const body = mkCanvas(W, H), g = body.getContext('2d')!
  const gy = H * PROP_CFG[1].ground
  const R = (j: number) => hash(variant * 53 + j * 4.7 + 600)
  const path = (c: CanvasRenderingContext2D) => {
    c.beginPath(); c.moveTo(0, H)
    for (let i = 0; i <= 48; i++) { const x = i / 48, a = Math.abs(2 * x - 1); const y = gy - Math.pow(1 - a * a, 1.4) * (gy - H * 0.06) * (0.9 + 0.1 * Math.sin(x * 9 + R(1) * 6)); c.lineTo(x * W, y) }
    c.lineTo(W, H); c.closePath()
  }
  const f = g.createLinearGradient(0, 0, 0, H); f.addColorStop(0, '#dff2ff'); f.addColorStop(0.35, '#9cc3de'); f.addColorStop(0.75, '#4b79a6'); f.addColorStop(1, 'rgba(46,82,120,0)')
  g.fillStyle = f; path(g); g.fill()
  g.globalCompositeOperation = 'destination-out'
  const edge = g.createLinearGradient(0, 0, W, 0); edge.addColorStop(0, 'rgba(0,0,0,.9)'); edge.addColorStop(0.14, 'rgba(0,0,0,0)'); edge.addColorStop(0.86, 'rgba(0,0,0,0)'); edge.addColorStop(1, 'rgba(0,0,0,.9)')
  g.fillStyle = edge; g.fillRect(0, 0, W, H)
  const melt = g.createLinearGradient(0, gy * 0.8, 0, H); melt.addColorStop(0, 'rgba(0,0,0,0)'); melt.addColorStop(1, 'rgba(0,0,0,.95)')
  g.fillStyle = melt; g.fillRect(0, gy * 0.8, W, H); g.globalCompositeOperation = 'source-over'
  return { body, rim: null }
}

/**
 * One snowman, drawn once: three stacked snowballs (the middle and the head smaller), coal eyes and mouth, a carrot nose, coal
 * buttons, two stick arms and a scarf. The variants differ in build (tall / round), lean, nose and arm angle and in the scarf colour
 * (red, purple, cyan). A soft blue shadow and a small snow drift under the feet ground it. The rim layer holds the aurora's light.
 */
const SCARVES = ['#e2364f', '#9a62ee', '#2fd3ea']
export function drawSnowman(variant: number, H: number): PropSprite {
  const W = Math.round(H * 0.62)
  const body = mkCanvas(W, H), rim = mkCanvas(W, H)
  const g = body.getContext('2d')!, r = rim.getContext('2d')!
  const R = (j: number) => hash(variant * 97 + j * 6.1 + 50)
  const tall = variant >= 3, scarf = SCARVES[variant % 3]
  const cx = W / 2, gy = H * 0.93
  // proportions (relative to the bottom ball): the "tall" build is slimmer with a bigger head, the other is round
  const rm0 = tall ? 0.72 : 0.78, rh0 = tall ? 0.56 : 0.52
  const lean = (R(1) - 0.5) * 0.05
  const span = 1 + (1 + rm0) * 0.82 + (rm0 + rh0) * 0.80 + rh0                 // from the ground to the top of the head, in units of rb
  const rb = (gy - H * 0.035) / span
  const rm = rb * rm0, rh = rb * rh0
  const yb = gy - rb, ym = yb - (rb + rm) * 0.82, yh = ym - (rm + rh) * 0.80
  const xb = cx, xm = cx + lean * H * 0.4, xh = cx + lean * H
  // ground: soft shadow thrown to the right, and a small drift the snowman stands in
  g.fillStyle = 'rgba(8,22,52,.45)'; g.beginPath(); g.ellipse(cx + rb * 0.55, gy + H * 0.012, rb * 1.55, H * 0.028, 0, 0, 6.2832); g.fill()
  const drift = g.createLinearGradient(0, gy - rb * 0.3, 0, gy + H * 0.02); drift.addColorStop(0, '#d6ecfb'); drift.addColorStop(1, '#6f9cc4')
  g.fillStyle = drift; g.beginPath(); g.ellipse(cx, gy, rb * 1.28, H * 0.022, 0, Math.PI, 6.2832); g.fill()
  // stick arms (behind the middle ball)
  g.strokeStyle = '#3b2a1c'; g.lineCap = 'round'; g.lineWidth = Math.max(1.5, H * 0.012)
  const arm = (dir: number, up: number) => {
    const x0 = xm + dir * rm * 0.82, y0 = ym - rm * 0.05, x1 = xm + dir * rm * (1.95 + 0.12 * R(2)), y1 = ym - rm * up
    g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo((x0 + x1) / 2, y0 - (y0 - y1) * 0.2 - rm * 0.1, x1, y1); g.stroke()
    const xt = x0 + (x1 - x0) * 0.72, yt = y0 + (y1 - y0) * 0.70                // two twigs near the tip
    g.lineWidth = Math.max(1, H * 0.007)
    g.beginPath(); g.moveTo(xt, yt); g.lineTo(xt + dir * rm * 0.20, yt - rm * 0.32); g.moveTo(x1, y1); g.lineTo(x1 + dir * rm * 0.20, y1 - rm * 0.18); g.stroke()
    g.lineWidth = Math.max(1.5, H * 0.012)
  }
  arm(-1, 0.55 + 0.5 * R(3)); arm(1, 0.20 + 0.45 * R(4))
  // the three balls: bright from above (the aurora), blue in the shade; the rim layer adds the aurora's colour on top of each
  const ball = (x: number, y: number, rad: number) => {
    const sg = g.createRadialGradient(x - rad * 0.30, y - rad * 0.42, rad * 0.05, x, y, rad * 1.08)
    sg.addColorStop(0, '#fbfeff'); sg.addColorStop(0.45, '#d9ebf8'); sg.addColorStop(0.80, '#8fb0d2'); sg.addColorStop(1, '#5d82ad')
    g.fillStyle = sg; g.beginPath(); g.arc(x, y, rad, 0, 6.2832); g.fill()
    g.fillStyle = 'rgba(14,34,78,.18)'; g.beginPath(); g.arc(x + rad * 0.26, y + rad * 0.20, rad * 0.86, -0.7, 1.9); g.arc(x, y, rad, 1.9, -0.7, true); g.fill()
    r.globalCompositeOperation = 'destination-out'; r.beginPath(); r.arc(x, y, rad, 0, 6.2832); r.fill(); r.globalCompositeOperation = 'source-over'   // this ball is in front of the ones below it
    r.save(); r.beginPath(); r.arc(x, y, rad, 0, 6.2832); r.clip()                    // a thin crescent of aurora light along the top edge
    r.strokeStyle = 'rgba(140,255,210,.85)'; r.lineWidth = Math.max(1.5, rad * 0.16); r.lineCap = 'round'
    r.beginPath(); r.arc(x, y, rad - r.lineWidth * 0.5, -2.75, -0.55); r.stroke(); r.restore()
  }
  ball(xb, yb, rb); ball(xm, ym, rm); ball(xh, yh, rh)
  // coal buttons on the middle ball
  g.fillStyle = '#10151f'
  for (let k = 0; k < 3; k++) { g.beginPath(); g.arc(xm + rm * 0.02, ym - rm * 0.38 + k * rm * 0.40, Math.max(1.2, rm * 0.085), 0, 6.2832); g.fill() }
  // scarf: a band round the neck with a knot and two tails
  const ny = yh + rh * 0.86, nw = rh * 1.16
  g.fillStyle = scarf; g.beginPath(); g.ellipse((xh + xm) / 2, ny, nw, rh * 0.30, lean * 2, 0, 6.2832); g.fill()
  g.fillStyle = 'rgba(0,0,0,.22)'; g.beginPath(); g.ellipse((xh + xm) / 2, ny + rh * 0.10, nw * 0.96, rh * 0.20, lean * 2, 0, Math.PI); g.fill()
  g.fillStyle = scarf
  const tx = xm + rh * 0.50, ty = ny + rh * 0.10
  g.beginPath(); g.moveTo(tx - rh * 0.20, ty); g.lineTo(tx + rh * 0.22, ty); g.lineTo(tx + rh * 0.30 + R(5) * rh * 0.12, ty + rm * 0.95); g.lineTo(tx - rh * 0.06, ty + rm * 0.98); g.closePath(); g.fill()
  g.fillStyle = 'rgba(255,255,255,.22)'; for (let k = 0; k < 3; k++) g.fillRect(tx - rh * 0.1 + k * 0.01 * H, ty + rm * (0.22 + 0.24 * k), rh * 0.38, Math.max(1, H * 0.006))
  g.fillStyle = 'rgba(255,255,255,.20)'; for (let k = -2; k <= 2; k++) g.fillRect((xh + xm) / 2 + k * nw * 0.38 - 1, ny - rh * 0.2, Math.max(1, H * 0.006), rh * 0.34)
  // face: coal eyes and mouth, carrot nose pointing a little to the right and down
  g.fillStyle = '#10151f'
  const ex = rh * 0.34, ey = yh - rh * 0.20, er = Math.max(1.3, rh * 0.10)
  g.beginPath(); g.arc(xh - ex * 0.9, ey, er, 0, 6.2832); g.arc(xh + ex * 1.1, ey, er, 0, 6.2832); g.fill()
  for (let k = 0; k < 5; k++) { const q = (k - 2) / 2, mx = xh + rh * (0.06 + 0.42 * q), my = yh + rh * (0.44 - 0.12 * (1 - q * q)); g.beginPath(); g.arc(mx, my, Math.max(0.9, rh * 0.058), 0, 6.2832); g.fill() }
  const nx = xh + rh * 0.12, ny2 = yh + rh * 0.08, nl = rh * (0.78 + 0.18 * R(6)), nt = 0.12 + 0.1 * R(7)
  const ng = g.createLinearGradient(nx, ny2, nx + nl, ny2 + nl * nt); ng.addColorStop(0, '#ff9a2e'); ng.addColorStop(1, '#d9560f')
  g.fillStyle = ng; g.beginPath(); g.moveTo(nx - rh * 0.06, ny2 - rh * 0.11); g.lineTo(nx + nl, ny2 + nl * nt); g.lineTo(nx - rh * 0.06, ny2 + rh * 0.11); g.closePath(); g.fill()
  // a light dusting of snow on the head and shoulders
  g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.ellipse(xh - rh * 0.05, yh - rh * 0.88, rh * 0.38, rh * 0.14, -0.1, 0, 6.2832); g.fill()
  return { body, rim }
}

export function buildAuroraLayers(w: number, h: number, g: Geo, proj: (z: number) => number, dpr = 1): AuroraLayers {
  const { horizon, cx, bottomHalf } = g
  dpr = Math.max(1, Math.min(2, dpr))
  const all: HTMLCanvasElement[] = []
  const add = <T extends HTMLCanvasElement>(c: T) => { all.push(c); return c }
  const base = add(mkCanvas(w * dpr, h * dpr))
  let c = base.getContext('2d')!
  c.scale(dpr, dpr)                                                          // everything below is drawn in css pixels

  // sky: midnight navy overhead, deep blue and then teal toward the horizon, with a few faint horizontal haze layers of different opacity
  const sky = c.createLinearGradient(0, 0, 0, horizon + 2)
  sky.addColorStop(0, '#010410'); sky.addColorStop(0.30, '#030d28'); sky.addColorStop(0.58, '#061a3c'); sky.addColorStop(0.82, '#0a2c4e'); sky.addColorStop(1, '#14485e')
  c.fillStyle = sky; c.fillRect(0, 0, w, horizon + 2)
  for (const [y0, hh, col, a] of [[0.50, 0.30, '40,120,190', 0.07], [0.66, 0.20, '30,170,170', 0.07], [0.80, 0.20, '60,150,200', 0.08]] as [number, number, string, number][]) {
    const hz = c.createLinearGradient(0, horizon * y0, 0, horizon * (y0 + hh))
    hz.addColorStop(0, `rgba(${col},0)`); hz.addColorStop(0.5, `rgba(${col},${a})`); hz.addColorStop(1, `rgba(${col},0)`)
    c.fillStyle = hz; c.fillRect(0, horizon * y0, w, horizon * hh)
  }
  // distant stars: many, tiny and dim; a few a little brighter with a faint halo
  const stars = Array.from({ length: 160 }, (_, i) => ({ x: hash(i + 1) * w, y: hash(i + 99) * horizon * 0.86, ph: hash(i + 7), period: 6 + hash(i + 13) * 12, a: (i % 17 === 0 ? 0.55 : 0.14) + hash(i + 3) * (i % 17 === 0 ? 0.35 : 0.34) }))
  stars.forEach((s, i) => {
    if (i % 5 === 0) return                                                   // 1 in 5 twinkle at run time
    c.fillStyle = `rgba(215,235,255,${s.a})`; c.fillRect(s.x, s.y, 1.1, 1.1)
    if (i % 17 === 0) { c.fillStyle = `rgba(190,225,255,${s.a * 0.16})`; c.beginPath(); c.arc(s.x + 0.5, s.y + 0.5, 2.4, 0, 6.2832); c.fill() }
  })

  // snow-covered ground: a pale, icy horizon that deepens to shaded blue in the foreground, with uneven snow texture on top
  const sFarG = 1 / (1 + g.K), hitY = g.hitY
  const ground = c.createLinearGradient(0, horizon, 0, h)
  ground.addColorStop(0, '#7fa9c6'); ground.addColorStop(0.05, '#6a94b3'); ground.addColorStop(0.16, '#4d7898'); ground.addColorStop(0.36, '#35597f'); ground.addColorStop(0.66, '#223f65'); ground.addColorStop(1, '#13243f')
  c.fillStyle = ground; c.fillRect(0, horizon, w, h - horizon)
  // soft light and shadow patches lying on the snow, sized by perspective: big and low contrast near the viewer, small and many far away
  for (let i = 0; i < 260; i++) {
    const R = (j: number) => hash(i * 17 + j * 3.3 + 900)
    const fy = Math.pow(R(1), 1.6) * (h - horizon - 4)                         // more of them in the distance
    const y = horizon + 3 + fy, f = Math.min(1.6, (y - horizon) / (hitY - horizon)), sc = sFarG + f * (1 - sFarG)
    const pw = (60 + 260 * R(2)) * sc * (bottomHalf / 250), ph = pw * (0.07 + 0.08 * R(3))
    const x = R(4) * (w + pw) - pw / 2, light = R(5) < 0.58
    const rg2 = c.createRadialGradient(0, 0, 0, 0, 0, 1)
    if (light) { rg2.addColorStop(0, `rgba(222,242,255,${0.10 + 0.14 * R(6)})`); rg2.addColorStop(1, 'rgba(222,242,255,0)') }
    else { rg2.addColorStop(0, `rgba(8,20,46,${0.14 + 0.18 * R(6)})`); rg2.addColorStop(1, 'rgba(8,20,46,0)') }
    c.save(); c.translate(x, y); c.scale(pw, ph); c.fillStyle = rg2; c.beginPath(); c.arc(0, 0, 1, 0, 6.2832); c.fill(); c.restore()
  }
  // snow glitter: tiny bright specks, more of them close up
  for (let i = 0; i < 170; i++) {
    const R = (j: number) => hash(i * 11 + j * 5.1 + 1700)
    const y = horizon + 6 + Math.pow(R(1), 1.3) * (h - horizon - 8), sz = 0.5 + 1.1 * ((y - horizon) / (h - horizon))
    c.fillStyle = `rgba(235,248,255,${0.10 + 0.34 * R(3)})`; c.fillRect(R(2) * w, y, sz, sz)
  }
  // a band of cold haze right at the horizon, so the land melts into the mountains and the fog
  const hz2 = c.createLinearGradient(0, horizon - 2, 0, horizon + h * 0.12); hz2.addColorStop(0, 'rgba(120,175,205,.40)'); hz2.addColorStop(1, 'rgba(120,175,205,0)')
  c.fillStyle = hz2; c.fillRect(0, horizon - 2, w, h * 0.12 + 2)

  // snow banks along both road edges, in the road's own perspective (the road itself is drawn later and covers x < edge)
  for (const side of [-1, 1]) {
    c.beginPath()
    const steps = 26
    for (let i = 0; i <= steps; i++) { const z = 1 - (1.07 * i) / steps; const s = 1 / (1 + g.K * z); c.lineTo(cx + side * bottomHalf * s * 1.17, proj(z)) }
    for (let i = steps; i >= 0; i--) { const z = 1 - (1.07 * i) / steps; const s = 1 / (1 + g.K * z); c.lineTo(cx + side * bottomHalf * s * 0.98, proj(z)) }
    c.closePath()
    const bank = c.createLinearGradient(0, horizon, 0, h); bank.addColorStop(0, 'rgba(205,232,250,.26)'); bank.addColorStop(1, 'rgba(120,165,205,.22)')
    c.fillStyle = bank; c.fill()
    c.strokeStyle = 'rgba(205,238,255,.20)'; c.lineWidth = 1; c.beginPath()
    for (let i = 0; i <= steps; i++) { const z = 1 - (1.07 * i) / steps; const s = 1 / (1 + g.K * z); (i ? c.lineTo : c.moveTo).call(c, cx + side * bottomHalf * s * 1.17, proj(z)) }
    c.stroke()
  }

  // mountains: a far, pale range and nearer, darker hills with a tree line. Each is wider than the stage so it can drift a pixel.
  const farH = Math.round(horizon * 0.44) + 3, nearH = Math.round(horizon * 0.17) + 3
  const far = add(mkCanvas((w + 2 * PAD) * dpr, farH * dpr)), near = add(mkCanvas((w + 2 * PAD) * dpr, nearH * dpr))
  drawRidge(far, dpr, 0, 'rgba(140,196,224,.92)', 'rgba(20,52,84,.97)', 'rgba(200,245,255,.60)', false)
  drawRidge(near, dpr, 1, 'rgba(26,60,92,.98)', 'rgba(7,18,38,1)', 'rgba(120,190,220,.22)', true)

  // pine sprites sized for this stage (the biggest tree on screen is about TREE_H * bottomHalf * 1.2 tall)
  const spriteH = Math.max(150, Math.min(640, Math.round(TREE_H * bottomHalf * 1.25 * 1.2 * dpr)))
  const trees: Tree[] = []
  for (let v = 0; v < TREE_VARIANTS; v++) { const t = drawPine(v, spriteH); add(t.body); add(t.rim); trees.push(t) }

  // hills, drifts and snowmen: pre-rendered once (mounds and drifts are soft, so a moderate width is enough even on high-DPI screens)
  const mw = Math.max(320, Math.min(900, Math.round(bottomHalf * 1.5 * dpr)))
  const snowH = Math.max(120, Math.min(420, Math.round(PROP_CFG[PROP_SNOWMAN].H * bottomHalf * 1.22 * 1.25 * dpr)))
  const propSpr: PropSprite[][] = [[], [], []]
  for (let v = 0; v < PROP_CFG[0].aspect.length; v++) { const p = drawMound(v, mw); add(p.body); add(p.rim!); propSpr[0].push(p) }
  for (let v = 0; v < PROP_CFG[1].aspect.length; v++) { const p = drawDrift(v, mw); add(p.body); propSpr[1].push(p) }
  for (let v = 0; v < PROP_CFG[2].aspect.length; v++) { const p = drawSnowman(v, snowH); add(p.body); add(p.rim!); propSpr[2].push(p) }
  const slotsT: [TreeSlot[], TreeSlot[]] = [makeTrees(0), makeTrees(1)]
  const props: [PropSlot[][], PropSlot[][]] = [0, 1].map(sd => Array.from({ length: PROP_KINDS }, (_, k) => makeProps(k, sd as 0 | 1, slotsT[sd]))) as [PropSlot[][], PropSlot[][]]

  // small soft sprites that are blitted with changing opacity (cheaper than a new gradient every frame)
  const dot = add(mkCanvas(16, 16)); c = dot.getContext('2d')!
  let rg = c.createRadialGradient(8, 8, 0, 8, 8, 8); rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.45, 'rgba(235,245,255,.55)'); rg.addColorStop(1, 'rgba(235,245,255,0)')
  c.fillStyle = rg; c.fillRect(0, 0, 16, 16)
  const fog = add(mkCanvas(256, 64)); c = fog.getContext('2d')!
  c.translate(128, 32); c.scale(1, 0.25); rg = c.createRadialGradient(0, 0, 0, 0, 0, 128)
  rg.addColorStop(0, 'rgba(150,205,230,1)'); rg.addColorStop(0.55, 'rgba(120,180,215,.45)'); rg.addColorStop(1, 'rgba(110,170,210,0)')
  c.fillStyle = rg; c.fillRect(-128, -128, 256, 256)
  const glowH = Math.max(8, Math.round(h * 0.14))
  const glowStrip = add(mkCanvas(w, glowH)); c = glowStrip.getContext('2d')!
  let lg = c.createLinearGradient(0, 0, 0, glowH); lg.addColorStop(0, 'rgba(60,255,170,0)'); lg.addColorStop(1, 'rgba(60,255,170,1)')
  c.fillStyle = lg; c.fillRect(0, 0, w, glowH)
  const spillH = Math.max(8, Math.round(h * 0.40))
  const spill = add(mkCanvas(w, spillH)); c = spill.getContext('2d')!
  lg = c.createLinearGradient(0, 0, 0, spillH); lg.addColorStop(0, 'rgba(70,255,190,1)'); lg.addColorStop(1, 'rgba(70,255,190,0)')
  c.fillStyle = lg; c.fillRect(0, 0, w, spillH)

  // aurora source: the shader's own canvas, or (no WebGL) a 2D canvas drawn with the same curtain parameters
  const AW = Math.ceil(w * dpr / QUALITY[0].div), AH = Math.max(8, Math.ceil(horizon * dpr / QUALITY[0].div))
  if (!shaderTried) { shaderTried = true; shader = AuroraShader.create() }
  const src = add(mkCanvas(AW, AH))
  let fb: AuroraLayers['fb'] = null
  if (shader && shader.ok) { shader.resize(AW, AH); auroraStats.mode = 'webgl' }
  else {
    auroraStats.mode = '2d'
    const hues: [string, string, string][] = [['170,255,205', '60,240,160', '90,120,255'], ['150,255,240', '40,220,230', '80,110,255'], ['255,150,230', '170,90,255', '70,80,255']]
    const rays = hues.map(([c0, c1, c2]) => {
      const s = add(mkCanvas(1, 64)), sc = s.getContext('2d')!
      const gr = sc.createLinearGradient(0, 0, 0, 64)
      gr.addColorStop(0, `rgba(${c2},0)`); gr.addColorStop(0.45, `rgba(${c2},.10)`); gr.addColorStop(0.8, `rgba(${c1},.55)`); gr.addColorStop(0.95, `rgba(${c0},.95)`); gr.addColorStop(1, `rgba(${c0},.30)`)
      sc.fillStyle = gr; sc.fillRect(0, 0, 1, 64)
      return s
    })
    fb = { rays }
  }
  const light: Light = { col: new Float32Array(LN * 3), lum: new Float32Array(LN), tiny: add(mkCanvas(LN, 1)), far: add(mkCanvas(far.width, far.height)), near: add(mkCanvas(near.width, near.height)), ground: add(mkCanvas(w, spillH)), glow: add(mkCanvas(w, glowH)), n: 0, has: false }
  for (let i = 0; i < LN; i++) { light.col[i * 3] = 20; light.col[i * 3 + 1] = 90; light.col[i * 3 + 2] = 60; light.lum[i] = 0.2 }
  return {
    kind: 'aurora', dpr, base, far, farH, near, nearH, trees, dot, fog, glowStrip, spill, stars, slots: slotsT, props, propSpr, flakes: makeFlakes(),
    light, src, fb, lastAur: -1e9, lastGlow: -1, q: 0, cost: 0, since: 0, all,
  }
}

/** Release the canvases now instead of waiting for the garbage collector (theme switch, resize, leaving Play). */
export function disposeAuroraLayers(ly: AuroraLayers | null) {
  if (!ly) return
  for (const c of ly.all) { c.width = 0; c.height = 0 }
  ly.all.length = 0; ly.trees.length = 0; ly.propSpr.length = 0
}

// ---------------------------------------------------------------------------------------------------------------------
// drawing (every frame; no allocation)
// ---------------------------------------------------------------------------------------------------------------------
/** Step the aurora to a lower resolution and rate (never back up, so it cannot oscillate). Keeps the same look, just a softer, cheaper image. */
function setQuality(ly: AuroraLayers, q: number, w: number, horizon: number) {
  ly.q = q; ly.since = 0; ly.cost = 0
  const AW = Math.ceil(w * ly.dpr / QUALITY[q].div), AH = Math.max(8, Math.ceil(horizon * ly.dpr / QUALITY[q].div))
  ly.src.width = AW; ly.src.height = AH
  if (!ly.fb && shader) shader.resize(AW, AH)
  ly.lastAur = -1e9
  auroraStats.quality = q
}

/**
 * Measure the aurora's colour along the horizon (a 16-column strip taken from just above the mountains of its own picture) and
 * rebuild the tinted overlays from it. Runs about 5 times a second (every third aurora render), and the measured colours are
 * eased, so the light on the world changes gradually as the aurora moves. The overlays are masked by the mountains' own shapes,
 * so the colour lands on them and not on the sky.
 */
function updateLight(ly: AuroraLayers, w: number) {
  const Lt = ly.light, sw = ly.src.width, sh = ly.src.height
  if (sw < 2 || sh < 2) return
  const tg = Lt.tiny.getContext('2d', { willReadFrequently: true })!
  tg.globalCompositeOperation = 'copy'; tg.imageSmoothingEnabled = true; tg.imageSmoothingQuality = 'high'
  tg.drawImage(ly.src, 0, sh * 0.30, sw, sh * 0.55, 0, 0, LN, 1)
  const img = tg.getImageData(0, 0, LN, 1), d = img.data
  const k = Lt.has ? 0.4 : 1
  for (let i = 0; i < LN; i++) {
    for (let j = 0; j < 3; j++) Lt.col[i * 3 + j] += (d[i * 4 + j] - Lt.col[i * 3 + j]) * k
    const r = Lt.col[i * 3], g = Lt.col[i * 3 + 1], b = Lt.col[i * 3 + 2]
    Lt.lum[i] = clamp01(((0.3 * r + 0.59 * g + 0.11 * b) / 255) * 2.4)
    d[i * 4] = Math.min(255, r * 1.8); d[i * 4 + 1] = Math.min(255, g * 1.8); d[i * 4 + 2] = Math.min(255, b * 1.8); d[i * 4 + 3] = 255
  }
  Lt.has = true
  tg.putImageData(img, 0, 0)
  const tint = (dst: HTMLCanvasElement, mask: HTMLCanvasElement, top: number, bottom: number) => {
    const g = dst.getContext('2d')!
    g.globalCompositeOperation = 'copy'; g.imageSmoothingEnabled = true
    g.drawImage(Lt.tiny, 0, 0, LN, 1, 0, 0, dst.width, dst.height)       // the 16 colours stretched into a smooth horizontal blend
    g.globalCompositeOperation = 'destination-in'
    g.drawImage(mask, 0, 0, dst.width, dst.height)                          // keep only where the mountain / the glow strip is
    const gr = g.createLinearGradient(0, 0, 0, dst.height)
    gr.addColorStop(0, `rgba(0,0,0,${top})`); gr.addColorStop(1, `rgba(0,0,0,${bottom})`)
    g.fillStyle = gr; g.fillRect(0, 0, dst.width, dst.height)
    g.globalCompositeOperation = 'source-over'
  }
  tint(Lt.far, ly.far, 1, 0.12)          // snow on the far peaks catches it most at the top
  tint(Lt.near, ly.near, 0.8, 0.10)
  tint(Lt.ground, ly.spill, 1, 1)        // spill and glowStrip are alpha-gradient masks
  tint(Lt.glow, ly.glowStrip, 1, 1)
  // the snow's glow starts from nothing at the horizon line (no hard edge), peaks just below it and fades out
  const gg = Lt.ground.getContext('2d')!; gg.globalCompositeOperation = 'destination-in'
  const rg = gg.createLinearGradient(0, 0, 0, Lt.ground.height); rg.addColorStop(0, 'rgba(0,0,0,0)'); rg.addColorStop(0.12, 'rgba(0,0,0,1)'); rg.addColorStop(1, 'rgba(0,0,0,0)')
  gg.fillStyle = rg; gg.fillRect(0, 0, Lt.ground.width, Lt.ground.height); gg.globalCompositeOperation = 'source-over'
}
const lumAt = (Lt: Light, x01: number) => { const p = clamp01(x01) * (LN - 1), i = Math.min(LN - 2, Math.floor(p)), f = p - i; return Lt.lum[i] * (1 - f) + Lt.lum[i + 1] * f }

function renderFallback(ly: AuroraLayers, tA: number, glow: number, H: number) {
  const cv = ly.src, g = cv.getContext('2d')!, W = cv.width, AH = cv.height
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'
  g.fillStyle = '#000'; g.fillRect(0, 0, W, AH)
  g.globalCompositeOperation = 'lighter'
  for (let k = 0; k < CURTAINS.length; k++) {
    const cu = CURTAINS[k], sprite = ly.fb!.rays[cu.hue]
    for (let i = 0; i < W; i++) {
      const x01 = (i + 0.5) / W
      const a = curtainRay(cu, x01, tA) * cu.a * glow
      if (a < 0.03) continue
      const yb = AH * (1 - curtainBase(cu, x01, tA)), ht = curtainHeight(cu, x01, tA, H) * AH
      const sh = -(x01 - 0.5) * 0.45
      g.setTransform(1, 0, sh, 1, i - sh * yb, 0)
      g.globalAlpha = Math.min(1, a * 0.5)                     // columns overlap (each is 2 px wide, 1 px apart), so each one carries half the light
      g.drawImage(sprite, -0.5, yb - ht, 2, ht)
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'
  auroraStats.fallbackRenders++
}

export function drawAuroraBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, g: Geo, ly: AuroraLayers, s: AuroraFrame) {
  const { horizon, cx, hitY, bottomHalf } = g
  const { L, alive, clock, reduced } = s
  const glow = auroraGlow(L)

  let t0 = tick()
  ctx.drawImage(ly.base, 0, 0, w, h)
  // twinkling stars (1 in 5): dim for a moment now and then
  for (let i = 0; i < ly.stars.length; i += 5) {
    const st = ly.stars[i]; let a = st.a
    if (!reduced) { const u = frac(clock / st.period + st.ph); if (u < 0.06) a *= 1 - 0.75 * (0.5 - 0.5 * Math.cos((u / 0.06) * Math.PI * 2)) }
    ctx.fillStyle = `rgba(215,235,255,${a * (0.7 + 0.3 * alive)})`; ctx.fillRect(st.x, st.y, 1.1, 1.1)
  }

  lap('base', t0); t0 = tick()
  // aurora: re-render only when something changed (flow advanced by ~1/30 s or the intensity moved). Paused = no work at all.
  const tA = reduced ? 14 : s.phAur
  if (Math.abs(tA - ly.lastAur) >= QUALITY[ly.q].dt || Math.abs(glow - ly.lastGlow) > 0.004 || ly.lastAur < -1e8) {
    ly.lastAur = tA; ly.lastGlow = glow
    const H = auroraHeight(L), c0 = performance.now()
    if (!ly.fb && shader && shader.ok) {
      shader.render(tA, glow, H, auroraVariety(L)); auroraStats.shaderRenders = shader.renders
      ly.src.getContext('2d')!.drawImage(shader.canvas, 0, 0)          // one small readback per re-render (about 15 per second), not one per frame
    } else if (ly.fb) renderFallback(ly, tA, glow, H)
    if (++ly.light.n % 3 === 1) updateLight(ly, w)
    ly.cost += (performance.now() - c0 - ly.cost) * 0.15
    if (++ly.since > 45 && ly.cost > SLOW_MS && ly.q < QUALITY.length - 1 && !(DEV && (globalThis as unknown as { __auroraLockQ?: boolean }).__auroraLockQ)) setQuality(ly, ly.q + 1, w, horizon)   // __auroraLockQ: dev/test builds only, so screenshots from a machine without a GPU show the full-quality picture
  }
  if (ly.src.width > 1) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = alive; ctx.imageSmoothingEnabled = true
    ctx.drawImage(ly.src, 0, 0, w, horizon)
    ctx.restore()
  }
  // the aurora's light on the horizon
  ctx.save(); ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = (0.12 + 0.20 * glow) * alive; ctx.drawImage(ly.light.glow, 0, horizon - ly.glowStrip.height * 0.8, w, ly.glowStrip.height)
  ctx.restore()

  lap('aurora', t0); t0 = tick()
  // far mountains (almost still), fog, nearer hills with their tree line
  ctx.drawImage(ly.far, -PAD + s.parStars, horizon - ly.farH + 3, ly.far.width / ly.dpr, ly.far.height / ly.dpr)
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = (0.40 + 0.35 * glow) * alive            // the aurora's colour on the snowy peaks
  ctx.drawImage(ly.light.far, -PAD + s.parStars, horizon - ly.farH + 3, ly.far.width / ly.dpr, ly.far.height / ly.dpr); ctx.restore()
  drawFog(ctx, ly, w, h, horizon, clock, L, alive, 0)
  ctx.drawImage(ly.near, -PAD + s.parSkyline, horizon - ly.nearH + 3, ly.near.width / ly.dpr, ly.near.height / ly.dpr)
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = (0.30 + 0.25 * glow) * alive
  ctx.drawImage(ly.light.near, -PAD + s.parSkyline, horizon - ly.nearH + 3, ly.near.width / ly.dpr, ly.near.height / ly.dpr); ctx.restore()
  ctx.save(); ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = (0.20 + 0.25 * glow) * alive; ctx.drawImage(ly.light.ground, 0, horizon, w, ly.spill.height)   // aurora light on the distant snow, where the aurora is
  ctx.restore()
  drawFog(ctx, ly, w, h, horizon, clock, L, alive, 2)

  lap('mountains', t0); t0 = tick()
  // everything that stands on the snow beside the road, depth-sorted far to near on each side: pines, hills, drifts and snowmen.
  // All of it uses the same phase (phTree), the same perspective and the same recycling, so it moves as one landscape.
  let nTrees = 0, nProps = 0, nMen = 0
  const rim = rimLight(L) * alive
  for (let side = 0; side < 2; side++) {
    const lists = LST[side]
    lists[0] = ly.slots[side]; lists[1] = ly.props[side][0]; lists[2] = ly.props[side][1]; lists[3] = ly.props[side][2]
    for (let k = 0; k < 4; k++) {
      const l = lists[k]
      MI[k] = farToNearStart(l, s.phTree); MC[k] = 0
      MZ[k] = l.length ? treeZ(l[MI[k]].u, s.phTree) : -9
    }
    for (;;) {
      let k = -1, zb = -5
      for (let j = 0; j < 4; j++) if (MC[j] < lists[j].length && MZ[j] > zb) { zb = MZ[j]; k = j }
      if (k < 0) break
      const l = lists[k], t = l[MI[k]]
      if (k === 0) {
        const tr = t as TreeSlot, z = MZ[0]
        const sc = 1 / (1 + g.K * z), f = (sc - g.sFar) / (1 - g.sFar)
        const yb = horizon + (hitY - horizon) * f
        const Hs = TREE_H * bottomHalf * sc * tr.scale, Ws = Hs * TREE_ASPECT
        const off = tr.X * bottomHalf * sc, x = side ? cx + off : cx - off
        if (!(x + Ws / 2 < 0 || x - Ws / 2 > w || Hs < 3)) {
          const gap = off - Ws / 2 - bottomHalf * sc                     // distance from the tree's widest branch to the road edge, in px
          if (gap < auroraStats.minGapPx) auroraStats.minGapPx = gap
          const spr = ly.trees[tr.variant]
          ctx.globalAlpha = treeAlpha(z) * (0.55 + 0.45 * alive)
          ctx.drawImage(spr.body, x - Ws / 2, yb - Hs * 0.985, Ws, Hs)
          ctx.globalCompositeOperation = 'lighter'
          ctx.globalAlpha = treeAlpha(z) * rim * (0.35 + 0.95 * lumAt(ly.light, x / w))      // brighter where the aurora above is brighter
          ctx.drawImage(spr.rim, x - Ws / 2, yb - Hs * 0.985, Ws, Hs)
          ctx.globalCompositeOperation = 'source-over'
          nTrees++
        }
      } else {
        const kind = k - 1, z = MZ[k], cfg = PROP_CFG[kind]
        const inst = propInstance(kind, t as PropSlot, Math.floor(s.phTree + (t as PropSlot).u), ly.slots[side], PI)
        if (inst.on) {
          const sc = 1 / (1 + g.K * z), f = (sc - g.sFar) / (1 - g.sFar)
          const yb = horizon + (hitY - horizon) * f
          const Hs = cfg.H * bottomHalf * sc * inst.scale, Ws = Hs * inst.aspect
          const off = inst.X * bottomHalf * sc, x = side ? cx + off : cx - off
          if (!(x + Ws / 2 < 0 || x - Ws / 2 > w || Hs < 1.2)) {
            const gap = off - Ws / 2 - bottomHalf * sc
            if (gap < auroraStats.propMinGapPx) auroraStats.propMinGapPx = gap
            const spr = ly.propSpr[kind][inst.variant], al = propAlpha(z) * (0.55 + 0.45 * alive)
            const top = yb - Hs * cfg.ground
            ctx.globalAlpha = al
            ctx.drawImage(spr.body, x - Ws / 2, top, Ws, Hs)
            if (spr.rim) {
              ctx.globalCompositeOperation = 'lighter'
              ctx.globalAlpha = propAlpha(z) * rim * (kind === PROP_MOUND ? 0.45 : 0.55) * (0.35 + 0.95 * lumAt(ly.light, x / w))
              ctx.drawImage(spr.rim, x - Ws / 2, top, Ws, Hs)
              ctx.globalCompositeOperation = 'source-over'
            }
            nProps++; if (kind === PROP_SNOWMAN) nMen++
          }
        }
      }
      MC[k]++; MI[k] = (MI[k] + 1) % l.length
      MZ[k] = MC[k] < l.length ? treeZ(l[MI[k]].u, s.phTree) : -9
    }
  }
  ctx.globalAlpha = 1
  auroraStats.trees = nTrees; auroraStats.props = nProps; auroraStats.snowmen = nMen

  lap('trees', t0); t0 = tick()
  // snow: soft flakes of different sizes and fall speeds, a few more and a little faster when intense. Behind the road.
  let nFlakes = 0
  if (!reduced) {
    const cnt = snowCount(L)
    for (let i = 0; i < SNOW_MAX; i++) {
      const vis = clamp01(cnt - i); if (vis <= 0) break
      flakeAt(ly.flakes[i], s.phSnow, clock, FL)
      ctx.globalAlpha = FL.alpha * vis * (0.6 + 0.4 * alive)
      const sz = FL.size
      ctx.drawImage(ly.dot, FL.x * w - sz, FL.y * h - sz, sz * 2, sz * 2)
      nFlakes++
    }
    ctx.globalAlpha = 1
  }
  auroraStats.flakes = nFlakes
  lap('snow', t0)
}
const FL = { x: 0, y: 0, size: 1, alpha: 0 }
// scratch state for the depth-sorted merge of trees, hills, drifts and snowmen (module-level so nothing is allocated per frame)
const PI: PropInst = { on: false, X: 0, scale: 1, variant: 0, aspect: 1 }
const MI = new Int32Array(4), MC = new Int32Array(4), MZ = new Float64Array(4)
const LST: { u: number }[][][] = [[[], [], [], []], [[], [], [], []]]

function drawFog(ctx: CanvasRenderingContext2D, ly: AuroraLayers, w: number, h: number, horizon: number, clock: number, L: number, alive: number, k0: number) {
  const a = fogAlpha(L, clock) * alive
  ctx.globalAlpha = a
  for (let i = 0; i < 2; i++) {
    const k = k0 + i
    const off = frac(k * 0.37 + clock * 0.0035 * (1 + k * 0.5) * (k % 2 ? -1 : 1))
    ctx.drawImage(ly.fog, -0.4 * w + off * 1.4 * w, horizon - h * (0.055 - 0.012 * (k % 2)), w * (0.7 + 0.1 * k), h * 0.11)
  }
  ctx.globalAlpha = 1
}


