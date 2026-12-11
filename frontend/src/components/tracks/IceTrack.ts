/**
 * Ice track: a FROZEN-RIVER ICE BRIDGE.
 *   Road     a slab of layered ice, not paving. Three layers of cracks lie at different depths (parallax: they slide against each other as you look
 *            along the road), a deep teal body glows from underneath, frost and wind-blown snow gather towards the edges, and the surface reflects the
 *            real rendered sky (aurora, moon, ridges: the world render target mirrored about the horizon, rippled by the cracks). The slab's edge is
 *            irregular, with a glowing cut face. Lanes are physical frost ridges (white, slightly raised), the outer edges glow aqua.
 *   Edges    translucent ice crystal clusters (they swell with the beat grid) and snow drifts stand along both sides and travel with the notes.
 *   Notes    hexagonal ice crystals with a pointed tip: translucent, faceted, a lane-coloured light inside, twinkling facets.
 *   Hit zone a hexagonal frost seal with a six-fold snowflake pattern; pressing a key lights it.
 *   Hit FX   an expanding frost hexagon with six crystal spikes and fine crystallisation lines, ice shards and a soft puff of snow.
 */
import type * as THREE_NS from 'three'
import { hash, laneResponse } from '../../engine/environment'
import { themeOverdrive } from '../Gl3d'
import type { EmberGameData, Track, TrackCtx } from '../Gl3d'
import { Bursts, Deck, FlashPool, GLOW_FRAG, NOTE_CAP, NoteSet, RingSet, SHADOW_FRAG, hexRgb, laneX } from './kit'

const HALF_W = 3.1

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
  vec2 par = dir.xz / cosT;                                                    // parallax: a point d below the surface appears shifted by par * d
  float ZW = uK * uD0;                                                         // world metres per unit of zn
  vec2 q = vec2(x, (zn + uScroll) * ZW);                                       // road coordinates that travel with the notes
  // irregular slab edge
  float lim = 2.62 + 0.32 * vnoise(vec2(q.y * 0.9 + sgn * 5.0, 1.0)) + 0.10 * vnoise(vec2(q.y * 3.1, sgn * 9.0));
  float inside = 1.0 - smoothstep(lim - 0.03, lim, ax);
  float cut = smoothstep(lim - 0.40, lim - 0.02, ax) * inside;                 // the cut face of the ice: bright aqua, glowing from inside
  // body colour: deep teal, lighter where thinner (towards the edges)
  float bodyN = fbm(q * vec2(0.9, 0.35) + 4.0);
  vec3 body = mix(vec3(0.020, 0.095, 0.185), vec3(0.060, 0.280, 0.380), bodyN) * (0.75 + 0.5 * glow);
  body = mix(body, vec3(0.10, 0.46, 0.55), smoothstep(1.5, 2.6, ax) * 0.5);
  vec3 col = body;
  // three crack layers at different depths
  vec2 pa = q + par * 0.00, pb = q + par * 0.30, pc = q + par * 0.85;
  float c0 = cracksD(pa * 0.62 + 3.0), c1 = cracksD(pb * 0.36 + 11.0), c2 = cracksD(pc * 0.2 + 23.0);
  float l0 = 1.0 - smoothstep(0.0, 0.035 + 0.01 * uBurst, c0), l1 = 1.0 - smoothstep(0.0, 0.050, c1), l2 = 1.0 - smoothstep(0.0, 0.075, c2);
  vec3 prismCol = 0.5 + 0.5 * cos(6.2831 * (cosT * 1.1 + q.y * 0.14 + vec3(0.0, 0.33, 0.67)));
  vec3 crackTint = mix(vec3(0.55, 0.85, 0.95), prismCol, 0.38 * uCombo + 0.55 * uBurst);
  col += crackTint * l0 * (0.30 + 0.30 * uCombo + 0.60 * uBurst) * (1.0 - zn * 0.4);
  col += mix(vec3(0.16, 0.46, 0.62), vec3(0.28, 0.95, 0.78), 0.35 * uCombo) * l1 * 0.34;
  col *= 1.0 - 0.45 * l2;
  col += vec3(0.05, 0.30, 0.38) * (1.0 - smoothstep(0.0, 0.5, c2)) * (0.18 + 0.14 * uBass);
  // frozen bubbles (small bright rings) and fine grain
  col += vec3(0.5, 0.8, 0.9) * smoothstep(0.80, 0.97, vnoise((pb + 7.0) * 3.0)) * 0.10;
  // frost + wind-blown snow towards the edges
  float frost = smoothstep(1.2, 2.5, ax) * (0.35 + 0.65 * fbm(q * vec2(1.6, 0.5) + 9.0));
  float snow = smoothstep(0.58, 0.80, fbm(q * vec2(0.9, 0.35) + 31.0 + sgn)) * smoothstep(1.7, 2.6, ax);
  col = mix(col, vec3(0.72, 0.86, 0.96), clamp(frost * 0.35 + snow * 0.85, 0.0, 0.92));
  // reflection of the real sky, rippled by the surface & enriched with aurora at high combo
  vec2 rip = vec2((vnoise(q * 1.3 + uTime * 0.05) - 0.5) * 0.012, (vnoise(q * vec2(0.5, 2.0) + 5.0) - 0.5) * 0.02 + l0 * 0.004);
  vec3 refl = reflectWorld(rip);
  float F = 0.30 + 0.60 * pow(1.0 - cosT, 2.2);
  col = mix(col, refl * (1.25 + 0.25 * uCombo) + body * 0.25, F * (1.0 - snow * 0.9) * (1.0 - frost * 0.5) * 0.62);
  // cut face glow
  col += mix(vec3(0.20, 0.75, 0.95), vec3(0.35, 1.0, 0.82), 0.4 * uCombo) * cut * (0.18 + 0.30 * glow + 0.24 * uCombo + 0.35 * uBurst);
  // milestone aurora shockwave sweeping along the ice bridge
  float aurWave = uBurst * exp(-abs(zn - (1.0 - uBurst) * 0.95) * 12.0);
  col += mix(vec3(0.25, 0.98, 0.82), vec3(0.68, 0.45, 1.0), clamp(ax / 2.6, 0.0, 1.0)) * aurWave * (0.20 + 0.55 * l0 + 0.30 * cut);
  // physical lane ridges: frosted, raised (bright core, soft shoulder)
  float ridge = 0.0, shoulder = 0.0;
  for (int i = 1; i < 4; i++){ float dd = abs(x - float(i - 2)); ridge += lineAA(dd, wpx * 1.0); shoulder += exp(-dd / (wpx * 5.0)) * 0.5; }
  float rn = 0.65 + 0.35 * vnoise(vec2(q.y * 6.0, x * 9.0));
  col += vec3(0.80, 0.92, 1.0) * ridge * rn * rn * 0.42 + vec3(0.40, 0.70, 0.90) * shoulder * 0.08;
  // light under the lanes, lane coloured and gentle
  float lc = smoothstep(0.50, 0.0, abs(fract(x + 2.0) - 0.5));
  col += mix(vec3(0.20, 0.55, 0.75), ll(x), 0.25) * lc * (0.05 + 0.07 * glow) * (1.0 - zn * 0.5);
  // outer edges: aqua-emerald light with travelling pulses
  float eA = x < 0.0 ? uEdgeL : uEdgeR;
  float dE = abs(ax - 2.0);
  col += mix(vec3(0.30, 0.92, 1.0), vec3(0.35, 1.0, 0.78), 0.35 * uCombo) * (lineAA(dE, wpx * 1.3) * 0.22 + 0.16 * exp(-dE / (wpx * (5.0 + 5.0 * uL + 2.5 * uCombo)))) * (0.4 + 0.8 * eA + 0.35 * uCombo + 0.55 * uBurst);
  for (int i = 0; i < 6; i++){
    float z = uPul[i].x, pa2 = uPul[i].y; float along = clamp(1.0 - (z - zn) / 0.07, 0.0, 1.0) * step(zn, z);
    bool left = i < 3; float on = (left == (x < 0.0)) ? 1.0 : 0.0;
    col += vec3(0.85, 1.0, 1.0) * pa2 * along * on * (1.0 - smoothstep(wpx * 1.2, wpx * 3.5, dE)) * (1.2 + 0.5 * uCombo);
  }
  // travelling bands (soft cold light) and the hit-line frost bloom
  for (int i = 0; i < 3; i++){ float k = 1.0 - clamp(abs(zn - uBand[i].x) / (uBand[i].y * 0.5), 0.0, 1.0); col += vec3(0.35, 0.75, 1.0) * uBand[i].z * uAlive * k * (0.16 + 0.12 * uCombo); }
  col += vec3(0.50, 0.85, 1.0) * exp(-max(zn, 0.0) * 8.0) * (0.04 + 0.08 * uL + 0.10 * uPulse + 0.08 * uCombo + 0.12 * uBass) * uAlive;
  // lane response: the lane you hit lights the ice, cracks flare
  vec4 lg = laneLight(clamp(x, -1.99, 1.99));
  col += mix(vec3(0.7, 0.92, 1.0), lg.rgb, 0.45) * lg.a * (0.10 + 0.22 * exp(-zn * 7.0)) * smoothstep(0.55, 0.0, zn) * step(ax, 2.0);
  col += (vec3(0.8, 0.95, 1.0) * (l0 + 0.6 * l1)) * lg.a * 0.35 * step(ax, 2.0) * smoothstep(0.5, 0.0, zn);
  gl_FragColor = vec4(col, 0.98 * edgeFade * inside);
}`.replace('ll(x)', 'laneLight(clamp(x, -1.99, 1.99)).rgb')

const INST_VERT = `
attribute float aF; varying vec3 vW; varying vec3 vL; varying float vF;
void main(){ vL = position; vF = aF; vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const CRYSTAL_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vL; varying float vF; uniform float uL, uPulse, uAlive, uCombo, uBurst;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); vec3 vd = normalize(-vW); if (dot(n, vd) < 0.0) n = -n;
  float fres = pow(1.0 - abs(dot(n, vd)), 2.0), h = clamp(vL.y, 0.0, 1.0);
  float beat = 0.30 + 0.45 * uL + 0.90 * uPulse + 0.40 * uCombo + 0.70 * uBurst;
  vec3 prism = 0.5 + 0.5 * cos(6.2831 * (fres * 1.1 + h * 0.45 + vec3(0.0, 0.33, 0.67)));
  vec3 tint = mix(vec3(0.45, 0.88, 1.0), prism, 0.38 * uCombo + 0.48 * uBurst);
  vec3 col = mix(vec3(0.03, 0.15, 0.27), tint, 0.15 + 0.65 * fres) * (0.55 + 0.6 * beat) + vec3(0.85, 0.97, 1.0) * smoothstep(0.78, 1.0, h) * 0.5 * beat;
  col += vec3(0.20, 0.60, 0.85) * (1.0 - h) * 0.25 * beat;
  float lit = clamp(0.35 + 0.65 * dot(n, normalize(vec3(0.5, 0.7, 0.4))), 0.0, 1.0);
  gl_FragColor = vec4(col * (0.6 + 0.6 * lit), vF * (0.50 + 0.40 * fres));
}`
const MOUND_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vL; varying float vF; uniform float uL, uPulse, uAlive, uCombo, uBurst;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); if (dot(n, -vW) < 0.0) n = -n;
  float lit = clamp(0.40 + 0.60 * dot(n, normalize(vec3(0.5, 0.7, 0.4))), 0.0, 1.0);
  vec3 col = mix(vec3(0.12, 0.20, 0.34), vec3(0.78, 0.90, 1.0), lit);
  vec2 gp = vW.xz * 22.0 + vW.y * 7.0; float sp = step(0.985 - 0.008 * uCombo, h21(floor(gp))); col += vec3(1.0) * sp * (0.6 + 0.4 * uBurst) * (1.0 - smoothstep(0.12, 0.42, length(fract(gp) - 0.5)));
  gl_FragColor = vec4(col, vF);
}`

// Gameplay readability comes first: crystalline note keeps vivid lane hue while overdrive adds diamond twinkle & cold prismatic rim.
const NOTE_FRAG = `
void main(){
  vec3 n = flatN(), vd = normalize(-vW);
  float fres = pow(1.0 - abs(dot(n, vd)), 1.6), h = clamp(vL.y, 0.0, 1.0);
  float beat = 0.60 + 0.40 * uPulse + 0.20 * uL + 0.30 * uCombo + 0.40 * uBurst;
  vec3 lig = normalize(vec3(-0.4, 0.8, 0.5));
  float lit = clamp(0.35 + 0.65 * dot(n, lig), 0.0, 1.0);
  vec3 lane = vC / max(max(vC.r, vC.g), max(vC.b, 0.001));
  vec3 ice = vec3(0.16, 0.36, 0.52);
  vec3 body = mix(ice, lane * 0.70 + vec3(0.04, 0.08, 0.12), 0.62) * (0.50 + 0.80 * lit);
  vec3 prism = 0.5 + 0.5 * cos(6.2831 * (fres * 1.4 + dot(n, vec3(0.4, 0.6, 0.2)) + vec3(0.0, 0.33, 0.67)));
  body = mix(body, mix(vec3(0.80, 0.95, 1.0), prism, 0.35 * uCombo), 0.20 * fres);
  float rr = length(vL.xz);
  float core = smoothstep(0.50, 0.0, rr) * (1.0 - h * 0.45);
  vec3 col = body + lane * core * 1.55 * beat + vec3(1.0) * core * core * 0.30;
  float fr = fract(atan(vL.x, vL.z) / 1.0471975);
  float ridge = 1.0 - smoothstep(0.0, 0.085, min(fr, 1.0 - fr));
  float joint = (1.0 - smoothstep(0.0, 0.030, abs(h - 0.55))) + (1.0 - smoothstep(0.0, 0.030, abs(h - 0.88)));
  col = mix(col, mix(lane, vec3(1.0), 0.65) * (1.15 + 0.5 * beat), clamp(ridge * 0.85 + joint * 0.55, 0.0, 1.0));
  col = mix(col, mix(lane, vec3(1.0), 0.55) * 1.25, smoothstep(0.55, 0.95, fres) * 0.85);
  col = mix(col, lane * 1.1 + vec3(0.25), (1.0 - smoothstep(0.0, 0.07, h)) * 0.75);
  col += vec3(0.90, 0.98, 1.0) * smoothstep(0.80, 1.0, h) * 0.55;
  float tw = step(0.95 - 0.03 * uCombo, h21(floor(n.xz * 5.0 + n.y * 9.0) + vPh)) * (0.5 + 0.5 * sin(uTime * (4.0 + 3.0 * uCombo) + vPh * 7.0));
  col += vec3(1.0) * tw * (0.35 + 0.4 * uCombo);
  if (vI.y > 0.5) col += vec3(1.0, 0.96, 0.80) * 0.45 * smoothstep(0.55, 1.0, h);
  gl_FragColor = vec4(col, clamp(vI.x * (0.92 + 0.08 * fres), 0.0, 1.0));
}`

const HEXF = `float hexD(vec2 q, float r){ q = abs(q); return max(q.x * 0.866025 + q.y * 0.5, q.y) - r; }`
const PAD_FRAG = `${HEXF}
void main(){
  vec2 q = p(); float r = length(q), on = vP.x, rec = clamp(vP.y, 0.0, 1.0), R = 0.62;
  float dh = hexD(q, R), heat = clamp(on + rec + 0.35 * uBurst, 0.0, 1.0);
  float fillA = 1.0 - smoothstep(-0.02, 0.0, dh);
  float ang = atan(q.y, q.x) + uTime * 0.35 * (0.15 + uCombo); float a2 = abs(mod(ang, 1.0471975) - 0.5235988);
  float arms = smoothstep(0.045, 0.0, a2 * r * 1.6) * smoothstep(R, 0.05, r);                // six-fold snowflake
  float rings = smoothstep(0.025, 0.0, abs(r - R * 0.42)) * 0.6;
  vec3 col = vec3(0.05, 0.15, 0.26) + vec3(0.65, 0.92, 1.0) * (arms + rings) * (0.30 + 0.60 * on + 0.35 * uCombo + 0.50 * uBurst);
  float laneRing = smoothstep(0.035, 0.0, abs(hexD(q, R * 0.72)));
  col = mix(col, vC * (0.85 + 0.5 * on + 0.25 * uCombo), laneRing * 0.9);
  float rim = smoothstep(0.055, 0.0, abs(dh));
  vec3 rimC = mix(vec3(0.62, 0.92, 1.0), vec3(1.0), heat);
  vec3 outc = col * fillA + rimC * rim * (1.0 + 0.6 * heat + 0.30 * uCombo) + vC * on * 0.20 * fillA;
  gl_FragColor = vec4(outc, max(fillA * (0.55 + 0.30 * on), rim));
}`
const SHOCK_FRAG = `${HEXF}
void main(){
  vec2 q = p(); float r = length(q), age = clamp(vP.y, 0.0, 1.0), ang = atan(q.y, q.x);
  float R = 0.30 + age * 0.66, w = mix(0.07 + 0.02 * uCombo, 0.014, age);
  float ring = smoothstep(w, 0.0, abs(hexD(q, R))) * (1.0 - age);
  float a6 = abs(mod(ang + 3.14159, 1.0471975) - 0.5235988);
  float vtx = 0.5235988 - a6;
  float spike = smoothstep(0.16, 0.0, vtx * max(r, 0.12) * 1.8) * smoothstep(R * 1.12, R * 0.35, r) * smoothstep(0.08, 0.28, r) * (1.0 - age);
  float cryst = (1.0 - smoothstep(0.0, 0.05, abs(vnoise(q * 12.0 + vP.z * 5.0) - 0.5))) * smoothstep(R, R * 0.3, r) * (1.0 - age) * 0.35;
  float inner = smoothstep(w, 0.0, abs(hexD(q, R * 0.6))) * (1.0 - age) * 0.5;
  vec3 c = mix(vec3(0.85, 0.97, 1.0), mix(vec3(0.40, 0.80, 1.0), vC, 0.35), age);
  float glow = exp(-r * r * 6.0) * (1.0 - age) * (0.40 + 0.25 * uCombo);
  gl_FragColor = vec4(c, clamp(ring * (1.2 + 0.3 * uCombo) + spike * 0.8 + cryst + inner + glow, 0.0, 1.0));
}`

export function buildIceTrack(c: TrackCtx): Track {
  const T = c.T
  const deck = new Deck(c, HALF_W, DECK_FRAG)
  const CR = 12, MD = 9
  // translucent crystal clusters (hexagonal prisms with a point) and snow drifts, recycled with the song position
  const prof = [new T.Vector2(0, 0), new T.Vector2(0.5, 0), new T.Vector2(0.5, 0.62), new T.Vector2(0.24, 0.9), new T.Vector2(0, 1)]
  const crG = new T.LatheGeometry(prof, 6)
  const crF = new Float32Array(CR * 2); crG.setAttribute('aF', new T.InstancedBufferAttribute(crF, 1))
  const cu = { uL: { value: 0 }, uPulse: { value: 0 }, uAlive: { value: 1 }, uCombo: { value: 0 }, uBurst: { value: 0 } }
  const crM = new T.ShaderMaterial({ vertexShader: INST_VERT, fragmentShader: CRYSTAL_FRAG, uniforms: cu, transparent: true, depthWrite: false })
  const crystals = new T.InstancedMesh(crG, crM, CR * 2); crystals.frustumCulled = false; crystals.renderOrder = 1; c.road.add(crystals)
  const mdG = new T.IcosahedronGeometry(0.5, 1); mdG.translate(0, 0.1, 0)
  const mdF = new Float32Array(MD * 2); mdG.setAttribute('aF', new T.InstancedBufferAttribute(mdF, 1))
  const mdM = new T.ShaderMaterial({ vertexShader: INST_VERT, fragmentShader: MOUND_FRAG, uniforms: cu, transparent: true })
  const mounds = new T.InstancedMesh(mdG, mdM, MD * 2); mounds.frustumCulled = false; mounds.renderOrder = 1; c.road.add(mounds)
  const m4 = new T.Matrix4(), q = new T.Quaternion(), eu = new T.Euler(), sc = new T.Vector3(), ps = new T.Vector3()

  const glow = new RingSet(c, c.road, 5, GLOW_FRAG, { additive: true, order: 2 })
  const pad = new RingSet(c, c.notes, 4, PAD_FRAG, { order: 4 })
  const shock = new RingSet(c, c.notes, 8, SHOCK_FRAG, { additive: true, order: 6 })
  const halo = new RingSet(c, c.notes, NOTE_CAP, GLOW_FRAG, { additive: true, order: 2 })
  const shadow = new RingSet(c, c.notes, NOTE_CAP, SHADOW_FRAG, { order: 1 })
  const np = [new T.Vector2(0, 0), new T.Vector2(0.5, 0), new T.Vector2(0.5, 0.55), new T.Vector2(0.2, 0.88), new T.Vector2(0, 1)]
  const notes = new NoteSet(c, new T.LatheGeometry(np, 6), NOTE_FRAG)
  const pool = new FlashPool()
  const shards = new Bursts(c, { per: 12, life: 0.95, speed: 1.4, up: 2.2, grav: 3.4, size: 5, mode: 2, additive: true, tint: [0.7, 0.93, 1], tintMix: 0.6, whiten: 0.35, seed: 3 })
  const puff = new Bursts(c, { per: 9, life: 1.3, speed: 0.8, up: 0.9, grav: 0.2, size: 11, mode: 0, additive: true, tint: [0.75, 0.9, 1], tintMix: 0.7, whiten: 0.2, seed: 4 })

  return {
    drop: 0.5,
    setRig(cc) { deck.setRig(cc) },
    base(d: EmberGameData, cc: TrackCtx) {
      deck.update(d, cc)
      const { L, alive, pulse, reduced } = d
      const { combo01, burst } = themeOverdrive(d.combo, d.comboTier, d.milestonePulse, reduced)
      cu.uL.value = L; cu.uPulse.value = reduced ? 0 : pulse; cu.uAlive.value = alive; cu.uCombo.value = combo01; cu.uBurst.value = burst
      const s = d.t / d.approach
      let n = 0
      for (let side = 0; side < 2; side++) for (let i = 0; i < CR; i++) {
        const seed = i * 2 + side * 41
        const zn = -0.07 + (((i / CR - s / 1.07 + side * 0.23) % 1) + 1) % 1 * 1.07
        const hgt = 0.30 + hash(seed + 9) * 0.95, rad = 0.10 + hash(seed + 13) * 0.14
        const sg = side ? 1 : -1, present = hash(seed + 5) > 0.2
        ps.set(sg * (2.78 + hash(seed + 17) * 0.45), cc.rig.groundY, cc.zOf(zn))
        eu.set(0, hash(seed + 3) * 3, sg * (0.10 + hash(seed + 21) * 0.28)); q.setFromEuler(eu); sc.set(present ? rad * 2 : 0, hgt, present ? rad * 2 : 0)
        m4.compose(ps, q, sc); crystals.setMatrixAt(n, m4)
        crF[n] = (1 - smoothstep(0.72, 1.05, zn)) * smoothstep(-0.07, -0.03, zn)
        n++
      }
      crystals.instanceMatrix.needsUpdate = true; (crG.attributes.aF as THREE_NS.BufferAttribute).needsUpdate = true
      n = 0
      for (let side = 0; side < 2; side++) for (let i = 0; i < MD; i++) {
        const seed = i * 3 + side * 57
        const zn = -0.07 + (((i / MD - s / 1.07 + side * 0.47) % 1) + 1) % 1 * 1.07
        const sg = side ? 1 : -1, r = 0.16 + hash(seed + 7) * 0.30
        ps.set(sg * (3.35 + hash(seed + 11) * 0.8), cc.rig.groundY - 0.08, cc.zOf(zn)); eu.set(0, hash(seed) * 6, 0); q.setFromEuler(eu); sc.set(r * 2.2, r * 0.55, r * 4.2)
        m4.compose(ps, q, sc); mounds.setMatrixAt(n, m4)
        mdF[n] = (1 - smoothstep(0.72, 1.05, zn)) * smoothstep(-0.07, -0.03, zn)
        n++
      }
      mounds.instanceMatrix.needsUpdate = true; (mdG.attributes.aF as THREE_NS.BufferAttribute).needsUpdate = true
      glow.begin(d)
      glow.add(cc, 0, 0, 5.0, 2.2, hexRgb('#8fd8ff'), Math.min(1, (0.26 + 0.10 * L + 0.14 * pulse) * alive * 0.55), 0, 0, 0, 0.013)
      for (let l = 0; l < 4; l++) {
        const r = laneResponse(d.perfNow - d.laneGlowAt[l], d.laneGlowS[l])
        if (r.alpha > 0.01) glow.add(cc, laneX(l), 0, 1.5 * r.scale, 1.5 * r.scale, hexRgb(d.lanes[l]), r.alpha * 0.5, 0, 0, l, 0.013)
      }
      glow.end()
    },
    notes(d: EmberGameData, cc: TrackCtx) {
      halo.begin(d); shadow.begin(d)
      notes.fill(d, cc, {
        w: 0.70, h: 0.62, depthK: 0.62, a0: 0.72, a1: 1.0,           // solid from the horizon on (the original curve started at 0.35)
        each: (nt, z, depth, alpha, rgb, missed) => {
          if (missed) return
          const k = Math.min(1, alpha + 0.2)
          shadow.add(cc, laneX(nt.lane), z, 0.98, depth * 2.2, [0, 0, 0], 0.62 * k, 0, 0, nt.lane, 0.009)                                       // dark contact shadow
          halo.add(cc, laneX(nt.lane), z, 1.5, depth * 3.2, rgb, 0.42 * Math.min(1, 0.55 + (1 - z)) * k, 0, 0, nt.lane, 0.011)                    // lane-coloured halo (was 0.22)
        },
      })
      halo.end(); shadow.end()
      pad.begin(d)
      for (let l = 0; l < 4; l++) {
        const r = laneResponse(d.perfNow - d.laneGlowAt[l], d.laneGlowS[l])
        pad.add(cc, laneX(l), 0, 1.4, 1.4, hexRgb(d.lanes[l]), d.pressed[l] ? 1 : 0, r.alpha, l * 0.37, l, 0.016)
      }
      pad.end()
      pool.update(d, 1300)
      shock.begin(d)
      for (const f of pool.fx) if (f.on && f.age < 0.7) shock.add(cc, f.x, 0, 2.1, 2.1, f.rgb, 1, f.age / 0.7, f.x * 3.7 + 1, f.lane, 0.02)
      shock.end()
      shards.update(cc, pool, d); puff.update(cc, pool, d)
    },
    dispose() {
      deck.dispose(); crG.dispose(); crM.dispose(); crystals.dispose(); mdG.dispose(); mdM.dispose(); mounds.dispose()
      glow.dispose(); pad.dispose(); shock.dispose(); halo.dispose(); shadow.dispose(); notes.dispose(); shards.dispose(); puff.dispose()
    },
  }
}
const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
