/**
 * Ember track: a BASALT CAUSEWAY over a lava river.
 *   Road     staggered basalt slabs (one stagger per lane, so the lanes read as separate paving), joints that are real lava channels (they widen and
 *            brighten with the song's intensity), faint glowing cracks inside the slabs, thin molten inlays between lanes, a molten edge inlay with
 *            light pulses running along it, and heat that rises where lava sits close under the road. The two outer strips are open gutters: lava
 *            flowing under the bridge. Slabs scroll with the song position, i.e. exactly with the notes.
 *   Edges    hexagonal basalt columns of different heights stand along both sides (a broken parapet), lit from below by the lava.
 *   Notes    faceted obsidian fragments whose facet edges are molten (lane colour mixed with white-hot), with a hot core that breathes on the beat.
 *   Hit zone a forge pad: obsidian disc, cracks, molten rim, a lane-coloured inner ring; pressing a key fills it white-hot.
 *   Hit FX   molten shock-wave with jagged front, radial cracks and a lava ripple, a burst of ember sparks and a few dark rock chips.
 * Everything uses the shared lane coordinates; nothing here touches timing or scoring.
 */
import type * as THREE_NS from 'three'
import { hash, laneResponse } from '../../engine/environment'
import { themeOverdrive } from '../Gl3d'
import type { EmberGameData, Track, TrackCtx } from '../Gl3d'
import { Bursts, Deck, FlashPool, GLOW_FRAG, NOTE_CAP, NoteSet, RingSet, addBary, hexRgb, laneX } from './kit'

const HALF_W = 2.75

const DECK_FRAG = `
vec3 lavaRamp(float h){ return mix(mix(vec3(0.22,0.012,0.0), vec3(0.98,0.24,0.02), smoothstep(0.0, 0.55, h)), vec3(1.0,0.80,0.28), smoothstep(0.55, 1.0, h)); }
void main(){
  float zn = zNorm(), x = vW.x, ax = abs(x);
  float wpx = max(fwidth(x), 1e-5), fzw = max(fwidth(zn), 1e-5);
  float heat = (0.35 + 0.65 * uL) * uAlive;
  float edgeFade = 1.0 - smoothstep(0.70, 1.30, zn);
  vec3 col = vec3(0.0); float a = 0.97 * edgeFade;
  vec4 ll = laneLight(clamp(x, -1.99, 1.99));

  if (ax < 2.0) {
    // ---- basalt slabs, staggered per lane ----
    float li = floor(x + 2.0), cell = 0.075;
    float sc = mod(uScroll, cell);
    float cz = (zn + sc) / cell + li * 0.41; float id = floor(cz), fz = fract(cz);
    float dj = min(fz, 1.0 - fz) * cell;                                     // distance to the nearest joint, in zn units
    float hs = h21(vec2(id, li + 3.0));
    float gx = fract(x + 2.0); float dx = min(gx, 1.0 - gx);                 // distance to the lane seam in x
    vec3 rock = vec3(0.050, 0.043, 0.047) * (0.72 + 0.55 * fbm(vec2(x * 2.6 + hs * 9.0, (zn + sc) * 55.0 + id * 3.1)));
    rock *= 0.85 + 0.30 * hs;
    // bevelled slab edges catch the lava light
    float bev = smoothstep(0.020, 0.0, dj) * 0.5 + smoothstep(0.10, 0.0, dx) * 0.12;
    rock += vec3(0.55, 0.16, 0.03) * bev * (0.20 + 0.55 * heat);
    // faint cracks glowing from beneath
    float cr = abs(fbm(vec2(x * 3.3 + id * 1.7, (zn + sc) * 42.0 + hs * 5.0)) - 0.5);
    float crack = (1.0 - smoothstep(0.0, 0.022 + 0.010 * uBurst, cr)) * step(0.40 - 0.14 * uCombo, hs);
    rock += lavaRamp(0.45 + 0.35 * heat + 0.20 * uCombo) * crack * (0.10 + 0.55 * heat + 0.35 * uCombo + 0.70 * uBurst) * edgeFade;
    col = rock;
    // ---- lava joints (real channels: wider and brighter with intensity + combo) ----
    float jw = (0.0014 + 0.0016 * uL + 0.0008 * uCombo) * (0.8 + 0.4 * hs);
    float joint = 1.0 - smoothstep(jw, jw + fzw * 1.6, dj);
    float flow = fbm(vec2(x * 3.0 + sin(zn * 24.0) * 0.35, zn * 70.0 + uTime * (0.9 + 0.6 * uCombo) + hs * 4.0));
    vec3 lava = lavaRamp(0.30 + 0.60 * flow + 0.15 * uPulse + 0.18 * uCombo + 0.25 * uBurst) * (0.50 + 0.75 * heat + 0.25 * uCombo);
    col = mix(col, lava, joint);
    col += vec3(1.0, 0.30, 0.04) * exp(-dj / 0.010) * 0.14 * (heat + 0.4 * uCombo);              // heat spilling out of the joint
    // ---- molten inlays between lanes ----
    float seamL = 0.0; for (int i = 1; i < 4; i++) seamL += lineAA(abs(x - float(i - 2)), wpx * 0.95);
    col += lavaRamp(0.55 + 0.3 * flow + 0.2 * uBurst) * seamL * (0.30 + 0.35 * heat + 0.25 * uCombo);
    // ---- lane light: the lane you hit or hold lights its slabs ----
    col += ll.rgb * ll.a * (0.10 + 0.22 * exp(-zn * 7.0)) * smoothstep(0.55, 0.0, zn);
    col += lava * joint * ll.a * 0.5;
    // ---- milestone forge shockwave racing along the bridge ----
    float surge = uBurst * exp(-abs(zn - (1.0 - uBurst) * 0.95) * 12.0);
    col += vec3(1.0, 0.72, 0.24) * surge * (0.18 + 0.55 * joint + 0.25 * seamL);
    // ---- travelling light bands ----
    for (int i = 0; i < 3; i++){ float k = 1.0 - clamp(abs(zn - uBand[i].x) / (uBand[i].y * 0.5), 0.0, 1.0); col += vec3(1.0, 0.36, 0.06) * uBand[i].z * uAlive * k * (0.22 + 0.14 * uCombo); }
    // ---- forge heat at the hit line ----
    col += vec3(1.0, 0.36, 0.06) * exp(-max(zn, 0.0) * 9.0) * (0.05 + 0.10 * uL + 0.10 * uPulse + 0.08 * uCombo + 0.14 * uBass) * uAlive;
  }
  // ---- molten edge inlay + pulses ----
  float eIn = 1.0 - smoothstep(0.045, 0.12, abs(ax - 2.0));
  float eFlow = 0.55 + 0.45 * fbm(vec2(x * 8.0, zn * 60.0 + uTime * (1.2 + 0.7 * uCombo)));
  float eA = x < 0.0 ? uEdgeL : uEdgeR;
  col += lavaRamp(0.5 + 0.5 * eFlow + 0.25 * uBurst) * eIn * (0.55 + 0.9 * eA + 0.45 * uCombo + 0.70 * uBurst) * edgeFade;
  for (int i = 0; i < 6; i++){
    float z = uPul[i].x, pa = uPul[i].y; float along = clamp(1.0 - (z - zn) / 0.07, 0.0, 1.0) * step(zn, z);
    bool left = i < 3; float on = (left == (x < 0.0)) ? 1.0 : 0.0;
    col += vec3(1.0, 0.82, 0.38) * pa * along * eIn * on * (1.4 + 0.6 * uCombo);
  }
  // ---- outer ledge: dark rim then an open lava gutter flowing under the bridge ----
  if (ax >= 2.0) {
    float rim = smoothstep(2.0, 2.10, ax) * (1.0 - smoothstep(2.26, 2.34, ax));
    float gut = smoothstep(2.26, 2.42, ax);
    vec3 rock2 = vec3(0.04, 0.034, 0.038) * (0.7 + 0.6 * fbm(vec2(x * 4.0, zn * 40.0)));
    float lf = fbm(vec2(x * 2.2 + sin(zn * 18.0) * 0.4, zn * 38.0 + uTime * (0.7 + 0.5 * uCombo)));
    vec3 lv = lavaRamp(0.30 + 0.70 * lf + 0.15 * uPulse + 0.20 * uBurst) * (0.8 + 1.1 * heat + 0.35 * uCombo);
    col += mix(rock2, lv, gut) * (rim + gut) * edgeFade;
    // slow crust plates drifting on the gutter
    col *= 1.0 - 0.45 * gut * smoothstep(0.62, 0.78, fbm(vec2(x * 3.0, zn * 22.0 + uTime * 0.3)));
    a = 0.97 * edgeFade * (1.0 - smoothstep(HALFEDGE - 0.12, HALFEDGE, ax));
  }
  // the lane tint also spills slightly onto the molten edge on the matching side
  gl_FragColor = vec4(col, a);
}`.replace(/HALFEDGE/g, HALF_W.toFixed(2))

const COL_VERT = `
attribute float aF; varying vec3 vW; varying vec3 vL; varying float vF;
void main(){ vL = position; vF = aF; vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const COL_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vL; varying float vF; uniform float uL, uPulse, uAlive, uCombo, uBurst;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); if (dot(n, -vW) < 0.0) n = -n;
  float up = smoothstep(0.55, 0.95, n.y), h = clamp(vL.y, 0.0, 1.0);
  vec3 rock = vec3(0.080, 0.062, 0.060) * (0.62 + 0.75 * vn(vec2((vL.x + vL.z) * 9.0, vL.y * 2.6)));
  float below = pow(1.0 - h, 2.0) * (0.30 + 0.50 * uL + 0.20 * uPulse + 0.35 * uCombo + 0.65 * uBurst) * uAlive;
  vec3 col = rock + vec3(1.0, 0.35, 0.06) * below * 0.95 * (1.0 - up) + vec3(1.0, 0.30, 0.05) * 0.05 * up * (0.4 + uL + 0.4 * uCombo);
  float sy = fract(vL.y * 2.4 + 0.2), sw = fwidth(vL.y * 2.4) + 0.004; float seam = 1.0 - smoothstep(0.012, 0.012 + sw * 1.5, abs(sy - 0.5));
  col += mix(vec3(1.0, 0.40, 0.07), vec3(1.0, 0.85, 0.35), 0.35 * uCombo + 0.60 * uBurst) * seam * (0.45 + 0.45 * uL + 0.40 * uCombo + 0.70 * uBurst);
  gl_FragColor = vec4(col, vF);
}`

const NOTE_FRAG = `
void main(){
  vec3 n = flatN(), vd = normalize(-vW);
  float up = smoothstep(0.15, 0.95, n.y), fres = pow(1.0 - abs(dot(n, vd)), 2.0);
  float heat = 0.55 + 0.45 * uPulse + 0.30 * uL + 0.28 * uCombo + 0.40 * uBurst;
  float fid = h21(floor(n.xz * 7.0 + n.y * 13.0) + vPh);
  vec3 obs = vec3(0.030, 0.022, 0.032) + vec3(0.050, 0.040, 0.060) * fid;
  vec3 hv = normalize(normalize(vec3(-0.4, 0.8, 0.5)) + vd);
  float spec = pow(max(dot(n, hv), 0.0), 40.0);
  float eg = edgeOf(0.20);
  vec3 hot = mix(vC, vec3(1.0, 0.84, 0.45), 0.30 + 0.20 * uCombo);
  vec3 col = obs + vec3(1.0, 0.36, 0.07) * (1.0 - up) * 0.10 * heat;
  col += vC * 0.70 * smoothstep(0.45, 1.0, n.y) * heat;                                   // lane-coloured core showing through the top
  col += vec3(1.0, 0.62, 0.25) * spec * 0.55 + vC * fres * 0.55 * heat;
  col = mix(col, hot * (1.15 + 0.7 * heat), eg);                                          // molten facet edges
  if (vI.y > 0.5) col += vec3(1.0, 0.82, 0.40) * 0.55 * smoothstep(0.6, 1.0, n.y);        // onset marker: a white-hot top
  gl_FragColor = vec4(col, vI.x);
}`

const PAD_FRAG = `
void main(){
  vec2 q = p(); float r = length(q), on = vP.x, rec = clamp(vP.y, 0.0, 1.0); float R = 0.63;
  float ang = atan(q.y, q.x);
  float disc = 1.0 - smoothstep(R - 0.02, R, r);
  float cr = abs(vnoise(q * 7.0 + vP.z * 13.0) - 0.5); float crack = (1.0 - smoothstep(0.0, 0.05, cr)) * smoothstep(0.62, 0.15, r);
  vec3 col = vec3(0.028, 0.020, 0.024) + vec3(1.0, 0.30, 0.05) * crack * (0.30 + 0.55 * on + 0.45 * uCombo + 0.60 * uBurst);
  float inner = smoothstep(0.035, 0.0, abs(r - (R - 0.13)));
  col = mix(col, vC * (0.75 + 0.55 * on + 0.25 * uCombo), inner * 0.85);
  float rune = smoothstep(0.03, 0.0, abs(r - R * 0.52)) * smoothstep(0.25, 0.9, abs(sin(ang * 4.0 + uTime * 1.4 + vP.z * 6.0))) * (0.25 * uCombo + 0.70 * uBurst);
  col += vec3(1.0, 0.75, 0.28) * rune;
  float rim = smoothstep(0.060, 0.0, abs(r - R)), heat = clamp(on + rec + 0.35 * uBurst, 0.0, 1.0);
  vec3 rimC = mix(vec3(1.0, 0.34, 0.05), vec3(1.0, 0.92, 0.62), heat);
  vec3 outc = col * disc + rimC * rim * (1.0 + 0.5 * heat + 0.35 * uCombo) + vC * on * 0.28 * disc;
  float a = max(disc * (0.62 + 0.30 * on), rim);
  gl_FragColor = vec4(outc, a);
}`
const SHOCK_FRAG = `
void main(){
  vec2 q = p(); float r = length(q), age = clamp(vP.y, 0.0, 1.0), ang = atan(q.y, q.x);
  float R = 0.30 + age * 0.62;
  float jag = 0.055 * (vnoise(vec2(ang * 3.0, vP.z * 9.0 + age * 2.0)) - 0.5);
  float w = mix(0.075 + 0.025 * uCombo, 0.016, age);
  float ring = smoothstep(w, 0.0, abs(r - R - jag));
  float ring2 = smoothstep(w * 0.8, 0.0, abs(r - R * 0.60)) * (1.0 - age);
  float spokes = smoothstep(0.07, 0.0, abs(sin(ang * 5.0 + vP.z * 6.0))) * smoothstep(R, 0.0, r) * smoothstep(0.10, 0.30, r) * (1.0 - age);
  vec3 c = mix(vec3(1.0, 0.95, 0.72), mix(vec3(1.0, 0.36, 0.06), vC, 0.30), age);
  float glow = exp(-r * r * 5.0) * (1.0 - age) * (0.45 + 0.25 * uCombo);
  gl_FragColor = vec4(c, clamp(ring * (1.0 - age) * (1.3 + 0.35 * uCombo) + ring2 * 0.55 + spokes * 0.55 + glow, 0.0, 1.0));
}`

export function buildEmberTrack(c: TrackCtx): Track {
  const T = c.T
  const deck = new Deck(c, HALF_W, DECK_FRAG)
  // basalt columns (hexagonal prisms), 2 x 14, recycled with the song position
  const COLS = 14
  const cg = new T.CylinderGeometry(0.5, 0.56, 1, 6, 1); cg.translate(0, 0.5, 0)
  const colF = new Float32Array(COLS * 2); cg.setAttribute('aF', new T.InstancedBufferAttribute(colF, 1))
  const cu = { uL: { value: 0 }, uPulse: { value: 0 }, uAlive: { value: 1 }, uCombo: { value: 0 }, uBurst: { value: 0 } }
  const cm = new T.ShaderMaterial({ vertexShader: COL_VERT, fragmentShader: COL_FRAG, uniforms: cu, transparent: true })
  const cols = new T.InstancedMesh(cg, cm, COLS * 2); cols.frustumCulled = false; cols.renderOrder = 1; c.road.add(cols)
  const m4 = new T.Matrix4(), q = new T.Quaternion(), eu = new T.Euler(), sc = new T.Vector3(), ps = new T.Vector3()

  // lane-coloured light on the road at the hit line, plus a warm molten glow across the whole road
  const glow = new RingSet(c, c.road, 5, GLOW_FRAG, { additive: true, order: 2 })
  const pad = new RingSet(c, c.notes, 4, PAD_FRAG, { order: 4 })
  const shock = new RingSet(c, c.notes, 8, SHOCK_FRAG, { additive: true, order: 6 })
  const halo = new RingSet(c, c.notes, NOTE_CAP, GLOW_FRAG, { additive: true, order: 2 })
  const ig = addBary(T, new T.IcosahedronGeometry(0.5, 0)); ig.translate(0, 0.5, 0)
  const notes = new NoteSet(c, ig, NOTE_FRAG)
  const pool = new FlashPool()
  const sparks = new Bursts(c, { per: 14, life: 0.85, speed: 1.7, up: 2.7, grav: 6.8, size: 5, mode: 0, additive: true, tint: [1, 0.55, 0.15], tintMix: 0.55, whiten: 0.4, seed: 1 })
  const chips = new Bursts(c, { per: 5, life: 0.95, speed: 1.1, up: 1.9, grav: 8.5, size: 5.5, mode: 1, additive: false, dark: [0.05, 0.04, 0.045], tint: [1, 0.4, 0.1], tintMix: 0.6, seed: 2 })

  return {
    drop: 1.05,
    setRig(cc) {
      deck.setRig(cc)
    },
    base(d: EmberGameData, cc: TrackCtx) {
      deck.update(d, cc)
      const { L, alive, pulse, reduced } = d
      const { combo01, burst } = themeOverdrive(d.combo, d.comboTier, d.milestonePulse, reduced)
      cu.uL.value = L; cu.uPulse.value = reduced ? 0 : pulse; cu.uAlive.value = alive; cu.uCombo.value = combo01; cu.uBurst.value = burst
      // columns: stand on the deck's outer strip, move with the notes (same song-position scroll as the slabs)
      const s = d.t / d.approach
      let n = 0
      for (let side = 0; side < 2; side++) for (let i = 0; i < COLS; i++) {
        const seed = i * 2 + side * 31
        const zn = -0.07 + (((i / COLS - s / 1.07 + side * 0.31) % 1) + 1) % 1 * 1.07
        const present = hash(seed + 5) > 0.30
        const hgt = 0.18 + hash(seed + 9) * 0.72, rad = 0.17 + hash(seed + 13) * 0.14
        const x = (side ? 1 : -1) * (2.42 + hash(seed + 17) * 0.22)
        ps.set(x, cc.rig.groundY, cc.zOf(zn)); eu.set(0, hash(seed + 3) * 3, 0); q.setFromEuler(eu); sc.set(present ? rad * 2 : 0, hgt, present ? rad * 2 : 0)
        m4.compose(ps, q, sc); cols.setMatrixAt(n, m4)
        colF[n] = (1 - smoothstep(0.72, 1.05, zn)) * smoothstep(-0.07, -0.03, zn)
        n++
      }
      cols.instanceMatrix.needsUpdate = true; (cg.attributes.aF as THREE_NS.BufferAttribute).needsUpdate = true
      // glow on the road at the hit line
      glow.begin(d)
      const mg = hexRgb('#ff7a1a')
      glow.add(cc, 0, 0, 5.0, 2.2, mg, Math.min(1, (0.34 + 0.12 * L + 0.16 * pulse) * alive * 0.6), 0, 0, 0, 0.013)
      for (let l = 0; l < 4; l++) {
        const r = laneResponse(d.perfNow - d.laneGlowAt[l], d.laneGlowS[l])
        if (r.alpha > 0.01) glow.add(cc, laneX(l), 0, 1.5 * r.scale, 1.5 * r.scale, hexRgb(d.lanes[l]), r.alpha * 0.55, 0, 0, l, 0.013)
      }
      glow.end()
    },
    notes(d: EmberGameData, cc: TrackCtx) {
      halo.begin(d)
      notes.fill(d, cc, {
        w: 0.80, h: 0.30, depthK: 0.92,
        each: (nt, z, depth, alpha, rgb, missed) => { if (!missed) halo.add(cc, laneX(nt.lane), z, 1.35, depth * 3.0, rgb, 0.26 * Math.min(1, 0.4 + (1 - z)) * Math.min(1, alpha + 0.2), 0, 0, nt.lane, 0.011) },
      })
      halo.end()
      pad.begin(d)
      for (let l = 0; l < 4; l++) {
        const r = laneResponse(d.perfNow - d.laneGlowAt[l], d.laneGlowS[l])
        pad.add(cc, laneX(l), 0, 1.4, 1.4, hexRgb(d.lanes[l]), d.pressed[l] ? 1 : 0, r.alpha, l * 0.37, l, 0.016)
      }
      pad.end()
      pool.update(d, 900)
      shock.begin(d)
      for (const f of pool.fx) if (f.on && f.age < 0.62) shock.add(cc, f.x, 0, 2.1, 2.1, f.rgb, 1, f.age / 0.62, f.x * 3.7 + 1, f.lane, 0.02)
      shock.end()
      sparks.update(cc, pool, d); chips.update(cc, pool, d)
    },
    dispose() {
      deck.dispose(); cg.dispose(); cm.dispose(); cols.dispose(); glow.dispose(); pad.dispose(); shock.dispose(); halo.dispose(); notes.dispose(); sparks.dispose(); chips.dispose()
    },
  }
}
const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
