/**
 * Terrain formations: real height-field meshes (not flat silhouettes). Each formation is a grid whose height comes from domain-warped, ridged noise inside an
 * envelope, so peaks, ridges, saddles and shoulders all differ from one formation to the next. Normals are computed from the geometry, so a shader can put snow
 * on the surfaces that really face up and expose rock on the steep ones. Deterministic (seeded), so a theme looks the same every time.
 */
import type * as THREE_NS from 'three'

const hash2 = (x: number, y: number, s: number) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v) }
function vnoise(x: number, y: number, s: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf)
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}
const fbm = (x: number, y: number, s: number, o = 4) => { let a = 0.5, f = 1, t = 0; for (let i = 0; i < o; i++) { t += a * vnoise(x * f, y * f, s + i * 13); f *= 2.03; a *= 0.5 } return t }
const ridged = (x: number, y: number, s: number, o = 5) => { let a = 0.5, f = 1, t = 0, w = 1; for (let i = 0; i < o; i++) { const n = 1 - Math.abs(vnoise(x * f, y * f, s + i * 17) * 2 - 1); const r = n * n * w; t += a * r; w = Math.min(1, r * 1.6); f *= 2.1; a *= 0.5 } return t }

export type Style = 'alpine' | 'massif' | 'horn' | 'ridge'
export type Formation = {
  cx: number; cz: number; w: number; d: number; h: number; seed: number; style: Style
  rot?: number            // rotation about the vertical axis (radians)
  nx?: number; nz?: number
  /** horn: where the summit stands inside the footprint (-1..1) */
  ox?: number; oz?: number
  /** ridge: how deep the pass in the middle of the crest is (0 none .. 1 to the floor) */
  pass?: number
}

/** Height (0..1 of `h`) at footprint coordinates u, v in -1..1. */
function heightAt(f: Formation, u: number, v: number): number {
  const s = f.seed
  // domain warp: bends ridges so no two formations share an outline
  const wx = u + 0.22 * (fbm(u * 1.7 + 3, v * 1.7, s, 3) - 0.5), wz = v + 0.22 * (fbm(u * 1.7, v * 1.7 + 9, s + 5, 3) - 0.5)
  const r2 = (wx * wx + wz * wz)
  let env: number, hgt: number
  const rd = ridged(wx * 2.2 + 1.3, wz * 2.2 + 4.1, s, 5), sm = fbm(wx * 3.1, wz * 3.1, s + 2, 4)
  switch (f.style) {
    case 'alpine': {                                     // sharp aretes radiating from several summits
      env = Math.pow(Math.max(0, 1 - r2), 1.15)
      hgt = env * (0.25 + 0.95 * rd) + 0.06 * sm * env
      break
    }
    case 'massif': {                                     // broad shoulders, rounded domes, a few high points
      env = Math.pow(Math.max(0, 1 - r2 * 0.95), 0.8)
      hgt = env * (0.55 + 0.35 * sm + 0.35 * rd * rd)
      break
    }
    case 'horn': {                                       // one steep summit with a stepped base
      const dx = wx - (f.ox ?? 0.15), dz = wz - (f.oz ?? -0.1)
      env = Math.pow(Math.max(0, 1 - r2), 1.4)
      hgt = env * (0.20 + 0.35 * rd) + 0.85 * Math.exp(-(dx * dx + dz * dz) * 11) * (0.55 + 0.6 * rd)
      break
    }
    default: {                                           // a long crest with saddles
      const across = Math.max(0, 1 - Math.pow(Math.abs(wz), 1.5)), along = Math.max(0, 1 - Math.pow(Math.abs(wx), 3.2))
      env = across * along
      const crest = 0.55 + 0.55 * fbm(wx * 3.2, 0.5, s + 4, 4)
      const dip = 1 - (f.pass ?? 0) * Math.exp(-wx * wx * 14)
      hgt = env * (crest * (0.4 + 0.8 * rd)) * dip
    }
  }
  // fine ridged detail that fades in with height (rock ribs, gullies)
  hgt += 0.05 * ridged(wx * 9, wz * 9, s + 7, 3) * Math.min(1, hgt * 3)
  return Math.min(1.2, Math.max(0, hgt)) * Math.min(1, env * 6)      // always reaches 0 at the footprint's edge
}

export function buildFormation(T: typeof THREE_NS, f: Formation): THREE_NS.BufferGeometry {
  const nx = f.nx ?? 72, nz = f.nz ?? 56, rot = f.rot ?? 0, cs = Math.cos(rot), sn = Math.sin(rot)
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3), aH = new Float32Array((nx + 1) * (nz + 1)), aR = new Float32Array((nx + 1) * (nz + 1))
  let k = 0, q = 0
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const u = (i / nx) * 2 - 1, v = (j / nz) * 2 - 1
    const hh = heightAt(f, u, v)
    const lx = u * f.w / 2, lz = v * f.d / 2
    pos[k++] = f.cx + lx * cs - lz * sn; pos[k++] = hh * f.h; pos[k++] = f.cz + lx * sn + lz * cs
    aH[q] = Math.min(1, hh); aR[q] = hash2(i, j, f.seed); q++
  }
  const idx: number[] = []
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1
    idx.push(a, c, b, b, c, d)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('aH', new T.BufferAttribute(aH, 1)); g.setAttribute('aR', new T.BufferAttribute(aR, 1))
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere()
  return g
}
