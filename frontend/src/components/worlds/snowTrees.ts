/**
 * Aurora evergreens. Real layered geometry, not cones: every tree is a trunk plus a stack of drooping branch skirts (a ragged star of long tips and short notches,
 * each tip bent downwards), and the snow is its OWN geometry resting on those skirts: a slightly smaller, irregular lobed layer lifted a hair above the branches
 * and drooping with them, so the foliage stays visible under and between the drifts and the snow follows the branch shape.
 *
 * Four silhouettes (tall spruce, medium fir, broad pine, slim young tree) x two levels of detail, all drawn with InstancedMesh.
 * Instances are re-sorted into the near or far mesh each frame by their distance, so only the trees that can be seen up close carry the full geometry.
 * Lighting is analytic (cool moon key, sky fill, aurora spill from above, rim light) with a floor so a tree is never a black cut-out; the shadow side keeps its foliage.
 */
import type * as THREE_NS from 'three'
import { hash } from '../../engine/environment'
import { NOISE } from '../Gl3d'
import type { WorldHost } from '../Gl3d'

type Variant = { H: number; R: number; layers: number; taper: number; droop: number; ragged: number }
// unit sizes: scale 1 = about this height in world units
const VARIANTS: Variant[] = [
  { H: 6.4, R: 1.15, layers: 13, taper: 0.95, droop: 0.50, ragged: 0.22 },   // tall spruce: narrow, many layers
  { H: 5.0, R: 1.55, layers: 11, taper: 1.00, droop: 0.46, ragged: 0.28 },    // medium fir
  { H: 4.2, R: 1.95, layers: 9, taper: 1.15, droop: 0.58, ragged: 0.34 },    // broad pine: wide, heavy, drooping
  { H: 3.4, R: 0.95, layers: 8, taper: 0.90, droop: 0.40, ragged: 0.18 },    // slim young tree
]

type Acc = { p: number[]; n: number[]; part: number[]; lay: number[]; u: number[]; i: number[] }
const mkAcc = (): Acc => ({ p: [], n: [], part: [], lay: [], u: [], i: [] })
const rnd = (s: number) => { const v = Math.sin(s * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v) }

/** One drooping skirt (or its snow layer). `cover[i]` scales the radius of outer point i (snow only). Returns nothing, appends to `a`. */
function skirt(a: Acc, y: number, r: number, droop: number, seg: number, seed: number, ragged: number, part: number, lay: number, cover?: number[], lift = 0) {
  const base = a.p.length / 3
  const push = (x: number, yy: number, z: number, u: number) => { a.p.push(x, yy, z); a.part.push(part); a.lay.push(lay); a.u.push(u) }
  const top = r * 0.20
  push(0, y + top + lift, 0, 0)                                              // 0: centre, raised
  const ang: number[] = []
  for (let i = 0; i < seg; i++) ang.push((i + (rnd(seed + i * 3.1) - 0.5) * 0.55) / seg * Math.PI * 2)
  for (let i = 0; i < seg; i++) {                                           // 1..seg: inner ring
    const c = Math.cos(ang[i]), s = Math.sin(ang[i]), ri = r * 0.42
    push(c * ri, y + top * 0.35 - droop * ri * 0.35 + lift, s * ri, 0.42)
  }
  for (let i = 0; i < seg; i++) {                                           // seg+1..2seg: outer ring, alternating tip / notch
    const tip = i % 2 === 0, c = Math.cos(ang[i]), s = Math.sin(ang[i])
    let rr = r * (tip ? 1.0 + ragged * (rnd(seed + i * 7.7) - 0.3) : 0.60 + ragged * rnd(seed + i * 5.3))
    if (cover) rr *= cover[i]
    const dy = droop * rr * (tip ? 1.0 : 0.5)
    push(c * rr, y - dy + lift * (cover ? 0.6 : 1), s * rr, 1)
  }
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg
    a.i.push(base, base + 1 + j, base + 1 + i)                              // centre fan (wound so the top faces up)
    a.i.push(base + 1 + i, base + 1 + j, base + 1 + seg + i)
    a.i.push(base + 1 + j, base + 1 + seg + j, base + 1 + seg + i)
  }
}

/** One tree variant: trunk, skirts, snow layers, crown. `lod` 0 = near (many points per skirt), 1 = far (a few layers, few points). */
export function treeGeometry(T: typeof THREE_NS, vi: number, lod: number): THREE_NS.BufferGeometry {
  const v = VARIANTS[vi], a = mkAcc()
  const layers = lod === 0 ? v.layers : Math.max(4, Math.round(v.layers * 0.55))
  const seg = lod === 0 ? 16 : 8
  const seed0 = vi * 100 + 7
  // trunk (part 0)
  {
    const g = new T.CylinderGeometry(0.05 * v.H * 0.35, 0.11 * v.H * 0.35, v.H * 0.34, lod === 0 ? 6 : 4, 1, true); g.translate(0, v.H * 0.17, 0)
    const base = a.p.length / 3, pa = g.attributes.position.array as ArrayLike<number>
    for (let k = 0; k < pa.length / 3; k++) { a.p.push(pa[k * 3], pa[k * 3 + 1], pa[k * 3 + 2]); a.part.push(0); a.lay.push(0); a.u.push(0.5) }
    const ia = g.index!.array as ArrayLike<number>; for (let k = 0; k < ia.length; k++) a.i.push(base + ia[k]); g.dispose()
  }
  for (let k = 0; k < layers; k++) {
    const t = k / (layers - 1), s = seed0 + k * 31
    const y = v.H * (0.15 + 0.80 * Math.pow(t, 0.92))
    const r = v.R * Math.pow(1 - t * 0.94, v.taper) * (0.92 + 0.16 * rnd(s))
    // each skirt, then its snow layer (smaller, lifted, drooping with it, uneven coverage: tips carry more than notches, some sectors are bare)
    skirt(a, y, r, v.droop, seg, s, v.ragged, 1, t)
    const cover: number[] = []
    for (let i = 0; i < seg; i++) {
      const tip = i % 2 === 0, w = rnd(s * 3.3 + i * 1.9)
      cover.push((tip ? 0.74 : 0.50) + 0.32 * w * (0.75 + 0.25 * t) - (w < 0.12 ? 0.30 : 0))
    }
    skirt(a, y + r * 0.04, r * 0.96, v.droop * 0.92, seg, s, v.ragged, 2, t, cover, r * 0.035)
  }
  // crown: a tapered needle cone grown out of the top skirt, with a small snow cap on its upper half
  {
    const tL = 1, yL = v.H * 0.95, rL = Math.max(0.1 * v.R, v.R * Math.pow(1 - tL * 0.94, v.taper)) * 1.15, apex = v.H * 1.08, sg = lod === 0 ? 7 : 4
    const cone = (r0: number, y0: number, r1: number, y1: number, part: number) => {
      const base = a.p.length / 3
      for (let i = 0; i < sg; i++) { const an = i / sg * Math.PI * 2; a.p.push(Math.cos(an) * r0, y0, Math.sin(an) * r0); a.part.push(part); a.lay.push(1); a.u.push(0.6) }
      for (let i = 0; i < sg; i++) { const an = i / sg * Math.PI * 2; a.p.push(Math.cos(an) * r1, y1, Math.sin(an) * r1); a.part.push(part); a.lay.push(1); a.u.push(0.6) }
      for (let i = 0; i < sg; i++) { const j = (i + 1) % sg; a.i.push(base + i, base + sg + i, base + j, base + j, base + sg + i, base + sg + j) }
    }
    cone(rL, yL - rL * 0.4, 0.012 * v.R, apex, 1)
    const f = 0.42, ys = yL - rL * 0.4 + (apex - (yL - rL * 0.4)) * f
    cone(rL * (1 - f) * 1.05, ys, 0.014 * v.R, apex + 0.01 * v.H, 2)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(a.p, 3))
  g.setAttribute('aPart', new T.Float32BufferAttribute(a.part, 1))
  g.setAttribute('aLay', new T.Float32BufferAttribute(a.lay, 1))
  g.setAttribute('aU', new T.Float32BufferAttribute(a.u, 1))
  g.setIndex(a.i); g.computeVertexNormals(); g.computeBoundingSphere()
  return g
}

const VERT = `
attribute float aPart; attribute float aLay; attribute float aU; attribute vec2 aInst;
varying vec3 vW; varying vec3 vL; varying vec3 vN; varying float vPart; varying float vLay; varying float vU; varying vec2 vInst;
void main(){
  vec3 p = position;
  if (aPart > 1.5) p.xz *= mix(0.74, 1.0, aInst.y);                          // lighter or heavier snow load per tree
  mat4 mm = modelMatrix * instanceMatrix;
  vec4 w = mm * vec4(p, 1.0); vW = w.xyz; vL = position; vN = normalize(mat3(mm) * normal);
  vPart = aPart; vLay = aLay; vU = aU; vInst = aInst;
  gl_Position = projectionMatrix * viewMatrix * w;
}`
const FRAG = `
precision highp float;
varying vec3 vW; varying vec3 vL; varying vec3 vN; varying float vPart; varying float vLay; varying float vU; varying vec2 vInst;
uniform float uGlow, uPulse, uFogG, uTime, uDetail; uniform vec3 uFogCol;
${NOISE}
void main(){
  vec3 n = normalize(vN); bool back = !gl_FrontFacing; if (back) n = -n;
  vec3 vd = normalize(cameraPosition - vW); float d = length(vW - cameraPosition);
  float detail = (1.0 - smoothstep(22.0, 85.0, d)) * uDetail;
  vec3 key = normalize(vec3(0.50, 0.62, 0.60));                               // cool moon, up and slightly towards the camera
  float lam = clamp(dot(n, key), 0.0, 1.0), wrap = clamp(dot(n, key) * 0.5 + 0.5, 0.0, 1.0);
  float lit = mix(wrap * wrap, lam, 0.55);
  float tint = vInst.x;
  float rr = length(vL.xz), ang = atan(vL.z, vL.x);
  vec3 col;
  if (vPart < 0.5){                                                           // trunk
    col = vec3(0.07, 0.055, 0.07) * (0.5 + lit) + vec3(0.01, 0.03, 0.05);
  } else if (vPart < 1.5){                                                    // foliage: three evergreen hues, mixed per tree and per layer
    vec3 cA = vec3(0.045, 0.200, 0.285), cB = vec3(0.040, 0.250, 0.235), cC = vec3(0.060, 0.235, 0.150);
    vec3 base = mix(mix(cA, cB, smoothstep(0.0, 0.5, tint)), cC, smoothstep(0.55, 1.0, tint) * 0.8);
    base *= 0.66 + 0.36 * vLay + 0.10 * sin(vLay * 17.0 + tint * 9.0);        // upper branches a little brighter, tiers vary
    float needles = vnoise(vec2(ang * 15.0 + vLay * 9.0, rr * 6.0)) * 0.55 + vnoise(vec2(ang * 38.0, rr * 14.0)) * 0.45;
    float tipDark = mix(0.50, 1.0, smoothstep(0.0, 0.55, vU));                // branch roots sit in shade
    vec3 shade = base * 0.42 + vec3(0.012, 0.030, 0.060);
    vec3 sunC = base * 2.1 + vec3(0.02, 0.08, 0.08);
    col = mix(shade, sunC, lit) * mix(1.0, 0.60 + 0.80 * needles, detail) * tipDark;
    if (back) col *= 0.55;                                                    // undersides of the branches: darker, but still teal
    float dust = smoothstep(0.50, 0.90, n.y) * smoothstep(0.35, 1.0, vU) * (0.20 + 0.70 * vnoise(vL.xz * 7.0 + vLay * 5.0)) * vInst.y;
    col = mix(col, vec3(0.52, 0.66, 0.84) * (0.55 + 0.6 * lit), dust * 0.55);  // loose powder caught on the needles
    col += vec3(0.05, 0.38, 0.32) * uGlow * 0.16 * max(n.y, 0.0);             // aurora spill on upward faces
  } else {                                                                    // snow resting on the branches
    vec3 sh = vec3(0.30, 0.42, 0.70), li = vec3(0.90, 0.96, 1.0);
    col = mix(sh, li, lit);
    col += vec3(0.08, 0.30, 0.42) * (1.0 - lit) * 0.35;                       // icy blue in shadow
    col = mix(col, vec3(0.55, 0.80, 0.97), smoothstep(0.6, 1.0, vU) * 0.18);  // slightly bluer at the drooping edges
    float lump = vnoise(vL.xz * 9.0 + vL.y * 3.0);
    col *= 0.90 + 0.18 * lump;
    float sp = step(0.986, h21(floor(vL.xz * 26.0) + floor(vL.y * 11.0))) * detail * (0.35 + 0.6 * uGlow);
    col += vec3(0.80, 0.95, 1.0) * sp;
    if (back) col *= 0.58;
    col += vec3(0.05, 0.34, 0.30) * uGlow * 0.10 * max(n.y, 0.0);
  }
  float rim = pow(1.0 - clamp(dot(n, vd), 0.0, 1.0), 3.0);
  col += vec3(0.22, 0.46, 0.80) * rim * (vPart > 1.5 ? 0.20 : 0.14) * (0.4 + 0.6 * lit);   // moonlit edge: separates a tree from the one behind it
  col = max(col, vec3(0.022, 0.060, 0.082));                                 // never a black silhouette
  float fg = 1.0 - exp(-pow(d * uFogG, 2.0));
  gl_FragColor = vec4(mix(col, uFogCol, fg), 1.0);
}`

export type TreeSet = { update(sc0: number, groundY: number, quality: number): void; dispose(): void; count: number }

export function buildSnowTrees(host: WorldHost, SPAN: number): TreeSet {
  const { T: THREE, scene: world, U, fx } = host
  const NEAR_Z = -52
  // ---- placement: groves around the road, large framing trees close to the track, medium in the middle distance, small far away ----
  type Info = { rank: number; x: number; z: number; s: number; rot: number; v: number; tint: number; snow: number; wk: number; lean: number }
  const infos: Info[] = []
  const GROVES = 30
  for (let g = 0; g < GROVES; g++) {
    const side = hash(g * 17 + 5) < 0.5 ? -1 : 1
    const cx = side * (15.5 + Math.pow(hash(g * 7 + 2), 1.25) * 46), cz = hash(g * 11 + 3) * SPAN
    const n = 2 + Math.floor(hash(g * 13 + 4) * 6)
    for (let k = 0; k < n; k++) {
      const a = hash(g * 31 + k * 3 + 1) * 6.283, rad = Math.sqrt(hash(g * 37 + k * 5 + 2)) * (2.2 + hash(g * 3 + 9) * 4.0)
      let x = cx + Math.cos(a) * rad; const z = (((cz + Math.sin(a) * rad * 1.5) % SPAN) + SPAN) % SPAN
      if (Math.abs(x) < 15) x = side * (15 + hash(g * 41 + k) * 1.5)
      const ex = Math.abs(x), h = hash(g * 53 + k * 7 + 4)
      const zone = ex < 24 ? 1.05 + 0.55 * h : ex < 40 ? 0.72 + 0.38 * h : 0.46 + 0.30 * h             // framing / middle / far
      const r = hash(g * 59 + k * 11 + 6)
      const v = ex > 42 ? (r < 0.5 ? 0 : 3) : r < 0.34 ? 0 : r < 0.62 ? 1 : r < 0.84 ? 2 : 3
      const vs = v === 0 ? 0.78 : v === 2 ? 0.95 : v === 3 ? 1.0 : 0.9                                     // keep the tallest framing trees from dominating the frame
      infos.push({ rank: hash(g * 131 + k * 7 + 3), x, z, s: zone * vs, rot: hash(g * 61 + k * 13) * 6.283, v, tint: hash(g * 67 + k * 17 + 3), snow: 0.15 + 0.85 * hash(g * 71 + k * 19 + 8), wk: 0.85 + 0.35 * hash(g * 73 + k * 23 + 1), lean: (hash(g * 79 + k * 29 + 5) - 0.5) * 0.07 })
    }
  }
  // framing trees: large ones standing just outside the road's shore on both sides, spread along the whole span (never in the highway or hit zone)
  for (let k = 0; k < 18; k++) {
    const side = k % 2 ? 1 : -1, h = hash(k * 91 + 13)
    const x = side * (15.3 + hash(k * 93 + 5) * 5.5), z = ((k / 18) * SPAN + hash(k * 97 + 3) * 5) % SPAN
    const v = h < 0.38 ? 1 : h < 0.7 ? 2 : h < 0.88 ? 0 : 3
    infos.push({ rank: hash(k * 137 + 11), x, z, s: (v === 0 ? 1.05 : 1.45) + 0.55 * hash(k * 99 + 7), rot: hash(k * 101 + 1) * 6.283, v, tint: hash(k * 103 + 9), snow: 0.35 + 0.65 * hash(k * 107 + 2), wk: 0.9 + 0.3 * hash(k * 109 + 4), lean: (hash(k * 113 + 6) - 0.5) * 0.06 })
  }
  // ---- meshes: [variant][lod] ----
  const geos: THREE_NS.BufferGeometry[] = [], mats: THREE_NS.ShaderMaterial[] = []
  const U2 = { ...U, uDetail: { value: 1 } }
  const meshes: { m: THREE_NS.InstancedMesh; attr: THREE_NS.InstancedBufferAttribute; n: number }[][] = []
  const perVariant = VARIANTS.map((_, vi) => infos.filter(i => i.v === vi).length)
  for (let vi = 0; vi < VARIANTS.length; vi++) {
    meshes.push([])
    for (let lod = 0; lod < 2; lod++) {
      const g = treeGeometry(THREE, vi, lod); geos.push(g)
      const cap = Math.max(1, perVariant[vi])
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2); attr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aInst', attr)
      const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: U2, side: THREE.DoubleSide }); mats.push(mat)
      const m = new THREE.InstancedMesh(g, mat, cap); m.frustumCulled = false; m.count = 0; world.add(m)
      meshes[vi].push({ m, attr, n: 0 })
    }
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3()
  return {
    count: infos.length,
    update(sc0, groundY, quality) {
      U2.uDetail.value = quality
      for (const row of meshes) for (const e of row) e.n = 0
      for (const t of infos) {
        if (t.rank > fx.detail) continue                                          // graphics preset: thin the groves (the same trees every frame)
        const z = -SPAN + 6 + ((t.z + sc0) % SPAN)
        const e = meshes[t.v][z > NEAR_Z * fx.lod ? 0 : 1]
        ps.set(t.x, groundY, z); eu.set(t.lean, t.rot, t.lean * 0.7); q.setFromEuler(eu); sc.set(t.s * t.wk, t.s, t.s * t.wk)
        m4.compose(ps, q, sc); e.m.setMatrixAt(e.n, m4)
        e.attr.setXY(e.n, t.tint, t.snow); e.n++
      }
      for (const row of meshes) for (const e of row) { e.m.count = e.n; e.m.instanceMatrix.needsUpdate = true; e.attr.needsUpdate = true }
    },
    dispose() { geos.forEach(g => g.dispose()); mats.forEach(m => m.dispose()); meshes.forEach(r => r.forEach(e => e.m.dispose())) },
  }
}
