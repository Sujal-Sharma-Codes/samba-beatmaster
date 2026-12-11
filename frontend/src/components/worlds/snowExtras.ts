/**
 * Aurora scenery that the evergreen groves (snowTrees.ts) do not cover (V7.1):
 *  - BARE TREES with real branches: a trunk that forks three times into tapering limbs (frost-killed birches / dead spruces), snow lying only on the upward faces
 *  - BOULDERS: rounded, noise-displaced rocks with a snow cap that follows the surface normal and bare dark rock on the steep sides
 *  - ICE SPIKES: clusters of tall frozen needles at the shore, translucent-looking, lit from within a little by the aurora
 *  - GROUND MIST: a low, slowly drifting sheet of cold fog in the valley (atmosphere layer 2)
 *  - SPINDRIFT: wind-blown powder skimming the ground, gusting with the wind (atmosphere layer 2)
 * Everything is instanced or a single draw, built once at full capacity and thinned LIVE by host.fx (detail / layers / particles / lod), so a graphics preset really
 * changes what is drawn. Deterministic: hash() only, no Math.random.
 */
import type * as THREE_NS from 'three'
import { hash } from '../../engine/environment'
import { NOISE } from '../Gl3d'
import type { WorldHost } from '../Gl3d'

// ------------------------------------------------------------------------------------------------ branching geometry
type Acc = { p: number[]; part: number[]; tw: number[]; i: number[] }
/** A tapered 4-sided limb from a to b (radius r0 -> r1). `tw` is the 0..1 position along the whole tree's branch hierarchy (thicker = lower). */
function limb(a: Acc, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r0: number, r1: number, level: number) {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, len = Math.hypot(dx, dy, dz) || 1
  // any vector not parallel to the limb, then two perpendiculars
  let ux = 0, uy = 1, uz = 0; if (Math.abs(dy) / len > 0.9) { ux = 1; uy = 0 }
  let px = dy * uz - dz * uy, py = dz * ux - dx * uz, pz = dx * uy - dy * ux; const pl = Math.hypot(px, py, pz) || 1; px /= pl; py /= pl; pz /= pl
  const qx = (dy * pz - dz * py) / len, qy = (dz * px - dx * pz) / len, qz = (dx * py - dy * px) / len
  const base = a.p.length / 3
  for (let k = 0; k < 4; k++) {
    const an = k / 4 * Math.PI * 2 + Math.PI / 4, c = Math.cos(an), s = Math.sin(an)
    const ox = px * c + qx * s, oy = py * c + qy * s, oz = pz * c + qz * s
    a.p.push(x0 + ox * r0, y0 + oy * r0, z0 + oz * r0); a.part.push(level); a.tw.push(0)
    a.p.push(x1 + ox * r1, y1 + oy * r1, z1 + oz * r1); a.part.push(level); a.tw.push(1)
  }
  for (let k = 0; k < 4; k++) { const j = (k + 1) % 4; const a0 = base + k * 2, a1 = base + k * 2 + 1, b0 = base + j * 2, b1 = base + j * 2 + 1; a.i.push(a0, a1, b0, b0, a1, b1) }
}
const rnd = (s: number) => { const v = Math.sin(s * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v) }

/** A bare tree: trunk forks into limbs, each forks again, then twigs. `variant` changes proportions (0 slim birch, 1 gnarled spruce snag). */
export function bareTreeGeometry(T: typeof THREE_NS, variant: number, lod: number): THREE_NS.BufferGeometry {
  const a: Acc = { p: [], part: [], tw: [], i: [] }
  const H = variant === 0 ? 5.2 : 4.4, R = variant === 0 ? 0.11 : 0.16
  const maxLevel = lod === 0 ? 3 : 2
  const grow = (x: number, y: number, z: number, dx: number, dy: number, dz: number, len: number, r: number, level: number, seed: number) => {
    const ex = x + dx * len, ey = y + dy * len, ez = z + dz * len
    limb(a, x, y, z, ex, ey, ez, r, r * (level >= maxLevel ? 0.25 : 0.62), level)
    if (level >= maxLevel) return
    const kids = level === 0 ? (variant === 0 ? 3 : 4) : 2
    for (let k = 0; k < kids; k++) {
      const s = seed * 7.13 + k * 3.7 + level * 11.1
      const spread = (variant === 0 ? 0.55 : 0.85) + 0.35 * rnd(s), an = rnd(s + 1.7) * Math.PI * 2 + k * (Math.PI * 2 / kids)
      // child direction: tilted away from the parent by `spread`, around the parent axis
      let nx = dx + Math.cos(an) * spread, ny = dy * (variant === 0 ? 0.9 : 0.55) + 0.25 + 0.2 * rnd(s + 4.1), nz = dz + Math.sin(an) * spread
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl
      const t = level === 0 ? 0.55 + 0.4 * rnd(s + 2.3) : 0.6 + 0.4 * rnd(s + 2.3)
      grow(x + dx * len * t, y + dy * len * t, z + dz * len * t, nx, ny, nz, len * (level === 0 ? 0.62 : 0.66), r * 0.55, level + 1, s)
    }
  }
  grow(0, 0, 0, 0.03 * (variant ? 1 : -1), 1, 0.02, H * 0.55, R, 0, 3 + variant * 19)
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(a.p, 3)); g.setAttribute('aLevel', new T.Float32BufferAttribute(a.part, 1)); g.setAttribute('aTw', new T.Float32BufferAttribute(a.tw, 1))
  g.setIndex(a.i); g.computeVertexNormals(); g.computeBoundingSphere()
  return g
}

/** A rounded boulder: an icosahedron pushed around by layered value noise, flattened a little on the bottom. */
export function boulderGeometry(T: typeof THREE_NS, seed: number, detail: number): THREE_NS.BufferGeometry {
  const g = new T.IcosahedronGeometry(1, detail)
  const p = g.attributes.position as THREE_NS.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    const n = 0.62 * rnd(Math.floor((x + 2) * 3.1 + seed) * 1.7 + Math.floor((y + 2) * 2.9) * 5.3 + Math.floor((z + 2) * 3.3) * 9.1) + 0.38 * Math.sin(x * 2.3 + seed) * Math.cos(z * 2.1 + seed * 1.7)
    const k = 0.78 + 0.34 * n
    p.setXYZ(i, x * k * 1.15, (y < 0 ? y * 0.45 : y * 0.85) * k, z * k)
  }
  g.computeVertexNormals(); g.computeBoundingSphere()
  return g
}

/** A cluster of ice needles (one geometry): a tall central spike and several leaning ones, 5-sided. */
export function iceSpikeGeometry(T: typeof THREE_NS): THREE_NS.BufferGeometry {
  const parts: THREE_NS.BufferGeometry[] = []
  const spec: [number, number, number, number, number][] = [[0, 0, 1.0, 2.6, 0.0], [0.5, 0.2, 0.55, 1.5, 0.35], [-0.45, -0.25, 0.6, 1.7, -0.3], [0.2, -0.55, 0.4, 1.1, 0.2], [-0.3, 0.5, 0.35, 0.9, -0.15]]
  for (const [x, z, r, h, lean] of spec) {
    const c = new T.ConeGeometry(0.34 * r, h, 5, 1, false); c.translate(0, h / 2, 0); c.rotateZ(lean); c.rotateX(lean * 0.6); c.translate(x, 0, z)
    parts.push(c.toNonIndexed())
  }
  const pos: number[] = []; for (const c of parts) { pos.push(...Array.from(c.attributes.position.array)); c.dispose() }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); g.computeBoundingSphere()
  return g
}

// ------------------------------------------------------------------------------------------------ shaders
const COMMON_FOG = `uniform float uGlow, uPulse, uFogG; uniform vec3 uFogCol;`
const BARE_VERT = `
attribute float aLevel; attribute float aTw; attribute vec2 aInst; varying vec3 vW; varying vec3 vN; varying float vLevel; varying vec2 vInst;
void main(){
  mat4 mm = modelMatrix * instanceMatrix; vec4 w = mm * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(mm) * normal); vLevel = aLevel; vInst = aInst;
  gl_Position = projectionMatrix * viewMatrix * w;
}`
const BARE_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vN; varying float vLevel; varying vec2 vInst;
${COMMON_FOG}
${NOISE}
void main(){
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
  vec3 key = normalize(vec3(0.50, 0.62, 0.60));
  float lit = clamp(dot(n, key) * 0.5 + 0.5, 0.0, 1.0);
  vec3 bark = mix(vec3(0.10, 0.085, 0.12), vec3(0.30, 0.30, 0.36), vInst.x);               // dark violet-brown wood, some trees pale (birch)
  bark = mix(bark, bark * 1.6, step(0.62, vInst.x) * (0.5 + 0.5 * vnoise(vec2(vW.y * 3.0, vLevel))));
  vec3 col = bark * (0.55 + 1.5 * lit) + vec3(0.012, 0.03, 0.06);
  float up = smoothstep(0.25, 0.85, n.y) * mix(0.35, 1.0, vInst.y);                         // snow only where a limb faces up, and thicker on the lower, wider limbs
  col = mix(col, vec3(0.62, 0.74, 0.92) * (0.55 + 0.55 * lit), up * (1.0 - 0.18 * vLevel));
  float d = length(vW - cameraPosition), rim = pow(1.0 - clamp(dot(n, normalize(cameraPosition - vW)), 0.0, 1.0), 3.0);
  col += vec3(0.20, 0.42, 0.78) * rim * 0.18 + vec3(0.04, 0.30, 0.26) * uGlow * 0.10 * max(n.y, 0.0);
  col = max(col, vec3(0.03, 0.06, 0.09));
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0);
}`
const ROCK_VERT = `
attribute vec2 aInst; varying vec3 vW; varying vec3 vN; varying vec3 vL; varying vec2 vInst;
void main(){
  mat4 mm = modelMatrix * instanceMatrix; vec4 w = mm * vec4(position, 1.0); vW = w.xyz; vL = position; vN = normalize(mat3(mm) * normal); vInst = aInst;
  gl_Position = projectionMatrix * viewMatrix * w;
}`
const ROCK_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vN; varying vec3 vL; varying vec2 vInst; uniform float uRich;
${COMMON_FOG}
${NOISE}
void main(){
  vec3 n = normalize(vN);
  float d = length(vW - cameraPosition);
  float fine = uRich * (1.0 - smoothstep(20.0, 90.0, d));
  vec3 pn = normalize(n + (vec3(vnoise(vL.xz * 5.0 + vL.y * 2.0), vnoise(vL.xz * 5.0 + 4.0), vnoise(vL.zy * 5.0 + 9.0)) - 0.5) * 0.55 * fine);
  vec3 key = normalize(vec3(0.50, 0.62, 0.60));
  float lit = clamp(dot(pn, key), 0.0, 1.0);
  float strata = 0.5 + 0.5 * sin(vL.y * 6.0 + fbm(vL.xz * 2.0) * 5.0);
  vec3 rock = mix(vec3(0.09, 0.10, 0.16), vec3(0.24, 0.25, 0.33), 0.45 * strata + 0.45 * fbm(vL.xz * 3.0 + vInst.x * 9.0));
  float acc = pn.y * 1.05 + (fbm(vL.xz * 2.2 + vInst.x * 5.0) - 0.5) * 0.35 - 0.25 + vInst.y * 0.30;
  float snow = smoothstep(0.32, 0.46, acc);
  vec3 sc = mix(vec3(0.36, 0.48, 0.74), vec3(0.88, 0.95, 1.0), lit);
  vec3 col = mix(rock * (0.5 + 1.9 * lit) + vec3(0.02, 0.04, 0.09), sc, snow);
  col += vec3(0.20, 0.40, 0.75) * pow(1.0 - clamp(dot(pn, normalize(cameraPosition - vW)), 0.0, 1.0), 3.0) * 0.16 + vec3(0.04, 0.26, 0.24) * uGlow * 0.12 * max(pn.y, 0.0);
  col = max(col, vec3(0.03, 0.055, 0.085));
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0);
}`
const ICE_VERT = `varying vec3 vW; varying vec3 vL; void main(){ mat4 mm = modelMatrix * instanceMatrix; vec4 w = mm * vec4(position, 1.0); vW = w.xyz; vL = position; gl_Position = projectionMatrix * viewMatrix * w; }`
const ICE_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vL;
${COMMON_FOG}
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); vec3 vd = normalize(cameraPosition - vW);
  float fres = pow(1.0 - abs(dot(n, vd)), 2.0), lit = clamp(0.4 + 0.6 * dot(n, normalize(vec3(0.5, 0.6, 0.6))), 0.0, 1.0);
  vec3 col = mix(vec3(0.03, 0.10, 0.20), vec3(0.28, 0.62, 0.86), lit) + vec3(0.25, 0.85, 0.95) * fres * (0.25 + 0.55 * uGlow + 0.35 * uPulse) + vec3(0.55, 0.85, 1.0) * smoothstep(0.55, 1.0, vL.y / 2.6) * 0.22;
  float d = length(vW - cameraPosition);
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0);
}`
const MIST_VERT = `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const MIST_FRAG = `
precision highp float; varying vec3 vW; uniform float uScroll, uTime, uWind, uAmt, uMotion; uniform vec3 uFogCol;
${NOISE}
void main(){
  float d = length(vW - cameraPosition);
  vec2 p = vec2(vW.x * 0.045 + uTime * 0.012 * uMotion * (0.6 + uWind), (vW.z - uScroll) * 0.030);
  float m = fbm(p) * 0.65 + fbm(p * 2.3 + 5.0 + uTime * 0.02 * uMotion) * 0.35;
  float body = smoothstep(0.38, 0.78, m);
  float valley = smoothstep(7.0, 22.0, abs(vW.x)) * (1.0 - smoothstep(70.0, 190.0, abs(vW.x)));   // pooled beside the road and over the lake shores, thin on the road itself
  float a = body * (0.10 + 0.55 * valley) * (1.0 - smoothstep(120.0, 380.0, d)) * smoothstep(4.0, 26.0, d) * uAmt;
  gl_FragColor = vec4(mix(vec3(0.10, 0.20, 0.34), uFogCol * 1.6 + vec3(0.04, 0.08, 0.12), 0.55) , a);
}`
const DRIFT_VERT = `
attribute vec4 aSeed; uniform float uTime, uWind, uCount, uGround, uScale, uMotion; varying float vA;
void main(){
  float u = fract(aSeed.y + uTime * (0.05 + 0.10 * uWind) * (0.6 + aSeed.z));
  float x = (aSeed.x - 0.5) * 80.0 + (u - 0.5) * 60.0 * (0.5 + uWind);
  float z = -2.0 - aSeed.w * 70.0;
  float y = uGround + 0.15 + aSeed.z * 1.1 + 0.25 * sin(uTime * 1.3 + aSeed.x * 40.0) * uMotion;
  vec4 mv = viewMatrix * vec4(x, y, z, 1.0); gl_Position = projectionMatrix * mv;
  float vis = step(float(gl_VertexID), uCount - 0.5) * uMotion;
  vA = vis * (0.20 + 0.45 * uWind) * smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.85, 1.0, u)) * smoothstep(8.0, 20.0, abs(x) + 3.0);
  gl_PointSize = max(1.2, uScale * 16.0 / -mv.z);
}`
const DRIFT_FRAG = `precision mediump float; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(0.70, 0.84, 1.0) * (1.0 - smoothstep(0.0, 1.0, d)) * vA, 1.0); }`

export type SnowExtras = { update(sc0: number, groundY: number, time: number, wind: number, scale: number, motion: number): void; dispose(): void }

export function buildSnowExtras(host: WorldHost, SPAN: number): SnowExtras {
  const { T: THREE, scene: world, U, fx } = host
  const geos: THREE_NS.BufferGeometry[] = [], mats: THREE_NS.Material[] = [], objs: THREE_NS.Object3D[] = []
  const track = <O extends THREE_NS.Object3D>(o: O) => { objs.push(o); world.add(o); return o }
  const uRich = { value: 1 }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3()
  type Item = { x: number; z: number; s: number; rot: number; a: number; b: number; rank: number; extra: number }
  const place = (n: number, salt: number, minX: number, maxX: number, size: (h: number) => number): Item[] => {
    const out: Item[] = []
    for (let i = 0; i < n; i++) {
      const side = hash(i * 13 + salt) < 0.5 ? -1 : 1
      const ex = minX + Math.pow(hash(i * 7 + salt + 3), 1.4) * (maxX - minX)
      out.push({ x: side * ex, z: hash(i * 11 + salt + 5) * SPAN, s: size(hash(i * 17 + salt + 9)), rot: hash(i * 19 + salt + 1) * 6.283, a: hash(i * 23 + salt + 2), b: hash(i * 29 + salt + 6), rank: hash(i * 31 + salt + 8), extra: hash(i * 37 + salt + 4) })
    }
    return out
  }
  const make = (geo: THREE_NS.BufferGeometry, mat: THREE_NS.ShaderMaterial, cap: number, withInst: boolean) => {
    geos.push(geo); mats.push(mat)
    let attr: THREE_NS.InstancedBufferAttribute | null = null
    if (withInst) { attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2); attr.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aInst', attr) }
    const m = track(new THREE.InstancedMesh(geo, mat, cap)); m.frustumCulled = false; m.count = 0
    return { m, attr }
  }
  const U2 = { ...U, uRich }

  // ---- bare trees: 2 species x 2 LODs, set among the groves, never on the road
  const treeItems = place(26, 400, 17, 62, h => 1.1 + 0.9 * h)
  const bareMats = [0, 1].map(() => new THREE.ShaderMaterial({ vertexShader: BARE_VERT, fragmentShader: BARE_FRAG, uniforms: U2, side: THREE.DoubleSide }))
  const bare = [0, 1].map(v => [0, 1].map(lod => make(bareTreeGeometry(THREE, v, lod), bareMats[v], Math.max(1, treeItems.length), true)))

  // ---- boulders: three shapes, near the road edge and scattered over the shores
  const rockItems = place(64, 500, 14, 58, h => 0.8 + 2.4 * Math.pow(h, 1.6))
  const rockMat = new THREE.ShaderMaterial({ vertexShader: ROCK_VERT, fragmentShader: ROCK_FRAG, uniforms: U2 })
  const rocks = [0, 1, 2].map(v => make(boulderGeometry(THREE, v * 3.7 + 1, 2), rockMat, rockItems.length, true))

  // ---- ice spikes: clusters on the shore
  const iceItems = place(22, 600, 13.5, 40, h => 0.9 + 1.5 * h)
  const iceMat = new THREE.ShaderMaterial({ vertexShader: ICE_VERT, fragmentShader: ICE_FRAG, uniforms: U2 })
  const ice = make(iceSpikeGeometry(THREE), iceMat, iceItems.length, false)

  // ---- ground mist (layer 2): one big transparent sheet just above the snow
  const mistU = { uScroll: { value: 0 }, uTime: U.uTime, uWind: { value: 0.3 }, uAmt: { value: 1 }, uMotion: { value: 1 }, uFogCol: U.uFogCol }
  const mistMat = new THREE.ShaderMaterial({ vertexShader: MIST_VERT, fragmentShader: MIST_FRAG, uniforms: mistU, transparent: true, depthWrite: false })
  const mist = track(new THREE.Mesh(new THREE.PlaneGeometry(700, 560, 1, 1), mistMat)); mist.rotation.x = -Math.PI / 2; mist.frustumCulled = false; mist.renderOrder = 2
  geos.push(mist.geometry); mats.push(mistMat)

  // ---- spindrift (layer 2): wind-blown powder skimming the ground
  const DRIFT = 220
  const dSeed = new Float32Array(DRIFT * 4)
  for (let i = 0; i < DRIFT; i++) dSeed.set([hash(i + 811), hash(i + 853), hash(i + 907), hash(i + 971)], i * 4)
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DRIFT * 3), 3)); dg.setAttribute('aSeed', new THREE.BufferAttribute(dSeed, 4))
  const driftU = { uTime: U.uTime, uWind: { value: 0.3 }, uCount: { value: DRIFT }, uGround: { value: -1.6 }, uScale: { value: 1 }, uMotion: { value: 1 } }
  const driftMat = new THREE.ShaderMaterial({ vertexShader: DRIFT_VERT, fragmentShader: DRIFT_FRAG, uniforms: driftU, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending })
  const drift = track(new THREE.Points(dg, driftMat)); drift.frustumCulled = false; drift.renderOrder = 4
  geos.push(dg); mats.push(driftMat)

  const zOf = (it: Item, sc0: number) => -SPAN + 6 + ((it.z + sc0) % SPAN)
  return {
    update(sc0, groundY, time, wind, scale, motion) {
      uRich.value = fx.rich ? 1 : 0
      const near = -52 * fx.lod
      // bare trees
      for (const row of bare) for (const e of row) e.m.count = 0
      const cnt = [[0, 0], [0, 0]]
      for (const it of treeItems) {
        if (it.rank > fx.detail) continue
        const v = it.a < 0.55 ? 0 : 1, z = zOf(it, sc0), lod = z > near ? 0 : 1, e = bare[v][lod], k = cnt[v][lod]++
        ps.set(it.x, groundY - 0.05, z); eu.set((it.b - 0.5) * 0.08, it.rot, (it.extra - 0.5) * 0.08); q.setFromEuler(eu); sc.set(it.s, it.s * (0.9 + 0.3 * it.extra), it.s)
        m4.compose(ps, q, sc); e.m.setMatrixAt(k, m4); e.attr!.setXY(k, it.b, 0.3 + 0.7 * it.extra); e.m.count = k + 1
      }
      for (const row of bare) for (const e of row) { e.m.instanceMatrix.needsUpdate = true; e.attr!.needsUpdate = true }
      // boulders
      const rc = [0, 0, 0]; rocks.forEach(r => { r.m.count = 0 })
      for (const it of rockItems) {
        if (it.rank > fx.detail) continue
        const v = Math.min(2, Math.floor(it.a * 3)), e = rocks[v], k = rc[v]++
        ps.set(it.x, groundY + it.s * 0.18, zOf(it, sc0)); eu.set(0, it.rot, 0); q.setFromEuler(eu); sc.set(it.s, it.s * (0.7 + 0.5 * it.extra), it.s * (0.8 + 0.4 * it.b))
        m4.compose(ps, q, sc); e.m.setMatrixAt(k, m4); e.attr!.setXY(k, it.b * 10, it.extra); e.m.count = k + 1
      }
      rocks.forEach(r => { r.m.instanceMatrix.needsUpdate = true; r.attr!.needsUpdate = true })
      // ice spikes
      let ic = 0
      for (const it of iceItems) {
        if (it.rank > fx.detail) continue
        ps.set(it.x, groundY - 0.1, zOf(it, sc0)); eu.set(0, it.rot, 0); q.setFromEuler(eu); sc.set(it.s, it.s, it.s)
        m4.compose(ps, q, sc); ice.m.setMatrixAt(ic++, m4)
      }
      ice.m.count = ic; ice.m.instanceMatrix.needsUpdate = true
      // atmosphere layer 2: mist and spindrift
      mist.visible = fx.layers >= 2; drift.visible = fx.layers >= 2 && fx.particles > 0.2
      mist.position.set(0, groundY + 0.35, -280); mistU.uScroll.value = sc0; mistU.uWind.value = wind; mistU.uMotion.value = motion
      driftU.uGround.value = groundY; driftU.uWind.value = wind; driftU.uCount.value = Math.round(DRIFT * Math.min(1, fx.particles)); driftU.uScale.value = scale; driftU.uMotion.value = motion
      void time
    },
    dispose() { objs.forEach(o => world.remove(o)); geos.forEach(g => g.dispose()); mats.forEach(m => m.dispose()); bare.forEach(r => r.forEach(e => e.m.dispose())); rocks.forEach(r => r.m.dispose()); ice.m.dispose() },
  }
}
