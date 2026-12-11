/**
 * Ember scenery that adds COLD CONTRAST and new lava landforms to the volcanic world (V7.1). The baseline is almost entirely orange; these pieces bring in
 * blue-black glass, grey ash and white-hot highlights so the lava reads as the accent, not the only colour.
 *  - OBSIDIAN SHARDS: clusters of tall, glassy black spires. Their surface fakes a mirror: a cool steel-blue sky reflection on upward-looking facets and an orange
 *    reflection of the lava on the facets that face down, with a hard edge between. Dark, sharp, and cold against the glowing ground.
 *  - LAVA FALLS: a basalt butte with a sheet of lava pouring down its face into a glowing pool with a cooling crust. The flow scrolls down the sheet, with hot
 *    white-yellow cores and darker streaks; the pool surface cracks and breathes with the beat.
 *  - ASH FALL: slow grey-blue flakes drifting down and sideways (atmosphere layer 2), unlit and dim, so smoke and ash read as a separate, cool layer in front of the glow.
 * Instanced / one draw each, built once at full capacity and thinned live by host.fx (detail, particles, layers, rich). Deterministic (hash only).
 */
import type * as THREE_NS from 'three'
import { hash } from '../../engine/environment'
import { NOISE } from '../Gl3d'
import type { WorldHost } from '../Gl3d'

const rnd = (s: number) => { const v = Math.sin(s * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v) }

/** A cluster of five leaning 5-sided spires (non-indexed, flat facets). */
export function obsidianGeometry(T: typeof THREE_NS): THREE_NS.BufferGeometry {
  const spec: [number, number, number, number, number, number][] = [[0, 0, 0.55, 5.4, 0.05, 0.0], [0.8, 0.3, 0.38, 3.4, 0.28, 0.1], [-0.75, -0.25, 0.42, 3.9, -0.24, -0.08], [0.2, -0.8, 0.28, 2.3, 0.1, -0.3], [-0.4, 0.75, 0.24, 1.9, -0.12, 0.26]]
  const pos: number[] = []
  spec.forEach(([x, z, r, h, lx, lz], k) => {
    const c = new T.CylinderGeometry(r * 0.12, r, h, 5, 1).toNonIndexed(), p = c.attributes.position as THREE_NS.BufferAttribute
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) + h / 2, j = 0.85 + 0.3 * rnd(Math.round(p.getX(i) * 50 + p.getZ(i) * 31) + k * 9.1)
      p.setXYZ(i, p.getX(i) * j + x + lx * y, y, p.getZ(i) * j + z + lz * y)
    }
    pos.push(...Array.from(p.array)); c.dispose()
  })
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); g.computeBoundingSphere()
  return g
}

/** A butte (part 0), the lava sheet down its front (part 1) and the pool at its foot (part 2). */
export function lavaFallGeometry(T: typeof THREE_NS): THREE_NS.BufferGeometry {
  const pos: number[] = [], part: number[] = []
  const add = (g: THREE_NS.BufferGeometry, id: number) => { const n = g.toNonIndexed(); pos.push(...Array.from(n.attributes.position.array)); for (let i = 0; i < n.attributes.position.count; i++) part.push(id); g.dispose(); n.dispose() }
  const butte = new T.CylinderGeometry(2.6, 3.9, 8.5, 7, 3); butte.translate(0, 4.25, 0)
  const bp = butte.attributes.position as THREE_NS.BufferAttribute
  for (let i = 0; i < bp.count; i++) { const k = 0.82 + 0.34 * rnd(Math.round(bp.getX(i) * 20 + bp.getY(i) * 13 + bp.getZ(i) * 7)); bp.setXYZ(i, bp.getX(i) * k, bp.getY(i), bp.getZ(i) * k) }
  add(butte, 0)
  // the sheet hugs the butte's sloping face: its radius is 3.9 at the foot and 2.6 at the top (the jitter above reaches 1.16x), so sit 0.55 in front of that
  const sheet = new T.PlaneGeometry(1.7, 8.2, 1, 8)
  const sp = sheet.attributes.position as THREE_NS.BufferAttribute
  for (let i = 0; i < sp.count; i++) { const y = sp.getY(i) + 4.3; sp.setXYZ(i, sp.getX(i), y, (3.9 - 1.3 * y / 8.5) * 1.16 + 0.55 - 0.12 * Math.abs(sp.getX(i))) }
  add(sheet, 1)
  const pool = new T.CircleGeometry(3.6, 18); pool.rotateX(-Math.PI / 2); pool.translate(0, 0.12, 4.9)
  add(pool, 2)
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('aPart', new T.Float32BufferAttribute(part, 1))
  g.computeVertexNormals(); g.computeBoundingSphere()
  return g
}

const OBS_VERT = `varying vec3 vW; varying vec3 vL; void main(){ mat4 mm = modelMatrix * instanceMatrix; vec4 w = mm * vec4(position, 1.0); vW = w.xyz; vL = position; gl_Position = projectionMatrix * viewMatrix * w; }`
const OBS_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vL;
uniform float uGlow, uPulse, uFogG, uGround, uRich; uniform vec3 uFogCol;
${NOISE}
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); vec3 vd = normalize(cameraPosition - vW);
  vec3 r = reflect(-vd, n);
  float hgt = max(0.0, vW.y - uGround), basal = exp(-hgt * 0.5);
  vec3 sky = mix(vec3(0.07, 0.09, 0.15), vec3(0.42, 0.54, 0.72), smoothstep(-0.1, 0.9, r.y));          // cold steel-blue reflection of the night sky
  vec3 lava = vec3(1.0, 0.30, 0.05) * smoothstep(0.1, -0.7, r.y) * (0.35 + 0.65 * uGlow + 0.3 * uPulse);   // warm reflection of the lava on facets that look down
  float fres = pow(1.0 - abs(dot(n, vd)), 3.0);
  vec3 col = vec3(0.010, 0.012, 0.024) + (sky * 0.30 + lava * 0.9) * (0.25 + 0.75 * fres) + sky * 0.35 * fres;
  col += vec3(1.0, 0.34, 0.07) * basal * (0.22 + 0.5 * uGlow + 0.25 * uPulse) * (1.0 - n.y * 0.5);        // lava light on the foot of every spire
  float sp = pow(max(dot(r, normalize(vec3(-0.4, 0.55, 0.7))), 0.0), 28.0);                                   // one hard glint per facet
  col += vec3(0.85, 0.93, 1.0) * sp * (0.35 + 0.65 * uRich);
  float d = length(vW - cameraPosition);
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0);
}`
const FALL_VERT = `attribute float aPart; varying vec3 vW; varying vec3 vL; varying float vPart; void main(){ mat4 mm = modelMatrix * instanceMatrix; vec4 w = mm * vec4(position, 1.0); vW = w.xyz; vL = position; vPart = aPart; gl_Position = projectionMatrix * viewMatrix * w; }`
const FALL_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vL; varying float vPart;
uniform float uGlow, uPulse, uFogG, uGround, uTime, uMotion, uRich; uniform vec3 uFogCol;
${NOISE}
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); float d = length(vW - cameraPosition);
  vec3 col;
  if (vPart < 0.5){                                                                // butte: dark basalt, cool top, lava glow from its own fall and from the ground
    float hgt = max(0.0, vW.y - uGround);
    col = vec3(0.030, 0.030, 0.045) * (0.6 + 0.8 * vnoise(vec2((vL.x + vL.z) * 3.0, vL.y * 1.6)));
    col += vec3(0.10, 0.13, 0.20) * smoothstep(0.5, 0.95, n.y) * 0.8;
    col += vec3(1.0, 0.30, 0.05) * exp(-hgt * 0.30) * (0.20 + 0.45 * uGlow + 0.2 * uPulse) * (1.0 - n.y * 0.5);
  } else if (vPart < 1.5){                                                          // the sheet: flowing, white-hot cores, darker streaks and a bright lip at the top
    float y = vL.y / 8.2, x = vL.x;
    float flow = fbm(vec2(x * 1.6, y * 3.2 + uTime * 0.55 * uMotion)) * 0.7 + fbm(vec2(x * 4.0 + 3.0, y * 7.0 + uTime * 0.9 * uMotion)) * 0.3;
    float core = smoothstep(0.38, 0.78, flow);
    float edge = smoothstep(0.85, 0.35, abs(x) / 0.85);
    col = mix(vec3(0.55, 0.10, 0.02), vec3(1.0, 0.62, 0.16), core) + vec3(1.0, 0.88, 0.55) * pow(core, 3.0) * (0.5 + 0.5 * uGlow);
    col *= (0.8 + 1.0 * edge) * (0.95 + 0.5 * uGlow + 0.25 * uPulse) * (0.75 + 0.5 * smoothstep(0.0, 1.0, y));
  } else {                                                                          // pool: dark cooling crust plates on glowing lava
    vec2 p = vL.xz * 1.1;
    float cr = fbm(p * 2.2 + uTime * 0.03 * uMotion), plate = smoothstep(0.50, 0.58, cr);
    vec3 lava = mix(vec3(0.85, 0.16, 0.02), vec3(1.0, 0.70, 0.22), fbm(p * 3.0 - uTime * 0.2 * uMotion)) * (0.8 + 0.6 * uGlow + 0.3 * uPulse);
    col = mix(lava, vec3(0.045, 0.038, 0.05) + vec3(0.05, 0.07, 0.11) * uRich * fbm(p * 6.0), plate * 0.85);
  }
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0);
}`
const ASH_VERT = `
attribute vec4 aSeed; uniform float uTime, uMotion, uCount, uScale, uGround, uAlive; varying float vA;
void main(){
  float u = fract(aSeed.y - uTime * (0.018 + 0.02 * aSeed.z) * uMotion);
  float x = (aSeed.x - 0.5) * 70.0 + (1.0 - u) * 9.0 + sin(uTime * 0.4 + aSeed.w * 6.0) * 0.9 * uMotion;
  float z = -3.0 - aSeed.w * 80.0;
  vec4 mv = viewMatrix * vec4(x, uGround + 0.4 + u * 20.0, z, 1.0); gl_Position = projectionMatrix * mv;
  float vis = step(float(gl_VertexID), uCount - 0.5) * uMotion;
  vA = vis * uAlive * 0.38 * smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.9, 1.0, u));
  gl_PointSize = max(1.3, (0.7 + aSeed.z) * uScale * 14.0 / -mv.z);
}`
const ASH_FRAG = `precision mediump float; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float k = 1.0 - smoothstep(0.2, 1.0, d); gl_FragColor = vec4(vec3(0.50, 0.54, 0.62) * k, k * vA); }`

export type EmberExtras = { update(sc0: number, groundY: number, motion: number, scale: number, alive: number): void; dispose(): void }

export function buildEmberExtras(host: WorldHost, SPAN: number): EmberExtras {
  const { T: THREE, scene: world, U, fx } = host
  const disposables: { dispose(): void }[] = [], objs: THREE_NS.Object3D[] = []
  const keep = <A extends { dispose(): void }>(x: A): A => { disposables.push(x); return x }
  const uRich = { value: 1 }, uGround = { value: -1.6 }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3()

  const OBS = 24
  const ob = Array.from({ length: OBS }, (_, i) => { const side = hash(i * 13 + 900) < 0.5 ? -1 : 1; return { x: side * (8 + Math.pow(hash(i * 7 + 903), 1.3) * 38), z: hash(i * 11 + 905) * SPAN, s: 0.6 + 1.5 * Math.pow(hash(i * 17 + 909), 1.6), rot: hash(i * 19 + 911) * 6.283, rank: hash(i * 29 + 917) } })
  const obsMat = keep(new THREE.ShaderMaterial({ vertexShader: OBS_VERT, fragmentShader: OBS_FRAG, uniforms: { ...U, uGround, uRich }, side: THREE.DoubleSide }))
  const obs = new THREE.InstancedMesh(keep(obsidianGeometry(THREE)), obsMat, OBS); obs.frustumCulled = false; obs.count = 0; world.add(obs); objs.push(obs)

  const FALLS = 9
  const fl = Array.from({ length: FALLS }, (_, i) => { const side = i % 2 ? 1 : -1; return { x: side * (20 + hash(i * 7 + 1003) * 34), z: hash(i * 11 + 1005) * SPAN, s: 0.65 + 0.85 * hash(i * 17 + 1009), rot: -side * (0.15 + 0.35 * hash(i * 19 + 1011)), rank: hash(i * 29 + 1017) } })
  const fallMat = keep(new THREE.ShaderMaterial({ vertexShader: FALL_VERT, fragmentShader: FALL_FRAG, uniforms: { ...U, uGround, uRich, uMotion: { value: 1 } }, side: THREE.DoubleSide }))
  const falls = new THREE.InstancedMesh(keep(lavaFallGeometry(THREE)), fallMat, FALLS); falls.frustumCulled = false; falls.count = 0; world.add(falls); objs.push(falls)

  const ASH = 200
  const aSeed = new Float32Array(ASH * 4); for (let i = 0; i < ASH; i++) aSeed.set([hash(i + 1101), hash(i + 1153), hash(i + 1207), hash(i + 1259)], i * 4)
  const ag = keep(new THREE.BufferGeometry()); ag.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ASH * 3), 3)); ag.setAttribute('aSeed', new THREE.BufferAttribute(aSeed, 4))
  const ashU = { uTime: U.uTime, uMotion: { value: 1 }, uCount: { value: ASH }, uScale: { value: 1 }, uGround: uGround, uAlive: { value: 1 } }
  const ashMat = keep(new THREE.ShaderMaterial({ vertexShader: ASH_VERT, fragmentShader: ASH_FRAG, uniforms: ashU, transparent: true, depthTest: false, depthWrite: false }))
  const ash = new THREE.Points(ag, ashMat); ash.frustumCulled = false; ash.renderOrder = 6; world.add(ash); objs.push(ash)

  const zOf = (z0: number, sc0: number) => -SPAN + 6 + ((z0 + sc0) % SPAN)
  return {
    update(sc0, groundY, motion, scale, alive) {
      uRich.value = fx.rich ? 1 : 0; uGround.value = groundY
      let n = 0
      for (const o of ob) {
        if (o.rank > fx.detail) continue
        ps.set(o.x, groundY - 0.1, zOf(o.z, sc0)); eu.set(0, o.rot, 0); q.setFromEuler(eu); sc.set(o.s, o.s, o.s); m4.compose(ps, q, sc); obs.setMatrixAt(n++, m4)
      }
      obs.count = n; obs.instanceMatrix.needsUpdate = true
      let k = 0
      for (const f of fl) {
        if (f.rank > fx.detail) continue
        ps.set(f.x, groundY - 0.1, zOf(f.z, sc0)); eu.set(0, f.rot, 0); q.setFromEuler(eu); sc.set(f.s, f.s, f.s); m4.compose(ps, q, sc); falls.setMatrixAt(k++, m4)
      }
      falls.count = k; falls.instanceMatrix.needsUpdate = true; (fallMat.uniforms.uMotion as THREE_NS.IUniform<number>).value = motion
      ash.visible = fx.layers >= 2 && fx.particles > 0.2
      ashU.uMotion.value = motion; ashU.uScale.value = scale; ashU.uAlive.value = alive; ashU.uCount.value = Math.round(ASH * Math.min(1, fx.particles))
    },
    dispose() { objs.forEach(o => world.remove(o)); obs.dispose(); falls.dispose(); disposables.forEach(x => x.dispose()) },
  }
}
