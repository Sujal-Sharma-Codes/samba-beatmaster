/**
 * Cosmos scenery that the flora set (cosmicFlora.ts) does not cover (V7.1):
 *  - CRYSTAL SPIRES: tall clusters of faceted hexagonal prisms (a central needle with leaning satellites) rising from the shore. Each has a hue from the
 *    Cosmic palette (cyan, violet, magenta), an inner glow that is brightest toward the tip, internal veins, and brightens on the beat (never a flash).
 *  - GLOW JELLIES: slow drifting lantern creatures (a translucent dome with a fringe of trailing tendrils that sway in the vertex shader). They bob in the air above the shore.
 *  - LUMINOUS MIST: pools of low, additive, bioluminescent haze in cyan / violet / magenta that drift along the valley (atmosphere layer 2).
 * Built once at full capacity, thinned live by host.fx (detail, layers, rich), instanced, deterministic (hash only). Keeps the Cosmic Violet identity: purple, cyan, magenta.
 */
import type * as THREE_NS from 'three'
import { hash } from '../../engine/environment'
import { NOISE } from '../Gl3d'
import type { WorldHost } from '../Gl3d'
import { terrH } from './cosmicTerrain'

const rnd = (s: number) => { const v = Math.sin(s * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v) }

/** One spire cluster as a single non-indexed geometry (flat facets). `aTw` is the height 0..1 of the vertex inside its own prism. */
export function spireGeometry(T: typeof THREE_NS): THREE_NS.BufferGeometry {
  const pos: number[] = [], tw: number[] = []
  const prism = (x: number, z: number, r: number, h: number, leanX: number, leanZ: number, seed: number) => {
    // hexagonal shaft + a pointed, slightly off-centre tip
    const rr = (i: number) => r * (0.9 + 0.2 * rnd(seed + i * 3.3)), tipH = h * 0.22, bodyH = h - tipH
    const ring = (y: number, k: number) => Array.from({ length: 6 }, (_, i) => { const a = i / 6 * Math.PI * 2 + seed; const rad = rr(i) * k; return [x + leanX * y + Math.cos(a) * rad, y, z + leanZ * y + Math.sin(a) * rad] as [number, number, number] })
    const b = ring(0, 1.0), m = ring(bodyH, 0.86), tip: [number, number, number] = [x + leanX * h + r * 0.1, h, z + leanZ * h]
    const tri = (p: [number, number, number], q: [number, number, number], s: [number, number, number], t0: number, t1: number, t2: number) => { pos.push(...p, ...q, ...s); tw.push(t0, t1, t2) }
    for (let i = 0; i < 6; i++) {
      const j = (i + 1) % 6
      tri(b[i], b[j], m[i], 0, 0, bodyH / h); tri(b[j], m[j], m[i], 0, bodyH / h, bodyH / h)
      tri(m[i], m[j], tip, bodyH / h, bodyH / h, 1)
    }
  }
  prism(0, 0, 0.42, 5.2, 0.02, 0.0, 1.0)
  prism(0.75, 0.25, 0.28, 3.1, 0.22, 0.08, 2.0)
  prism(-0.7, -0.3, 0.30, 3.5, -0.18, -0.06, 3.0)
  prism(0.25, -0.75, 0.20, 2.0, 0.12, -0.2, 4.0)
  prism(-0.35, 0.7, 0.18, 1.7, -0.1, 0.2, 5.0)
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('aTw', new T.Float32BufferAttribute(tw, 1))
  g.computeVertexNormals(); g.computeBoundingSphere()
  return g
}

/** A jelly: half-sphere dome with 9 tendrils hanging from its rim. `aTw` is 0 on the dome, rises to 1 at the tendril tips. */
export function jellyGeometry(T: typeof THREE_NS): THREE_NS.BufferGeometry {
  const dome = new T.SphereGeometry(1, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed()
  const pos: number[] = Array.from(dome.attributes.position.array), tw: number[] = new Array(pos.length / 3).fill(0)
  dome.dispose()
  const N = 9
  for (let k = 0; k < N; k++) {
    const a = k / N * Math.PI * 2, x0 = Math.cos(a) * 0.86, z0 = Math.sin(a) * 0.86, len = 2.2 + 1.6 * rnd(k * 3.7), w = 0.05
    const segs = 5
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs, t1 = (s + 1) / segs
      const p = (t: number, side: number) => [x0 * (1 - 0.25 * t) + Math.cos(a + Math.PI / 2) * w * side * (1 - t), -t * len, z0 * (1 - 0.25 * t) + Math.sin(a + Math.PI / 2) * w * side * (1 - t)]
      const A = p(t0, -1), B = p(t0, 1), C = p(t1, -1), D = p(t1, 1)
      pos.push(...A, ...B, ...C, ...B, ...D, ...C); tw.push(t0, t0, t1, t0, t1, t1)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('aTw', new T.Float32BufferAttribute(tw, 1))
  g.computeVertexNormals(); g.computeBoundingSphere()
  return g
}

const SPIRE_VERT = `
attribute float aTw; attribute float aHue; varying vec3 vW; varying vec3 vL; varying float vTw; varying float vHue;
void main(){ mat4 mm = modelMatrix * instanceMatrix; vec4 w = mm * vec4(position, 1.0); vW = w.xyz; vL = position; vTw = aTw; vHue = aHue; gl_Position = projectionMatrix * viewMatrix * w; }`
const SPIRE_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vL; varying float vTw; varying float vHue;
uniform float uGlow, uPulse, uFogG, uRich; uniform vec3 uFogCol;
${NOISE}
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); vec3 vd = normalize(cameraPosition - vW);
  float fres = pow(1.0 - abs(dot(n, vd)), 2.0), lit = clamp(0.35 + 0.65 * dot(n, normalize(vec3(-0.5, 0.6, 0.6))), 0.0, 1.0);
  vec3 cy = vec3(0.10, 0.85, 1.0), vi = vec3(0.50, 0.28, 1.0), mg = vec3(1.0, 0.28, 0.78);
  vec3 hue = vHue < 0.5 ? mix(cy, vi, vHue * 2.0) : mix(vi, mg, (vHue - 0.5) * 2.0);
  float vein = uRich * smoothstep(0.55, 0.95, vnoise(vec2(vL.y * 2.4 + vHue * 9.0, atan(vL.z, vL.x) * 3.0))) * 0.35;
  float beat = 0.35 + 0.45 * uGlow + 0.55 * uPulse;
  vec3 col = hue * 0.16 * (0.5 + lit) + hue * (0.18 + 0.85 * vTw * vTw) * beat * 0.9 + hue * fres * 0.7 * beat + vec3(1.0, 0.95, 1.0) * smoothstep(0.82, 1.0, vTw) * 0.35 * beat + hue * vein * beat;
  float d = length(vW - cameraPosition);
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0);
}`
const JELLY_VERT = `
attribute float aTw; attribute float aHue; uniform float uTime, uMotion; varying vec3 vW; varying float vTw; varying float vHue; varying vec3 vN;
void main(){
  vec3 p = position;
  float sw = sin(uTime * 1.3 + aHue * 20.0 + p.y * 1.7) * 0.35 * aTw * aTw * uMotion;       // tendrils trail and sway, the dome stays still
  p.x += sw; p.z += cos(uTime * 1.1 + aHue * 13.0 + p.y * 1.3) * 0.30 * aTw * aTw * uMotion;
  mat4 mm = modelMatrix * instanceMatrix; vec4 w = mm * vec4(p, 1.0); vW = w.xyz; vTw = aTw; vHue = aHue; vN = normalize(mat3(mm) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`
const JELLY_FRAG = `
precision highp float; varying vec3 vW; varying float vTw; varying float vHue; varying vec3 vN;
uniform float uGlow, uPulse, uFogG; uniform vec3 uFogCol;
void main(){
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n; vec3 vd = normalize(cameraPosition - vW);
  float fres = pow(1.0 - clamp(dot(n, vd), 0.0, 1.0), 2.0);
  vec3 a = vec3(0.18, 0.90, 1.0), b = vec3(1.0, 0.35, 0.85), hue = mix(a, b, vHue);
  float beat = 0.45 + 0.4 * uGlow + 0.7 * uPulse;
  vec3 col = hue * (0.20 + 0.45 * fres) * beat * (vTw < 0.01 ? 1.0 : 0.55 + 0.7 * (1.0 - vTw)) + vec3(1.0) * (vTw < 0.01 ? 0.05 : 0.0) * fres;
  float d = length(vW - cameraPosition);
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0);
}`
const GMIST_VERT = `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const GMIST_FRAG = `
precision highp float; varying vec3 vW; uniform float uScroll, uTime, uMotion, uGlow, uPulse, uAmt;
${NOISE}
void main(){
  float d = length(vW - cameraPosition);
  vec2 p = vec2(vW.x * 0.05 + uTime * 0.010 * uMotion, (vW.z - uScroll) * 0.032);
  float m = fbm(p) * 0.65 + fbm(p * 2.2 + 3.0 - uTime * 0.016 * uMotion) * 0.35;
  float body = smoothstep(0.42, 0.80, m);
  float side = smoothstep(8.0, 20.0, abs(vW.x)) * (1.0 - smoothstep(80.0, 200.0, abs(vW.x)));
  float zone = clamp(0.5 + 0.5 * sin(vW.x * 0.05 + (vW.z - uScroll) * 0.02), 0.0, 1.0);
  vec3 c = mix(mix(vec3(0.05, 0.55, 0.85), vec3(0.40, 0.20, 0.90), smoothstep(0.0, 0.55, zone)), vec3(0.85, 0.18, 0.62), smoothstep(0.5, 1.0, zone));
  float a = body * (0.04 + 0.34 * side) * (1.0 - smoothstep(110.0, 360.0, d)) * smoothstep(5.0, 28.0, d) * uAmt * (0.55 + 0.35 * uGlow + 0.2 * uPulse);
  gl_FragColor = vec4(c * a * 1.6, 1.0);
}`

export type CosmicExtras = { update(sc0: number, groundY: number, time: number, motion: number): void; dispose(): void }

export function buildCosmicExtras(host: WorldHost, SPAN: number): CosmicExtras {
  const { T: THREE, scene: world, U, fx } = host
  const disposables: { dispose(): void }[] = [], objs: THREE_NS.Object3D[] = []
  const keep = <A extends { dispose(): void }>(x: A): A => { disposables.push(x); return x }
  const uRich = { value: 1 }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3()
  const hueAttr = (g: THREE_NS.BufferGeometry, hues: number[]) => g.setAttribute('aHue', new THREE.InstancedBufferAttribute(new Float32Array(hues), 1))

  // spires: on the shores, big ones further out so they frame the valley
  const SPIRES = 26
  const sp = Array.from({ length: SPIRES }, (_, i) => {
    const side = hash(i * 13 + 700) < 0.5 ? -1 : 1
    return { x: side * (13 + Math.pow(hash(i * 7 + 703), 1.3) * 46), z: hash(i * 11 + 705) * SPAN, s: 0.7 + 1.5 * Math.pow(hash(i * 17 + 709), 1.5), rot: hash(i * 19 + 711) * 6.283, hue: hash(i * 23 + 713), rank: hash(i * 29 + 717) }
  })
  const spireG = keep(spireGeometry(THREE)); hueAttr(spireG, sp.map(s => s.hue))
  const spireMat = keep(new THREE.ShaderMaterial({ vertexShader: SPIRE_VERT, fragmentShader: SPIRE_FRAG, uniforms: { ...U, uRich }, side: THREE.DoubleSide }))
  const spires = new THREE.InstancedMesh(spireG, spireMat, SPIRES); spires.frustumCulled = false; spires.count = 0; world.add(spires); objs.push(spires)

  // jellies
  const JELLIES = 14
  const jl = Array.from({ length: JELLIES }, (_, i) => {
    const side = hash(i * 13 + 800) < 0.5 ? -1 : 1
    return { x: side * (9 + hash(i * 7 + 803) * 34), z: hash(i * 11 + 805) * SPAN, y: 2.4 + hash(i * 17 + 809) * 4.5, s: 0.45 + 0.7 * hash(i * 19 + 811), ph: hash(i * 23 + 813) * 6.283, hue: hash(i * 29 + 817), rank: hash(i * 31 + 819) }
  })
  const jellyG = keep(jellyGeometry(THREE)); hueAttr(jellyG, jl.map(j => j.hue))
  const jU = { ...U, uMotion: { value: 1 } }
  const jellyMat = keep(new THREE.ShaderMaterial({ vertexShader: JELLY_VERT, fragmentShader: JELLY_FRAG, uniforms: jU, side: THREE.DoubleSide }))
  const jellies = new THREE.InstancedMesh(jellyG, jellyMat, JELLIES); jellies.frustumCulled = false; jellies.count = 0; world.add(jellies); objs.push(jellies)

  // luminous mist
  const mU = { uScroll: { value: 0 }, uTime: U.uTime, uMotion: { value: 1 }, uGlow: U.uGlow, uPulse: U.uPulse, uAmt: { value: 1 } }
  const mistMat = keep(new THREE.ShaderMaterial({ vertexShader: GMIST_VERT, fragmentShader: GMIST_FRAG, uniforms: mU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
  const mist = new THREE.Mesh(keep(new THREE.PlaneGeometry(700, 560, 1, 1)), mistMat); mist.rotation.x = -Math.PI / 2; mist.frustumCulled = false; mist.renderOrder = 2; world.add(mist); objs.push(mist)

  const zOf = (z0: number, sc0: number) => -SPAN + 6 + ((z0 + sc0) % SPAN)
  return {
    update(sc0, groundY, time, motion) {
      uRich.value = fx.rich ? 1 : 0
      let n = 0
      for (const s of sp) {
        if (s.rank > fx.detail) continue
        const z = zOf(s.z, sc0)
        ps.set(s.x, groundY + terrH(s.x, s.z + 6) - 0.15, z); eu.set(0, s.rot, 0); q.setFromEuler(eu); sc.set(s.s, s.s * 1.15, s.s)
        m4.compose(ps, q, sc); spires.setMatrixAt(n++, m4)
      }
      spires.count = n; spires.instanceMatrix.needsUpdate = true
      let k = 0
      for (const j of jl) {
        if (j.rank > fx.detail) continue
        const z = zOf(j.z, sc0), bob = Math.sin(time * 0.7 * motion + j.ph) * 0.45 * motion, pulse = 1 + 0.10 * Math.sin(time * 1.6 * motion + j.ph) * motion
        ps.set(j.x + Math.sin(time * 0.3 * motion + j.ph) * 0.8 * motion, groundY + j.y + bob, z); eu.set(0, j.ph, 0); q.setFromEuler(eu); sc.set(j.s * pulse, j.s * (2 - pulse), j.s * pulse)
        m4.compose(ps, q, sc); jellies.setMatrixAt(k++, m4)
      }
      jellies.count = k; jellies.instanceMatrix.needsUpdate = true; jU.uMotion.value = motion
      mist.visible = fx.layers >= 2; mist.position.set(0, groundY + 0.4, -280); mU.uScroll.value = sc0; mU.uMotion.value = motion
    },
    dispose() { objs.forEach(o => world.remove(o)); spires.dispose(); jellies.dispose(); disposables.forEach(x => x.dispose()) },
  }
}
