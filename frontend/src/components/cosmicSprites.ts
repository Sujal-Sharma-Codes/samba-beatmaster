/**
 * Pre-rendered sprites of the Cosmic Bioluminescence world: alien plants, mushroom clusters and small glowing ground clusters.
 * Everything is drawn once with Canvas 2D when the scene is built (no images, nothing from the network) and only blitted afterwards.
 *
 * Each sprite is one canvas: dark silhouette bodies with luminous veins, edges and caps, and a baked soft halo. Drawing the same canvas
 * again with 'lighter' adds light only where it is already bright, which is how the scene makes the plants glow stronger with the music.
 * All variation comes from hash() of (shape, colourway): there is no Math.random().
 */
import { hash } from '../engine/environment'

export type Pal = { deep: string; mid: string; glow: string; hot: string; rgb: string }
/** Colourways: violet, cyan, turquoise, magenta, electric blue. */
export const PALS: Pal[] = [
  { deep: '#150c3c', mid: '#5a32c8', glow: '#a468ff', hot: '#ecd8ff', rgb: '164,104,255' },
  { deep: '#06203a', mid: '#1796c6', glow: '#32e6ff', hot: '#d2fcff', rgb: '50,230,255' },
  { deep: '#052a30', mid: '#10a28c', glow: '#30f0c6', hot: '#d4fff0', rgb: '48,240,198' },
  { deep: '#34082c', mid: '#b01f80', glow: '#ff52c6', hot: '#ffd2f0', rgb: '255,82,198' },
  { deep: '#0a1440', mid: '#2a52c8', glow: '#5a92ff', hot: '#d6e4ff', rgb: '90,146,255' },
]
/** Two colourways per shape, chosen so that neighbouring shapes differ. */
export const PLANT_PALS: [number, number][] = [[0, 3], [1, 2], [3, 0], [2, 4], [4, 1], [0, 1]]
export const SHROOM_PALS: [number, number][] = [[1, 0], [3, 2], [2, 4], [0, 1], [4, 3]]
export const GROUND_PALS: [number, number][] = [[2, 0], [3, 1], [1, 4], [0, 2]]

export type Sprite = { body: HTMLCanvasElement }
const TAU = Math.PI * 2
const mkCanvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(2, Math.round(w)); c.height = Math.max(2, Math.round(h)); return c }
type P = [number, number]

/** Soft glowing orb: bright core, coloured body, halo. */
function orb(c: CanvasRenderingContext2D, x: number, y: number, r: number, pal: Pal, a = 1, halo = 2.6) {
  const g = c.createRadialGradient(x, y, 0, x, y, r * halo)
  g.addColorStop(0, `rgba(255,255,255,${0.95 * a})`); g.addColorStop(0.18 / halo * 2.6 * 0.5, pal.hot); g.addColorStop(Math.min(0.99, 1 / halo), `rgba(${pal.rgb},${0.85 * a})`)
  g.addColorStop(Math.min(0.999, 1.9 / halo), `rgba(${pal.rgb},${0.20 * a})`); g.addColorStop(1, `rgba(${pal.rgb},0)`)
  c.globalAlpha = 1; c.fillStyle = g; c.beginPath(); c.arc(x, y, r * halo, 0, TAU); c.fill()
}
/** A curved tapered stem along a quadratic curve; returns the centre-line so that things can be attached to it. */
function stem(c: CanvasRenderingContext2D, a: P, b: P, ctrl: P, w0: number, w1: number, fill: CanvasGradient | string, steps = 22): P[] {
  const pts: P[] = [], L: P[] = [], R: P[] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, mt = 1 - t
    pts.push([mt * mt * a[0] + 2 * mt * t * ctrl[0] + t * t * b[0], mt * mt * a[1] + 2 * mt * t * ctrl[1] + t * t * b[1]])
  }
  for (let i = 0; i <= steps; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[Math.min(steps, i + 1)]
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l, w = (w0 + (w1 - w0) * (i / steps)) / 2
    L.push([pts[i][0] + nx * w, pts[i][1] + ny * w]); R.push([pts[i][0] - nx * w, pts[i][1] - ny * w])
  }
  c.fillStyle = fill; c.beginPath(); c.moveTo(L[0][0], L[0][1]); for (const p of L) c.lineTo(p[0], p[1]); for (let i = steps; i >= 0; i--) c.lineTo(R[i][0], R[i][1]); c.closePath(); c.fill()
  return pts
}
const glowLine = (c: CanvasRenderingContext2D, pts: P[], col: string, w: number, blur: number, a = 1) => {
  c.save(); c.globalAlpha = a; c.strokeStyle = col; c.lineWidth = w; c.lineCap = 'round'; c.lineJoin = 'round'; c.shadowColor = col; c.shadowBlur = blur
  c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))); c.stroke(); c.restore()
}
const quad = (a: P, b: P, ctrl: P, steps = 14): P[] => Array.from({ length: steps + 1 }, (_, i) => { const t = i / steps, m = 1 - t; return [m * m * a[0] + 2 * m * t * ctrl[0] + t * t * b[0], m * m * a[1] + 2 * m * t * ctrl[1] + t * t * b[1]] as P })
const vgrad = (c: CanvasRenderingContext2D, y0: number, y1: number, stops: [number, string][]) => { const g = c.createLinearGradient(0, y0, 0, y1); stops.forEach(([o, col]) => g.addColorStop(o, col)); return g }

// ---------------------------------------------------------------------------------------------------------------------------
// plants
// ---------------------------------------------------------------------------------------------------------------------------
/** shape 0..5: umbrella tree, spire fern, bulb flower, coral tree, broadleaf plant, orb vine. Width = H * aspect (see FLORA_CFG). */
export function drawPlant(shape: number, pal: Pal, H: number, aspect: number): Sprite {
  const W = Math.round(H * aspect), canvas = mkCanvas(W, H), c = canvas.getContext('2d')!
  const R = (j: number) => hash(shape * 131 + j * 7.7 + pal.deep.length * 3 + parseInt(pal.glow.slice(1, 3), 16) * 0.37)
  const gy = H * 0.97, cx = W / 2
  const trunkFill = vgrad(c, 0, gy, [[0, pal.mid], [0.45, pal.deep], [1, '#04020e']])
  if (shape === 0) {                                                       // umbrella tree: thick curved trunk, a wide glowing cap, hanging strands
    const bend = (R(1) - 0.5) * W * 0.16, capY = H * 0.30, capX = cx + bend
    stem(c, [cx - W * 0.015, gy], [capX, capY + H * 0.05], [cx - bend * 0.8, H * 0.62], W * 0.11, W * 0.045, trunkFill)
    for (const s of [-1, 1]) stem(c, [cx + s * W * 0.015, gy], [cx + s * W * 0.12, gy], [cx + s * W * 0.04, gy - H * 0.05], W * 0.06, 2, trunkFill, 8)      // buttress roots
    glowLine(c, quad([cx + W * 0.01, gy - H * 0.02], [capX + W * 0.012, capY + H * 0.08], [cx - bend * 0.7, H * 0.62]), pal.glow, W * 0.006, 8, 0.7)
    for (let i = 0; i < 9; i++) orb(c, cx + (R(10 + i) - 0.5) * W * 0.06 * (1 - i / 12) + bend * (i / 12), gy - H * (0.12 + 0.06 * i) - R(30 + i) * H * 0.02, W * 0.007, pal, 0.8, 3)
    const rx = W * 0.42, ry = H * 0.15                                       // the cap
    const cap = c.createRadialGradient(capX, capY + ry * 0.2, 0, capX, capY, rx)
    cap.addColorStop(0, pal.hot); cap.addColorStop(0.18, pal.glow); cap.addColorStop(0.55, `rgba(${pal.rgb},.55)`); cap.addColorStop(0.9, pal.deep); cap.addColorStop(1, `rgba(${pal.rgb},0)`)
    c.save(); c.shadowColor = pal.glow; c.shadowBlur = W * 0.05
    c.fillStyle = cap; c.beginPath(); c.moveTo(capX - rx, capY + ry * 0.35)
    c.bezierCurveTo(capX - rx * 0.9, capY - ry * 1.5, capX + rx * 0.9, capY - ry * 1.5, capX + rx, capY + ry * 0.35)
    c.bezierCurveTo(capX + rx * 0.55, capY + ry * 0.75, capX - rx * 0.55, capY + ry * 0.75, capX - rx, capY + ry * 0.35); c.fill(); c.restore()
    c.globalCompositeOperation = 'lighter'
    for (let i = 0; i < 22; i++) {                                           // radial veins from the stalk to the rim
      const a = Math.PI * (0.06 + 0.88 * i / 21), ex = capX - Math.cos(a) * rx * 0.97, ey = capY + ry * 0.35 - Math.sin(a) * ry * 1.1 * (0.55 + 0.45 * Math.sin(a))
      glowLine(c, quad([capX, capY + ry * 0.30], [ex, ey], [(capX + ex) / 2, Math.min(capY + ry * 0.2, ey) - ry * 0.35], 10), pal.hot, Math.max(0.7, W * 0.0025), 4, 0.28)
    }
    c.globalCompositeOperation = 'source-over'
    for (let i = 0; i < 16; i++) {                                           // hanging strands with bulbs
      const x = capX + (i / 15 - 0.5) * rx * 1.7, len = H * (0.10 + 0.20 * R(50 + i)), y0 = capY + ry * (0.45 - 0.5 * Math.pow(Math.abs(i / 15 - 0.5) * 2, 2)) + ry * 0.15
      glowLine(c, quad([x, y0], [x + (R(70 + i) - 0.5) * W * 0.02, y0 + len], [x + (R(90 + i) - 0.5) * W * 0.03, y0 + len * 0.5]), pal.glow, Math.max(0.8, W * 0.003), 6, 0.55)
      orb(c, x + (R(70 + i) - 0.5) * W * 0.02, y0 + len, W * 0.006, pal, 0.8, 3.4)
    }
  } else if (shape === 1) {                                                // spire fern: a slim curved stalk with arching, feathered fronds
    const bend = (R(2) - 0.5) * W * 0.12, top: P = [cx + bend, H * 0.24]
    const st = stem(c, [cx, gy], top, [cx - bend * 0.6, H * 0.6], W * 0.05, W * 0.016, trunkFill)
    glowLine(c, st, pal.glow, W * 0.004, 7, 0.55)
    const nf = 11
    for (let i = 0; i < nf; i++) {
      const t = 0.34 + 0.62 * (i / (nf - 1)), base = st[Math.min(st.length - 1, Math.round(t * (st.length - 1)))]
      const dir = i % 2 ? 1 : -1, len = W * (0.24 + 0.20 * (1 - t) + 0.05 * R(20 + i)), up = H * (0.06 + 0.07 * R(40 + i))
      const tip: P = [base[0] + dir * len, base[1] - up + len * 0.28], ctl: P = [base[0] + dir * len * 0.55, base[1] - up * 2.2 - H * 0.03]
      const mid = quad(base, tip, ctl, 16)
      c.save(); c.shadowColor = pal.glow; c.shadowBlur = 9
      stem(c, base, tip, ctl, W * 0.026, 1.2, vgrad(c, tip[1], base[1], [[0, pal.mid], [1, pal.deep]]), 16); c.restore()
      glowLine(c, mid, pal.glow, Math.max(0.8, W * 0.0032), 6, 0.9)
      for (let k = 3; k < mid.length - 1; k++) {                           // leaflets along the frond
        const p = mid[k], q = mid[k + 1], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1, s = (1 - k / mid.length) * W * 0.06 + 2
        for (const sg of [-1, 1]) glowLine(c, [p, [p[0] + (dy / l) * sg * s * 0.9 + dx * 0.4, p[1] - (dx / l) * sg * s * 0.9 + dy * 0.4]], pal.glow, Math.max(0.7, W * 0.002), 3, 0.5)
      }
      orb(c, tip[0], tip[1], W * 0.008, pal, 0.8, 3)
    }
    orb(c, top[0], top[1], W * 0.018, pal, 1, 3.2)
  } else if (shape === 2) {                                                // bulb flower: S-curved stem, a big luminous trumpet bloom, two broad leaves
    const sx = (R(3) - 0.5) * W * 0.25, top: P = [cx + sx, H * 0.30]
    for (const s of [-1, 1]) {                                             // basal leaves: two long blades that rise and curl outwards
      const tx = cx + s * W * (0.30 + 0.06 * R(60 + s)), ty = gy - H * (0.40 + 0.10 * R(62 + s))
      c.save(); c.shadowColor = pal.glow; c.shadowBlur = 8
      const lg = c.createLinearGradient(cx, gy, tx, ty); lg.addColorStop(0, pal.deep); lg.addColorStop(0.6, pal.mid); lg.addColorStop(1, `rgba(${pal.rgb},.9)`)
      c.fillStyle = lg; c.beginPath(); c.moveTo(cx, gy)
      c.quadraticCurveTo(cx + s * W * 0.34, gy - H * 0.06, tx, ty)
      c.quadraticCurveTo(cx + s * W * 0.08, gy - H * 0.26, cx, gy); c.fill(); c.restore()
      glowLine(c, quad([cx, gy], [tx, ty], [cx + s * W * 0.17, gy - H * 0.14]), pal.glow, Math.max(0.8, W * 0.004), 6, 0.8)
    }
    const st = stem(c, [cx, gy], top, [cx + sx * 1.6, H * 0.65], W * 0.045, W * 0.02, trunkFill)
    glowLine(c, st, pal.glow, W * 0.0035, 6, 0.5)
    const fr = W * 0.46                                                    // the bloom: petals around a glowing throat
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI * (0.06 + 0.88 * i / 6), pr = fr * (0.8 + 0.25 * Math.sin(i * 1.7 + R(5))), px = top[0] + Math.cos(a) * pr, py = top[1] + Math.sin(a) * pr * 0.78
      c.save(); c.shadowColor = pal.glow; c.shadowBlur = 12
      const pg = c.createLinearGradient(top[0], top[1], px, py); pg.addColorStop(0, pal.hot); pg.addColorStop(0.35, pal.glow); pg.addColorStop(1, `rgba(${pal.rgb},.15)`)
      c.fillStyle = pg; c.beginPath(); c.moveTo(top[0], top[1])
      c.quadraticCurveTo(top[0] + Math.cos(a - 0.5) * pr * 0.62, top[1] + Math.sin(a - 0.5) * pr * 0.55, px, py)
      c.quadraticCurveTo(top[0] + Math.cos(a + 0.5) * pr * 0.62, top[1] + Math.sin(a + 0.5) * pr * 0.55, top[0], top[1]); c.fill(); c.restore()
      glowLine(c, [[top[0], top[1]], [px, py]], pal.hot, Math.max(0.7, W * 0.002), 3, 0.5)
    }
    orb(c, top[0], top[1] - fr * 0.06, W * 0.04, pal, 1, 3.4)
    for (let i = 0; i < 6; i++) orb(c, top[0] + (R(80 + i) - 0.5) * fr * 1.1, top[1] - fr * (0.1 + 0.5 * R(90 + i)), W * 0.007, pal, 0.8, 3)
  } else if (shape === 3) {                                                // coral tree: forking branches ending in glowing buds
    const branch = (x: number, y: number, ang: number, len: number, wd: number, d: number) => {
      const x1 = x + Math.sin(ang) * len, y1 = y - Math.cos(ang) * len, ctl: P = [x + Math.sin(ang + 0.25 * (R(d * 9 + Math.round(x)) - 0.5)) * len * 0.5, y - Math.cos(ang) * len * 0.55]
      stem(c, [x, y], [x1, y1], ctl, wd, Math.max(1.2, wd * 0.62), d >= 3 ? trunkFill : pal.deep, 8)
      glowLine(c, quad([x, y], [x1, y1], ctl, 8), pal.glow, Math.max(0.7, wd * 0.10), 5, d >= 3 ? 0.45 : 0.75)
      if (d === 0) { orb(c, x1, y1, W * 0.012 + R(Math.round(x1)) * W * 0.008, pal, 0.9, 3); return }
      const n = d >= 3 ? 2 : 3
      for (let k = 0; k < n; k++) branch(x1, y1, ang + (k - (n - 1) / 2) * (0.62 - 0.05 * d) + (R(d * 17 + k + Math.round(y)) - 0.5) * 0.25, len * (0.70 + 0.1 * R(d * 5 + k)), wd * 0.66, d - 1)
    }
    branch(cx, gy, (R(4) - 0.5) * 0.25, H * 0.27, W * 0.085, 4)
  } else if (shape === 4) {                                                // broadleaf plant: wide, pointed, veined leaves fanning from the root
    const nl = 8
    for (let i = 0; i < nl; i++) {
      const a = -Math.PI * (0.10 + 0.80 * i / (nl - 1)) + (R(10 + i) - 0.5) * 0.18, len = H * (0.62 + 0.30 * R(30 + i)) * (1 - 0.28 * Math.abs(i / (nl - 1) - 0.5) * 2)
      const tx = cx + Math.cos(a) * len * 0.95, ty = gy + Math.sin(a) * len, wd = len * (0.20 + 0.06 * R(50 + i))
      const mx = (cx + tx) / 2 + Math.sin(a) * wd * 0.2, my = (gy + ty) / 2 - len * 0.12
      c.save(); c.shadowColor = pal.glow; c.shadowBlur = 10
      const lg = c.createLinearGradient(cx, gy, tx, ty); lg.addColorStop(0, pal.deep); lg.addColorStop(0.5, `rgba(${pal.rgb},.34)`); lg.addColorStop(1, `rgba(${pal.rgb},.62)`)
      const leaf = () => { c.beginPath(); c.moveTo(cx, gy); c.quadraticCurveTo(mx - Math.sin(a) * wd * 1.2, my + Math.cos(a) * wd * 1.2, tx, ty); c.quadraticCurveTo(mx + Math.sin(a) * wd * 1.2, my - Math.cos(a) * wd * 1.2, cx, gy) }
      c.fillStyle = pal.deep; leaf(); c.fill(); c.fillStyle = lg; leaf(); c.fill()
      c.strokeStyle = pal.glow; c.globalAlpha = 0.85; c.lineWidth = Math.max(1, W * 0.004); leaf(); c.stroke(); c.globalAlpha = 1; c.restore()
      const rib = quad([cx, gy], [tx, ty], [mx, my], 14)
      glowLine(c, rib, pal.glow, Math.max(0.9, W * 0.003), 6, 0.85)
      for (let k = 2; k < 13; k += 2) {
        const p = rib[k], s = wd * (1 - k / 14) * 0.9
        for (const sg of [-1, 1]) glowLine(c, [p, [p[0] + Math.sin(a) * sg * s + Math.cos(a) * s * 0.5, p[1] - Math.cos(a) * sg * s + Math.sin(a) * s * 0.5]], pal.glow, Math.max(0.6, W * 0.0018), 3, 0.4)
      }
    }
  } else {                                                                 // orb vine: a tall slim curved stem carrying luminous orbs, with a curling tip
    const sx = (R(6) - 0.5) * W * 0.4, top: P = [cx + sx * 0.5, H * 0.14]
    const st = stem(c, [cx, gy], top, [cx - sx * 0.7, H * 0.55], W * 0.09, W * 0.03, trunkFill, 30)
    glowLine(c, st, pal.glow, W * 0.007, 7, 0.5)
    for (let i = 1; i < 9; i++) {
      const t = i / 9.5, p = st[Math.round(t * (st.length - 1))], s = i % 2 ? 1 : -1, r = W * (0.034 + 0.06 * t) * (0.8 + 0.4 * R(20 + i))
      const ox = Math.max(W * 0.16, Math.min(W * 0.84, p[0] + s * r * 1.9)), oy = p[1] - r * 0.4
      glowLine(c, quad(p, [ox, oy], [p[0] + s * r, p[1] - r * 0.9], 8), pal.mid, W * 0.012, 3, 0.9)
      orb(c, ox, oy, r, pal, 1, 2.1)
    }
    orb(c, Math.max(W * 0.2, Math.min(W * 0.8, top[0])), top[1], W * 0.09, pal, 1, 2.2)
  }
  return { body: canvas }
}

// ---------------------------------------------------------------------------------------------------------------------------
// mushrooms
// ---------------------------------------------------------------------------------------------------------------------------
type Cap = { x: number; y: number; r: number; hgt: number }
/** One glowing cap: a dome with a translucent rim and fine gills underneath. Returns nothing; `trumpet` flares the cap upwards, `bell` hangs a skirt. */
function cap(c: CanvasRenderingContext2D, pal: Pal, cp: Cap, style: 'dome' | 'flat' | 'trumpet' | 'bell') {
  const { x, y, r, hgt } = cp
  c.save(); c.shadowColor = `rgba(${pal.rgb},.55)`; c.shadowBlur = r * 0.35
  const g = c.createRadialGradient(x, y - hgt * 0.1, 0, x, y, r * 1.05)
  g.addColorStop(0, pal.hot); g.addColorStop(0.25, pal.glow); g.addColorStop(0.7, `rgba(${pal.rgb},.55)`); g.addColorStop(0.94, pal.mid); g.addColorStop(1, `rgba(${pal.rgb},.10)`)
  c.fillStyle = g; c.beginPath()
  if (style === 'trumpet') {
    c.moveTo(x - r * 0.18, y + hgt * 0.5); c.bezierCurveTo(x - r * 0.25, y, x - r * 0.95, y - hgt * 0.3, x - r, y - hgt * 0.9)
    c.quadraticCurveTo(x, y - hgt * 0.45, x + r, y - hgt * 0.9); c.bezierCurveTo(x + r * 0.95, y - hgt * 0.3, x + r * 0.25, y, x + r * 0.18, y + hgt * 0.5); c.closePath()
  } else if (style === 'flat') {
    c.moveTo(x - r, y + hgt * 0.05); c.bezierCurveTo(x - r * 0.8, y - hgt * 1.0, x + r * 0.8, y - hgt * 1.0, x + r, y + hgt * 0.05)
    c.quadraticCurveTo(x, y + hgt * 0.30, x - r, y + hgt * 0.05)
  } else if (style === 'bell') {
    c.moveTo(x - r, y + hgt * 0.55); c.bezierCurveTo(x - r * 1.05, y - hgt * 0.2, x - r * 0.6, y - hgt * 1.05, x, y - hgt * 1.05)
    c.bezierCurveTo(x + r * 0.6, y - hgt * 1.05, x + r * 1.05, y - hgt * 0.2, x + r, y + hgt * 0.55)
    for (let i = 4; i >= 0; i--) c.quadraticCurveTo(x - r + (2 * r * (i + 0.5)) / 5, y + hgt * (0.8 + 0.12 * (i % 2)), x - r + (2 * r * i) / 5, y + hgt * 0.55)
  } else {
    c.moveTo(x - r, y + hgt * 0.18); c.bezierCurveTo(x - r * 1.0, y - hgt * 1.25, x + r * 1.0, y - hgt * 1.25, x + r, y + hgt * 0.18)
    c.quadraticCurveTo(x, y + hgt * 0.45, x - r, y + hgt * 0.18)
  }
  c.fill(); c.restore()
  c.globalCompositeOperation = 'lighter'
  const n = Math.max(3, Math.round(r / 5))
  for (let i = 0; i < n; i++) {                                            // gills / ribs
    const u = (i + 0.5) / n * 2 - 1
    glowLine(c, [[x + u * r * 0.10, y + hgt * 0.12], [x + u * r * 0.92, y - hgt * (0.25 - 0.55 * u * u) + hgt * 0.14]], pal.hot, Math.max(0.6, r * 0.018), 2, 0.30)
  }
  c.globalCompositeOperation = 'source-over'
  if (style === 'dome' || style === 'bell') for (let i = 0; i < 4; i++) orb(c, x + (hash(Math.round(x) + i * 7) - 0.5) * r * 1.0, y - hgt * (0.35 + 0.35 * hash(Math.round(y) + i * 3)), r * 0.05, pal, 0.7, 3)
}
/** shape 0..4: classic cluster, tall parasol, low button cluster, trumpet, bell. */
export function drawShroom(shape: number, pal: Pal, H: number, aspect: number): Sprite {
  const W = Math.round(H * aspect), canvas = mkCanvas(W, H), c = canvas.getContext('2d')!
  const R = (j: number) => hash(shape * 211 + j * 5.3 + parseInt(pal.glow.slice(1, 3), 16) * 0.41)
  const gy = H * 0.95
  const stemFill = (x0: number, w: number) => { const g = c.createLinearGradient(x0 - w, 0, x0 + w, 0); g.addColorStop(0, pal.deep); g.addColorStop(0.55, `rgba(${pal.rgb},.50)`); g.addColorStop(1, pal.deep); return g }
  const shroom = (x: number, apex: number, r: number, style: 'dome' | 'flat' | 'trumpet' | 'bell', lean = 0, stemW = 0.34) => {
    const hg = r * (style === 'flat' ? 0.55 : style === 'trumpet' ? 1.1 : 0.8), top = apex + hg * (style === 'trumpet' ? 0.95 : style === 'flat' ? 0.78 : 1.0)    // `apex` is the highest point of the cap
    const sw = r * stemW
    stem(c, [x, gy], [x + lean, top + r * 0.35], [x + lean * 0.2, (gy + top) / 2 + r * 0.2], sw * 1.5, sw, stemFill(x, sw), 14)
    glowLine(c, quad([x - sw * 0.1, gy - 2], [x + lean - sw * 0.1, top + r * 0.4], [x + lean * 0.2, (gy + top) / 2]), pal.hot, Math.max(0.6, sw * 0.14), 3, 0.25)
    cap(c, pal, { x: x + lean, y: top, r, hgt: hg }, style)
  }
  // a pool of light on the ground under every cluster
  const pool = c.createRadialGradient(W / 2, gy, 0, W / 2, gy, W * 0.5); pool.addColorStop(0, `rgba(${pal.rgb},.32)`); pool.addColorStop(1, `rgba(${pal.rgb},0)`)
  c.save(); c.translate(0, gy); c.scale(1, 0.14); c.translate(0, -gy); c.fillStyle = pool; c.fillRect(0, gy - W, W, W * 2); c.restore()
  if (shape === 0) {
    shroom(W * 0.30, H * 0.40, W * 0.20, 'dome', -W * 0.02); shroom(W * 0.62, H * 0.14, W * 0.27, 'dome', W * 0.03); shroom(W * 0.86, H * 0.58, W * 0.12, 'dome', W * 0.01)
    shroom(W * 0.11, H * 0.72, W * 0.075, 'dome', 0)
  } else if (shape === 1) {
    shroom(W * 0.40, H * 0.16, W * 0.38, 'flat', W * 0.05, 0.12); shroom(W * 0.74, H * 0.42, W * 0.24, 'flat', -W * 0.04, 0.14)
  } else if (shape === 2) {
    const xs = [0.08, 0.20, 0.31, 0.43, 0.55, 0.66, 0.77, 0.89]
    xs.forEach((u, i) => { const r = W * (0.045 + 0.05 * R(i)), apex = gy - r * (2.4 + 2.2 * R(20 + i)); shroom(W * u + (R(40 + i) - 0.5) * W * 0.03, apex, r, 'dome', (R(60 + i) - 0.5) * r * 0.5, 0.45) })
  } else if (shape === 3) {
    shroom(W * 0.34, H * 0.30, W * 0.27, 'trumpet', W * 0.03, 0.20); shroom(W * 0.72, H * 0.56, W * 0.15, 'trumpet', -W * 0.03, 0.22)
    orb(c, W * 0.34, H * 0.26, W * 0.07, pal, 1, 3)
  } else {
    shroom(W * 0.28, H * 0.34, W * 0.18, 'bell', -W * 0.02, 0.22); shroom(W * 0.60, H * 0.18, W * 0.22, 'bell', W * 0.03, 0.2); shroom(W * 0.86, H * 0.50, W * 0.11, 'bell', 0, 0.24)
    for (let i = 0; i < 9; i++) {                                          // fine filaments dangling from the skirts
      const x = W * (0.12 + 0.78 * R(80 + i)), y = H * (0.45 + 0.2 * R(100 + i))
      glowLine(c, [[x, y], [x + (R(120 + i) - 0.5) * W * 0.04, y + H * 0.14 * (0.5 + R(140 + i))]], pal.glow, Math.max(0.6, W * 0.003), 4, 0.35)
    }
  }
  return { body: canvas }
}

// ---------------------------------------------------------------------------------------------------------------------------
// small ground clusters
// ---------------------------------------------------------------------------------------------------------------------------
/** shape 0..3: crystal tuft, bud stalks, glow grass, pod plant. */
export function drawGround(shape: number, pal: Pal, H: number, aspect: number): Sprite {
  const W = Math.round(H * aspect), canvas = mkCanvas(W, H), c = canvas.getContext('2d')!
  const R = (j: number) => hash(shape * 311 + j * 4.1 + parseInt(pal.glow.slice(1, 3), 16) * 0.43)
  const gy = H * 0.93
  const pool = c.createRadialGradient(W / 2, gy, 0, W / 2, gy, W * 0.5); pool.addColorStop(0, `rgba(${pal.rgb},.30)`); pool.addColorStop(1, `rgba(${pal.rgb},0)`)
  c.save(); c.translate(0, gy); c.scale(1, 0.16); c.translate(0, -gy); c.fillStyle = pool; c.fillRect(0, gy - W, W, W * 2); c.restore()
  if (shape === 0) {                                                       // crystal tuft: faceted spikes, glowing at the core
    for (let i = 0; i < 9; i++) {
      const x = W * (0.12 + 0.76 * (i / 8)) + (R(i) - 0.5) * W * 0.05, hh = H * (0.35 + 0.6 * R(10 + i) * (1 - Math.abs(i / 8 - 0.5) * 0.9)), ww = W * (0.045 + 0.03 * R(20 + i)), lean = (R(30 + i) - 0.5) * W * 0.12
      c.save(); c.shadowColor = pal.glow; c.shadowBlur = 8
      const g = c.createLinearGradient(x, gy, x + lean, gy - hh); g.addColorStop(0, pal.deep); g.addColorStop(0.35, pal.mid); g.addColorStop(1, pal.hot)
      c.fillStyle = g; c.beginPath(); c.moveTo(x - ww, gy); c.lineTo(x - ww * 0.35 + lean, gy - hh * 0.85); c.lineTo(x + lean, gy - hh); c.lineTo(x + ww * 0.45 + lean, gy - hh * 0.82); c.lineTo(x + ww, gy); c.closePath(); c.fill(); c.restore()
      glowLine(c, [[x, gy], [x + lean, gy - hh * 0.98]], pal.hot, Math.max(0.6, ww * 0.12), 3, 0.5)
    }
  } else if (shape === 1) {                                                // bud stalks
    for (let i = 0; i < 6; i++) {
      const x = W * (0.12 + 0.76 * (i / 5)), top: P = [x + (R(i) - 0.5) * W * 0.18, H * (0.14 + 0.5 * R(10 + i))]
      const st = stem(c, [x, gy], top, [x + (R(20 + i) - 0.5) * W * 0.12, (gy + top[1]) / 2], W * 0.02, W * 0.008, pal.mid, 10)
      glowLine(c, st, pal.glow, Math.max(0.6, W * 0.004), 4, 0.5)
      orb(c, top[0], top[1], W * (0.028 + 0.02 * R(30 + i)), pal, 1, 3)
    }
  } else if (shape === 2) {                                                // glow grass: a fan of thin blades with bright tips
    for (let i = 0; i < 22; i++) {
      const x = W * (0.10 + 0.80 * R(i)), tx = x + (R(40 + i) - 0.5) * W * 0.34, ty = H * (0.18 + 0.55 * R(60 + i) * (1 - Math.abs(x / W - 0.5) * 0.8))
      const pts = quad([x, gy], [tx, ty], [x + (tx - x) * 0.2, gy - (gy - ty) * 0.7], 10)
      glowLine(c, pts, i % 3 ? pal.mid : pal.glow, Math.max(0.8, W * 0.008), 4, 0.9)
      if (i % 4 === 0) orb(c, tx, ty, W * 0.012, pal, 0.9, 3)
    }
  } else {                                                                 // pod plant: round glowing pods on short stems with a leaf each
    for (let i = 0; i < 5; i++) {
      const x = W * (0.14 + 0.72 * (i / 4)), r = W * (0.06 + 0.04 * R(i)), top: P = [x + (R(10 + i) - 0.5) * W * 0.1, gy - H * (0.28 + 0.4 * R(20 + i))]
      stem(c, [x, gy], top, [x, (gy + top[1]) / 2], r * 0.35, r * 0.2, pal.deep, 8)
      const side = i % 2 ? 1 : -1
      c.save(); c.shadowColor = pal.glow; c.shadowBlur = 6; c.fillStyle = pal.mid; c.beginPath(); c.moveTo(x, gy - H * 0.06)
      c.quadraticCurveTo(x + side * W * 0.1, gy - H * 0.30, x + side * W * 0.16, gy - H * 0.10); c.quadraticCurveTo(x + side * W * 0.08, gy - H * 0.05, x, gy - H * 0.06); c.fill(); c.restore()
      orb(c, top[0], top[1], r, pal, 1, 2.6)
      glowLine(c, quad([top[0] - r * 0.7, top[1]], [top[0] + r * 0.7, top[1]], [top[0], top[1] - r * 0.9]), pal.hot, Math.max(0.6, r * 0.08), 2, 0.5)
    }
  }
  return { body: canvas }
}
