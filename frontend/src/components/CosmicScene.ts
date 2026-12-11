/**
 * Cosmic Bioluminescence: an alien night, drawn behind the road and the notes (Highway.tsx draws those afterwards).
 *
 * Layers, far to near:  indigo sky + stars  ->  nebula and giant ringed planet (WebGL shader, 2D fallback)  ->  horizon glow
 *   ->  far alien skyline  ->  fog  ->  near skyline with giant umbrella trees  ->  fog  ->  dark ground with luminous moss
 *   ->  far spores  ->  plants, mushroom clusters and ground clusters beside the road (depth-sorted, recycled)  ->  near spores.
 * Everything that does not move (sky, skyline, ground, every sprite) is pre-rendered into canvases when the size or the theme changes.
 * Per frame we only blit them: nothing is allocated, and the shader is re-rendered about 6 times a second (the nebula drifts very slowly).
 *
 * Nothing here can reach the lanes: flora stands beyond FLORA_ROAD_GAP at every depth (engine/cosmicEnv.ts), and all of it is
 * drawn before the road, which covers anything that might overlap. Spores are drawn behind the road too.
 */
import { hash, clamp01, frac } from '../engine/environment'
import { ridge } from '../engine/auroraEnv'
import {
  FLORA_CFG, FLORA_KINDS, FLORA_PLANT, FLORA_SHROOM, FLORA_GROUND, SPORE_MAX, SPORE_ALPHA, makeFlora, makeSpores, floraInstance, poolHalfWidth, floraWidth, floraAlpha, makeFloraInst,
  treeZ, farToNearStart, makeStarfield, starDrift, starTwinkle, starMusic, STAR_CAM, STAR_MUSIC_GAIN, cosmicGlow, nebulaGlow, nebulaVariety, nebulaLevel, PULSE_MAX, sporeCount, swayAmp, sporeAt,
} from '../engine/cosmicEnv'
import type { FloraSlot, Spore, SporePos, Starfield } from '../engine/cosmicEnv'
import { drawPlant, drawShroom, drawGround, PALS, PLANT_PALS, SHROOM_PALS, GROUND_PALS } from './cosmicSprites'
import { CosmicShader, cosmicShaderCounts, PLANET_EXT } from './cosmicShader'
import type { Geo } from './AuroraScene'

/** Per-frame inputs from Highway.tsx (one object, reused every frame). */
export type CosmicFrame = {
  L: number; alive: number; clock: number; reduced: boolean
  parStars: number; parSkyline: number
  phNeb: number; phFlora: number; phSpore: number
  pulse: number; dens: number                    // the nebula's swell after a beat (0..1) and the recent beat density (0..1)
}
export type CosmicLayers = {
  kind: 'cosmic'
  dpr: number
  base: HTMLCanvasElement
  far: HTMLCanvasElement; farH: number
  near: HTMLCanvasElement; nearH: number
  fog: HTMLCanvasElement; glowStrip: HTMLCanvasElement
  pool: HTMLCanvasElement[]                       // soft pools of light on the ground under big plants (cyan, violet)
  haze: HTMLCanvasElement                         // low haze over the far ground: far vegetation melts into it
  spore: HTMLCanvasElement[]                      // 3 hues
  spr: HTMLCanvasElement[][]                      // [kind][variant]
  flora: FloraSlot[][][]                          // [side][kind]
  spores: Spore[]
  sf: Starfield                                    // the three star layers (positions and looks; deterministic)
  starSpr: HTMLCanvasElement[]                    // [tint * 2 + 0] a soft dot, [tint * 2 + 1] a bright star with a restrained glow
  src: HTMLCanvasElement                          // the latest nebula (and moon): copied from the shader only when it re-renders
  planet: HTMLCanvasElement | null                // the planet and its ring on their own layer, at the screen's real pixel density (null without WebGL)
  planetCss: number                               // its side in css pixels
  planetT: number; planetGlow: number; planetCost: number; planetEvery: number
  fb: { planet: HTMLCanvasElement; blobs: HTMLCanvasElement[] } | null   // 2D fallback only (no WebGL)
  lastNeb: number; lastGlow: number
  q: number; cost: number; since: number
  all: HTMLCanvasElement[]
}

const PAD = 12
/** Sky quality steps: the shader canvas is the stage in DEVICE pixels / div; `dt` is nebula time between re-renders (about 6 per second). */
export const COSMIC_QUALITY = [{ div: 1, dt: 0.14 }, { div: 2, dt: 0.14 }, { div: 3, dt: 0.17 }, { div: 4, dt: 0.22 }]
const SLOW_MS = 6
const DEV = import.meta.env.DEV

export const cosmicStats = {
  mode: 'none' as 'none' | 'webgl' | '2d', quality: 0, shaderRenders: 0, fallbackRenders: 0, planetPx: 0, planetRenders: 0, planetMs: 0,
  plants: 0, shrooms: 0, ground: 0, spores: 0, minGapPx: Infinity, sporeOut: 0,
  get contexts() { return { ...cosmicShaderCounts } },
}

let shader: CosmicShader | null = null
let shaderTried = false
/** The GPU context lives for as long as the Cosmic theme is on screen and is released when it is left. */
export function releaseCosmicShader() { shader?.dispose(); shader = null; shaderTried = false }

const mkCanvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c }
const TAU = Math.PI * 2

// the sky's fixed composition (the same numbers as the shader: planet at 0.17 of the width, moon at 0.83, in units of the sky's height)
const PLANET = { x: 0.17, y: 0.52, r: 0.36 }, MOON = { x: 0.83, y: 0.70, r: 0.075 }

// ---------------------------------------------------------------------------------------------------------------------
// building (once per size / theme)
// ---------------------------------------------------------------------------------------------------------------------
function drawSkyline(cv: HTMLCanvasElement, dpr: number, layer: 0 | 1) {
  const g = cv.getContext('2d')!
  g.scale(dpr, dpr)
  const W = cv.width / dpr, H = cv.height / dpr
  const N = Math.ceil(W / 2) + 1
  const ys = new Float32Array(N)
  for (let i = 0; i < N; i++) ys[i] = H - 3 - ridge(Math.min(1, (i * 2) / W), layer) * (H - 5) * (layer ? 0.55 : 1)
  const yAt = (x: number) => ys[Math.max(0, Math.min(N - 1, Math.round(x / 2)))]
  const fill = g.createLinearGradient(0, 0, 0, H)
  if (layer === 0) { fill.addColorStop(0, 'rgba(78,52,176,.92)'); fill.addColorStop(1, 'rgba(16,10,56,.98)') } else { fill.addColorStop(0, 'rgba(26,15,74,.99)'); fill.addColorStop(1, 'rgba(5,3,22,1)') }
  const edge = layer === 0 ? 'rgba(150,200,255,.40)' : 'rgba(150,110,255,.30)'
  // alien spires and mesas poke out of the ridge (far) or giant umbrella trees stand on it (near)
  g.fillStyle = fill
  if (layer === 0) {
    for (let k = 0; k < 16; k++) {
      const R = (j: number) => hash(k * 13 + j * 3.7 + 40), x = R(1) * W, base = yAt(x), h2 = H * (0.18 + 0.42 * R(2)), wd = 2 + 5 * R(3)
      g.beginPath(); g.moveTo(x - wd, base + 4); g.quadraticCurveTo(x - wd * 0.3, base - h2 * 0.5, x + (R(4) - 0.5) * 3, base - h2); g.quadraticCurveTo(x + wd * 0.3, base - h2 * 0.5, x + wd, base + 4); g.closePath(); g.fill()
      g.fillStyle = `rgba(110,230,255,${0.30 + 0.30 * R(5)})`; g.fillRect(x - 0.6, base - h2 - 0.4, 1.2, 1.2); g.fillStyle = fill
    }
  }
  g.beginPath(); g.moveTo(0, H)
  for (let i = 0; i < N; i++) g.lineTo(i * 2, ys[i])
  g.lineTo(W, H); g.closePath(); g.fill()
  g.strokeStyle = edge; g.lineWidth = 1; g.beginPath(); for (let i = 0; i < N; i++) (i ? g.lineTo : g.moveTo).call(g, i * 2, ys[i] - 0.5); g.stroke()
  if (layer === 1) {
    for (let k = 0; k < 11; k++) {
      const R = (j: number) => hash(k * 17 + j * 5.3 + 90), x = R(1) * W, base = yAt(x) + 3, th = H * (0.55 + 0.45 * R(2)), rx = th * (0.34 + 0.20 * R(3)), cy = base - th, bend = (R(4) - 0.5) * th * 0.25
      g.fillStyle = 'rgba(6,3,22,1)'
      g.beginPath(); g.moveTo(x - 1.6, base); g.quadraticCurveTo(x + bend - 1, base - th * 0.55, x + bend * 1.3 - 0.8, cy + 2); g.lineTo(x + bend * 1.3 + 0.8, cy + 2); g.quadraticCurveTo(x + bend + 1, base - th * 0.55, x + 1.6, base); g.closePath(); g.fill()
      g.beginPath(); g.ellipse(x + bend * 1.3, cy, rx, Math.max(1.5, rx * 0.34), 0, 0, TAU); g.fill()
      g.strokeStyle = 'rgba(170,120,255,.50)'; g.lineWidth = 0.8; g.beginPath(); g.ellipse(x + bend * 1.3, cy, rx, Math.max(1.5, rx * 0.34), 0, Math.PI * 1.08, Math.PI * 1.92); g.stroke()
      const col = R(5) < 0.5 ? '90,235,255' : '255,110,215'
      for (let d = 0; d < 4; d++) { g.fillStyle = `rgba(${col},${0.35 + 0.4 * hash(k * 5 + d)})`; g.fillRect(x + bend * 1.3 + (hash(k * 7 + d * 3) - 0.5) * rx * 1.5, cy + rx * 0.22 + hash(k + d) * rx * 0.3, 1, 1) }
    }
  }
  // tiny lights scattered along the ridge
  for (let k = 0; k < (layer ? 30 : 40); k++) {
    const R = (j: number) => hash(k * 23 + j * 4.1 + layer * 777), x = R(1) * W
    g.fillStyle = `rgba(${R(3) < 0.5 ? '100,230,255' : R(3) < 0.8 ? '190,140,255' : '255,120,220'},${0.25 + 0.45 * R(2)})`; g.fillRect(x, yAt(x) + 2 + R(4) * (H * 0.4), 1, 1)
  }
}

export function buildCosmicLayers(w: number, h: number, g: Geo, proj: (z: number) => number, dpr = 1): CosmicLayers {
  const { horizon, cx, bottomHalf, hitY } = g
  dpr = Math.max(1, Math.min(2, dpr))
  const all: HTMLCanvasElement[] = []
  const add = <T extends HTMLCanvasElement>(c: T) => { all.push(c); return c }
  const base = add(mkCanvas(w * dpr, h * dpr))
  let c = base.getContext('2d')!
  c.scale(dpr, dpr)                                                          // everything below is drawn in css pixels

  // sky: deep indigo overhead, violet and a teal-magenta haze toward the horizon
  const sky = c.createLinearGradient(0, 0, 0, horizon + 2)
  sky.addColorStop(0, '#04020f'); sky.addColorStop(0.32, '#0a0526'); sky.addColorStop(0.62, '#170a4a'); sky.addColorStop(0.86, '#27106a'); sky.addColorStop(1, '#3a1a78')
  c.fillStyle = sky; c.fillRect(0, 0, w, horizon + 2)
  for (const [y0, hh, col, a] of [[0.48, 0.30, '120,70,230', 0.08], [0.68, 0.22, '40,200,220', 0.06], [0.82, 0.18, '255,90,200', 0.07]] as [number, number, string, number][]) {
    const hz = c.createLinearGradient(0, horizon * y0, 0, horizon * (y0 + hh))
    hz.addColorStop(0, `rgba(${col},0)`); hz.addColorStop(0.5, `rgba(${col},${a})`); hz.addColorStop(1, `rgba(${col},0)`)
    c.fillStyle = hz; c.fillRect(0, horizon * y0, w, horizon * hh)
  }
  // stars: the still background layer is painted into the sky once; the stars that twinkle or move are drawn every frame from small sprites
  const sf = makeStarfield()
  const TINTS = ['200,215,255', '225,200,255', '190,245,255']
  for (let i = 0; i < sf.n; i++) {
    if (sf.layer[i] !== 0 || sf.live[i]) continue
    c.fillStyle = `rgba(${TINTS[sf.tint[i]]},${sf.a[i]})`; c.fillRect(Math.round(sf.x[i] * w), Math.round(sf.y[i] * horizon), sf.size[i], sf.size[i])
  }
  const starSpr: HTMLCanvasElement[] = []
  for (let t = 0; t < 3; t++) for (let cls = 0; cls < 2; cls++) {
    const S = cls === 0 ? 8 : 28, cv = add(mkCanvas(S * dpr, S * dpr)), g2 = cv.getContext('2d')!
    g2.scale(dpr, dpr)
    const m = S / 2, rg = g2.createRadialGradient(m, m, 0, m, m, m)
    if (cls === 0) { rg.addColorStop(0, `rgba(${TINTS[t]},1)`); rg.addColorStop(0.35, `rgba(${TINTS[t]},0.55)`); rg.addColorStop(1, `rgba(${TINTS[t]},0)`) }
    else { rg.addColorStop(0, `rgba(${TINTS[t]},0.55)`); rg.addColorStop(0.12, `rgba(${TINTS[t]},0.30)`); rg.addColorStop(0.4, `rgba(${TINTS[t]},0.07)`); rg.addColorStop(1, `rgba(${TINTS[t]},0)`) }
    g2.fillStyle = rg; g2.fillRect(0, 0, S, S)
    if (cls === 1) {                                                          // the star itself and the faintest cross of light
      g2.fillStyle = `rgba(255,255,255,0.95)`; g2.beginPath(); g2.arc(m, m, 1.25, 0, TAU); g2.fill()
      const sp = g2.createLinearGradient(0, m, S, m); sp.addColorStop(0, `rgba(${TINTS[t]},0)`); sp.addColorStop(0.5, `rgba(${TINTS[t]},0.30)`); sp.addColorStop(1, `rgba(${TINTS[t]},0)`)
      g2.fillStyle = sp; g2.fillRect(1, m - 0.35, S - 2, 0.7)
      const sp2 = g2.createLinearGradient(m, 0, m, S); sp2.addColorStop(0, `rgba(${TINTS[t]},0)`); sp2.addColorStop(0.5, `rgba(${TINTS[t]},0.22)`); sp2.addColorStop(1, `rgba(${TINTS[t]},0)`)
      g2.fillStyle = sp2; g2.fillRect(m - 0.35, 1, 0.7, S - 2)
    }
    starSpr.push(cv)
  }

  // ground: dark indigo (the glowing things must stand out against it), a violet haze at the horizon deepening to near black in front
  const sFarG = 1 / (1 + g.K)
  const ground = c.createLinearGradient(0, horizon, 0, h)
  ground.addColorStop(0, '#1d1260'); ground.addColorStop(0.05, '#150c48'); ground.addColorStop(0.16, '#100937'); ground.addColorStop(0.36, '#0e0732'); ground.addColorStop(0.66, '#080422'); ground.addColorStop(1, '#04020f')
  c.fillStyle = ground; c.fillRect(0, horizon, w, h - horizon)
  // soft patches of light and shadow lying on the ground, sized by perspective
  for (let i = 0; i < 240; i++) {
    const R = (j: number) => hash(i * 17 + j * 3.3 + 2900)
    const fy = Math.pow(R(1), 1.6) * (h - horizon - 4)
    const y = horizon + 3 + fy, f = Math.min(1.6, (y - horizon) / (hitY - horizon)), sc = sFarG + f * (1 - sFarG)
    const pw = (60 + 260 * R(2)) * sc * (bottomHalf / 250), ph = pw * (0.07 + 0.08 * R(3))
    const x = R(4) * (w + pw) - pw / 2, light = R(5) < 0.55
    const rg2 = c.createRadialGradient(0, 0, 0, 0, 0, 1)
    if (light) { const col = R(7) < 0.5 ? '120,80,230' : R(7) < 0.8 ? '40,170,200' : '200,70,170'; rg2.addColorStop(0, `rgba(${col},${0.08 + 0.12 * R(6)})`); rg2.addColorStop(1, `rgba(${col},0)`) }
    else { rg2.addColorStop(0, `rgba(2,0,12,${0.20 + 0.22 * R(6)})`); rg2.addColorStop(1, 'rgba(2,0,12,0)') }
    c.save(); c.translate(x, y); c.scale(pw, ph); c.fillStyle = rg2; c.beginPath(); c.arc(0, 0, 1, 0, TAU); c.fill(); c.restore()
  }
  // luminous moss: tiny glowing specks, more of them close up, with a soft halo on the bigger ones
  for (let i = 0; i < 260; i++) {
    const R = (j: number) => hash(i * 11 + j * 5.1 + 3700)
    const y = horizon + 6 + Math.pow(R(1), 1.25) * (h - horizon - 8), k = (y - horizon) / (h - horizon), sz = 0.6 + 1.5 * k
    const col = R(4) < 0.45 ? '70,225,255' : R(4) < 0.78 ? '170,120,255' : '255,100,210', x = R(2) * w
    c.fillStyle = `rgba(${col},${0.14 + 0.36 * R(3)})`; c.fillRect(x, y, sz, sz)
    if (sz > 1.6 && R(5) < 0.4) { c.fillStyle = `rgba(${col},0.06)`; c.beginPath(); c.arc(x + sz / 2, y + sz / 2, sz * 3, 0, TAU); c.fill() }
  }
  // the horizon melts into the sky
  const hz2 = c.createLinearGradient(0, horizon - 2, 0, horizon + h * 0.12); hz2.addColorStop(0, 'rgba(120,80,230,.22)'); hz2.addColorStop(1, 'rgba(120,80,230,0)')
  c.fillStyle = hz2; c.fillRect(0, horizon - 2, w, h * 0.12 + 2)
  // faint glowing verges along both road edges, in the road's own perspective (the road is drawn later and covers x < edge): violet left, cyan right
  for (const side of [-1, 1]) {
    c.beginPath()
    const steps = 26
    for (let i = 0; i <= steps; i++) { const z = 1 - (1.07 * i) / steps; const s = 1 / (1 + g.K * z); c.lineTo(cx + side * bottomHalf * s * 1.17, proj(z)) }
    for (let i = steps; i >= 0; i--) { const z = 1 - (1.07 * i) / steps; const s = 1 / (1 + g.K * z); c.lineTo(cx + side * bottomHalf * s * 0.98, proj(z)) }
    c.closePath()
    const col = side < 0 ? '150,100,255' : '60,225,235'
    const bank = c.createLinearGradient(0, horizon, 0, h); bank.addColorStop(0, `rgba(${col},.20)`); bank.addColorStop(1, `rgba(${col},.15)`)
    c.fillStyle = bank; c.fill()
    c.strokeStyle = `rgba(${col},.22)`; c.lineWidth = 1; c.beginPath()
    for (let i = 0; i <= steps; i++) { const z = 1 - (1.07 * i) / steps; const s = 1 / (1 + g.K * z); (i ? c.lineTo : c.moveTo).call(c, cx + side * bottomHalf * s * 1.17, proj(z)) }
    c.stroke()
  }

  // skyline: far spires and nearer hills with giant umbrella trees. Each is wider than the stage so it can drift a pixel.
  const farH = Math.round(horizon * 0.40) + 3, nearH = Math.round(horizon * 0.16) + 3
  const far = add(mkCanvas((w + 2 * PAD) * dpr, farH * dpr)), near = add(mkCanvas((w + 2 * PAD) * dpr, nearH * dpr))
  drawSkyline(far, dpr, 0); drawSkyline(near, dpr, 1)

  // flora sprites, sized for this stage
  const sz = [Math.max(180, Math.min(560, Math.round(0.9 * bottomHalf * dpr))), Math.max(120, Math.min(360, Math.round(0.5 * bottomHalf * dpr))), Math.max(80, Math.min(220, Math.round(0.24 * bottomHalf * dpr)))]
  const spr: HTMLCanvasElement[][] = [[], [], []]
  const draw = [drawPlant, drawShroom, drawGround], pals = [PLANT_PALS, SHROOM_PALS, GROUND_PALS]
  for (let k = 0; k < FLORA_KINDS; k++) for (let v = 0; v < FLORA_CFG[k].aspect.length; v++) {
    spr[k].push(add(draw[k](v >> 1, PALS[pals[k][v >> 1][v & 1]], sz[k], FLORA_CFG[k].aspect[v]).body))
  }
  const flora: FloraSlot[][][] = [0, 1].map(sd => [FLORA_PLANT, FLORA_SHROOM, FLORA_GROUND].map(k => makeFlora(k, sd as 0 | 1)))

  // small soft sprites that are blitted with changing opacity: spores (3 hues) and the fog bank
  const spore = ['190,140,255', '90,235,255', '255,120,215'].map(col => {
    const s = add(mkCanvas(16, 16)), cc = s.getContext('2d')!
    const rg = cc.createRadialGradient(8, 8, 0, 8, 8, 8); rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.22, `rgba(${col},.85)`); rg.addColorStop(0.55, `rgba(${col},.22)`); rg.addColorStop(1, `rgba(${col},0)`)
    cc.fillStyle = rg; cc.fillRect(0, 0, 16, 16); return s
  })
  const fog = add(mkCanvas(256, 64)); c = fog.getContext('2d')!
  c.translate(128, 32); c.scale(1, 0.25)
  const fg = c.createRadialGradient(0, 0, 0, 0, 0, 128)
  fg.addColorStop(0, 'rgba(150,110,255,1)'); fg.addColorStop(0.5, 'rgba(90,120,240,.42)'); fg.addColorStop(1, 'rgba(60,170,220,0)')
  c.fillStyle = fg; c.fillRect(-128, -128, 256, 256)
  const glowH = Math.max(8, Math.round(h * 0.14))
  const glowStrip = add(mkCanvas(w, glowH)); c = glowStrip.getContext('2d')!
  const hg = c.createLinearGradient(0, 0, w, 0); hg.addColorStop(0, 'rgba(150,100,255,1)'); hg.addColorStop(0.35, 'rgba(255,100,210,.85)'); hg.addColorStop(0.7, 'rgba(70,200,235,.9)'); hg.addColorStop(1, 'rgba(120,110,255,1)')
  c.fillStyle = hg; c.fillRect(0, 0, w, glowH)
  c.globalCompositeOperation = 'destination-in'
  const vg = c.createLinearGradient(0, 0, 0, glowH); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(0.78, 'rgba(0,0,0,1)'); vg.addColorStop(1, 'rgba(0,0,0,0)')
  c.fillStyle = vg; c.fillRect(0, 0, w, glowH)

  // light pools under the big plants, and a haze over the far ground (depth separation)
  const pool = ['90,235,255', '190,140,255'].map(col => {
    const cv = add(mkCanvas(96, 32)), cc = cv.getContext('2d')!
    cc.translate(48, 16); cc.scale(1, 1 / 3)
    const pg = cc.createRadialGradient(0, 0, 0, 0, 0, 48); pg.addColorStop(0, `rgba(${col},.85)`); pg.addColorStop(0.35, `rgba(${col},.38)`); pg.addColorStop(0.7, `rgba(${col},.09)`); pg.addColorStop(1, `rgba(${col},0)`)
    cc.fillStyle = pg; cc.fillRect(-48, -48, 96, 96); return cv
  })
  const hazeH = Math.max(8, Math.round((h - horizon) * 0.24))
  const haze = add(mkCanvas(w, hazeH)); c = haze.getContext('2d')!
  const hzg = c.createLinearGradient(0, 0, 0, hazeH)
  hzg.addColorStop(0, 'rgba(70,45,170,.50)'); hzg.addColorStop(0.3, 'rgba(55,35,140,.24)'); hzg.addColorStop(0.7, 'rgba(40,25,110,.07)'); hzg.addColorStop(1, 'rgba(40,25,110,0)')
  c.fillStyle = hzg; c.fillRect(0, 0, w, hazeH)

  // sky source: the shader's own canvas, or (no WebGL) a 2D canvas drawn from a pre-rendered planet and drifting blobs
  const AW = Math.ceil(w * dpr / COSMIC_QUALITY[0].div), AH = Math.max(8, Math.ceil(horizon * dpr / COSMIC_QUALITY[0].div))
  if (!shaderTried) { shaderTried = true; shader = CosmicShader.create() }
  const src = add(mkCanvas(AW, AH))
  let fb: CosmicLayers['fb'] = null
  let planet: HTMLCanvasElement | null = null
  const planetCss = 2 * PLANET_EXT * horizon * PLANET.r
  if (shader && shader.ok) {
    shader.resize(AW, AH); cosmicStats.mode = 'webgl'
    // The planet is drawn by its own program, into its own square, at the screen's real pixel density (never reduced by the sky quality scaler).
    // The side is capped, so a very large or very dense screen cannot make it expensive; it is also only re-rendered about once a second.
    planet = add(mkCanvas(Math.max(128, Math.min(768, Math.round(planetCss * dpr))), Math.max(128, Math.min(768, Math.round(planetCss * dpr)))))
    cosmicStats.planetPx = planet.width
  } else { cosmicStats.mode = '2d'; fb = buildFallback(add, horizon) }
  const ly: CosmicLayers = {
    kind: 'cosmic', dpr, base, far, farH, near, nearH, fog, glowStrip, pool, haze, spore, spr, flora, spores: makeSpores(), sf, starSpr, src, planet, planetCss, fb,
    planetT: -1e9, planetGlow: -1, planetCost: 0, planetEvery: 1,
    lastNeb: -1e9, lastGlow: -1, q: 0, cost: 0, since: 0, all,
  }
  if (planet) renderPlanetLayer(ly, 0, nebulaGlow(0.3))                         // the planet is there from the very first frame
  const dq = DEV ? (globalThis as unknown as { __cosmicQ?: number }).__cosmicQ : undefined      // development only: start at a chosen sky quality (used to film on software GL)
  if (typeof dq === 'number' && dq > 0 && dq < COSMIC_QUALITY.length) setQuality(ly, dq, w, horizon)
  return ly
}

/** A flat, pre-rendered planet with its ring (drawn once) and three soft nebula blobs, for browsers without WebGL. */
function buildFallback(add: <T extends HTMLCanvasElement>(c: T) => T, horizon: number): NonNullable<CosmicLayers['fb']> {
  const R = Math.round(horizon * PLANET.r), S = Math.ceil(R * 2.2) * 2
  const planet = add(mkCanvas(S, S)), c = planet.getContext('2d')!
  const m = S / 2
  c.translate(m, m)
  const ring = (back: boolean) => {
    c.save(); c.rotate(-0.30); c.scale(1, 0.22)
    c.lineWidth = R * 0.30; c.strokeStyle = 'rgba(190,150,255,.38)'; c.beginPath(); c.arc(0, 0, R * 1.58, back ? Math.PI : 0, back ? TAU : Math.PI); c.stroke()
    c.lineWidth = R * 0.10; c.strokeStyle = 'rgba(110,230,255,.38)'; c.beginPath(); c.arc(0, 0, R * 1.92, back ? Math.PI : 0, back ? TAU : Math.PI); c.stroke()
    c.restore()
  }
  ring(true)
  const halo = c.createRadialGradient(0, 0, R * 0.98, 0, 0, R * 1.35); halo.addColorStop(0, 'rgba(90,200,255,.38)'); halo.addColorStop(1, 'rgba(90,200,255,0)')
  c.fillStyle = halo; c.beginPath(); c.arc(0, 0, R * 1.35, 0, TAU); c.fill()
  c.save(); c.beginPath(); c.arc(0, 0, R, 0, TAU); c.clip()
  const body = c.createRadialGradient(-R * 0.45, -R * 0.2, R * 0.1, 0, 0, R * 1.1)
  body.addColorStop(0, '#a98cff'); body.addColorStop(0.45, '#5a3cc0'); body.addColorStop(0.8, '#1a0f55'); body.addColorStop(1, '#07031c')
  c.fillStyle = body; c.fillRect(-R, -R, 2 * R, 2 * R)
  for (let i = 0; i < 7; i++) { c.fillStyle = `rgba(${i % 2 ? '60,200,230' : '255,120,210'},${0.07 + 0.05 * hash(i + 60)})`; c.fillRect(-R, -R + (i + 0.3) * R * 0.29, 2 * R, R * 0.12) }
  c.restore()
  c.strokeStyle = 'rgba(110,230,255,.55)'; c.lineWidth = Math.max(1, R * 0.03); c.beginPath(); c.arc(0, 0, R, Math.PI * 0.95, Math.PI * 1.55); c.stroke()
  ring(false)
  const blobs = ['150,90,255', '255,90,210', '60,200,235'].map(col => {
    const b = add(mkCanvas(128, 128)), bc = b.getContext('2d')!
    const rg = bc.createRadialGradient(64, 64, 0, 64, 64, 64); rg.addColorStop(0, `rgba(${col},.55)`); rg.addColorStop(0.5, `rgba(${col},.18)`); rg.addColorStop(1, `rgba(${col},0)`)
    bc.fillStyle = rg; bc.fillRect(0, 0, 128, 128); return b
  })
  return { planet, blobs }
}

/** Release the canvases now instead of waiting for the garbage collector (theme switch, resize, leaving Play). */
export function disposeCosmicLayers(ly: CosmicLayers | null) {
  if (!ly) return
  for (const c of ly.all) { c.width = 0; c.height = 0 }
  ly.all.length = 0; ly.spr.length = 0; ly.spore.length = 0
}

// ---------------------------------------------------------------------------------------------------------------------
// drawing (every frame; no allocation)
// ---------------------------------------------------------------------------------------------------------------------
function setQuality(ly: CosmicLayers, q: number, w: number, horizon: number) {
  ly.q = q; ly.since = 0; ly.cost = 0
  const AW = Math.ceil(w * ly.dpr / COSMIC_QUALITY[q].div), AH = Math.max(8, Math.ceil(horizon * ly.dpr / COSMIC_QUALITY[q].div))
  ly.src.width = AW; ly.src.height = AH
  if (!ly.fb && shader) shader.resize(AW, AH)
  ly.lastNeb = -1e9
  cosmicStats.quality = q
}

/** Renders the planet into its own canvas (a copy of the shader's canvas, taken at once) and tracks what that costs. */
function renderPlanetLayer(ly: CosmicLayers, t: number, glow: number) {
  if (!ly.planet || !shader || !shader.ok) return
  const c0 = performance.now()
  shader.renderPlanet(ly.planet.width, t, glow)
  const pc = ly.planet.getContext('2d')!
  pc.globalCompositeOperation = 'copy'; pc.drawImage(shader.canvas, 0, 0); pc.globalCompositeOperation = 'source-over'
  ly.planetT = t; ly.planetGlow = glow
  const ms = performance.now() - c0
  ly.planetCost += (ms - ly.planetCost) * 0.3
  ly.planetEvery = ly.planetCost > 90 ? 4 : ly.planetCost > 45 ? 2 : 1          // a slow machine turns the planet less often, it never makes it blurrier
  cosmicStats.planetRenders++; cosmicStats.planetMs = ly.planetCost
}

function renderFallback(ly: CosmicLayers, w: number, horizon: number, tN: number, glow: number) {
  const cv = ly.src, g = cv.getContext('2d')!
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'
  g.clearRect(0, 0, cv.width, cv.height)
  g.setTransform(cv.width / w, 0, 0, cv.height / horizon, 0, 0)                // from here on: css pixels of the sky strip
  g.globalCompositeOperation = 'lighter'
  const B = ly.fb!.blobs
  for (let i = 0; i < 9; i++) {
    const R = (j: number) => hash(i * 9 + j * 2.3 + 120)
    const t = i / 8, x = (0.05 + 0.9 * t + 0.03 * Math.sin(tN * 0.05 + i)) * w, y = horizon * (0.72 - 0.42 * t + 0.08 * Math.sin(tN * 0.04 + i * 2))
    const s = horizon * (0.7 + 0.8 * R(1))
    g.globalAlpha = (0.30 + 0.35 * R(2)) * (0.55 + 0.55 * glow)
    g.drawImage(B[i % 3], x - s, y - s * 0.6, s * 2, s * 1.2)
  }
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1
  const p = ly.fb!.planet, pw = p.width, ph = p.height
  g.drawImage(p, w * PLANET.x - pw / 2, horizon * (1 - PLANET.y) - ph / 2, pw, ph)
  // a small crescent moon
  const mr = horizon * MOON.r, mx = w * MOON.x, my = horizon * (1 - MOON.y)
  g.save(); g.beginPath(); g.rect(0, 0, w, horizon); g.arc(mx - mr * 0.5, my - mr * 0.15, mr * 0.95, 0, TAU); g.clip('evenodd')   // everything except the cut-out disc
  g.fillStyle = '#9ec9ff'; g.beginPath(); g.arc(mx, my, mr, 0, TAU); g.fill(); g.restore()
  g.globalCompositeOperation = 'source-over'; g.setTransform(1, 0, 0, 1, 0, 0)
  cosmicStats.fallbackRenders++
}

/** The live stars (no allocation). pass 0: the few background stars that twinkle, behind the nebula. pass 1: midground and bright stars, in front of the
 *  nebula (so the cloud never dims them) and behind the planet. Three speeds of drift and camera sway give depth; music reaches only the stars flagged for it. */
function drawStars(ctx: CanvasRenderingContext2D, ly: CosmicLayers, w: number, horizon: number, s: CosmicFrame, tN: number, pass: number) {
  const sf = ly.sf, spr = ly.starSpr, n = sf.n
  const edge = 0.03 * w, mx = w * 0.83, my = horizon * 0.30, mr = horizon * 0.075
  const cam = s.parStars * 5, k = 0.75 + 0.25 * s.alive, tw = !s.reduced, mus = !s.reduced && s.pulse > 0.01
  ctx.save(); ctx.imageSmoothingEnabled = true
  for (let i = 0; i < n; i++) {
    const L = sf.layer[i]
    if (pass === 0 ? (L !== 0 || !sf.live[i]) : L === 0) continue
    let x = sf.x[i] * w + cam * STAR_CAM[L] + starDrift(L, tN)
    x -= Math.floor(x / w) * w                                                     // wraps round the sky; a star is invisible at the very edge
    const y = sf.y[i] * horizon
    let a = sf.a[i] * k
    const ex = Math.min(x, w - x); if (ex < edge) a *= ex / edge
    const dx = x - mx, dy = y - my, d2 = dx * dx + dy * dy
    if (d2 < 4 * mr * mr) a *= Math.max(0, (Math.sqrt(d2) - 1.15 * mr) / (0.85 * mr))   // fades out near the moon instead of crossing it
    if (tw && sf.depth[i] > 0) a *= starTwinkle(s.clock, sf.ph[i], sf.period[i], sf.win[i], sf.depth[i])
    if (mus && sf.mus[i]) a *= 1 + STAR_MUSIC_GAIN * starMusic(tN, sf.ph[i], s.pulse, s.L)
    if (a < 0.01) continue
    ctx.globalAlpha = a > 1 ? 1 : a
    const sz = sf.size[i]
    if (L === 2) { const q = 28 * sz / 2.5, h = q / 2; ctx.drawImage(spr[sf.tint[i] * 2 + 1], x - h, y - h, q, q) }
    else { const q = sz * 3.2, h = q / 2; ctx.drawImage(spr[sf.tint[i] * 2], x - h, y - h, q, q) }
  }
  ctx.restore()
}

export function drawCosmicBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, g: Geo, ly: CosmicLayers, s: CosmicFrame) {
  const { horizon, cx, hitY, bottomHalf } = g
  const { L, alive, clock, reduced } = s
  const glow = cosmicGlow(L)
  const NL = nebulaLevel(L, s.dens)                                              // the nebula's own level: the music level, nudged by the beat density
  const ng = nebulaGlow(NL)

  ctx.drawImage(ly.base, 0, 0, w, h)
  const tN = reduced ? 20 : s.phNeb
  drawStars(ctx, ly, w, horizon, s, tN, 0)

  // nebula and planet: re-render only when something changed (the nebula advanced a little, or the intensity moved). Paused = no work at all.
  if (Math.abs(tN - ly.lastNeb) >= COSMIC_QUALITY[ly.q].dt || Math.abs(ng - ly.lastGlow) > 0.004 || ly.lastNeb < -1e8) {
    ly.lastNeb = tN; ly.lastGlow = ng
    const c0 = performance.now()
    if (!ly.fb && shader && shader.ok) {
      shader.render(tN, ng, nebulaVariety(NL)); cosmicStats.shaderRenders = shader.renders
      const sc = ly.src.getContext('2d')!
      sc.globalCompositeOperation = 'copy'; sc.drawImage(shader.canvas, 0, 0); sc.globalCompositeOperation = 'source-over'   // one small readback per re-render, not one per frame
    } else if (ly.fb) renderFallback(ly, w, horizon, tN, ng)
    ly.cost += (performance.now() - c0 - ly.cost) * 0.15
    if (++ly.since > 45 && ly.cost > SLOW_MS && ly.q < COSMIC_QUALITY.length - 1 && !(DEV && (globalThis as unknown as { __auroraLockQ?: boolean }).__auroraLockQ)) setQuality(ly, ly.q + 1, w, horizon)
  }
  if (ly.src.width > 1) {
    ctx.save(); ctx.globalAlpha = 0.82 + 0.18 * alive; ctx.imageSmoothingEnabled = true            // the shader's output is premultiplied: plain source-over
    ctx.drawImage(ly.src, 0, 0, w, horizon)
    // the beat: a soft swell of the nebula's own light (a second, additive copy of it): brightest where the cloud already is, no flash anywhere
    if (s.pulse > 0.004 && !reduced) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = PULSE_MAX * s.pulse * alive; ctx.drawImage(ly.src, 0, 0, w, horizon) }
    ctx.restore()
  }
  drawStars(ctx, ly, w, horizon, s, tN, 1)
  // the planet, on its own layer: it hides the stars and the nebula behind it. It turns very slowly, so about one new picture a second is enough.
  if (ly.planet) {
    if (Math.abs(tN - ly.planetT) >= 0.5 * ly.planetEvery || Math.abs(ng - ly.planetGlow) > 0.08) renderPlanetLayer(ly, tN, ng)
    ctx.save(); ctx.globalAlpha = 0.90 + 0.10 * alive; ctx.imageSmoothingEnabled = true
    ctx.drawImage(ly.planet, w * PLANET.x - ly.planetCss / 2, horizon * (1 - PLANET.y) - ly.planetCss / 2, ly.planetCss, ly.planetCss)
    ctx.restore()
  }
  // the sky's light on the horizon
  ctx.save(); ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = (0.10 + 0.20 * glow) * alive; ctx.drawImage(ly.glowStrip, 0, horizon - ly.glowStrip.height * 0.8, w, ly.glowStrip.height)
  ctx.restore()

  // far spires, fog, nearer hills with giant umbrella trees, fog; the skyline's own lights glow a little more with the music
  ctx.drawImage(ly.far, -PAD + s.parStars, horizon - ly.farH + 3, ly.far.width / ly.dpr, ly.far.height / ly.dpr)
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = (0.06 + 0.26 * L) * alive
  ctx.drawImage(ly.far, -PAD + s.parStars, horizon - ly.farH + 3, ly.far.width / ly.dpr, ly.far.height / ly.dpr); ctx.restore()
  drawFog(ctx, ly, w, h, horizon, clock, L, alive, 0)
  ctx.drawImage(ly.near, -PAD + s.parSkyline, horizon - ly.nearH + 3, ly.near.width / ly.dpr, ly.near.height / ly.dpr)
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = (0.06 + 0.30 * L) * alive
  ctx.drawImage(ly.near, -PAD + s.parSkyline, horizon - ly.nearH + 3, ly.near.width / ly.dpr, ly.near.height / ly.dpr); ctx.restore()
  drawFog(ctx, ly, w, h, horizon, clock, L, alive, 2)

  // far spores sit behind the vegetation, near ones in front of it; both behind the road
  const nSp = drawSpores(ctx, ly, w, h, g, s, true)

  // everything that grows beside the road, depth-sorted far to near on each side: plants, mushroom clusters, ground clusters.
  // All of it uses the same phase (phFlora), the same perspective and the same recycling, so it moves as one landscape.
  let nPlants = 0, nShrooms = 0, nGround = 0
  const sway = reduced ? 0 : swayAmp(L), lightA = 0.05 + 0.50 * L
  for (let side = 0; side < 2; side++) {
    const lists = LST[side]
    for (let k = 0; k < FLORA_KINDS; k++) {
      const l = (lists[k] = ly.flora[side][k])
      MI[k] = farToNearStart(l, s.phFlora); MC[k] = 0
      MZ[k] = l.length ? treeZ(l[MI[k]].u, s.phFlora) : -9
    }
    for (;;) {
      let k = -1, zb = -5
      for (let j = 0; j < FLORA_KINDS; j++) if (MC[j] < lists[j].length && MZ[j] > zb) { zb = MZ[j]; k = j }
      if (k < 0) break
      const l = lists[k], slot = l[MI[k]] as FloraSlot, z = MZ[k]
      const inst = floraInstance(k, slot, Math.floor(s.phFlora + slot.u), FI)
      if (inst.on) {
        const sc = 1 / (1 + g.K * z), f = (sc - g.sFar) / (1 - g.sFar)
        const yb = horizon + (hitY - horizon) * f
        const Hs = inst.height * bottomHalf * sc, Ws = floraWidth(k, inst) * bottomHalf * sc
        const off = inst.X * bottomHalf * sc, x = side ? cx + off : cx - off
        if (!(x + Ws / 2 < 0 || x - Ws / 2 > w || Hs < 2)) {
          const gap = off - Ws / 2 - bottomHalf * sc                          // distance from the object's widest part to the road edge, in px
          if (gap < cosmicStats.minGapPx) cosmicStats.minGapPx = gap
          const spr = ly.spr[k][inst.variant], fa = floraAlpha(z)
          const sh = sway ? inst.sway * sway * 0.045 * Math.sin(clock * 0.7 + slot.seed * 0.37 + z * 3) : 0
          const big = k === FLORA_PLANT && Hs > 36
          if (big) {                                                              // a pool of its own light on the ground, kept off the road
            const pw = poolHalfWidth(Ws, off, bottomHalf * sc), pa = fa * inst.dim * inst.dim * lightA * alive * 0.6
            if (pw > 6 && pa > 0.01) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = pa; ctx.drawImage(ly.pool[inst.variant & 1], x - pw, yb - pw * 0.16, 2 * pw, pw * 0.32); ctx.restore() }
          }
          ctx.save()
          ctx.transform(inst.flip ? -1 : 1, 0, sh, 1, x, yb)                    // shear about the base = sway; mirror = another plant
          ctx.globalAlpha = fa * inst.dim * (0.6 + 0.4 * alive)          // the further tiers are darker: atmosphere
          ctx.drawImage(spr, -Ws / 2, -Hs * FLORA_CFG[k].ground, Ws, Hs)
          const ga = fa * inst.dim * inst.dim * lightA * alive * (reduced ? 1 : 0.85 + 0.15 * Math.sin(clock * 0.6 + slot.seed))
          if (ga > 0.02) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = ga; ctx.drawImage(spr, -Ws / 2, -Hs * FLORA_CFG[k].ground, Ws, Hs) }
          ctx.restore()
          if (big && ga > 0.04) {                                                 // a faint reflection in the glossy ground
            ctx.save(); ctx.transform(inst.flip ? -1 : 1, 0, 0, -0.24, x, yb); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = ga * 0.30
            ctx.drawImage(spr, -Ws / 2, -Hs * FLORA_CFG[k].ground, Ws, Hs); ctx.restore()
          }
          if (k === FLORA_PLANT) nPlants++; else if (k === FLORA_SHROOM) nShrooms++; else nGround++
        }
      }
      MC[k]++; MI[k] = (MI[k] + 1) % l.length
      MZ[k] = MC[k] < l.length ? treeZ(l[MI[k]].u, s.phFlora) : -9
    }
  }
  ctx.globalAlpha = 0.9; ctx.drawImage(ly.haze, 0, horizon, w, ly.haze.height)       // far vegetation melts into the haze
  ctx.globalAlpha = 1
  cosmicStats.plants = nPlants; cosmicStats.shrooms = nShrooms; cosmicStats.ground = nGround

  cosmicStats.spores = nSp + drawSpores(ctx, ly, w, h, g, s, false)
}
const FI = makeFloraInst()
const MI = new Int32Array(FLORA_KINDS), MC = new Int32Array(FLORA_KINDS), MZ = new Float64Array(FLORA_KINDS)
const LST: { u: number }[][][] = [[[], [], []], [[], [], []]]
const SP: SporePos = { z: 0, X: 0, Y: 0, size: 1, alpha: 0 }
const SPORE_FAR = 0.55

/** Spores: floating light that drifts sideways, up and towards the viewer, each at its own depth and speed. Soft and dim, so the notes stay the brightest thing on screen. */
function drawSpores(ctx: CanvasRenderingContext2D, ly: CosmicLayers, w: number, h: number, g: Geo, s: CosmicFrame, far: boolean): number {
  if (s.reduced) return 0                                                         // reduced motion: a few still spores would look like dirt, so none
  const { horizon, cx, hitY, bottomHalf } = g
  const cnt = sporeCount(s.L)
  let n = 0
  ctx.save(); ctx.globalCompositeOperation = 'lighter'
  for (let i = 0; i < SPORE_MAX; i++) {
    const vis = clamp01(cnt - i); if (vis <= 0) break
    const sp = ly.spores[i]
    sporeAt(sp, s.phSpore, s.clock, SP)
    if ((SP.z > SPORE_FAR) !== far) continue
    const sc = 1 / (1 + g.K * SP.z), f = (sc - g.sFar) / (1 - g.sFar)
    const yb = horizon + (hitY - horizon) * f
    const x = cx + SP.X * bottomHalf * sc, y = yb - SP.Y * bottomHalf * sc
    const r = (0.7 + 1.1 * SP.size) * (0.6 + 3.0 * sc)
    if (x < -r || x > w + r || y < -r || y > h + r) { cosmicStats.sporeOut++; continue }
    ctx.globalAlpha = SPORE_ALPHA * SP.alpha * vis * (0.55 + 0.45 * s.alive) * (1 - 0.45 * clamp01(sc - 1))   // the closest ones are the dimmest: the notes must win
    ctx.drawImage(ly.spore[sp.hue], x - r, y - r, r * 2, r * 2)
    n++
  }
  ctx.restore()
  return n
}

function drawFog(ctx: CanvasRenderingContext2D, ly: CosmicLayers, w: number, h: number, horizon: number, clock: number, L: number, alive: number, k0: number) {
  ctx.globalAlpha = (0.15 + 0.06 * L + 0.02 * Math.sin(clock * 0.15)) * alive
  for (let i = 0; i < 2; i++) {
    const k = k0 + i
    const off = frac(k * 0.37 + clock * 0.0035 * (1 + k * 0.5) * (k % 2 ? -1 : 1))
    ctx.drawImage(ly.fog, -0.4 * w + off * 1.4 * w, horizon - h * (0.055 - 0.012 * (k % 2)), w * (0.7 + 0.1 * k), h * 0.11)
  }
  ctx.globalAlpha = 1
}
