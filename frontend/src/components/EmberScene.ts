/**
 * Ember Highway backdrop (gameplay environment "ember").
 *
 * Plain Canvas 2D, drawn inside the one animation loop that Highway.tsx already runs: no second loop, no WebGL, no images.
 * Everything here sits BEHIND the road and the notes, so nothing in it can cover an incoming note:
 *   obsidian sky -> warm horizon glow (breathes slowly, swells softly on the beat) -> one slow amber light sweep ->
 *   drifting embers -> horizon line -> dark silhouettes -> floor sheen.
 * The road, its glowing edges, travelling light bands and hit-line glow are drawn by drawHighway with the theme palette.
 */
import { clamp01, frac, hash } from '../engine/environment'

export type EmberLayers = { kind: 'ember'; base: HTMLCanvasElement; fore: HTMLCanvasElement }
export type EmberFrame = {
  L: number            // smoothed song intensity 0..1
  alive: number        // 1 normally, lower in a silent stretch
  clock: number        // scene clock (stops while paused)
  reduced: boolean     // prefers-reduced-motion
  pulse: number        // soft beat swell 0..1 (already smoothed)
  phFloor: number      // integrated floor-line phase
}

export const SWEEP_PERIOD = 11           // seconds per light sweep across the sky (slow, ease-in-out)
export const BREATH_PERIOD = 9           // seconds per breath of the horizon glow
const EMBERS = 22

// Ember particles: positions are fractions of the stage and are never reallocated per frame.
const PARTS = Array.from({ length: EMBERS }, (_, i) => ({
  x: hash(i + 3), y: hash(i + 61), vy: 0.010 + hash(i + 97) * 0.018, drift: (hash(i + 131) - 0.5) * 0.02,
  s: 0.9 + hash(i + 171) * 1.5, ph: hash(i + 211) * 6.28, hot: hash(i + 251) > 0.55,
}))

/** How many embers are visible at this intensity (8 calm .. 22 intense). */
export const emberCount = (L: number) => Math.round(8 + 14 * clamp01(L))

const mk = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c }

/** Jagged obsidian shards along the horizon: [x01, width01, height01] triples, deterministic. */
function shards(seed: number, n: number, minH: number, maxH: number): [number, number, number][] {
  const out: [number, number, number][] = []
  for (let i = 0; i < n; i++) out.push([(i + hash(i * 3 + seed)) / n, 0.018 + hash(i * 5 + seed + 1) * 0.03, minH + hash(i * 7 + seed + 2) * (maxH - minH)])
  return out
}

export function buildEmberLayers(w: number, h: number, geo: { horizon: number }): EmberLayers {
  const { horizon } = geo
  const base = mk(w, h), fore = mk(w, h)
  let g = base.getContext('2d')!
  const sky = g.createLinearGradient(0, 0, 0, horizon + 4)
  sky.addColorStop(0, '#040302'); sky.addColorStop(0.5, '#0b0604'); sky.addColorStop(0.82, '#241006'); sky.addColorStop(1, '#4a1a06')
  g.fillStyle = sky; g.fillRect(0, 0, w, horizon + 1)
  const floor = g.createLinearGradient(0, horizon, 0, h)
  floor.addColorStop(0, '#1d0c05'); floor.addColorStop(0.16, '#0b0503'); floor.addColorStop(1, '#030201')
  g.fillStyle = floor; g.fillRect(0, horizon, w, h - horizon)
  // faint warm perspective lines on the ground beside the road
  g.strokeStyle = 'rgba(255,110,20,.10)'; g.lineWidth = 1
  for (let k = -14; k <= 14; k++) { g.beginPath(); g.moveTo(w / 2 + k * w * 0.012, horizon); g.lineTo(w / 2 + k * w * 0.16, h); g.stroke() }

  // far range: low, softly lit ridge behind everything
  g.fillStyle = '#120804'
  g.beginPath(); g.moveTo(0, horizon)
  for (let i = 0; i <= 40; i++) { const x = (i / 40) * w; g.lineTo(x, horizon - h * (0.03 + 0.05 * hash(i + 400)) * (0.6 + 0.4 * Math.sin(i * 0.5))) }
  g.lineTo(w, horizon); g.closePath(); g.fill()

  // near silhouettes (own layer, drawn after the haze): obsidian shards flanking the view, with a thin ember rim
  g = fore.getContext('2d')!
  const side = (dir: 1 | -1, seed: number) => {
    const list = shards(seed, 9, 0.07, 0.30)
    for (const [x01, w01, h01] of list) {
      const edge = x01 * 0.34                                   // keep them in the outer third: the middle stays open for the road
      const cx = dir === 1 ? edge * w : w - edge * w
      const bw = w01 * w * 1.1, bh = h01 * h * (1 - 0.5 * x01)
      g.fillStyle = '#050302'
      g.beginPath(); g.moveTo(cx - bw / 2, horizon); g.lineTo(cx - bw * 0.12, horizon - bh); g.lineTo(cx + bw * 0.1, horizon - bh * 0.86); g.lineTo(cx + bw / 2, horizon); g.closePath(); g.fill()
      g.strokeStyle = 'rgba(255,110,20,.30)'; g.lineWidth = 1
      g.beginPath(); g.moveTo(cx - bw * 0.12, horizon - bh); g.lineTo(cx - bw / 2, horizon); g.stroke()
    }
  }
  side(1, 11); side(-1, 71)
  g.fillStyle = '#050302'; g.fillRect(0, horizon - 2, w, 3)      // ground strip
  return { kind: 'ember', base, fore }
}

export function disposeEmberLayers(l: EmberLayers) { l.base.width = 0; l.fore.width = 0 }

/** Counters for tests (dev only, read through sceneStats). */
export const emberStats = { embersShown: 0, sweepX: 0 }

function draw2DBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, geo: { horizon: number; hitY: number }, layers: EmberLayers | null, f: EmberFrame) {
  const { horizon, hitY } = geo
  const { L, alive, clock, reduced, pulse } = f
  if (layers) ctx.drawImage(layers.base, 0, 0, w, h)

  // ---- warm horizon glow: breathes once every 9 s, swells softly with the beat, brighter when the song is intense --------------
  const breath = reduced ? 0 : Math.sin(clock * (Math.PI * 2 / BREATH_PERIOD))
  const gl = (0.16 + 0.17 * L + 0.02 * breath + 0.10 * pulse) * alive
  ctx.save(); ctx.globalCompositeOperation = 'lighter'
  const gw = w * 0.62, gh = h * 0.34
  ctx.translate(w / 2, horizon); ctx.scale(1, gh / gw)
  const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, gw)
  rg.addColorStop(0, `rgba(255,122,24,${gl})`); rg.addColorStop(0.45, `rgba(255,70,0,${gl * 0.42})`); rg.addColorStop(1, 'rgba(255,60,0,0)')
  ctx.fillStyle = rg; ctx.beginPath(); ctx.rect(-gw, -gw, gw * 2, gw); ctx.fill()           // upper half only: the sky
  ctx.restore()

  // ---- one slow amber light sweep across the sky (ease-in-out, 11 s; frozen at the middle with reduced motion) -------------------
  {
    const ph = reduced ? 0.5 : frac(clock / SWEEP_PERIOD)
    const e = ph * ph * (3 - 2 * ph)
    const sx = -0.25 * w + e * 1.5 * w, hw = w * 0.2
    emberStats.sweepX = sx
    const a = (reduced ? 0.03 : 0.06 + 0.03 * L) * alive * Math.sin(Math.PI * Math.min(1, Math.max(0, (sx + 0.25 * w) / (1.5 * w))))
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, horizon); ctx.clip(); ctx.globalCompositeOperation = 'lighter'
    const sg = ctx.createLinearGradient(sx - hw, 0, sx + hw, 0)
    sg.addColorStop(0, 'rgba(255,159,40,0)'); sg.addColorStop(0.5, `rgba(255,159,40,${a})`); sg.addColorStop(1, 'rgba(255,159,40,0)')
    ctx.fillStyle = sg; ctx.fillRect(sx - hw, 0, hw * 2, horizon)
    ctx.restore()
  }

  // ---- embers: tiny glowing sparks rising slowly. Behind the road, so they never touch a note. None with reduced motion. -------
  emberStats.embersShown = reduced ? 0 : emberCount(L)
  if (!reduced) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const n = emberCount(L)
    for (let i = 0; i < n; i++) {
      const p = PARTS[i]
      const u = frac(p.y - p.vy * clock)                         // 1 -> 0: rises from the horizon-level ground toward the top
      const x = (frac(p.x + p.drift * clock) + Math.sin(clock * 0.35 + p.ph) * 0.006) * w
      const y = h * 0.04 + u * (hitY - h * 0.04)
      const a = 0.5 * Math.sin(u * Math.PI) * alive * (0.7 + 0.3 * Math.sin(clock * 1.3 + p.ph))
      ctx.fillStyle = p.hot ? `rgba(255,190,90,${a})` : `rgba(255,110,30,${a})`
      ctx.fillRect(x, y, p.s, p.s)
    }
    ctx.restore()
  }

  // ---- horizon line with a soft glow (fades toward the edges) ----------------------------------------------------------------
  ctx.save(); ctx.globalCompositeOperation = 'lighter'
  const hg = ctx.createLinearGradient(0, horizon - 8, 0, horizon + 12)
  hg.addColorStop(0, 'rgba(255,90,0,0)'); hg.addColorStop(0.45, `rgba(255,130,40,${(0.10 + 0.34 * L + 0.10 * pulse) * alive})`); hg.addColorStop(1, 'rgba(255,90,0,0)')
  ctx.fillStyle = hg; ctx.fillRect(0, horizon - 8, w, 20)
  const hl = ctx.createLinearGradient(0, 0, w, 0)
  hl.addColorStop(0, 'rgba(255,140,40,0)'); hl.addColorStop(0.18, 'rgba(255,150,50,1)'); hl.addColorStop(0.82, 'rgba(255,150,50,1)'); hl.addColorStop(1, 'rgba(255,140,40,0)')
  ctx.globalAlpha = (0.30 + 0.45 * L) * alive; ctx.fillStyle = hl; ctx.fillRect(0, horizon - 1, w, 2)
  ctx.restore()

  // ---- dark silhouettes in front of the glow ---------------------------------------------------------------------------------
  if (layers) ctx.drawImage(layers.fore, 0, 0, w, h)

}

/** Floor sheen: warm lines scrolling toward the viewer, slow when calm. Drawn in 2D over both the 2D and the three.js backdrop. */
function drawFloorSheen(ctx: CanvasRenderingContext2D, w: number, h: number, horizon: number, f: EmberFrame) {
  const { L, alive, reduced } = f
  ctx.save(); ctx.beginPath(); ctx.rect(0, horizon, w, h - horizon); ctx.clip()
  const fp = reduced ? 0 : frac(f.phFloor)
  for (let k = 0; k < 14; k++) {
    const y = horizon + (h - horizon) * ((k + fp) / 14) ** 2.2
    ctx.strokeStyle = `rgba(255,110,20,${0.05 + 0.16 * L * alive})`; ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke()
  }
  ctx.restore()
}

export function drawEmberBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, geo: { horizon: number; hitY: number }, layers: EmberLayers | null, f: EmberFrame) {
  draw2DBackdrop(ctx, w, h, geo, layers, f)
  drawFloorSheen(ctx, w, h, geo.horizon, f)
}

/** Floor sheen for the 2D backdrop (kept for the fallback path). */
export { drawFloorSheen }
