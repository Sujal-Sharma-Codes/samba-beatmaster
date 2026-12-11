/**
 * Cosmic flora: the alien ecosystem. Everything here is real geometry built once, drawn with InstancedMesh, and sitting on the displaced ground (cosmicTerrain.ts).
 *
 *   Mushrooms: five species with different silhouettes (domed giant, flat parasol with a skirt, tall bell, button, and a cluster of small ones), lobed rims,
 *     gills, curved or waisted stems. Materials keep their colour: a lit purple/magenta cap with cyan veins and spots that glow, not a flat neon fill.
 *   Plants: branching coral trees with hanging tendrils, tall curved stalks with luminous bulbs, arching frond fans.
 *   Crystals: small clusters of faceted prisms growing from the ground.
 *   Far sets: very large, hazy silhouettes of the same species on a longer travel span, for depth.
 *   Floating rock islands with glowing undersides in the far sky region.
 * The mushrooms and plants sway very slightly and brighten on the beat grid (never a flash).
 */
import type * as THREE_NS from 'three'
import { hash } from '../../engine/environment'
import { NOISE } from '../Gl3d'
import type { WorldHost } from '../Gl3d'
import { terrH } from './cosmicTerrain'

// ------------------------------------------------------------------------------------------------------------------------------
// geometry kit
// ------------------------------------------------------------------------------------------------------------------------------
type Acc = { p: number[]; part: number[]; u: number[]; i: number[] }
const mkAcc = (): Acc => ({ p: [], part: [], u: [], i: [] })
type P3 = [number, number, number]

/** A surface of revolution from a profile of [radius, y] points. `lobe(angle, k)` scales the radius (k = 0..1 along the profile). */
function lathe(a: Acc, prof: [number, number][], seg: number, part: number, uOf: (r: number, y: number, k: number) => number, lobe?: (an: number, k: number) => number) {
  const base = a.p.length / 3, n = prof.length
  for (let k = 0; k < n; k++) for (let i = 0; i <= seg; i++) {
    const an = (i / seg) * Math.PI * 2, f = lobe ? lobe(an, k / (n - 1)) : 1, r = prof[k][0] * f
    a.p.push(Math.cos(an) * r, prof[k][1], Math.sin(an) * r); a.part.push(part); a.u.push(uOf(prof[k][0], prof[k][1], k / (n - 1)))
  }
  for (let k = 0; k < n - 1; k++) for (let i = 0; i < seg; i++) {
    const p0 = base + k * (seg + 1) + i, p1 = p0 + 1, p2 = p0 + seg + 1, p3 = p2 + 1
    a.i.push(p0, p2, p1, p1, p2, p3)
  }
}
/** A tapered tube along sampled points. */
function tube(a: Acc, pts: P3[], r0: number, r1: number, radial: number, part: number) {
  const base = a.p.length / 3, n = pts.length
  for (let j = 0; j < n; j++) {
    const prev = pts[Math.max(0, j - 1)], next = pts[Math.min(n - 1, j + 1)]
    let tx = next[0] - prev[0], ty = next[1] - prev[1], tz = next[2] - prev[2]; const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl
    const ref: P3 = Math.abs(ty) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    let bx = ty * ref[2] - tz * ref[1], by = tz * ref[0] - tx * ref[2], bz = tx * ref[1] - ty * ref[0]
    const bl = Math.hypot(bx, by, bz) || 1; bx /= bl; by /= bl; bz /= bl
    const nx = by * tz - bz * ty, ny = bz * tx - bx * tz, nz = bx * ty - by * tx
    const t = j / (n - 1), r = r0 + (r1 - r0) * t
    for (let i = 0; i <= radial; i++) {
      const an = (i / radial) * Math.PI * 2, c = Math.cos(an) * r, s = Math.sin(an) * r
      a.p.push(pts[j][0] + nx * c + bx * s, pts[j][1] + ny * c + by * s, pts[j][2] + nz * c + bz * s); a.part.push(part); a.u.push(t)
    }
  }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < radial; i++) { const p0 = base + j * (radial + 1) + i, p1 = p0 + 1, p2 = p0 + radial + 1, p3 = p2 + 1; a.i.push(p0, p2, p1, p1, p2, p3) }
}
/** A leaf ribbon along a curve, three points across (edge, midrib, edge); u = 0 on the midrib, 1 on the edges. */
function ribbon(a: Acc, pts: P3[], wFn: (t: number) => number, side: P3, part: number, crease = 0.012) {
  const base = a.p.length / 3, n = pts.length
  for (let j = 0; j < n; j++) {
    const t = j / (n - 1), w = wFn(t)
    a.p.push(pts[j][0] - side[0] * w, pts[j][1] - side[1] * w - crease * 0, pts[j][2] - side[2] * w); a.part.push(part); a.u.push(1)
    a.p.push(pts[j][0], pts[j][1] + crease, pts[j][2]); a.part.push(part); a.u.push(0)
    a.p.push(pts[j][0] + side[0] * w, pts[j][1] + side[1] * w, pts[j][2] + side[2] * w); a.part.push(part); a.u.push(1)
  }
  for (let j = 0; j < n - 1; j++) for (let c = 0; c < 2; c++) { const p0 = base + j * 3 + c, p1 = p0 + 1, p2 = p0 + 3, p3 = p2 + 1; a.i.push(p0, p2, p1, p1, p2, p3) }
}
/** A lumpy blob (displaced icosahedron). */
function blob(T: typeof THREE_NS, a: Acc, c: P3, r: [number, number, number], part: number, seed: number, lump = 0.18, detail = 1) {
  const g = new T.IcosahedronGeometry(1, detail), pa = g.attributes.position.array as ArrayLike<number>, base = a.p.length / 3
  const ix = g.index ? (g.index.array as ArrayLike<number>) : null
  // IcosahedronGeometry is non-indexed; weld nothing, displace by position hash so shared corners stay together
  for (let k = 0; k < pa.length / 3; k++) {
    const x = pa[k * 3], y = pa[k * 3 + 1], z = pa[k * 3 + 2], d = 1 + lump * (hash(Math.round(x * 31 + y * 57 + z * 91) + seed) - 0.5)
    a.p.push(c[0] + x * r[0] * d, c[1] + y * r[1] * d, c[2] + z * r[2] * d); a.part.push(part); a.u.push(0.5 + 0.5 * y)
  }
  if (ix) for (let k = 0; k < ix.length; k++) a.i.push(base + ix[k]); else for (let k = 0; k < pa.length / 3; k++) a.i.push(base + k)
  g.dispose()
}
function finish(T: typeof THREE_NS, a: Acc, bend = 0): THREE_NS.BufferGeometry {
  const g = new T.BufferGeometry()
  if (bend) for (let k = 0; k < a.p.length; k += 3) a.p[k] += bend * a.p[k + 1] * a.p[k + 1]
  g.setAttribute('position', new T.Float32BufferAttribute(a.p, 3)); g.setAttribute('aPart', new T.Float32BufferAttribute(a.part, 1)); g.setAttribute('aU', new T.Float32BufferAttribute(a.u, 1))
  g.setIndex(a.i); g.computeVertexNormals(); g.computeBoundingSphere(); return g
}

// ---- mushroom species (unit height about 1) ----
const bez = (p0: number, p1: number, p2: number, t: number) => (1 - t) * (1 - t) * p0 + 2 * (1 - t) * t * p1 + t * t * p2
function capProfile(R: number, y0: number, h: number, shape: number, steps: number): [number, number][] {
  // from the stem top (r ~ 0, y0 + h) down over the dome to the rim; `shape` < 1 flattens, > 1 pulls the crown up into a bell
  const out: [number, number][] = []
  for (let k = 0; k <= steps; k++) { const t = k / steps, th = t * Math.PI * 0.5; out.push([R * Math.pow(Math.sin(th), 0.85), y0 + h * Math.pow(Math.cos(th), shape)]) }
  return out
}
function mushroom(T: typeof THREE_NS, species: number): THREE_NS.BufferGeometry {
  const a = mkAcc()
  const stemU = (_r: number, y: number) => y
  const gillU = (R: number) => (r: number) => r / R
  if (species === 0) {                                  // domed giant: thick waisted stem, deep dome with a scalloped rim
    const stem: [number, number][] = [[0.13, 0], [0.10, 0.10], [0.075, 0.30], [0.072, 0.50], [0.09, 0.64]]
    lathe(a, stem, 14, 0, stemU)
    const cap = capProfile(0.52, 0.60, 0.34, 0.9, 12); lathe(a, cap, 28, 1, (r) => r / 0.52, (an, k) => 1 + 0.07 * Math.sin(an * 7) * k * k)
    lathe(a, [[0.52, 0.60], [0.50, 0.585], [0.36, 0.60], [0.20, 0.625], [0.09, 0.64]], 28, 2, gillU(0.52), (an, k) => 1 + 0.07 * Math.sin(an * 7) * (1 - k) * (1 - k))
    return finish(T, a)
  }
  if (species === 1) {                                  // parasol: slim stem with a ring skirt, wide thin cap, lifted rim
    const stem: [number, number][] = [[0.05, 0], [0.04, 0.2], [0.035, 0.45], [0.04, 0.68], [0.05, 0.72]]
    lathe(a, stem, 10, 0, stemU)
    lathe(a, [[0.045, 0.40], [0.11, 0.37], [0.15, 0.30], [0.14, 0.27]], 14, 0, () => 0.9)                            // the ring (annulus skirt)
    const cap = capProfile(0.72, 0.68, 0.16, 1.3, 12); cap.push([0.74, 0.665])
    lathe(a, cap, 30, 1, (r) => r / 0.74, (an, k) => 1 + 0.05 * Math.sin(an * 11 + 1.0) * k)
    lathe(a, [[0.74, 0.665], [0.66, 0.655], [0.38, 0.67], [0.14, 0.69], [0.05, 0.72]], 30, 2, gillU(0.74), (an, k) => 1 + 0.05 * Math.sin(an * 11 + 1.0) * (1 - k))
    return finish(T, a, 0.18)
  }
  if (species === 2) {                                  // tall bell: swollen base, long slender stem, pointed bell cap with a flared lip
    const stem: [number, number][] = [[0.11, 0], [0.07, 0.07], [0.045, 0.25], [0.04, 0.55], [0.05, 0.76]]
    lathe(a, stem, 10, 0, stemU)
    const cap: [number, number][] = []
    for (let k = 0; k <= 12; k++) { const t = k / 12; cap.push([0.34 * Math.pow(Math.sin(t * Math.PI * 0.5), 0.8) * (1 + 0.18 * t * t), 0.76 + 0.40 * (1 - t) * (1 - t) * (1 - 0.15 * t) - 0.22 * t * t * 0.0 - 0.20 * t]) }
    lathe(a, cap, 20, 1, (r) => r / 0.40, (an, k) => 1 + 0.10 * Math.sin(an * 5) * k)
    lathe(a, [[0.40, cap[12][1]], [0.30, cap[12][1] + 0.015], [0.14, 0.77], [0.05, 0.76]], 20, 2, gillU(0.40), (an, k) => 1 + 0.10 * Math.sin(an * 5) * (1 - k))
    return finish(T, a, -0.10)
  }
  if (species === 3) {                                  // button: short, fat, quilted cap sitting low on a stubby stem
    lathe(a, [[0.17, 0], [0.12, 0.12], [0.10, 0.28], [0.13, 0.36]], 12, 0, stemU)
    const cap = capProfile(0.50, 0.32, 0.42, 0.7, 12); lathe(a, cap, 24, 1, (r) => r / 0.50, (an, k) => 1 + 0.06 * Math.sin(an * 9) * k + 0.03 * Math.sin(an * 3) * k)
    lathe(a, [[0.50, 0.32], [0.44, 0.31], [0.25, 0.33], [0.13, 0.36]], 24, 2, gillU(0.50))
    return finish(T, a)
  }
  // species 4: cluster of small mushrooms on a shared mound
  lathe(a, [[0.30, 0], [0.24, 0.05], [0.14, 0.09]], 14, 0, () => 0.1)
  const caps: [number, number, number, number, number, number][] = [[0, 0, 0.9, 0.17, 0.55, 0], [0.18, 0.06, 0.6, 0.13, 0.05, 0.25], [-0.15, 0.10, 0.5, 0.11, -0.06, -0.2], [0.04, -0.2, 0.42, 0.10, 0.0, 0.0], [-0.08, -0.12, 0.3, 0.08, 0.0, 0.1]]
  for (const [cx, cz, hh, cr, lean, _] of caps) {
    void _
    const s: [number, number][] = [[0.024, 0], [0.02, hh * 0.5], [0.026, hh]]
    const sg = mkAcc(); lathe(sg, s, 6, 0, (r, y) => y)
    const cp = capProfile(cr, hh, cr * 0.9, 0.9, 8); const cg = mkAcc(); lathe(cg, cp, 12, 1, (r) => r / cr)
    const ug = mkAcc(); lathe(ug, [[cr, hh], [cr * 0.6, hh + 0.01], [0.026, hh]], 12, 2, (r) => r / cr)
    for (const part of [sg, cg, ug]) {
      const base = a.p.length / 3
      for (let k = 0; k < part.p.length; k += 3) { const y = part.p[k + 1]; a.p.push(part.p[k] + cx + lean * y, y + 0.04, part.p[k + 2] + cz); a.part.push(part.part[k / 3]); a.u.push(part.u[k / 3]) }
      for (const ix of part.i) a.i.push(base + ix)
    }
  }
  return finish(T, a)
}

// ---- plants ----
function arc(n: number, f: (t: number) => P3): P3[] { return Array.from({ length: n + 1 }, (_, i) => f(i / n)) }
function coralTree(T: typeof THREE_NS): THREE_NS.BufferGeometry {
  const a = mkAcc()
  tube(a, arc(10, t => [0.05 * Math.sin(t * 3), t * 0.78, 0.04 * Math.cos(t * 3.4)]), 0.075, 0.026, 8, 0)
  const nb = 5
  for (let b = 0; b < nb; b++) {
    const an = (b / nb) * Math.PI * 2 + 0.4, t0 = 0.46 + 0.07 * b, sx = 0.05 * Math.sin(t0 * 3), sy = t0 * 0.78, sz = 0.04 * Math.cos(t0 * 3.4)
    const reach = 0.30 + 0.12 * hash(b * 9 + 3), up = 0.30 + 0.10 * hash(b * 7 + 5)
    const pts = arc(8, t => [sx + Math.cos(an) * reach * Math.pow(t, 0.9), sy + up * (t - 0.30 * t * t) + 0.18 * t, sz + Math.sin(an) * reach * Math.pow(t, 0.9)])
    tube(a, pts, 0.026, 0.009, 6, 0)
    const e = pts[pts.length - 1]
    blob(T, a, [e[0], e[1] + 0.02, e[2]], [0.16, 0.10, 0.16], 3, b * 13 + 1, 0.30, 1)               // canopy lobe
    for (let k = 0; k < 3; k++) {                                                                       // hanging tendrils with luminous beads
      const ta = an + (k - 1) * 0.9, len = 0.18 + 0.12 * hash(b * 17 + k * 3 + 2)
      const tp = arc(6, t => [e[0] + Math.cos(ta) * 0.12 * (1 + t * 0.4), e[1] - len * t, e[2] + Math.sin(ta) * 0.12 * (1 + t * 0.4)])
      tube(a, tp, 0.008, 0.004, 4, 0); blob(T, a, tp[tp.length - 1], [0.018, 0.018, 0.018], 4, b * 5 + k, 0.1, 0)
    }
  }
  blob(T, a, [0.0, 0.88, 0.0], [0.19, 0.12, 0.19], 3, 91, 0.30, 1)
  return finish(T, a)
}
function stalk(T: typeof THREE_NS): THREE_NS.BufferGeometry {
  const a = mkAcc(), bend = 0.28
  const sp = (t: number): P3 => [bend * t * t + 0.03 * Math.sin(t * 5), t, 0.05 * Math.sin(t * 4 + 1)]
  tube(a, arc(14, sp), 0.045, 0.014, 7, 0)
  for (let k = 0; k < 4; k++) {                                                                         // blades along the stalk
    const t0 = 0.18 + 0.17 * k, an = k * 2.1 + 0.5, o = sp(t0), len = 0.30 - 0.04 * k
    const pts = arc(7, t => [o[0] + Math.cos(an) * len * t, o[1] + len * 0.6 * Math.sin(t * 2.0) - 0.05 * t * t, o[2] + Math.sin(an) * len * t])
    ribbon(a, pts, t => 0.055 * Math.sin(Math.min(1, t * 1.15) * Math.PI) ** 0.8 + 0.004, [-Math.sin(an), 0, Math.cos(an)], 1)
  }
  const tip = sp(1.0)
  blob(T, a, [tip[0], tip[1] + 0.05, tip[2]], [0.085, 0.10, 0.085], 4, 7, 0.14, 1)
  for (let k = 0; k < 3; k++) { const an = k * 2.1; const q = sp(0.74 + 0.04 * k); tube(a, arc(4, t => [q[0] + Math.cos(an) * 0.09 * t, q[1] + 0.06 * t, q[2] + Math.sin(an) * 0.09 * t]), 0.008, 0.005, 4, 0); blob(T, a, [q[0] + Math.cos(an) * 0.09, q[1] + 0.07, q[2] + Math.sin(an) * 0.09], [0.034, 0.034, 0.034], 4, 20 + k, 0.1, 0) }
  return finish(T, a)
}
function frond(T: typeof THREE_NS): THREE_NS.BufferGeometry {
  const a = mkAcc(), nb = 9
  for (let b = 0; b < nb; b++) {
    const an = (b / nb) * Math.PI * 2 + 0.3 * hash(b + 3), len = 0.50 + 0.28 * hash(b * 5 + 1), rise = 0.55 + 0.35 * hash(b * 3 + 9)
    const pts = arc(9, t => [Math.cos(an) * len * (t - 0.18 * t * t * t), 0.02 + rise * Math.sin(t * 1.75) - 0.30 * t * t * t, Math.sin(an) * len * (t - 0.18 * t * t * t)])
    ribbon(a, pts, t => 0.085 * Math.pow(Math.sin(Math.min(1, t * 1.1 + 0.02) * Math.PI), 0.7) + 0.004, [-Math.sin(an), 0, Math.cos(an)], 1, 0.02)
    if (b % 3 === 0) blob(T, a, pts[pts.length - 1], [0.03, 0.03, 0.03], 4, b + 50, 0.1, 0)
  }
  lathe(a, [[0.07, 0], [0.05, 0.05], [0.025, 0.10]], 8, 0, () => 0.1)
  void T
  return finish(T, a)
}
function crystalCluster(T: typeof THREE_NS): THREE_NS.BufferGeometry {
  const a = mkAcc()
  const specs: [number, number, number, number, number, number][] = [[0, 0, 1.0, 0.11, 0.0, 0.0], [0.13, 0.05, 0.62, 0.08, 0.35, 0.2], [-0.12, 0.08, 0.72, 0.085, -0.4, -0.1], [0.04, -0.14, 0.5, 0.07, 0.1, -0.45], [-0.06, -0.09, 0.36, 0.055, -0.25, 0.5], [0.2, -0.08, 0.32, 0.05, 0.6, -0.1]]
  for (const [cx, cz, h, r, tx, tz] of specs) {
    const g = mkAcc(); lathe(g, [[r, 0], [r, h * 0.72], [r * 0.55, h * 0.9], [0.002, h]], 6, 0, (rr, y) => y / h)
    const base = a.p.length / 3
    for (let k = 0; k < g.p.length; k += 3) { const y = g.p[k + 1]; a.p.push(g.p[k] + cx + tx * y, y, g.p[k + 2] + cz + tz * y); a.part.push(0); a.u.push(g.u[k / 3]) }
    for (const ix of g.i) a.i.push(base + ix)
  }
  return finish(T, a)
}
function island(T: typeof THREE_NS): THREE_NS.BufferGeometry {
  const a = mkAcc()
  // the body: an inverted, ragged cone (part 0 = rock), a grassy cap (part 1), crystals underneath (part 2)
  const prof: [number, number][] = [[0.001, -1.0], [0.18, -0.82], [0.42, -0.55], [0.70, -0.26], [0.92, -0.05], [1.0, 0.0]]
  lathe(a, prof, 18, 0, (r, y) => -y, (an, k) => 1 + 0.22 * Math.sin(an * 3 + k * 2) * k + 0.12 * Math.sin(an * 7 + 1) * k)
  lathe(a, [[1.0, 0.0], [0.90, 0.07], [0.55, 0.12], [0.001, 0.14]], 18, 1, (r) => r, (an, k) => 1 + 0.22 * Math.sin(an * 3 + 1.0 * 0) + 0.12 * Math.sin(an * 7 + 1))
  for (let k = 0; k < 4; k++) { const g = mkAcc(); lathe(g, [[0.07, 0], [0.07, -0.3], [0.001, -0.5]], 5, 2, (r, y) => -y); const an = k * 1.7; const ox = Math.cos(an) * 0.32, oz = Math.sin(an) * 0.32
    const base = a.p.length / 3; for (let q = 0; q < g.p.length; q += 3) { a.p.push(g.p[q] + ox, g.p[q + 1] - 0.55 - 0.12 * k, g.p[q + 2] + oz); a.part.push(2); a.u.push(g.u[q / 3]) } for (const ix of g.i) a.i.push(base + ix) }
  return finish(T, a)
}

// ------------------------------------------------------------------------------------------------------------------------------
// shaders
// ------------------------------------------------------------------------------------------------------------------------------
const VERT = `
attribute float aPart; attribute float aU; attribute vec3 aInst;
uniform float uTime, uSway;
varying vec3 vW; varying vec3 vL; varying vec3 vN; varying float vPart; varying float vU; varying vec3 vInst;
void main(){
  vec3 p = position;
  float sw = uSway * 0.045 * (1.0 + aInst.z) * max(p.y, 0.0) * max(p.y, 0.0);
  p.x += sw * sin(uTime * 0.7 + aInst.z * 20.0); p.z += sw * 0.6 * cos(uTime * 0.55 + aInst.z * 13.0);
  mat4 mm = modelMatrix * instanceMatrix;
  vec4 w = mm * vec4(p, 1.0); vW = w.xyz; vL = position; vN = normalize(mat3(mm) * normal);
  vPart = aPart; vU = aU; vInst = aInst;
  gl_Position = projectionMatrix * viewMatrix * w;
}`
const HEAD = `
precision highp float;
varying vec3 vW; varying vec3 vL; varying vec3 vN; varying float vPart; varying float vU; varying vec3 vInst;
uniform float uGlow, uPulse, uFogG, uTime; uniform vec3 uFogCol;
${NOISE}
vec4 fogOut(vec3 col){ float d = length(vW - cameraPosition); return vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0); }
vec3 capHue(float h){ return h < 0.34 ? mix(vec3(0.34, 0.07, 0.62), vec3(0.62, 0.12, 0.78), h * 3.0) : (h < 0.67 ? mix(vec3(0.78, 0.13, 0.55), vec3(0.95, 0.22, 0.58), (h - 0.34) * 3.0) : mix(vec3(0.20, 0.16, 0.78), vec3(0.38, 0.26, 0.92), (h - 0.67) * 3.0)); }
`
const MUSH_FRAG = `${HEAD}
void main(){
  vec3 n = normalize(vN); bool back = !gl_FrontFacing; if (back) n = -n;
  vec3 vd = normalize(cameraPosition - vW); float d = length(vW - cameraPosition);
  float detail = 1.0 - smoothstep(30.0, 110.0, d);
  float beat = (0.50 + 0.50 * uGlow + 0.40 * uPulse) * vInst.y;
  vec3 key = normalize(vec3(-0.45, 0.65, 0.60));
  float lit = clamp(dot(n, key), 0.0, 1.0), wrap = clamp(dot(n, key) * 0.5 + 0.5, 0.0, 1.0);
  vec3 amb = vec3(0.14, 0.09, 0.30) * (0.55 + 0.45 * n.y) + vec3(0.02, 0.12, 0.16) * (1.0 - n.y) * 0.5;    // violet sky fill, a little cyan bounce from the pool
  float ang = atan(vL.z, vL.x);
  vec3 hc = capHue(vInst.x), col, emis = vec3(0.0);
  if (vPart < 0.5){                                                       // stem: pale lilac fibres, a cyan glow rising from the base
    float fibre = 0.65 + 0.35 * vnoise(vec2(ang * 7.0, vL.y * 5.0));
    vec3 base = vec3(0.50, 0.40, 0.68) * fibre;
    col = base * (amb * 1.8 + lit * 0.62);
    float rise = pow(1.0 - clamp(vU, 0.0, 1.0), 2.0);
    emis = vec3(0.10, 0.85, 0.85) * rise * 0.45 * beat + hc * smoothstep(0.7, 1.0, vU) * 0.30 * beat;
  } else if (vPart < 1.5){                                                // cap: lit dome, veins and spots glow, rim catches light
    float rad = clamp(vU, 0.0, 1.0);
    float grad = mix(1.15, 0.65, rad);                                   // brighter crown, deeper edge
    col = mix(hc * 0.30, hc, wrap) * grad + hc * amb * 0.9;
    float vein = pow(abs(sin(ang * 6.0 + vnoise(vec2(ang * 3.0, rad * 5.0)) * 3.0)), 14.0) * smoothstep(0.08, 0.35, rad) * (1.0 - smoothstep(0.80, 0.98, rad));
    vec2 sc = vec2(ang * 3.4, rad * 7.0); vec2 f = fract(sc) - 0.5; float cell = h21(floor(sc) + vInst.z * 40.0);
    float spot = step(0.72, cell) * (1.0 - smoothstep(0.16, 0.30, length(f))) * smoothstep(0.1, 0.4, rad);
    float ringB = smoothstep(0.02, 0.0, abs(rad - 0.86)) * 0.5;
    emis = vec3(0.10, 0.92, 0.95) * (vein * 0.55 + spot * 0.95 + ringB * 0.4) * beat * (0.4 + 0.6 * detail);
    col += hc * pow(1.0 - clamp(dot(n, vd), 0.0, 1.0), 2.6) * 0.40 * (0.5 + 0.5 * beat);
    col = mix(col, col * vec3(1.1, 0.95, 1.2) + vec3(0.12, 0.06, 0.18), 0.18 * lit);          // glossy sheen
    col += vec3(1.0, 0.85, 1.0) * pow(clamp(dot(reflect(-key, n), vd), 0.0, 1.0), 38.0) * 0.30;
  } else {                                                                // gills: radial blades that glow turquoise
    float rad = clamp(vU, 0.0, 1.0);
    float gw = ang * 40.0; float gill = 0.5 + 0.5 * sin(gw) * (1.0 - smoothstep(0.6, 1.6, fwidth(gw)));
    col = hc * 0.30 * (0.5 + 0.5 * gill) + amb * 0.5;
    emis = mix(vec3(0.10, 0.80, 0.90), vec3(0.85, 0.40, 1.0), rad) * (0.25 + 0.55 * gill) * (1.0 - rad * 0.4) * (0.55 + 0.9 * beat);
  }
  col = max(col, vec3(0.020, 0.012, 0.045)) + emis;
  gl_FragColor = fogOut(col);
}`
const PLANT_FRAG = `${HEAD}
void main(){
  vec3 n = normalize(vN); bool back = !gl_FrontFacing; if (back) n = -n;
  vec3 vd = normalize(cameraPosition - vW);
  float beat = (0.50 + 0.50 * uGlow + 0.45 * uPulse) * vInst.y;
  vec3 key = normalize(vec3(-0.45, 0.65, 0.60)); float wrap = clamp(dot(n, key) * 0.5 + 0.5, 0.0, 1.0);
  vec3 amb = vec3(0.12, 0.08, 0.28) * (0.55 + 0.45 * n.y) + vec3(0.02, 0.10, 0.14) * (1.0 - n.y) * 0.5;
  float ang = atan(vL.z, vL.x);
  vec3 teal = vec3(0.05, 0.55, 0.60), mag = vec3(0.80, 0.18, 0.62), viol = vec3(0.34, 0.20, 0.85);
  vec3 tone = vInst.x < 0.5 ? mix(teal, viol, vInst.x * 2.0) : mix(viol, mag, (vInst.x - 0.5) * 2.0);
  vec3 col, emis = vec3(0.0);
  if (vPart < 0.5){                                                       // stems and trunks: dark violet bark with luminous veins
    col = vec3(0.075, 0.045, 0.14) * (0.6 + 1.1 * wrap) + amb * 0.30;
    float vein = pow(abs(sin(ang * 3.0 + vL.y * 11.0 + vnoise(vec2(vL.y * 6.0, ang)) * 2.0)), 18.0);
    emis = vec3(0.10, 0.85, 0.85) * vein * 0.40 * beat * (0.4 + 0.6 * smoothstep(0.0, 0.5, vU + 0.2));
  } else if (vPart < 1.5){                                                // blades: gradient from the base, midrib and edges glow
    float edge = smoothstep(0.55, 1.0, vU), rib = 1.0 - smoothstep(0.0, 0.22, vU);
    col = mix(tone * 0.22, tone * 0.85, wrap) + amb * 0.5;
    col = mix(col, col * 0.7, edge * 0.3);
    emis = mix(vec3(0.10, 0.90, 0.80), mag, 0.5 + 0.5 * sin(vL.y * 3.0)) * (rib * 0.35 + edge * 0.28) * beat;
    if (back) col *= 0.7;
  } else if (vPart < 3.5){                                                // canopy lobes: translucent fringe, glowing rim, speckled
    float fres = pow(1.0 - abs(dot(n, vd)), 1.8);
    col = tone * (0.20 + 0.5 * wrap) + amb * 0.6;
    float speck = step(0.80, h21(floor(vL.xz * 14.0) + floor(vL.y * 14.0) + vInst.z * 30.0));
    emis = tone * fres * 0.55 * beat + vec3(0.9, 1.0, 1.0) * speck * 0.16 * beat + tone * 0.12 * beat;
  } else {                                                                // bulbs: a hot core in a soft shell
    float fres = pow(1.0 - abs(dot(n, vd)), 1.4);
    col = tone * 0.35 + amb * 0.3;
    emis = mix(tone, vec3(1.0, 0.95, 1.0), 0.45) * (0.50 + 0.55 * beat) * (0.6 + 0.4 * (1.0 - fres)) + tone * fres * 0.25;
  }
  col = max(col, vec3(0.018, 0.012, 0.040)) + emis;
  gl_FragColor = fogOut(col);
}`
const CRYST_FRAG = `${HEAD}
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); vec3 vd = normalize(cameraPosition - vW); if (dot(n, vd) < 0.0) n = -n;
  float fres = pow(1.0 - clamp(dot(n, vd), 0.0, 1.0), 2.0), beat = (0.35 + 0.55 * uGlow + 0.85 * uPulse) * vInst.y;
  vec3 tint = mix(vec3(0.10, 0.85, 0.95), vec3(0.85, 0.30, 0.95), step(0.5, vInst.x));
  vec3 key = normalize(vec3(-0.45, 0.65, 0.60));
  float fac = 0.45 + 0.55 * clamp(dot(n, key), 0.0, 1.0);
  vec3 col = vec3(0.05, 0.04, 0.16) * fac + tint * (0.10 + 0.55 * fres) * beat + tint * smoothstep(0.55, 1.0, vU) * 0.25 * beat;   // dark facets, a glowing core, bright edges
  col += vec3(1.0) * pow(clamp(dot(reflect(-key, n), vd), 0.0, 1.0), 30.0) * 0.35;
  gl_FragColor = fogOut(col);
}`
const ISLAND_FRAG = `${HEAD}
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); vec3 vd = normalize(cameraPosition - vW); if (dot(n, vd) < 0.0) n = -n;
  float beat = (0.45 + 0.5 * uGlow + 0.35 * uPulse);
  vec3 key = normalize(vec3(-0.5, 0.5, 0.65)); float lit = clamp(dot(n, key) * 0.5 + 0.5, 0.0, 1.0);
  vec3 col;
  if (vPart < 0.5) col = mix(vec3(0.05, 0.035, 0.12), vec3(0.20, 0.14, 0.36), lit) * (0.8 + 0.4 * fbm(vL.xz * 3.0 + vL.y * 2.0));
  else if (vPart < 1.5) col = mix(vec3(0.06, 0.08, 0.20), vec3(0.18, 0.50, 0.55), lit) + vec3(0.05, 0.55, 0.50) * fbm(vL.xz * 5.0) * 0.30 * beat;
  else col = vec3(0.10, 0.75, 0.95) * (0.40 + 0.7 * beat) * (0.5 + 0.5 * vU);
  col += vec3(0.05, 0.40, 0.55) * (1.0 - lit) * 0.18 * (vPart < 0.5 ? 1.0 : 0.0) * beat;       // pool light on the underside
  gl_FragColor = fogOut(col);
}`

// ------------------------------------------------------------------------------------------------------------------------------
// instancing
// ------------------------------------------------------------------------------------------------------------------------------
type Inst = { x: number; r: number; s: number; w: number; rot: number; hue: number; glow: number; lean?: number; lift?: number }
type Set = { m: THREE_NS.InstancedMesh; info: Inst[]; span: number; sink: number }

export type Flora = { update(sc0: number, groundY: number, tm: number, mo: number, drift: number): void; dispose(): void; stats: { mushrooms: number; plants: number; crystals: number; far: number } }

export function buildFlora(host: WorldHost, SPAN: number): Flora {
  const { T: THREE, scene: world, U } = host
  const disposables: { dispose(): void }[] = []
  const uni = { ...U, uSway: { value: 1 } }
  const mkMat = (frag: string) => { const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms: uni, side: THREE.DoubleSide }); disposables.push(m); return m }
  const mushMat = mkMat(MUSH_FRAG), plantMat = mkMat(PLANT_FRAG), crystMat = mkMat(CRYST_FRAG), islMat = mkMat(ISLAND_FRAG)
  const sets: Set[] = []
  const make = (geo: THREE_NS.BufferGeometry, mat: THREE_NS.ShaderMaterial, info: Inst[], span: number, sink = 0.04): void => {
    disposables.push(geo)
    const a = new Float32Array(info.length * 3); info.forEach((t, i) => { a[i * 3] = t.hue; a[i * 3 + 1] = t.glow; a[i * 3 + 2] = hash(i * 7 + info.length * 3) })
    geo.setAttribute('aInst', new THREE.InstancedBufferAttribute(a, 3))
    const m = new THREE.InstancedMesh(geo, mat, info.length); m.frustumCulled = false; world.add(m); disposables.push(m); sets.push({ m, info, span, sink })
  }
  const ex = (side: number, min: number, range: number, pw: number, i: number, k: number) => side * (min + Math.pow(hash(i * k + 2), pw) * range)
  // --- mushrooms: per species, near (x from the shore outward), sizes mixed small / medium / giant ---
  const mush = (species: number, n: number, minX: number, range: number, sMin: number, sMax: number, seed: number, wide = 1) => {
    const info: Inst[] = []
    for (let i = 0; i < n; i++) {
      const side = hash(i * 5 + seed) < 0.5 ? -1 : 1, big = hash(i * 9 + seed + 2)
      info.push({ x: ex(side, minX, range, 1.2, i + seed, 3), r: hash(i * 7 + seed + 1) * SPAN, s: sMin + (sMax - sMin) * Math.pow(big, 1.6), w: wide * (0.85 + 0.35 * hash(i * 11 + seed + 3)), rot: hash(i * 13 + seed + 4) * 6.28, hue: hash(i * 17 + seed + 6), glow: 0.55 + 0.65 * hash(i * 19 + seed + 7), lean: (hash(i * 23 + seed) - 0.5) * 0.12 })
    }
    make(mushroom(THREE, species), mushMat, info, SPAN)
  }
  mush(0, 10, 14, 30, 2.8, 9.5, 100)         // domed giants
  mush(1, 8, 13, 34, 2.4, 7.5, 200)          // parasols
  mush(2, 10, 12.5, 30, 1.8, 7.0, 300)       // tall bells
  mush(3, 8, 12, 22, 1.0, 3.2, 400)          // buttons
  mush(4, 26, 11.5, 30, 0.9, 2.2, 500)        // small glowing clusters
  // --- plants ---
  const plant = (geo: THREE_NS.BufferGeometry, n: number, minX: number, range: number, sMin: number, sMax: number, seed: number) => {
    const info: Inst[] = []
    for (let i = 0; i < n; i++) { const side = hash(i * 5 + seed) < 0.5 ? -1 : 1; info.push({ x: ex(side, minX, range, 1.15, i + seed, 3), r: hash(i * 7 + seed + 1) * SPAN, s: sMin + (sMax - sMin) * Math.pow(hash(i * 9 + seed + 2), 1.4), w: 0.85 + 0.4 * hash(i * 11 + seed + 3), rot: hash(i * 13 + seed + 4) * 6.28, hue: hash(i * 17 + seed + 6), glow: 0.6 + 0.6 * hash(i * 19 + seed + 7), lean: (hash(i * 23 + seed) - 0.5) * 0.1 }) }
    make(geo, plantMat, info, SPAN)
  }
  plant(coralTree(THREE), 12, 14, 32, 4.5, 11, 600)
  plant(stalk(THREE), 28, 11, 34, 1.4, 6.5, 700)
  plant(frond(THREE), 30, 11, 30, 1.0, 3.6, 800)
  // --- crystal clusters on the ground ---
  {
    const info: Inst[] = []
    for (let i = 0; i < 34; i++) { const side = hash(i * 5 + 900) < 0.5 ? -1 : 1; info.push({ x: ex(side, 11.5, 38, 1.1, i + 900, 3), r: hash(i * 7 + 901) * SPAN, s: 0.7 + 2.6 * Math.pow(hash(i * 9 + 902), 1.7), w: 1, rot: hash(i * 13 + 904) * 6.28, hue: hash(i * 17 + 906), glow: 0.6 + 0.6 * hash(i * 19 + 907), lean: (hash(i * 23 + 900) - 0.5) * 0.25 }) }
    make(crystalCluster(THREE), crystMat, info, SPAN)
  }
  // --- far, hazy, huge silhouettes on a longer span (they ride with the ground, deep in the fog) ---
  const FAR = 260
  const far = (geo: THREE_NS.BufferGeometry, mat: THREE_NS.ShaderMaterial, n: number, minX: number, range: number, sMin: number, sMax: number, seed: number) => {
    const info: Inst[] = []
    for (let i = 0; i < n; i++) { const side = hash(i * 5 + seed) < 0.5 ? -1 : 1; info.push({ x: ex(side, minX, range, 1.0, i + seed, 3), r: hash(i * 7 + seed + 1) * FAR, s: sMin + (sMax - sMin) * hash(i * 9 + seed + 2), w: 0.85 + 0.4 * hash(i * 11 + seed + 3), rot: hash(i * 13 + seed + 4) * 6.28, hue: hash(i * 17 + seed + 6), glow: 0.7 + 0.5 * hash(i * 19 + seed + 7), lean: (hash(i * 23 + seed) - 0.5) * 0.1 }) }
    make(geo, mat, info, FAR, 0.5)
  }
  far(mushroom(THREE, 0), mushMat, 9, 60, 90, 12, 28, 1000)
  far(mushroom(THREE, 2), mushMat, 9, 55, 90, 10, 24, 1100)
  far(mushroom(THREE, 1), mushMat, 6, 62, 90, 11, 26, 1200)
  far(coralTree(THREE), plantMat, 11, 50, 100, 10, 24, 1300)
  far(stalk(THREE), plantMat, 16, 45, 110, 8, 20, 1400)
  // --- floating rock islands (distant, slow drift, bob) ---
  const ISL = 5
  const islInfo = Array.from({ length: ISL }, (_, i) => ({ x: (i % 2 ? 1 : -1) * (60 + hash(i * 5 + 11) * 150), z: -(230 + hash(i * 7 + 3) * 140), y: 34 + hash(i * 9 + 5) * 44, s: 6 + hash(i * 11 + 7) * 9, ph: hash(i * 13 + 1) * 6.28 }))
  const islG = island(THREE); disposables.push(islG)
  {
    const a = new Float32Array(ISL * 3); islInfo.forEach((t, i) => { a[i * 3] = hash(i), a[i * 3 + 1] = 1, a[i * 3 + 2] = hash(i + 9) })
    islG.setAttribute('aInst', new THREE.InstancedBufferAttribute(a, 3))
  }
  const isl = new THREE.InstancedMesh(islG, islMat, ISL); isl.frustumCulled = false; world.add(isl); disposables.push(isl)

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3()
  const stats = { mushrooms: 0, plants: 0, crystals: 0, far: 0 }
  sets.forEach((s, i) => { const n = s.info.length; if (s.span === FAR) stats.far += n; else if (i < 5) stats.mushrooms += n; else if (i < 8) stats.plants += n; else stats.crystals += n })
  return {
    stats,
    update(sc0, groundY, tm, mo, drift) {
      uni.uSway.value = mo
      const share = host.fx.detail                                           // graphics preset: the same instances are always the ones kept (hash rank), so the picture never shimmers
      sets.forEach((s, si) => {
        let n = 0
        for (let i = 0; i < s.info.length; i++) {
          if (share < 1 && hash(i * 53 + si * 101 + 7) > share) continue
          const t = s.info[i], z = -s.span + 6 + ((t.r + sc0) % s.span)
          const gy = groundY + terrH(t.x, t.r + 6) - s.sink
          ps.set(t.x, gy, z); eu.set(t.lean ?? 0, t.rot, (t.lean ?? 0) * 0.6); q.setFromEuler(eu); sc.set(t.s * t.w, t.s, t.s * t.w)
          m4.compose(ps, q, sc); s.m.setMatrixAt(n++, m4)
        }
        s.m.count = n; s.m.instanceMatrix.needsUpdate = true
      })
      for (let i = 0; i < ISL; i++) {
        const t = islInfo[i]
        ps.set(t.x + Math.sin(drift * 0.03 + t.ph) * 3.0, groundY + t.y + Math.sin(tm * 0.25 * mo + t.ph) * 0.9 * mo, t.z); eu.set(0, t.ph + tm * 0.01 * mo, 0.06 * Math.sin(t.ph)); q.setFromEuler(eu); sc.set(t.s, t.s * 0.8, t.s)
        m4.compose(ps, q, sc); isl.setMatrixAt(i, m4)
      }
      isl.instanceMatrix.needsUpdate = true
    },
    dispose() { disposables.forEach(d => d.dispose()) },
  }
}
