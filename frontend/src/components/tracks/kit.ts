/**
 * Track kit: the small set of building blocks every world's own track is made from. A track (EmberTrack, IceTrack, CrystalTrack ...) decides what the
 * road IS (its surface shader, its edge structures, the shape and material of the notes, the hit-zone receptor, the shock-wave and the particle burst);
 * this file only supplies the plumbing so those pieces stay small:
 *   Deck       the road surface: one plane in the road scene, drawn with the track's own fragment shader (+ the shared uniforms below)
 *   NoteSet    one InstancedMesh of notes with the track's own geometry and shader
 *   RingSet    instanced flat quads on the road (receptors, shock-waves, glows), each with the track's own shader
 *   Bursts     a small pool of GPU-animated particle bursts (positions computed in the vertex shader from the burst's age: no per-frame allocation)
 *   FlashPool  gives every hit a stable slot while its effects play, so particles never jump when older hits expire
 *
 * Gameplay coordinates never change: lane l is at x = l - 1.5, the hit line is zn = 0, a note sits at zn = (note.time - t) / approach. The kit reads those
 * from the same data the 2D highway uses.
 */
import type * as THREE_NS from 'three'
import { laneResponse } from '../../engine/environment'
import { NOISE, themeOverdrive } from '../Gl3d'
import type { EmberGameData, TrackCtx } from '../Gl3d'

export const NOTE_CAP = 96
export const FLASH_CAP = 8
export const hexRgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255]
export const laneX = (l: number) => l - 1.5

// ---------------------------------------------------------------------------------------------------------------------------------------
// Deck (the road surface)
// ---------------------------------------------------------------------------------------------------------------------------------------
export const DECK_VERT = `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
/** Prelude for a deck fragment shader. `zn` is 1 at the horizon end of the road and 0 at the hit line (the same value the 2D highway uses). */
export const DECK_HEAD = `
precision highp float; varying vec3 vW;
uniform float uD0, uK, uT, uApproach, uL, uAlive, uPulse, uTime, uEdgeL, uEdgeR, uScroll, uHorV, uCombo, uBurst, uBass;
uniform vec3 uBand[3]; uniform vec2 uPul[6]; uniform vec4 uLane[4]; uniform sampler2D uTex; uniform vec2 uRes;
${NOISE}
float lineAA(float dist, float w){ return 1.0 - smoothstep(w, w * 2.0, dist); }
vec4 laneLight(float x){ int i = int(clamp(floor(x + 2.0), 0.0, 3.0)); vec4 r = uLane[0]; if (i == 1) r = uLane[1]; else if (i == 2) r = uLane[2]; else if (i == 3) r = uLane[3]; return r; }
/** The sky/landscape mirrored about the horizon: a cheap planar reflection (the world render target, flipped), blurred by the world's low resolution. */
vec3 reflectWorld(vec2 distort){ vec2 sc = gl_FragCoord.xy / uRes; vec2 r = vec2(sc.x, 2.0 * uHorV - sc.y) + distort; return texture2D(uTex, clamp(r, vec2(0.002), vec2(0.998))).rgb; }
float zNorm(){ return ((-vW.z) / uD0 - 1.0) / uK; }
`
export type DeckU = Record<string, THREE_NS.IUniform>
export function deckUniforms(c: TrackCtx, extra: DeckU = {}): DeckU {
  const T = c.T
  return {
    uD0: { value: 3 }, uK: { value: 6 }, uT: { value: 0 }, uApproach: { value: 1.9 }, uL: { value: 0 }, uAlive: { value: 1 }, uPulse: { value: 0 }, uTime: { value: 0 },
    uCombo: { value: 0 }, uBurst: { value: 0 }, uBass: { value: 0 },
    uEdgeL: { value: 0.8 }, uEdgeR: { value: 0.8 }, uScroll: { value: 0 }, uHorV: c.horV, uTex: { value: c.worldTex }, uRes: c.res,
    uBand: { value: [new T.Vector3(), new T.Vector3(), new T.Vector3()] }, uPul: { value: Array.from({ length: 6 }, () => new T.Vector2()) },
    uLane: { value: Array.from({ length: 4 }, () => new T.Vector4()) },
    ...extra,
  }
}
export function updateDeck(u: DeckU, d: EmberGameData, c: TrackCtx) {
  const { L, alive, clock, reduced, pulse } = d
  const { combo01, burst } = themeOverdrive(d.combo, d.comboTier, d.milestonePulse, reduced)
  u.uD0.value = c.rig.d0; u.uK.value = c.rig.K; u.uApproach.value = d.approach
  u.uT.value = d.t; u.uL.value = L; u.uAlive.value = alive; u.uPulse.value = reduced ? 0 : pulse; u.uTime.value = reduced ? 0 : clock
  u.uCombo.value = combo01; u.uBurst.value = burst; u.uBass.value = reduced ? 0 : d.bass * alive
  u.uEdgeL.value = d.edgeAlphaL; u.uEdgeR.value = d.edgeAlphaR; u.uScroll.value = d.t / d.approach
  const bands = u.uBand.value as THREE_NS.Vector3[]
  for (let i = 0; i < 3; i++) { const b = d.bands[i]; if (b) bands[i].set(b.z, b.thick, b.alpha); else bands[i].set(2, 0.1, 0) }
  const pul = u.uPul.value as THREE_NS.Vector2[]
  for (let e = 0; e < 2; e++) for (let k = 0; k < 3; k++) {
    const z = 1 - ((d.phEdge + k / 3 + e * 0.17) % 1)
    const fade = reduced || z < 0.04 ? 0 : Math.min(1, (1 - z) * 6) * Math.min(1, z * 6)
    pul[e * 3 + k].set(z, 0.55 * fade * (0.35 + 0.65 * L) * alive)
  }
  const lane = u.uLane.value as THREE_NS.Vector4[]
  for (let l = 0; l < 4; l++) {
    const r = laneResponse(d.perfNow - d.laneGlowAt[l], d.laneGlowS[l]); const [cr, cg, cb] = hexRgb(d.lanes[l])
    lane[l].set(cr, cg, cb, Math.min(1, (d.pressed[l] ? 0.5 : 0) + r.alpha * 0.9))
  }
}
export class Deck {
  mesh: THREE_NS.Mesh; mat: THREE_NS.ShaderMaterial; u: DeckU
  constructor(private c: TrackCtx, private halfW: number, frag: string, extra: DeckU = {}) {
    this.u = deckUniforms(c, extra)
    this.mat = new c.T.ShaderMaterial({ vertexShader: DECK_VERT, fragmentShader: DECK_HEAD + frag, uniforms: this.u, transparent: true, depthWrite: false })
    this.mesh = new c.T.Mesh(new c.T.PlaneGeometry(1, 1), this.mat); this.mesh.rotation.x = -Math.PI / 2; this.mesh.frustumCulled = false; c.road.add(this.mesh)
  }
  setRig(c: TrackCtx) {
    const r = c.rig
    this.mesh.geometry.dispose(); this.mesh.geometry = new c.T.PlaneGeometry(2 * this.halfW, r.zNear - r.zFar, 1, 1)
    this.mesh.position.set(0, r.groundY + 0.004, (r.zNear + r.zFar) / 2)
  }
  update(d: EmberGameData, c: TrackCtx) { updateDeck(this.u, d, c) }
  dispose() { this.mesh.geometry.dispose(); this.mat.dispose() }
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------------------------------------------------------------------
const NOTE_VERT = `
attribute vec3 aCol; attribute vec2 aInfo; attribute float aPh; attribute vec3 aBar;
varying vec3 vC; varying vec2 vI; varying float vPh; varying vec3 vL; varying vec3 vW; varying vec3 vBar;
void main(){
  vC = aCol; vI = aInfo; vPh = aPh; vL = position; vBar = aBar;
  vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`
/** Prelude for a note fragment shader: vC lane colour, vI.x alpha, vI.y onset flag, vPh a per-note phase, vL local position, vBar barycentric (if the geometry has it). */
export const NOTE_HEAD = `
precision highp float; varying vec3 vC; varying vec2 vI; varying float vPh; varying vec3 vL; varying vec3 vW; varying vec3 vBar;
uniform float uTime, uL, uPulse, uAlive, uCombo, uBurst, uBass;
${NOISE}
vec3 flatN(){ vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); return dot(n, -vW) < 0.0 ? -n : n; }
float edgeOf(float w){ return 1.0 - smoothstep(0.0, w, min(vBar.x, min(vBar.y, vBar.z))); }
`
/** Gives a geometry barycentric coordinates (non-indexed), so a shader can draw glowing facet edges. */
export function addBary(T: typeof THREE_NS, g: THREE_NS.BufferGeometry): THREE_NS.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g
  const n = ng.attributes.position.count, b = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) b[i * 3 + (i % 3)] = 1
  ng.setAttribute('aBar', new T.BufferAttribute(b, 3))
  return ng
}
export type NoteOpts = {
  /** footprint half-sizes: width across the lane, height, and how long the object is relative to the 2D note's depth (ignored when `round`) */
  w: number; h: number; depthK?: number; round?: boolean
  rotY?: (i: number, nt: { time: number; lane: number; kind: string }, z: number, d: EmberGameData) => number
  lift?: (i: number, nt: { time: number; lane: number; kind: string }, z: number, d: EmberGameData) => number
  /** called for every drawn note (to add a halo, a shadow ...): z is the road position, depth the world length of the 2D-equivalent note */
  each?: (nt: { time: number; lane: number; kind: string }, z: number, depth: number, alpha: number, rgb: [number, number, number], missed: boolean) => void
  tilt?: (i: number, nt: { time: number; lane: number; kind: string }, z: number, d: EmberGameData) => number
  /**
   * Opacity of a note by distance: `a0` at the horizon end (z = 1) rising by `a1` per unit as it comes nearer, capped at 1.
   * The defaults (0.35, 1.2) are the original curve; themes whose notes sit on a bright or busy road raise `a0` so a note is solid from the moment it appears.
   */
  a0?: number; a1?: number
}
export class NoteSet {
  geo: THREE_NS.BufferGeometry; mat: THREE_NS.ShaderMaterial; mesh: THREE_NS.InstancedMesh
  private col = new Float32Array(NOTE_CAP * 3); private info = new Float32Array(NOTE_CAP * 2); private ph = new Float32Array(NOTE_CAP)
  private m4: THREE_NS.Matrix4; private q: THREE_NS.Quaternion; private eu: THREE_NS.Euler; private sc: THREE_NS.Vector3; private ps: THREE_NS.Vector3
  /** `geo` must sit on y = 0 (base) and be about 1 unit in x/z and 1 unit tall: the kit scales it. */
  constructor(c: TrackCtx, geo: THREE_NS.BufferGeometry, frag: string, extra: DeckU = {}, blending: THREE_NS.Blending = c.T.NormalBlending) {
    const T = c.T
    this.geo = geo
    geo.setAttribute('aCol', new T.InstancedBufferAttribute(this.col, 3)); geo.setAttribute('aInfo', new T.InstancedBufferAttribute(this.info, 2)); geo.setAttribute('aPh', new T.InstancedBufferAttribute(this.ph, 1))
    this.mat = new T.ShaderMaterial({ vertexShader: NOTE_VERT, fragmentShader: NOTE_HEAD + frag, transparent: true, depthWrite: true, blending, uniforms: { uTime: { value: 0 }, uL: { value: 0 }, uPulse: { value: 0 }, uAlive: { value: 1 }, uCombo: { value: 0 }, uBurst: { value: 0 }, uBass: { value: 0 }, ...extra } })
    this.mesh = new T.InstancedMesh(geo, this.mat, NOTE_CAP); this.mesh.frustumCulled = false; this.mesh.renderOrder = 3; this.mesh.count = 0; c.notes.add(this.mesh)
    this.m4 = new T.Matrix4(); this.q = new T.Quaternion(); this.eu = new T.Euler(); this.sc = new T.Vector3(); this.ps = new T.Vector3()
  }
  fill(d: EmberGameData, c: TrackCtx, o: NoteOpts) {
    const { t, approach } = d, rig = c.rig, lo = t - 0.25, hi = t + approach
    const { combo01, burst } = themeOverdrive(d.combo, d.comboTier, d.milestonePulse, d.reduced)
    const u = this.mat.uniforms; u.uTime.value = d.reduced ? 0 : d.clock; u.uL.value = d.L; u.uPulse.value = d.reduced ? 0 : d.pulse; u.uAlive.value = d.alive
    u.uCombo.value = combo01; u.uBurst.value = burst; u.uBass.value = d.reduced ? 0 : d.bass * d.alive
    let n = 0
    for (let i = 0; i < d.notes.length && n < NOTE_CAP; i++) {
      const nt = d.notes[i]
      if (nt.time > hi) break
      if (nt.time < lo || d.status[i] === 1) continue
      const z = Math.max(-0.07, (nt.time - t) / approach)
      const missed = d.status[i] === 2
      const [cr, cg, cb] = hexRgb(d.lanes[nt.lane])
      const depth = rig.depthT * (1 + rig.K * z) * (o.depthK ?? 1)
      const lift = o.lift ? o.lift(i, nt, z, d) : 0
      this.ps.set(laneX(nt.lane), rig.groundY + 0.012 + lift, c.zOf(z))
      this.eu.set(o.tilt ? o.tilt(i, nt, z, d) : 0, o.rotY ? o.rotY(i, nt, z, d) : 0, 0); this.q.setFromEuler(this.eu)
      this.sc.set(o.w, o.h, o.round ? o.w : depth)
      this.m4.compose(this.ps, this.q, this.sc); this.mesh.setMatrixAt(n, this.m4)
      this.col[n * 3] = cr; this.col[n * 3 + 1] = cg; this.col[n * 3 + 2] = cb
      this.info[n * 2] = missed ? 0.28 : Math.min(1, (o.a0 ?? 0.35) + (1 - z) * (o.a1 ?? 1.2)); this.info[n * 2 + 1] = nt.kind === 'onset' && !missed ? 1 : 0
      this.ph[n] = (nt.time * 7.13) % 6.2831
      if (o.each) o.each(nt, z, depth, this.info[n * 2], [cr, cg, cb], missed)
      n++
    }
    this.mesh.count = n; this.mesh.instanceMatrix.needsUpdate = true
    ;(this.geo.attributes.aCol as THREE_NS.BufferAttribute).needsUpdate = true; (this.geo.attributes.aInfo as THREE_NS.BufferAttribute).needsUpdate = true; (this.geo.attributes.aPh as THREE_NS.BufferAttribute).needsUpdate = true
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.mesh.dispose() }
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// RingSet: flat quads on the road
// ---------------------------------------------------------------------------------------------------------------------------------------
const RING_VERT = `
attribute vec3 aCol; attribute vec4 aP;
varying vec2 vUv; varying vec3 vC; varying vec4 vP;
void main(){ vUv = uv; vC = aCol; vP = aP; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`
/** Prelude for a ring fragment shader: p() is -1..1 across the quad, vC colour, vP = (a, age, seed, lane). */
export const RING_HEAD = `
precision highp float; varying vec2 vUv; varying vec3 vC; varying vec4 vP;
uniform float uTime, uL, uPulse, uCombo, uBurst, uBass;
${NOISE}
vec2 p(){ return (vUv - 0.5) * 2.0; }
`
export class RingSet {
  geo: THREE_NS.BufferGeometry; mat: THREE_NS.ShaderMaterial; mesh: THREE_NS.InstancedMesh
  private col: Float32Array; private pa: Float32Array; private m4: THREE_NS.Matrix4
  constructor(c: TrackCtx, scene: THREE_NS.Scene, private cap: number, frag: string, o: { additive?: boolean; order?: number; extra?: DeckU } = {}) {
    const T = c.T
    this.geo = new T.PlaneGeometry(1, 1); this.geo.rotateX(-Math.PI / 2)
    this.col = new Float32Array(cap * 3); this.pa = new Float32Array(cap * 4)
    this.geo.setAttribute('aCol', new T.InstancedBufferAttribute(this.col, 3)); this.geo.setAttribute('aP', new T.InstancedBufferAttribute(this.pa, 4))
    this.mat = new T.ShaderMaterial({ vertexShader: RING_VERT, fragmentShader: RING_HEAD + frag, transparent: true, depthWrite: false, depthTest: false, blending: o.additive ? T.AdditiveBlending : T.NormalBlending, uniforms: { uTime: { value: 0 }, uL: { value: 0 }, uPulse: { value: 0 }, uCombo: { value: 0 }, uBurst: { value: 0 }, uBass: { value: 0 }, ...(o.extra ?? {}) } })
    this.mesh = new T.InstancedMesh(this.geo, this.mat, cap); this.mesh.frustumCulled = false; this.mesh.renderOrder = o.order ?? 4; this.mesh.count = 0; scene.add(this.mesh)
    this.m4 = new T.Matrix4()
  }
  begin(d: EmberGameData) {
    const { combo01, burst } = themeOverdrive(d.combo, d.comboTier, d.milestonePulse, d.reduced)
    this.mesh.count = 0
    this.mat.uniforms.uTime.value = d.reduced ? 0 : d.clock; this.mat.uniforms.uL.value = d.L; this.mat.uniforms.uPulse.value = d.reduced ? 0 : d.pulse
    this.mat.uniforms.uCombo.value = combo01; this.mat.uniforms.uBurst.value = burst; this.mat.uniforms.uBass.value = d.reduced ? 0 : d.bass * d.alive
  }
  /** x in lane units, zn on the road, sx/sz = full quad size in world units */
  add(c: TrackCtx, x: number, zn: number, sx: number, sz: number, rgb: [number, number, number], a: number, age: number, seed: number, lane: number, y = 0.014) {
    const i = this.mesh.count; if (i >= this.cap) return
    this.m4.makeScale(sx, 1, sz); this.m4.setPosition(x, c.rig.groundY + y, c.zOf(zn)); this.mesh.setMatrixAt(i, this.m4)
    this.col[i * 3] = rgb[0]; this.col[i * 3 + 1] = rgb[1]; this.col[i * 3 + 2] = rgb[2]; this.pa.set([a, age, seed, lane], i * 4)
    this.mesh.count = i + 1
  }
  end() { this.mesh.instanceMatrix.needsUpdate = true; (this.geo.attributes.aCol as THREE_NS.BufferAttribute).needsUpdate = true; (this.geo.attributes.aP as THREE_NS.BufferAttribute).needsUpdate = true }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.mesh.dispose() }
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Flash pool + particle bursts
// ---------------------------------------------------------------------------------------------------------------------------------------
export type Fx = { on: boolean; x: number; lane: number; age: number; rgb: [number, number, number] }   // age in seconds
export class FlashPool {
  fx: Fx[] = Array.from({ length: FLASH_CAP }, () => ({ on: false, x: 0, lane: 0, age: 0, rgb: [1, 1, 1] as [number, number, number] }))
  private owner: number[] = new Array(FLASH_CAP).fill(-1)
  update(d: EmberGameData, lifeMs: number) {
    const live = new Set<number>()
    for (const fl of d.flashes) { const a = d.perfNow - fl.at; if (a >= 0 && a <= lifeMs) live.add(fl.at) }
    for (let s = 0; s < FLASH_CAP; s++) if (this.owner[s] >= 0 && !live.has(this.owner[s])) this.owner[s] = -1
    for (const fl of d.flashes) {
      if (!live.has(fl.at) || this.owner.includes(fl.at)) continue
      const s = this.owner.indexOf(-1); if (s < 0) break
      this.owner[s] = fl.at
    }
    for (let s = 0; s < FLASH_CAP; s++) {
      const f = this.fx[s], at = this.owner[s]
      if (at < 0) { f.on = false; continue }
      const fl = d.flashes.find(x => x.at === at)
      if (!fl) { f.on = false; continue }
      f.on = true; f.lane = fl.lane; f.x = laneX(fl.lane); f.age = (d.perfNow - at) / 1000; f.rgb = hexRgb(fl.color.startsWith('#') ? fl.color : d.lanes[fl.lane])
    }
  }
}
export type BurstCfg = {
  per: number; life: number; speed: number; up: number; grav: number; size: number
  mode: 0 | 1 | 2                 // 0 soft glow dot (additive), 1 solid chunk, 2 diamond shard
  additive: boolean; spread?: number; whiten?: number; dark?: [number, number, number]; seed?: number
  /** colour mix: how much of the lane colour (1) versus the fixed tint */
  tint?: [number, number, number]; tintMix?: number
}
const BURST_VERT = `
attribute vec4 aS;
uniform vec4 uB[${FLASH_CAP}]; uniform vec3 uC[${FLASH_CAP}]; uniform vec3 uOrigin;
uniform float uLife, uSpeed, uUp, uGrav, uSize, uPx, uSpread;
varying float vA; varying vec3 vCol; varying float vR;
void main(){
  int s = int(aS.x + 0.5); vec4 b = uB[s]; float age = b.y, on = b.z;
  float ang = aS.y * 6.2831853, sp = mix(0.25, 1.0, aS.z) * uSpeed;
  float t = age * uLife;
  vec3 vel = vec3(cos(ang) * sp * uSpread, uUp * mix(0.45, 1.25, aS.w), sin(ang) * sp * 0.8);
  vec3 pos = vec3(b.x, uOrigin.y, uOrigin.z) + vel * t * (1.0 - 0.35 * age) + vec3(0.0, -0.5 * uGrav * t * t, 0.0);
  pos.y = max(pos.y, uOrigin.y);
  vec4 mv = viewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  vA = on * pow(max(1.0 - age, 0.0), 1.4); vCol = uC[s]; vR = aS.w;
  gl_PointSize = max(1.0, uSize * uPx * (0.6 + aS.z * 0.8) * (1.0 - 0.5 * age) / -mv.z);
}`
const BURST_FRAG = `
precision mediump float; varying float vA; varying vec3 vCol; varying float vR; uniform float uMode, uWhite; uniform vec3 uDark, uTint; uniform float uTintMix;
void main(){
  vec2 q = gl_PointCoord - 0.5; float d = length(q) * 2.0; vec3 col = mix(vCol, uTint, uTintMix); col = mix(col, vec3(1.0), uWhite * (1.0 - vR * 0.6));
  if (uMode < 0.5){ float k = 1.0 - smoothstep(0.0, 1.0, d); k *= k; gl_FragColor = vec4(col, k * vA); }
  else if (uMode < 1.5){ float ang = vR * 6.2831; vec2 p = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * q; float sh = abs(p.x) + abs(p.y) * 1.6; float aa = fwidth(sh) * 1.2 + 0.002;   // a tumbling shard with an antialiased molten rim
    float k = 1.0 - smoothstep(0.42 - aa, 0.42, sh); float rim = smoothstep(0.30 - aa, 0.30 + aa, sh); vec3 c2 = mix(uDark, col * 0.9, rim * 0.85); gl_FragColor = vec4(c2, k * vA); }
  else { float k = 1.0 - smoothstep(0.55, 0.62, abs(q.x) * 1.7 + abs(q.y) * 0.9); gl_FragColor = vec4(col * (0.7 + 0.5 * (1.0 - abs(q.y) * 2.0)), k * vA); }
}`
export class Bursts {
  geo: THREE_NS.BufferGeometry; mat: THREE_NS.ShaderMaterial; pts: THREE_NS.Points
  constructor(c: TrackCtx, private cfg: BurstCfg) {
    const T = c.T, n = FLASH_CAP * cfg.per, s = new Float32Array(n * 4), seed = cfg.seed ?? 0
    for (let i = 0; i < n; i++) { const k = i + seed * 977; s.set([Math.floor(i / cfg.per), frac(Math.sin(k * 12.9898) * 43758.5453), frac(Math.sin(k * 78.233 + 1.7) * 24634.6345), frac(Math.sin(k * 39.425 + 3.1) * 9341.123)], i * 4) }
    this.geo = new T.BufferGeometry(); this.geo.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 3), 3)); this.geo.setAttribute('aS', new T.BufferAttribute(s, 4))
    this.mat = new T.ShaderMaterial({
      vertexShader: BURST_VERT, fragmentShader: BURST_FRAG, transparent: true, depthWrite: false, depthTest: false, blending: cfg.additive ? T.AdditiveBlending : T.NormalBlending,
      uniforms: {
        uB: { value: Array.from({ length: FLASH_CAP }, () => new T.Vector4()) }, uC: { value: Array.from({ length: FLASH_CAP }, () => new T.Vector3()) }, uOrigin: { value: new T.Vector3() },
        uLife: { value: cfg.life }, uSpeed: { value: cfg.speed }, uUp: { value: cfg.up }, uGrav: { value: cfg.grav }, uSize: { value: cfg.size }, uPx: { value: 1 }, uSpread: { value: cfg.spread ?? 1 },
        uMode: { value: cfg.mode }, uWhite: { value: cfg.whiten ?? 0 }, uDark: { value: new T.Vector3(...(cfg.dark ?? [0.03, 0.03, 0.035])) }, uTint: { value: new T.Vector3(...(cfg.tint ?? [1, 1, 1])) }, uTintMix: { value: cfg.tintMix ?? 0 },
      },
    })
    this.pts = new T.Points(this.geo, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 7; c.notes.add(this.pts)
  }
  update(c: TrackCtx, pool: FlashPool, d: EmberGameData) {
    const { combo01, burst } = themeOverdrive(d.combo, d.comboTier, d.milestonePulse, d.reduced)
    const boost = 1 + 0.42 * combo01 + 0.65 * burst
    const u = this.mat.uniforms, b = u.uB.value as THREE_NS.Vector4[], col = u.uC.value as THREE_NS.Vector3[]
    for (let s = 0; s < FLASH_CAP; s++) {
      const f = pool.fx[s], age = f.age / this.cfg.life
      if (!f.on || age >= 1) { b[s].set(0, 1, 0, 0); continue }
      b[s].set(f.x, age, 1, 0); col[s].set(f.rgb[0], f.rgb[1], f.rgb[2])
    }
    u.uOrigin.value.set(0, c.rig.groundY + 0.06, c.zOf(0)); u.uPx.value = c.px * 9
    u.uSpeed.value = this.cfg.speed * boost; u.uUp.value = this.cfg.up * (1 + 0.35 * combo01 + 0.45 * burst)
    u.uSize.value = this.cfg.size * (1 + 0.30 * combo01 + 0.40 * burst)
    u.uWhite.value = Math.min(1, (this.cfg.whiten ?? 0) + 0.28 * burst)
  }
  dispose() { this.geo.dispose(); this.mat.dispose() }
}
const frac = (x: number) => x - Math.floor(x)

/**
 * Soft dark contact shadow under a note (normal blending, drawn before the note and its halo). It separates a translucent or pale note from a bright,
 * reflective road: the note is always seen against a darker patch, whatever the road shows below it. vP.x = strength.
 */
export const SHADOW_FRAG = `void main(){ float d = length(p()); float k = 1.0 - smoothstep(0.30, 1.0, d); k *= k; gl_FragColor = vec4(vec3(0.0, 0.012, 0.035), k * vP.x); }`

/** Soft additive glow quad shader (a radial falloff), used for hit-zone light. */
export const GLOW_FRAG = `void main(){ float d = length(p()); float k = 1.0 - smoothstep(0.0, 1.0, d); k = k * k * (3.0 - 2.0 * k); gl_FragColor = vec4(vC, k * vP.x); }`
