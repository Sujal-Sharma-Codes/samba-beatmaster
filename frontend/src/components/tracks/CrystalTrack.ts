/**
 * Crystal track: a TRANSLUCENT CRYSTAL BRIDGE grown over a luminous alien pool.
 *   Road     glass-like crystal: two layers of large crystal facets at different depths (parallax), glowing veins that carry light towards the player
 *            (teal to magenta, brighter with the song's intensity and with every beat), motes drifting beneath the glass, a faint reflection of the real sky
 *            (planet and clouds), an irregular crystalline lip. Lanes are separated by living vines (they wander slightly and carry small leaf pairs);
 *            the outer edges are thicker vines with glowing bulb nodes.
 *   Edges    bioluminescent lamp-stalks (a stalk and a glowing bulb) and translucent crystal spires along both sides, travelling with the notes.
 *   Notes    floating energy crystals: a faceted gem that bobs and turns, a lane-coloured core, iridescent facets and a thin orbiting ring.
 *   Hit zone a plasma seal: concentric rings with a slowly turning star; pressing a key floods it.
 *   Hit FX   expanding plasma ripples with an organic wobble, a soft bioluminescent energy wave, drifting spores and a few crystal shards.
 */
import type * as THREE_NS from 'three'
import { hash, laneResponse } from '../../engine/environment'
import { themeOverdrive } from '../Gl3d'
import type { EmberGameData, Track, TrackCtx } from '../Gl3d'
import { Bursts, Deck, FlashPool, GLOW_FRAG, NOTE_CAP, NoteSet, RingSet, SHADOW_FRAG, hexRgb, laneX } from './kit'

const HALF_W = 3.0

const DECK_FRAG = `
float cracksD(vec2 p){
  vec2 n = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){
    vec2 g = vec2(float(i), float(j)); vec2 o = h22(n + g); vec2 r = g + o - f; float d = dot(r, r);
    if (d < d1){ d2 = d1; d1 = d; } else if (d < d2){ d2 = d; } }
  return sqrt(d2) - sqrt(d1);
}
void main(){
  float zn = zNorm(), x = vW.x, ax = abs(x), sgn = x < 0.0 ? -1.0 : 1.0;
  float wpx = max(fwidth(x), 1e-5);
  float edgeFade = 1.0 - smoothstep(0.70, 1.30, zn);
  float glow = (0.30 + 0.70 * uL) * uAlive;
  vec3 dir = normalize(vW); float cosT = clamp(-dir.y, 0.03, 1.0);
  vec2 par = dir.xz / cosT;
  float ZW = uK * uD0;
  vec2 q = vec2(x, (zn + uScroll) * ZW);
  float lim = 2.58 + 0.30 * vnoise(vec2(q.y * 0.8 + sgn * 4.0, 2.0)) + 0.08 * vnoise(vec2(q.y * 3.3, sgn * 7.0));
  float inside = 1.0 - smoothstep(lim - 0.03, lim, ax);
  float lip = smoothstep(lim - 0.45, lim - 0.02, ax) * inside;
  // glass body
  float bn = fbm(q * vec2(0.7, 0.3) + 2.0);
  vec3 body = mix(vec3(0.030, 0.025, 0.135), vec3(0.060, 0.150, 0.330), bn) * (0.7 + 0.5 * glow);
  vec3 vc = mix(vec3(0.15, 0.95, 0.90), vec3(0.95, 0.30, 0.85), smoothstep(0.35, 0.75, fbm(q * 0.15 + 9.0)));
  vec3 col = body;
  // two facet layers; the glowing veins run along the facet edges
  vec2 pa = q + par * 0.10, pb = q + par * 0.55;
  float v0 = cracksD(pa * 0.85 + 5.0), v1 = cracksD(pb * 0.45 + 17.0);
  float e0 = 1.0 - smoothstep(0.0, 0.05 + 0.015 * uBurst, v0), e1 = 1.0 - smoothstep(0.0, 0.07, v1);
  float flow = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(q.y * 0.9 + uTime * (1.0 + 1.4 * uL + 1.2 * uCombo) + vnoise(q * 0.5) * 5.0), 2.0);
  col += vc * (e0 * 0.55 * flow + e1 * 0.26) * (0.45 + 0.85 * glow + 0.5 * uPulse + 0.38 * uCombo + 0.65 * uBurst);
  col += (0.5 + 0.5 * cos(6.2831 * (cosT * 1.4 + bn + vec3(0.0, 0.33, 0.67)))) * (0.05 + 0.07 * uCombo + 0.12 * uBurst);
  // motes drifting beneath the glass
  vec2 sp = (q + par * 0.95) * 3.0; float sh = h21(floor(sp));
  col += vc * step(0.972 - 0.008 * uCombo, sh) * (0.5 + 0.5 * sin(uTime * 2.0 + sh * 70.0)) * smoothstep(0.5, 0.0, length(fract(sp) - 0.5)) * (0.8 + 0.4 * uCombo);
  // reflection of the real sky
  vec2 rip = vec2((vnoise(q * 1.1 + uTime * 0.05) - 0.5) * 0.012, (vnoise(q * vec2(0.5, 2.0) + 5.0) - 0.5) * 0.016);
  vec3 refl = reflectWorld(rip);
  float F = 0.22 + 0.55 * pow(1.0 - cosT, 2.2);
  col = mix(col, refl * (1.15 + 0.22 * uCombo) + body * 0.3, F * 0.46);
  // milestone astral shockwave cascading across the glass crystal bridge
  float astWave = uBurst * exp(-abs(zn - (1.0 - uBurst) * 0.95) * 12.0);
  col += mix(vec3(0.28, 0.96, 1.0), vec3(1.0, 0.36, 0.92), 0.5 + 0.5 * sin(ax * 2.0)) * astWave * (0.20 + 0.55 * e0 + 0.25 * flow);
  // crystalline lip, glowing from inside
  col += mix(vec3(0.20, 0.85, 0.95), vec3(0.95, 0.35, 0.90), vnoise(vec2(q.y * 0.7, sgn))) * lip * (0.20 + 0.32 * glow + 0.24 * uCombo + 0.40 * uBurst);
  // living vines between the lanes: wander gently with bioluminescent leaves
  float vine = 0.0, vg = 0.0, leaf = 0.0;
  for (int i = 1; i < 4; i++){
    float xi = float(i - 2), wob = 0.05 * sin(q.y * 1.7 + float(i) * 2.1), dd = abs(x - xi - wob);
    vine += lineAA(dd, wpx * 1.0); vg += exp(-dd / (wpx * 4.5));
    float ty = abs(fract(q.y / 0.55 + float(i) * 0.31) - 0.5) * 0.55;
    leaf += (1.0 - smoothstep(0.0, 0.035, ty * (1.0 + 4.0 * abs(x - xi - wob)))) * (1.0 - smoothstep(0.04, 0.16, abs(x - xi - wob)));
  }
  col += mix(vec3(0.30, 1.0, 0.85), vec3(0.45, 0.95, 1.0), 0.35 * uCombo) * (vine * 0.62 + vg * 0.10 + leaf * (0.30 + 0.25 * uCombo)) * (0.45 + 0.7 * glow + 0.30 * uCombo);
  // edge vines with bulb nodes + pulses
  float eA = x < 0.0 ? uEdgeL : uEdgeR;
  float dE = abs(ax - 2.0 - 0.05 * sin(q.y * 1.3 + sgn));
  float rail = lineAA(dE, wpx * 1.5) * (0.45 + 0.7 * eA + 0.35 * uCombo);
  float dn = length(vec2(dE, (fract(q.y / 1.1) - 0.5) * 1.1 * 0.8));
  float node = exp(-dn * 16.0) * (0.7 + 0.6 * uPulse + 0.4 * uL + 0.4 * uCombo + 0.65 * uBurst);
  col += mix(vec3(0.30, 1.0, 0.85), vec3(1.0, 0.45, 0.90), step(0.5, h21(vec2(floor(q.y / 1.1), sgn)))) * (rail * 0.55 + node * 0.8 + 0.12 * exp(-dE / (wpx * 5.0)));
  for (int i = 0; i < 6; i++){
    float z = uPul[i].x, pa2 = uPul[i].y; float along = clamp(1.0 - (z - zn) / 0.07, 0.0, 1.0) * step(zn, z);
    bool left = i < 3; float on = (left == (x < 0.0)) ? 1.0 : 0.0;
    col += vec3(0.85, 1.0, 0.95) * pa2 * along * on * (1.0 - smoothstep(wpx * 1.2, wpx * 3.5, dE)) * (1.2 + 0.5 * uCombo);
  }
  for (int i = 0; i < 3; i++){ float k = 1.0 - clamp(abs(zn - uBand[i].x) / (uBand[i].y * 0.5), 0.0, 1.0); col += vec3(0.55, 0.40, 1.0) * uBand[i].z * uAlive * k * (0.16 + 0.14 * uCombo); }
  col += vec3(0.60, 0.50, 1.0) * exp(-max(zn, 0.0) * 8.0) * (0.04 + 0.08 * uL + 0.10 * uPulse + 0.08 * uCombo + 0.14 * uBass) * uAlive;
  vec4 lg = laneLight(clamp(x, -1.99, 1.99));
  col += mix(vec3(0.6, 0.9, 1.0), lg.rgb, 0.5) * lg.a * (0.10 + 0.24 * exp(-zn * 7.0)) * smoothstep(0.55, 0.0, zn) * step(ax, 2.0);
  col += vc * (e0 + 0.6 * e1) * lg.a * 0.5 * step(ax, 2.0) * smoothstep(0.5, 0.0, zn);
  gl_FragColor = vec4(col, 0.97 * edgeFade * inside);
}`

const INST_VERT = `
attribute float aF; attribute float aPart; attribute float aHue; varying vec3 vW; varying vec3 vL; varying float vF; varying float vPart; varying float vHue;
void main(){ vL = position; vF = aF; vPart = aPart; vHue = aHue; vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const INST_HEAD = `precision highp float; varying vec3 vW; varying vec3 vL; varying float vF; varying float vPart; varying float vHue; uniform float uL, uPulse, uAlive, uCombo, uBurst;
vec3 flatN(){ vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); return dot(n, -vW) < 0.0 ? -n : n; }
vec3 hueCol(float h){ return h < 0.34 ? vec3(0.25, 1.0, 0.85) : (h < 0.67 ? vec3(1.0, 0.40, 0.88) : vec3(1.0, 0.80, 0.40)); }
`
const POST_FRAG = `${INST_HEAD}
void main(){
  float beat = 0.45 + 0.45 * uL + 0.7 * uPulse + 0.40 * uCombo + 0.70 * uBurst; vec3 hc = hueCol(vHue);
  vec3 col = vPart < 0.5 ? vec3(0.03, 0.06, 0.10) + hc * 0.06 * (1.0 - clamp(vL.y, 0.0, 1.0)) : hc * (0.75 + 0.9 * beat);
  gl_FragColor = vec4(col, vF);
}`
const SPIRE_FRAG = `${INST_HEAD}
void main(){
  vec3 n = flatN(), vd = normalize(-vW); float fres = pow(1.0 - abs(dot(n, vd)), 2.0), h = clamp(vL.y * 0.5 + 0.5, 0.0, 1.0);
  float beat = 0.35 + 0.45 * uL + 0.9 * uPulse + 0.40 * uCombo + 0.75 * uBurst; vec3 hc = hueCol(vHue);
  vec3 col = mix(vec3(0.05, 0.04, 0.20), hc, 0.20 + 0.7 * fres) * (0.55 + 0.7 * beat) + vec3(1.0) * smoothstep(0.82, 1.0, h) * 0.35 * beat;
  gl_FragColor = vec4(col, vF * (0.45 + 0.42 * fres));
}`

// Gameplay readability comes first: lane-coloured astral gem + overdrive iridescence & glowing orbit ring.
const NOTE_FRAG = `
void main(){
  vec3 n = flatN(), vd = normalize(-vW);
  float rr = length(vL.xz);
  float fres = pow(1.0 - abs(dot(n, vd)), 1.8), beat = 0.60 + 0.40 * uPulse + 0.20 * uL + 0.30 * uCombo + 0.40 * uBurst;
  vec3 lane = vC / max(max(vC.r, vC.g), max(vC.b, 0.001));
  vec3 col;
  if (rr > 0.57) {
    col = mix(lane, vec3(1.0), 0.18 + 0.22 * uCombo + 0.35 * uBurst) * (1.20 + 0.5 * beat);
  } else {
    vec3 irid = 0.5 + 0.5 * cos(6.2831 * (fres * 1.2 + vPh * 0.2 + dot(n, vec3(0.3, 0.6, 0.2)) + vec3(0.0, 0.33, 0.67)));
    float lit = clamp(0.35 + 0.65 * dot(n, normalize(vec3(-0.4, 0.8, 0.5))), 0.0, 1.0);
    vec3 body = mix(vec3(0.07, 0.05, 0.26), lane * 0.64, 0.64) * (0.50 + 0.80 * lit);
    body = mix(body, irid * 0.90, 0.10 + (0.22 + 0.16 * uCombo) * fres);
    float core = smoothstep(0.55, 0.0, rr * 1.5) * (1.0 - abs(vL.y - 0.5) * 1.1);
    col = body + lane * core * 1.65 * beat + vec3(1.0) * core * core * 0.30;
    col = mix(col, mix(lane, vec3(1.0), 0.60) * (1.25 + 0.6 * beat), edgeOf(0.085) * 0.95);
    col = mix(col, mix(lane, vec3(1.0), 0.50) * 1.2, smoothstep(0.60, 0.95, fres) * 0.60);
    if (vI.y > 0.5) col += vec3(1.0, 0.95, 0.80) * 0.40 * smoothstep(0.55, 1.0, vL.y);
  }
  gl_FragColor = vec4(col, clamp(vI.x, 0.0, 1.0));
}`

const PAD_FRAG = `
void main(){
  vec2 q = p(); float r = length(q), on = vP.x, rec = clamp(vP.y, 0.0, 1.0), R = 0.62, ang = atan(q.y, q.x);
  float disc = 1.0 - smoothstep(R - 0.02, R, r);
  vec3 col = vec3(0.045, 0.035, 0.17);
  float rings = smoothstep(0.03, 0.0, abs(r - R * 0.78)) + smoothstep(0.025, 0.0, abs(r - R * 0.52)) * 0.8 + smoothstep(0.02, 0.0, abs(r - R * 0.28)) * 0.7;
  float star = smoothstep(0.10, 0.0, abs(sin(ang * 3.0 + uTime * (0.6 + 1.2 * uCombo) + vP.z * 5.0)) * r) * smoothstep(R * 0.8, 0.0, r);
  col += mix(vec3(0.30, 0.95, 0.90), vC, 0.45) * (rings * 0.55 + star * 0.65) * (0.35 + 0.75 * on + 0.40 * uCombo + 0.60 * uBurst);
  vec3 outc = col * disc + vC * on * 0.30 * disc;
  float rim = smoothstep(0.055, 0.0, abs(r - R)), heat = clamp(on + rec + 0.35 * uBurst, 0.0, 1.0);
  outc += mix(vec3(0.45, 0.95, 1.0), vec3(1.0), heat) * rim * (1.0 + 0.5 * heat + 0.30 * uCombo);
  float lr = smoothstep(0.035, 0.0, abs(r - R * 0.90)); outc += vC * lr * (0.8 + 0.6 * on + 0.25 * uCombo);
  gl_FragColor = vec4(outc, max(disc * (0.58 + 0.30 * on), max(rim, lr * 0.8)));
}`
const SHOCK_FRAG = `
void main(){
  vec2 q = p(); float r = length(q), age = clamp(vP.y, 0.0, 1.0), ang = atan(q.y, q.x);
  float wob = 0.035 * sin(ang * 5.0 + vP.z * 7.0 + age * 6.0) + 0.02 * sin(ang * 9.0 - age * 9.0);
  float R = 0.28 + age * 0.68; float w = mix(0.06 + 0.02 * uCombo, 0.016, age);
  float a = 0.0;
  for (int i = 0; i < 3; i++){ float k = float(i); float Ri = R - k * 0.17; if (Ri > 0.05) a += smoothstep(w, 0.0, abs(r - Ri - wob)) * (1.0 - k * 0.28); }
  a *= (1.0 - age);
  float wave = smoothstep(0.30, 0.0, abs(r - R * 0.85)) * (1.0 - age) * (0.18 + 0.15 * uCombo);
  vec3 c = mix(vec3(0.85, 1.0, 0.98), mix(vC, vec3(0.45, 0.95, 1.0), 0.40), age);
  float glow = exp(-r * r * 6.0) * (1.0 - age) * (0.40 + 0.25 * uCombo);
  gl_FragColor = vec4(c, clamp(a * (0.95 + 0.25 * uCombo) + wave + glow, 0.0, 1.0));
}`

export function buildCrystalTrack(c: TrackCtx): Track {
  const T = c.T
  const deck = new Deck(c, HALF_W, DECK_FRAG)
  const POSTS = 16, SPIRES = 9
  // lamp-stalks: stalk 0..1 with a bulb on top (merged, tagged with aPart)
  const stalk = new T.CylinderGeometry(0.018, 0.03, 1, 5, 1); stalk.translate(0, 0.5, 0)
  const bulb = new T.IcosahedronGeometry(0.11, 1); bulb.translate(0, 1.02, 0)
  const mergeParts = (parts: { g: THREE_NS.BufferGeometry; part: number }[]) => {
    const pos: number[] = [], pt: number[] = []
    for (const { g, part } of parts) { const ng = g.index ? g.toNonIndexed() : g, a = ng.attributes.position.array; for (let i = 0; i < a.length; i++) pos.push(a[i]); for (let i = 0; i < a.length / 3; i++) pt.push(part); if (ng !== g) ng.dispose(); g.dispose() }
    const out = new T.BufferGeometry(); out.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); out.setAttribute('aPart', new T.Float32BufferAttribute(pt, 1)); return out
  }
  const postG = mergeParts([{ g: stalk, part: 0 }, { g: bulb, part: 1 }])
  const spG = new T.OctahedronGeometry(0.5, 0)
  const mk = (g: THREE_NS.BufferGeometry, n: number, frag: string, depthWrite: boolean) => {
    const f = new Float32Array(n), h = new Float32Array(n)
    g.setAttribute('aF', new T.InstancedBufferAttribute(f, 1)); g.setAttribute('aHue', new T.InstancedBufferAttribute(h, 1))
    const m = new T.ShaderMaterial({ vertexShader: INST_VERT, fragmentShader: frag, uniforms: cu, transparent: true, depthWrite })
    const im = new T.InstancedMesh(g, m, n); im.frustumCulled = false; im.renderOrder = 1; c.road.add(im)
    return { im, f, h, g, m }
  }
  const cu = { uL: { value: 0 }, uPulse: { value: 0 }, uAlive: { value: 1 }, uCombo: { value: 0 }, uBurst: { value: 0 } }
  const posts = mk(postG, POSTS * 2, POST_FRAG, true), spires = mk(spG, SPIRES * 2, SPIRE_FRAG, false)
  const m4 = new T.Matrix4(), q = new T.Quaternion(), eu = new T.Euler(), sc = new T.Vector3(), ps = new T.Vector3()

  const glow = new RingSet(c, c.road, 5, GLOW_FRAG, { additive: true, order: 2 })
  const pad = new RingSet(c, c.notes, 4, PAD_FRAG, { order: 4 })
  const shock = new RingSet(c, c.notes, 8, SHOCK_FRAG, { additive: true, order: 6 })
  const halo = new RingSet(c, c.notes, NOTE_CAP, GLOW_FRAG, { additive: true, order: 2 })
  const shadow = new RingSet(c, c.notes, NOTE_CAP, SHADOW_FRAG, { order: 1 })
  // energy crystal: octahedron (base at y=0) + a thin ring around its middle, with barycentric coordinates for the glowing facet edges
  const oct = new T.OctahedronGeometry(0.42, 0).toNonIndexed(); oct.scale(1, 1.2, 1); oct.translate(0, 0.5, 0)
  const ring = new T.TorusGeometry(0.62, 0.030, 6, 32).toNonIndexed(); ring.rotateX(Math.PI / 2); ring.translate(0, 0.5, 0)
  const nPos: number[] = [], nBar: number[] = []
  for (const g of [oct, ring]) {
    const a = g.attributes.position.array; for (let i = 0; i < a.length; i++) nPos.push(a[i])
    const cnt = a.length / 3; for (let i = 0; i < cnt; i++) { if (g === oct) { const b = [0, 0, 0]; b[i % 3] = 1; nBar.push(b[0], b[1], b[2]) } else nBar.push(1, 1, 1) }
    g.dispose()
  }
  const noteG = new T.BufferGeometry(); noteG.setAttribute('position', new T.Float32BufferAttribute(nPos, 3)); noteG.setAttribute('aBar', new T.Float32BufferAttribute(nBar, 3))
  const notes = new NoteSet(c, noteG, NOTE_FRAG)
  const pool = new FlashPool()
  const spores = new Bursts(c, { per: 10, life: 1.3, speed: 0.8, up: 1.0, grav: -0.15, size: 10, mode: 0, additive: true, tint: [0.5, 1, 0.9], tintMix: 0.35, whiten: 0.15, seed: 5 })
  const shardB = new Bursts(c, { per: 8, life: 0.9, speed: 1.3, up: 1.8, grav: 3.0, size: 5, mode: 2, additive: true, tint: [1, 0.7, 1], tintMix: 0.3, whiten: 0.4, seed: 6 })

  return {
    drop: 0.9,
    setRig(cc) { deck.setRig(cc) },
    base(d: EmberGameData, cc: TrackCtx) {
      deck.update(d, cc)
      const { L, alive, pulse, reduced } = d
      const { combo01, burst } = themeOverdrive(d.combo, d.comboTier, d.milestonePulse, reduced)
      cu.uL.value = L; cu.uPulse.value = reduced ? 0 : pulse; cu.uAlive.value = alive; cu.uCombo.value = combo01; cu.uBurst.value = burst
      const s = d.t / d.approach
      let n = 0
      for (let side = 0; side < 2; side++) for (let i = 0; i < POSTS; i++) {
        const seed = i * 2 + side * 43, sg = side ? 1 : -1
        const zn = -0.07 + (((i / POSTS - s / 1.07 + side * 0.27) % 1) + 1) % 1 * 1.07
        const present = hash(seed + 5) > 0.15, hgt = 0.35 + hash(seed + 9) * 0.75
        ps.set(sg * (2.55 + hash(seed + 17) * 0.30), cc.rig.groundY, cc.zOf(zn)); eu.set(0, 0, -sg * (0.10 + hash(seed + 21) * 0.25)); q.setFromEuler(eu); sc.set(present ? 1 : 0, hgt, present ? 1 : 0)
        m4.compose(ps, q, sc); posts.im.setMatrixAt(n, m4)
        posts.f[n] = (1 - smoothstep(0.72, 1.05, zn)) * smoothstep(-0.07, -0.03, zn); posts.h[n] = hash(seed + 31); n++
      }
      posts.im.instanceMatrix.needsUpdate = true; (posts.g.attributes.aF as THREE_NS.BufferAttribute).needsUpdate = true; (posts.g.attributes.aHue as THREE_NS.BufferAttribute).needsUpdate = true
      n = 0
      for (let side = 0; side < 2; side++) for (let i = 0; i < SPIRES; i++) {
        const seed = i * 3 + side * 59, sg = side ? 1 : -1
        const zn = -0.07 + (((i / SPIRES - s / 1.07 + side * 0.43) % 1) + 1) % 1 * 1.07
        const hgt = 0.7 + hash(seed + 9) * 1.5, rad = 0.20 + hash(seed + 13) * 0.22
        ps.set(sg * (3.0 + hash(seed + 17) * 0.6), cc.rig.groundY - 0.05, cc.zOf(zn)); eu.set(0, hash(seed) * 3, sg * (0.12 + hash(seed + 5) * 0.3)); q.setFromEuler(eu); sc.set(rad, hgt, rad)
        m4.compose(ps, q, sc); spires.im.setMatrixAt(n, m4)
        spires.f[n] = (1 - smoothstep(0.72, 1.05, zn)) * smoothstep(-0.07, -0.03, zn); spires.h[n] = hash(seed + 31); n++
      }
      spires.im.instanceMatrix.needsUpdate = true; (spires.g.attributes.aF as THREE_NS.BufferAttribute).needsUpdate = true; (spires.g.attributes.aHue as THREE_NS.BufferAttribute).needsUpdate = true
      glow.begin(d)
      glow.add(cc, 0, 0, 5.0, 2.2, hexRgb('#8a7bff'), Math.min(1, (0.26 + 0.10 * L + 0.14 * pulse) * alive * 0.55), 0, 0, 0, 0.013)
      for (let l = 0; l < 4; l++) {
        const r = laneResponse(d.perfNow - d.laneGlowAt[l], d.laneGlowS[l])
        if (r.alpha > 0.01) glow.add(cc, laneX(l), 0, 1.5 * r.scale, 1.5 * r.scale, hexRgb(d.lanes[l]), r.alpha * 0.5, 0, 0, l, 0.013)
      }
      glow.end()
    },
    notes(d: EmberGameData, cc: TrackCtx) {
      halo.begin(d); shadow.begin(d)
      const clock = d.reduced ? 0 : d.clock
      const { combo01 } = themeOverdrive(d.combo, d.comboTier, d.milestonePulse, d.reduced)
      notes.fill(d, cc, {
        w: 0.78, h: 0.70, round: true, a0: 0.70, a1: 1.0,
        lift: (_i, nt) => 0.10 + (0.05 + 0.025 * combo01) * Math.sin(clock * (2.2 + 0.8 * combo01) + nt.time * 5),
        rotY: (_i, nt) => clock * (0.9 + 0.65 * combo01) + nt.time * 3,
        each: (nt, z, depth, alpha, rgb, missed) => {
          if (missed) return
          const k = Math.min(1, alpha + 0.2)
          shadow.add(cc, laneX(nt.lane), z, 1.1, depth * 2.4, [0, 0, 0], 0.60 * k, 0, 0, nt.lane, 0.009)
          halo.add(cc, laneX(nt.lane), z, 1.6, depth * 3.2, rgb, 0.40 * Math.min(1, 0.55 + (1 - z)) * k, 0, 0, nt.lane, 0.011)
        },
      })
      halo.end(); shadow.end()
      pad.begin(d)
      for (let l = 0; l < 4; l++) {
        const r = laneResponse(d.perfNow - d.laneGlowAt[l], d.laneGlowS[l])
        pad.add(cc, laneX(l), 0, 1.4, 1.4, hexRgb(d.lanes[l]), d.pressed[l] ? 1 : 0, r.alpha, l * 0.37, l, 0.016)
      }
      pad.end()
      pool.update(d, 1400)
      shock.begin(d)
      for (const f of pool.fx) if (f.on && f.age < 0.75) shock.add(cc, f.x, 0, 2.1, 2.1, f.rgb, 1, f.age / 0.75, f.x * 3.7 + 1, f.lane, 0.02)
      shock.end()
      spores.update(cc, pool, d); shardB.update(cc, pool, d)
    },
    dispose() {
      deck.dispose(); for (const o of [posts, spires]) { o.g.dispose(); o.m.dispose(); o.im.dispose() }
      glow.dispose(); pad.dispose(); shock.dispose(); halo.dispose(); shadow.dispose(); notes.dispose(); spores.dispose(); shardB.dispose()
    },
  }
}
const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
