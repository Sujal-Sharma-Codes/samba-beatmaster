/**
 * The 3D menu backdrop: ONE WebGL canvas, ONE scene, behind every screen except gameplay.
 *
 * Per environment it draws: a sky sphere (a single fragment shader: gradient, stars, and the theme's own sky: aurora curtains and moon / nebula and ringed planet /
 * volcanic glow and smoke / striped sun), a ground plane shader (ice / bioluminescent water / lava cracks / neon grid), three layers of silhouette scenery (vertex-coloured
 * meshes, so no lights and no shadows), a few instanced props (pines / mushrooms / basalt columns / skyline) and one `Points` object for the particles (snow / spores / embers / dust).
 * Everything is a handful of draw calls. The camera glides between a pose per screen, follows the pointer a little and sways slowly.
 *
 * The audio-reactive parts (sky glow, lava, nebula, sun pulse, particle speed) read the REAL level of the menu soundtrack (bass and overall, `getAudio`). When no music is playing they
 * breathe slowly on their own; that idle motion is time-based, not audio.
 *
 * Cost control: frame-rate cap per level and per screen, pixel-ratio cap, pause when hidden or inactive, a slow-frame detector that asks the owner to step the level down,
 * and a complete dispose (geometries, materials, renderer, context).
 */
import * as THREE from 'three'
import { FX_SPECS, POSES } from '../../engine/menuEnv'
import type { EnvPalette, FxSpec, MenuEnv, MenuFxLevel } from '../../engine/menuEnv'
import type { Page } from '../../types'

const KIND: Record<MenuEnv, number> = { aurora: 1, cosmic: 2, ember: 3 }
const col = (h: string) => new THREE.Color(h)
const rnd = (i: number, k = 1) => { const v = Math.sin(i * 127.1 * k + k * 311.7) * 43758.5453; return v - Math.floor(v) }

const NOISE = `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 hash2(vec2 p){ return vec2(hash(p), hash(p + 17.31)); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * vn(p); p = p * 2.03 + 7.7; a *= 0.5; } return s; }
float crack(vec2 p){ vec2 n = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){ vec2 g = vec2(float(i), float(j)); vec2 r = g + hash2(n + g) - f; float d = dot(r, r); if (d < d1){ d2 = d1; d1 = d; } else if (d < d2){ d2 = d; } }
  return sqrt(d2) - sqrt(d1); }
`
type U = Record<string, THREE.IUniform>
const mkU = (): U => ({
  uTime: { value: 0 }, uBass: { value: 0 }, uLevel: { value: 0 }, uK: { value: 0 }, uPx: { value: 1 },
  uTop: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uGround: { value: new THREE.Color() },
  uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uC: { value: new THREE.Color() },
})

const SKY_VERT = `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`
const SKY_FRAG = `
precision highp float; varying vec3 vDir;
uniform float uTime, uBass, uLevel, uK; uniform vec3 uTop, uMid, uHor, uA, uB, uC;
${NOISE}
void main(){
  vec3 d = normalize(vDir); float h = d.y, az = atan(d.x, -d.z);
  float glow = 0.55 + 0.75 * uLevel + 0.55 * uBass;
  vec3 col = mix(uHor, uMid, smoothstep(0.0, 0.32, h)); col = mix(col, uTop, smoothstep(0.22, 0.85, h));
  // stars (fewer and dimmer where the sky is lit)
  vec2 sp = vec2(az * 46.0, h * 46.0), cell = floor(sp); float sh = hash(cell);
  float star = step(0.987, sh) * (0.55 + 0.45 * sin(uTime * (0.8 + 3.0 * hash(cell + 3.1)) + sh * 40.0)) * smoothstep(0.06, 0.35, h);
  col += vec3(0.85, 0.92, 1.0) * star * (uK > 2.5 ? 0.25 : 0.85) * (1.0 - length(fract(sp) - 0.5) * 1.6);
  if (uK > 0.5 && uK < 1.5){                                                    // AURORA: three drifting curtains and a moon
    for (int i = 0; i < 3; i++){
      float fi = float(i);
      float f = az * (1.6 + fi * 0.55) + uTime * (0.03 + 0.012 * fi) + fbm(vec2(az * 1.1 + fi * 5.0, uTime * 0.04 + fi)) * 2.6;
      float rays = pow(0.5 + 0.5 * sin(f * 5.0 + fbm(vec2(az * 4.0, fi)) * 3.0), 2.4);
      float env = smoothstep(0.05, 0.16, h) * (1.0 - smoothstep(0.30 + 0.06 * fi, 0.62 + 0.08 * fi, h));
      env *= 0.45 + 0.55 * fbm(vec2(az * 2.0 + fi * 9.0, uTime * 0.03));
      vec3 c = mix(uA, mix(uB, uC, fi * 0.5), smoothstep(0.1, 0.55, h));
      col += c * rays * env * (0.30 + 0.34 * glow) * (1.0 - 0.18 * fi);
    }
    vec3 md = normalize(vec3(0.55, 0.42, -0.72)); float md0 = dot(d, md);
    col += vec3(0.8, 0.9, 1.0) * (smoothstep(0.9992, 0.9996, md0) * 0.95 + pow(max(md0, 0.0), 400.0) * 0.5 + pow(max(md0, 0.0), 40.0) * 0.07);
  } else if (uK > 1.5 && uK < 2.5){                                             // COSMIC: nebula and a ringed planet
    float n1 = fbm(vec2(az * 1.5, h * 3.2) + vec2(uTime * 0.006, 0.0)), n2 = fbm(vec2(az * 3.0 + 9.0, h * 5.0) - uTime * 0.01);
    float band = exp(-pow((h - 0.30 - 0.12 * sin(az * 2.3 + 0.7)) * 2.6, 2.0));
    col += mix(uA, uB, smoothstep(0.25, 0.75, n2)) * pow(n1, 2.2) * band * (0.55 + 0.35 * glow);
    col += uC * pow(fbm(vec2(az * 2.0 - 4.0, h * 4.0 + uTime * 0.01)), 3.0) * 0.28 * smoothstep(0.1, 0.5, h);
    vec3 pd = normalize(vec3(-0.5, 0.30, -0.80)); float pa = acos(clamp(dot(d, pd), -1.0, 1.0)), pr = 0.17;
    if (pa < pr){ vec3 off = (d - pd * dot(d, pd)) / pr; vec3 nrm = normalize(off + pd * sqrt(max(0.0, 1.0 - dot(off, off))));
      float l = clamp(dot(nrm, normalize(vec3(0.6, 0.5, 0.7))), 0.0, 1.0); float bands = 0.5 + 0.5 * sin(nrm.y * 14.0 + fbm(nrm.xy * 4.0) * 3.0);
      col = mix(mix(vec3(0.20, 0.10, 0.45), vec3(0.50, 0.75, 0.95), bands), col * 0.2, 0.0) * (0.18 + 0.95 * l) + uA * pow(1.0 - dot(nrm, pd), 3.0) * 0.4; }
    else col += uB * exp(-(pa - pr) * 9.0) * 0.18;
    vec3 rx = normalize(cross(pd, vec3(0.0, 1.0, 0.0))), ry = cross(rx, pd); vec3 dd = d - pd * dot(d, pd);
    float u = dot(dd, rx) / 0.30, v = dot(dd, ry) / 0.08; float rr = length(vec2(u, v));
    col += vec3(0.65, 0.75, 1.0) * smoothstep(0.78, 0.86, rr) * (1.0 - smoothstep(1.0, 1.06, rr)) * 0.32 * step(0.0, dot(d, pd)) * (pa < pr && v < 0.0 ? 0.0 : 1.0);
  } else if (uK > 2.5){                                                          // EMBER: a glowing horizon, drifting smoke lit from below
    float g = pow(clamp(1.0 - h * 2.4, 0.0, 1.0), 2.2);
    col += uA * g * (0.50 + 0.45 * glow);
    float sm = fbm(vec2(az * 2.4 + uTime * 0.012, h * 5.5 - uTime * 0.03)); float cl = smoothstep(0.42, 0.78, sm) * smoothstep(0.02, 0.2, h) * (1.0 - smoothstep(0.45, 0.8, h));
    col = mix(col, uMid * 0.55 + uA * 0.28 * g * 2.0 * (0.6 + 0.4 * uBass), cl * 0.75);
    col += uB * pow(max(0.0, 1.0 - abs(h - 0.02) * 20.0), 2.0) * 0.12 * glow;
  }
  // HORIZON SILHOUETTES (V7.1): the same landforms the gameplay world is built from, so the menu and the game read as one place. All procedural, a handful of noise calls.
  if (h < 0.30){
    if (uK > 0.5 && uK < 1.5){                                                   // AURORA: two snow ranges and a line of pines
      float far = 0.035 + 0.15 * pow(fbm(vec2(az * 1.6 + 3.0, 1.0)), 1.7);
      if (h < far){ col = mix(col, mix(vec3(0.045, 0.065, 0.14), vec3(0.18, 0.25, 0.42), smoothstep(far - 0.06, far, h)), 0.96); col += vec3(0.50, 0.62, 0.86) * smoothstep(far - 0.016, far, h) * 0.30; }
      float near = 0.012 + 0.045 * pow(fbm(vec2(az * 3.4 + 9.0, 5.0)), 1.3);
      float cell = floor(az * 90.0), tri = 1.0 - abs(fract(az * 90.0) - 0.5) * 2.0;
      float pine = near + 0.05 * step(0.32, hash(vec2(cell, 7.0))) * tri * (0.5 + hash(vec2(cell, 3.0)));
      if (h < pine){ col = mix(col, vec3(0.010, 0.032, 0.048), 0.97); col += vec3(0.05, 0.20, 0.22) * smoothstep(pine - 0.010, pine, h) * 0.5 * glow; }
    } else if (uK > 1.5 && uK < 2.5){                                            // COSMIC: a violet ridge, giant mushrooms and crystal spires
      float far = 0.02 + 0.07 * pow(fbm(vec2(az * 2.2 + 5.0, 2.0)), 1.5);
      if (h < far){ col = mix(col, vec3(0.05, 0.025, 0.13), 0.9); }
      float cells = floor(az * 24.0), f = fract(az * 24.0) - 0.5, hs = hash(vec2(cells, 4.0)), hb = hash(vec2(cells, 8.0));
      float inside = 0.0, rim = 0.0;
      if (hs < 0.55){                                                           // mushroom: stem and an elliptical cap
        float stem = 0.03 + 0.07 * hb, capR = 0.26 + 0.22 * hash(vec2(cells, 6.0));
        float cap = length(vec2(f / capR, (h - stem) / (0.020 + 0.016 * hb)));
        inside = max(step(abs(f), 0.045) * step(h, stem), 1.0 - smoothstep(0.92, 1.0, cap)); rim = smoothstep(0.65, 1.0, cap) * (1.0 - step(1.0, cap));
      } else if (hs < 0.85){                                                    // crystal spire: a tall narrow triangle
        float ht = 0.06 + 0.13 * hb, w = (1.0 - h / ht) * 0.20; inside = step(abs(f), w) * step(h, ht); rim = step(w * 0.72, abs(f)) * inside;
      }
      col = mix(col, vec3(0.030, 0.012, 0.080), inside * 0.97) + mix(uA, uB, hb) * rim * inside * (0.28 + 0.4 * glow);
    } else if (uK > 2.5){                                                        // EMBER: volcano cones with glowing craters and lava streaks, over a jagged basalt ridge
      float cells = floor(az * 6.0), f = fract(az * 6.0) - 0.5, hv = 0.09 + 0.10 * hash(vec2(cells, 1.0));
      float cone = hv - abs(f + 0.12 * (hash(vec2(cells, 2.0)) - 0.5)) * hv * 2.4;
      float ridge = 0.012 + 0.05 * pow(fbm(vec2(az * 7.0, 3.0)), 1.5);
      if (h < max(cone, ridge)){ col = mix(col, vec3(0.020, 0.022, 0.034), 0.97); }
      if (h < cone && h > cone - 0.05){ col += uA * smoothstep(cone - 0.05, cone, h) * (0.55 + 0.6 * glow); }          // glowing crater lip
      float streak = smoothstep(0.55, 0.9, fbm(vec2(az * 30.0, h * 4.0))) * step(h, cone) * step(cone - 0.12, h);
      col += uB * streak * 0.5 * (0.5 + glow) * smoothstep(0.0, 0.05, cone);
      col += vec3(0.10, 0.14, 0.24) * smoothstep(ridge - 0.012, ridge, h) * step(h, ridge) * 0.6;                    // a cold edge light on the basalt ridge
    }
  }
  gl_FragColor = vec4(col, 1.0);
}`

const GROUND_VERT = `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const GROUND_FRAG = `
precision highp float; varying vec3 vW;
uniform float uTime, uBass, uLevel, uK; uniform vec3 uHor, uGround, uA, uB, uC, uMid;
${NOISE}
void main(){
  vec2 p = vec2(vW.x, vW.z - uTime * 1.6);
  float d = length(vW.xz - cameraPosition.xz), glow = 0.55 + 0.75 * uLevel + 0.55 * uBass;
  vec3 col = uGround;
  if (uK < 1.5){                                                           // frozen lake: dark ice, faint reflections, sparkle
    float v = fbm(p * 0.07); col = mix(uGround, uMid, v * 0.55);
    float cr = 1.0 - smoothstep(0.0, 0.05, crack(p * 0.16)); col += uA * cr * 0.10 * glow;
    vec2 c = floor(p * 5.0); float sp = step(0.994, hash(c)) * (0.5 + 0.5 * sin(uTime * 2.0 + hash(c + 1.7) * 30.0)); col += vec3(0.8, 0.95, 1.0) * sp * (1.0 - smoothstep(10.0, 60.0, d)) * 0.9;
    col += mix(uA, uB, 0.5) * pow(max(0.0, 1.0 - abs(vW.x) * 0.02), 4.0) * 0.10 * glow * exp(-d * 0.012);
  } else if (uK < 2.5){                                                           // bioluminescent water: luminous veins and slow ripples
    float f = fbm(p * 0.09 + uTime * 0.02); float vein = pow(1.0 - abs(f * 2.0 - 1.0), 7.0);
    col += mix(uA, uB, fbm(p * 0.04 + 3.0)) * vein * (0.40 + 0.6 * glow) * (1.0 - smoothstep(40.0, 240.0, d));
    col += uC * pow(fbm(p * 0.03 - uTime * 0.015), 3.0) * 0.20;
  } else {                                                                        // lava field: crust plates over a flowing glow
    vec2 q = p * 0.11 + vec2(uTime * 0.02, 0.0) + (vec2(fbm(p * 0.05), fbm(p * 0.05 + 5.0)) - 0.5) * 1.6;
    float cr = crack(q); float lava = 1.0 - smoothstep(0.0, 0.10, cr);
    col = mix(uGround, uGround * 1.8 + uC * 0.05, fbm(p * 0.3));
    col += mix(uB, uA, fbm(p * 0.07 + uTime * 0.03)) * lava * (0.65 + 0.9 * glow) * (1.0 - smoothstep(80.0, 260.0, d) * 0.5);
  }
  float f = smoothstep(25.0, 330.0, d); col = mix(col, uHor, pow(f, 0.7));
  gl_FragColor = vec4(col, 1.0);
}`

const PART_VERT = `
attribute vec4 aSeed;
uniform float uTime, uBass, uLevel, uK, uPx; uniform vec3 uA, uB, uC;
varying vec3 vCol; varying float vA;
void main(){
  float t = uTime * (0.8 + 0.5 * uLevel);
  vec3 p = vec3((aSeed.x - 0.5) * 90.0, 0.0, -88.0 + aSeed.z * 98.0);
  float H = 34.0, sz = 1.0; vCol = vec3(1.0); vA = 1.0;
  float tw = 0.65 + 0.35 * sin(uTime * (1.0 + aSeed.w * 3.0) + aSeed.w * 40.0);
  if (uK > 2.5){                                                                  // embers rise and flicker
    H = 22.0; p.y = mod(aSeed.y * H + t * (1.2 + 2.2 * aSeed.w), H); p.x += sin(t * 0.7 + aSeed.w * 30.0) * 1.6 * (1.0 + p.y * 0.05);
    vCol = mix(uA, uB, aSeed.w) * (1.0 + 0.8 * uBass); sz = 1.2 + 2.6 * aSeed.w; vA = tw * (1.0 - p.y / H) * 1.2;
  } else if (uK > 1.5){                                                           // spores drift in slow loops
    H = 26.0; p.y = 0.6 + aSeed.y * H + sin(t * 0.25 + aSeed.w * 20.0) * 1.4; p.x += sin(t * 0.2 + aSeed.w * 9.0) * 2.0; p.z += cos(t * 0.17 + aSeed.w * 5.0) * 1.5;
    vCol = mix(mix(uA, uB, step(0.5, aSeed.w)), uC, step(0.85, aSeed.w)); sz = 1.0 + 2.8 * fract(aSeed.w * 7.0); vA = tw * (0.5 + 0.7 * uBass);
  } else {                                                           // snow falls and sways
    H = 28.0; p.y = mod(aSeed.y * H - t * (0.9 + 1.1 * aSeed.w), H); p.x += sin(t * 0.35 + aSeed.w * 25.0) * 1.2 + t * 0.15;
    p.x = mod(p.x + 45.0, 90.0) - 45.0; vCol = vec3(0.82, 0.93, 1.0); sz = 1.0 + 2.2 * fract(aSeed.w * 5.0); vA = 0.55 + 0.4 * tw;
  }
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(sz * uPx * 22.0 / max(-mv.z, 1.0), 1.0, 8.0 * uPx);
  vA *= smoothstep(1.5, 9.0, -mv.z);
}`
const PART_FRAG = `precision highp float; varying vec3 vCol; varying float vA;
void main(){ vec2 c = gl_PointCoord - 0.5; float r = length(c) * 2.0; float a = (1.0 - smoothstep(0.0, 1.0, r)); a *= a; gl_FragColor = vec4(vCol * a * vA, a * vA); }`

const GLOW_FRAG = `precision highp float; varying vec2 vUv; uniform vec3 uColor; uniform float uAmt;
void main(){ float r = length(vUv - 0.5) * 2.0; float a = pow(max(1.0 - r, 0.0), 2.4) * uAmt; gl_FragColor = vec4(uColor * a, a); }`
const GLOW_VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`

// ---------------------------------------------------------------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------------------------------------------------------------
/** A ridge strip: x across `width`, top height from layered sine noise (spiky when `jag` is high), bottom below the ground. Vertex colours: dark body, lit rim. */
function ridge(width: number, base: number, amp: number, jag: number, seed: number, body: THREE.Color, rim: THREE.Color): THREE.BufferGeometry {
  const seg = 160, pos: number[] = [], colr: number[] = [], idx: number[] = []
  for (let i = 0; i <= seg; i++) {
    const x = (i / seg - 0.5) * width
    let n = 0.5 * Math.sin(x * 0.021 + seed) + 0.3 * Math.sin(x * 0.057 + seed * 2.1) + 0.2 * Math.sin(x * 0.13 + seed * 3.7)
    n += jag * (rnd(i, seed) - 0.5) * 0.9 + jag * 0.5 * Math.abs(Math.sin(x * 0.19 + seed))
    const top = base + amp * (0.5 + 0.5 * n)
    pos.push(x, top, 0, x, -3, 0); colr.push(rim.r, rim.g, rim.b, body.r, body.g, body.b)
    if (i < seg) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3) }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.setIndex(idx); return g
}
/** Merge simple geometries (non-indexed) with a per-vertex colour gradient from `lo` (bottom) to `hi` (top) along y. */
function paint(g: THREE.BufferGeometry, lo: THREE.Color, hi: THREE.Color): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g, p = ng.attributes.position as THREE.BufferAttribute; let mn = Infinity, mx = -Infinity
  for (let i = 0; i < p.count; i++) { mn = Math.min(mn, p.getY(i)); mx = Math.max(mx, p.getY(i)) }
  const c = new Float32Array(p.count * 3), t = new THREE.Color()
  for (let i = 0; i < p.count; i++) { t.copy(lo).lerp(hi, (p.getY(i) - mn) / Math.max(1e-4, mx - mn)); c[i * 3] = t.r; c[i * 3 + 1] = t.g; c[i * 3 + 2] = t.b }
  ng.setAttribute('color', new THREE.BufferAttribute(c, 3)); return ng
}
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], colr: number[] = []
  for (const g of parts) { const p = g.attributes.position.array, c = g.attributes.color.array; for (let i = 0; i < p.length; i++) pos.push(p[i]); for (let i = 0; i < c.length; i++) colr.push(c[i]) }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); return o
}

// ---------------------------------------------------------------------------------------------------------------------------------
// the scene
// ---------------------------------------------------------------------------------------------------------------------------------
export type MenuSceneOpts = {
  env: MenuEnv; palette: EnvPalette; level: MenuFxLevel; page: Page
  getAudio: () => { bass: number; level: number } | null
  onLevels?: (bass: number, level: number) => void
  onSlow?: () => void
  onLost?: () => void
  onRestored?: () => void
  reduced: boolean
}
export type MenuScene = {
  /** Change world and/or palette (environment or appearance changed): the scene dips into a veil, rebuilds, and fades back in. */
  setLook(e: MenuEnv, palette: EnvPalette): void; setPage(p: Page): void; setLevel(l: MenuFxLevel): void; setPointer(x: number, y: number): void
  setActive(a: boolean): void; setReduced(r: boolean): void
  resize(): void; dispose(): void
  stats(): { fps: number; veil: number; swapping: boolean; lost: boolean; horizon: string; env: MenuEnv; level: MenuFxLevel; drawCalls: number; triangles: number; width: number; height: number; pixelRatio: number; particles: number; geometries: number; textures: number }
}

export function createMenuScene(canvas: HTMLCanvasElement, o: MenuSceneOpts): MenuScene | null {
  let renderer: THREE.WebGLRenderer
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: true }) } catch { return null }
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.setClearColor(0x05061a, 1)
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(56, 1, 0.1, 700)
  camera.rotation.order = 'YXZ'
  const U = mkU()
  let env = o.env, pal: EnvPalette = o.palette, level = o.level, spec: FxSpec = FX_SPECS[level], page: Page = o.page, active = true, reduced = o.reduced
  let group = new THREE.Group(); scene.add(group)
  const own: { dispose(): void }[] = []
  const sky = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 18), new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: U, side: THREE.BackSide, depthWrite: false }))
  sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky)
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.ShaderMaterial({ vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG, uniforms: U, extensions: { derivatives: true } as never }))
  ground.rotation.x = -Math.PI / 2; ground.frustumCulled = false; scene.add(ground)
  // the veil: one full-screen quad faded in and out around a look change, so a different environment or appearance never cuts
  const VEIL_U = { uVeil: { value: 0 }, uVeilCol: { value: new THREE.Color() } }
  const veilMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'precision highp float; uniform float uVeil; uniform vec3 uVeilCol; void main(){ gl_FragColor = vec4(uVeilCol, uVeil); }',
    uniforms: VEIL_U, transparent: true, depthTest: false, depthWrite: false }))
  veilMesh.frustumCulled = false; veilMesh.renderOrder = 1000; veilMesh.visible = false; scene.add(veilMesh)
  let swap: { env: MenuEnv; pal: EnvPalette; phase: 'out' | 'in' } | null = null
  const VEIL_OUT = 0.24, VEIL_IN = 0.42                                          // seconds to fade down / back up
  const sprites: THREE.Mesh[] = []
  let points: THREE.Points | null = null

  function clearGroup() {
    scene.remove(group)
    group.traverse(m => { const mm = m as THREE.Mesh; if (mm.geometry) mm.geometry.dispose(); const mat = mm.material as THREE.Material | THREE.Material[] | undefined; if (mat) (Array.isArray(mat) ? mat : [mat]).forEach(x => x.dispose()) })
    group = new THREE.Group(); scene.add(group); sprites.length = 0; points = null
  }
  const glowSprite = (c: THREE.Color, size: number, amt: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, uniforms: { uColor: { value: c }, uAmt: { value: amt } }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }))
    m.position.set(x, y, z); group.add(m); sprites.push(m); return m
  }
  const basic = () => new THREE.MeshBasicMaterial({ vertexColors: true })
  const inst = (g: THREE.BufferGeometry, n: number, place: (i: number, m: THREE.Matrix4, c: THREE.Color) => void, tint = false) => {
    const mesh = new THREE.InstancedMesh(g, basic(), n), m = new THREE.Matrix4(), c = new THREE.Color()
    for (let i = 0; i < n; i++) { c.set(0xffffff); place(i, m, c); mesh.setMatrixAt(i, m); if (tint) mesh.setColorAt(i, c) }
    mesh.frustumCulled = false; group.add(mesh); return mesh
  }
  const q = new THREE.Quaternion(), e = new THREE.Euler(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3()
  const put = (m: THREE.Matrix4, x: number, y: number, z: number, sx: number, sy: number, sz: number, ry = 0) => { e.set(0, ry, 0); q.setFromEuler(e); m.compose(p3.set(x, y, z), q, s3.set(sx, sy, sz)) }

  function buildEnv() {
    clearGroup()
    const P: EnvPalette = pal
    U.uK.value = KIND[env]
    for (const [k, v] of [['uTop', P.top], ['uMid', P.mid], ['uHor', P.horizon], ['uGround', P.ground], ['uA', P.a], ['uB', P.b], ['uC', P.c]] as const) (U[k].value as THREE.Color).set(v)
    scene.background = null
    renderer.setClearColor(col(P.horizon), 1)
    // three layers of scenery (two on Low)
    const hor = col(P.horizon)
    const layers = [
      { z: -190, base: 6, amp: 34, jag: env === 'aurora' ? 0.55 : env === 'ember' ? 0.45 : 0.3, mixH: 0.45, seed: 1.3 },
      { z: -120, base: 3, amp: 24, jag: 0.5, mixH: 0.28, seed: 4.1 },
      { z: -62, base: 1, amp: 13, jag: env === 'cosmic' ? 0.35 : 0.6, mixH: 0.1, seed: 7.9 },
    ].slice(3 - spec.layers)
    layers.forEach((l, i) => {
      const body = col(P.ridge[i + (3 - spec.layers)]).lerp(hor, l.mixH), rim = body.clone().lerp(col(P.a), env === 'ember' ? 0.25 : 0.12).multiplyScalar(1.5)
      const g = ridge(600, l.base, l.amp, l.jag, l.seed, body, rim); const m = new THREE.Mesh(g, basic()); m.position.set(0, 0, l.z); m.frustumCulled = false; group.add(m)
    })
    // props
    if (env === 'aurora') {
      const body = col('#0b2a3c'), snow = col('#cfe9ff'), deep = col('#061622')
      const cone = (r: number, h: number, y: number) => { const g = new THREE.ConeGeometry(r, h, 7, 1, true); g.translate(0, y + h / 2, 0); return paint(g, deep.clone().lerp(body, 0.4), snow.clone().multiplyScalar(0.8)) }
      const pine = merge([cone(1.7, 3.0, 1.2), cone(1.3, 2.6, 2.8), cone(0.9, 2.2, 4.3), cone(0.5, 1.6, 5.6)])
      inst(pine, 46 + (spec.layers - 2) * 24, (i, m) => { const side = i % 2 ? 1 : -1, near = i < 10; put(m, side * ((near ? 9 : 13) + rnd(i, 3) * (near ? 14 : 70)), 0, -(near ? 6 + rnd(i, 5) * 22 : 30 + rnd(i, 5) * 70), (near ? 1.6 : 1) + rnd(i, 7) * 0.9, (near ? 1.7 : 1) + rnd(i, 9) * 1.1, (near ? 1.6 : 1) + rnd(i, 7) * 0.9, rnd(i, 11) * 6) })
      glowSprite(col(P.a), 220, 0.18, 0, 12, -250)
    } else if (env === 'cosmic') {
      const stem = col('#6a4fb0'), capLo = col('#5a1a96'), capHi = col('#ff4fc8')
      const st = (() => { const g = new THREE.CylinderGeometry(0.16, 0.26, 3, 8, 1, true); g.translate(0, 1.5, 0); return paint(g, col('#241048'), stem) })()
      const cap = (() => { const g = new THREE.SphereGeometry(1.6, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(1, 0.62, 1); g.translate(0, 3.0, 0); return paint(g, capLo, capHi) })()
      const mush = merge([st, cap])
      const mi = inst(mush, 34 + (spec.layers - 2) * 20, (i, m, c) => { const side = i % 2 ? 1 : -1, near = i < 8; const s = (near ? 1.6 : 0.9) + rnd(i, 7) * (near ? 2.2 : 2.6); put(m, side * ((near ? 9 : 12) + rnd(i, 3) * (near ? 12 : 80)), 0, -(near ? 6 + rnd(i, 5) * 22 : 30 + rnd(i, 5) * 80), s, s * (0.8 + rnd(i, 9) * 0.7), s, rnd(i, 11) * 6); c.setHSL(0.74 + rnd(i, 13) * 0.2, 0.7, 0.55 + 0.4 * rnd(i, 15)) }, true)
      void mi
    } else if (env === 'ember') {
      const lo = col('#ff5a10'), hi = col('#120707')
      const colG = merge([0, 1, 2, 3, 4, 5, 6].map(k => { const h = 2 + rnd(k, 3) * 5.5, g = new THREE.CylinderGeometry(0.55, 0.6, h, 6, 1, false); const a = k === 0 ? [0, 0] : [Math.cos(k * 1.047) * 1.05, Math.sin(k * 1.047) * 1.05]; g.translate(a[0], h / 2, a[1]); return paint(g, lo, hi) }))
      inst(colG, 22 + (spec.layers - 2) * 12, (i, m) => { const side = i % 2 ? 1 : -1, near = i < 6; put(m, side * ((near ? 10 : 15) + rnd(i, 3) * (near ? 10 : 70)), 0, -(near ? 8 + rnd(i, 5) * 20 : 28 + rnd(i, 5) * 80), 0.8 + rnd(i, 7) * 1.3, 0.8 + rnd(i, 9) * 1.1, 0.8 + rnd(i, 7) * 1.3, rnd(i, 11) * 6) })
      glowSprite(col(P.a), 70, 0.9, -48, 20, -165); glowSprite(col(P.c), 190, 0.3, -48, 20, -166)
    } else {
      const lo = col('#12073a'), hi = col('#2c0f68')
      const bld = paint(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), lo, hi)
      inst(bld, 70 + (spec.layers - 2) * 30, (i, m) => { const x = (i / 70 - 0.5) * 340 + (rnd(i, 3) - 0.5) * 3, near = Math.abs(x) < 30; const h = (near ? 5 : 9) + rnd(i, 5) * (near ? 12 : 30) * (0.4 + Math.abs(x) / 160); put(m, x, 0, -150 - rnd(i, 9) * 22, 3.5 + rnd(i, 7) * 5, h, 3 + rnd(i, 11) * 4) })
      glowSprite(col(P.b), 260, 0.28, 0, 18, -240)
    }
    // particles
    const n = spec.particles, seeds = new Float32Array(n * 4); for (let i = 0; i < n * 4; i++) seeds[i] = rnd(i, 17.3)
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); pg.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4))
    points = new THREE.Points(pg, new THREE.ShaderMaterial({ vertexShader: PART_VERT, fragmentShader: PART_FRAG, uniforms: U, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }))
    points.frustumCulled = false; group.add(points)
    ground.visible = true
  }

  // ---- camera rig ----
  const cur = { x: 0, y: 1.7, z: 7, yaw: 0, pitch: 0.06, fov: 56 }
  const tgt = () => POSES[page]
  Object.assign(cur, { x: tgt().x, y: tgt().y, z: tgt().z, yaw: tgt().yaw, pitch: tgt().pitch, fov: tgt().fov })
  let px = 0, py = 0, spx = 0, spy = 0
  let size = { w: 0, h: 0, pr: 1 }
  function resize() {
    const w = Math.max(2, canvas.clientWidth), h = Math.max(2, canvas.clientHeight)
    const pr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, spec.dpr, Math.sqrt(spec.maxPx / (w * h))))
    renderer.setPixelRatio(pr); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix()
    U.uPx.value = (h * pr) / 720; size = { w, h, pr }
  }

  // ---- loop ----
  let raf = 0, ctxLost = false, last = 0, tAnim = 0, slowCount = 0, fpsAvg = 60, lastLevelsCb = 0, peak = 0.25, bass = 0, lvl = 0, disposed = false, lastRender = 0
  const info = () => renderer.info
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame)
    if (disposed || !active || document.hidden || ctxLost) { last = now; return }
    const busy = POSES[page].busy, fps = reduced ? 12 : busy ? spec.fpsIdle : spec.fps
    if (now - lastRender < 1000 / fps - 2) return
    const rawDt = now - (lastRender || now - 16); lastRender = now
    const dt = Math.min(0.1, (now - last) / 1000 || 0.016); last = now
    // slow-frame detector (ignores long gaps such as a tab switch)
    if (rawDt < 250) { fpsAvg = fpsAvg * 0.94 + (1000 / Math.max(rawDt, 1)) * 0.06; if (fpsAvg < fps * 0.62) slowCount++; else slowCount = Math.max(0, slowCount - 2); if (slowCount > 90) { slowCount = 0; o.onSlow?.() } }
    if (!reduced) tAnim += dt
    U.uTime.value = tAnim
    // audio: the real menu-music level when it is playing, otherwise a slow idle breath
    const a = o.getAudio()
    let rb: number, rl: number
    if (a) { peak = Math.max(peak * 0.997, a.bass, a.level * 1.2, 0.12); rb = Math.min(1, a.bass / peak); rl = Math.min(1, a.level / peak * 0.9) }
    else { rb = 0.18 + 0.10 * Math.sin(tAnim * 1.3); rl = 0.22 + 0.10 * Math.sin(tAnim * 0.7 + 1) }
    const k = rb > bass ? 0.55 : 0.12; bass += (rb - bass) * k; lvl += (rl - lvl) * 0.15
    U.uBass.value = bass; U.uLevel.value = lvl
    if (o.onLevels && now - lastLevelsCb > 66) { lastLevelsCb = now; o.onLevels(bass, lvl) }
    // camera
    const T = tgt(), ease = 1 - Math.exp(-dt * 2.3)
    cur.x += (T.x - cur.x) * ease; cur.y += (T.y - cur.y) * ease; cur.z += (T.z - cur.z) * ease; cur.yaw += (T.yaw - cur.yaw) * ease; cur.pitch += (T.pitch - cur.pitch) * ease; cur.fov += (T.fov - cur.fov) * ease
    spx += (px - spx) * Math.min(1, dt * 3); spy += (py - spy) * Math.min(1, dt * 3)
    const swx = reduced ? 0 : Math.sin(tAnim * 0.13) * 0.35, swy = reduced ? 0 : Math.sin(tAnim * 0.17) * 0.12
    camera.position.set(cur.x + swx + spx * 0.9, cur.y + swy - spy * 0.35, cur.z)
    camera.rotation.set(cur.pitch + spy * 0.025, cur.yaw - spx * 0.045 + (reduced ? 0 : Math.sin(tAnim * 0.1) * 0.01), 0)
    if (Math.abs(camera.fov - cur.fov) > 0.01) { camera.fov = cur.fov; camera.updateProjectionMatrix() }
    if (swap) {
      const v = VEIL_U.uVeil.value as number
      if (swap.phase === 'out') {
        VEIL_U.uVeil.value = Math.min(1, v + dt / VEIL_OUT)
        if (VEIL_U.uVeil.value >= 1) { env = swap.env; pal = swap.pal; buildEnv(); swap.phase = 'in' }
      } else {
        VEIL_U.uVeil.value = Math.max(0, v - dt / VEIL_IN)
        if (VEIL_U.uVeil.value <= 0) { swap = null; veilMesh.visible = false }
      }
    }
    sky.position.copy(camera.position); ground.position.set(camera.position.x, 0, camera.position.z)
    for (const s of sprites) s.quaternion.copy(camera.quaternion)
    renderer.render(scene, camera)
  }
  // A lost context is NOT the end: preventDefault() lets the browser restore it, three.js re-creates its GPU objects on restore, and the owner decides
  // how long to wait (it disposes this scene only if the context does not come back).
  const onLost = (ev: Event) => { ev.preventDefault(); ctxLost = true; o.onLost?.() }
  const onRestored = () => { ctxLost = false; resize(); last = performance.now(); lastRender = 0; o.onRestored?.() }
  canvas.addEventListener('webglcontextlost', onLost); canvas.addEventListener('webglcontextrestored', onRestored)

  resize(); buildEnv(); raf = requestAnimationFrame(frame)
  return {
    setLook(e2, p2) {
      const same = (a: EnvPalette, b: EnvPalette) => a.horizon === b.horizon && a.ground === b.ground && a.top === b.top && a.ridge.join() === b.ridge.join()
      if (swap) { if (e2 === swap.env && same(p2, swap.pal)) return } else if (e2 === env && same(p2, pal)) return
      if (!active || reduced || disposed || document.hidden) { env = e2; pal = p2; swap = null; VEIL_U.uVeil.value = 0; veilMesh.visible = false; if (!disposed && !ctxLost) buildEnv(); return }
      VEIL_U.uVeilCol.value.set(p2.top)                                         // fade down into the NEW look's own dark sky, so the colour never jumps
      swap = { env: e2, pal: p2, phase: 'out' }; veilMesh.visible = true
    },
    setPage(p) { page = p },
    setLevel(l) { if (l === level) return; level = l; spec = FX_SPECS[l]; resize(); buildEnv() },
    setPointer(x, y) { px = x; py = y },
    setActive(a) { active = a; if (a) { last = performance.now(); lastRender = 0 } },
    setReduced(r) { reduced = r },
    resize,
    stats() { const i = info(); return { fps: Math.round(fpsAvg), veil: Math.round((VEIL_U.uVeil.value as number) * 100) / 100, swapping: swap !== null, lost: ctxLost, horizon: pal.horizon, env, level, drawCalls: i.render.calls, triangles: i.render.triangles, width: size.w, height: size.h, pixelRatio: size.pr, particles: spec.particles, geometries: i.memory.geometries, textures: i.memory.textures } },
    dispose() {
      disposed = true; cancelAnimationFrame(raf); canvas.removeEventListener('webglcontextlost', onLost); canvas.removeEventListener('webglcontextrestored', onRestored)
      clearGroup(); veilMesh.geometry.dispose(); (veilMesh.material as THREE.Material).dispose(); sky.geometry.dispose(); (sky.material as THREE.Material).dispose(); ground.geometry.dispose(); (ground.material as THREE.Material).dispose(); own.forEach(x => x.dispose())
      renderer.dispose(); renderer.forceContextLoss()
    },
  }
}
