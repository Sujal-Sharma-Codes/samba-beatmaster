/**
 * Ember world (volcanic): flowing-lava ground shader, glowing cracks, lava rivers and lakes, instanced volcanic rocks that pass the player,
 * two dark ridges, three distant volcanoes with lava streaks and smoke, floating embers, depth fog and a glowing sky.
 * Plugged into the shared engine in Gl3d.ts.
 */
import type * as THREE_NS from 'three'
import { hash } from '../../engine/environment'
import { NOISE } from '../Gl3d'
import type { World, WorldHost } from '../Gl3d'
import { buildEmberExtras } from './emberExtras'

const SCROLL_UNITS = 46          // world units the ground travels per unit of the floor phase
const ROCKS = 72, EMBERS = 90, SMOKE = 54, COLS = 34
const ROCK_SPAN = 130

const SKY_VERT = `void main(){ gl_Position = vec4(position.xy, 0.9999, 1.0); }`
const SKY_FRAG = `
precision highp float;
uniform vec2 uRT; uniform float uK, uW, uH, uHor, uGlow, uPulse, uTime, uCombo, uBurst, uBass, uRich;
${NOISE}
void main(){
  float px = gl_FragCoord.x / uK, py = (uRT.y - gl_FragCoord.y) / uK;
  float t = clamp(py / max(1.0, uHor), 0.0, 1.0);
  float u = px / max(1.0, uW);
  vec3 col = mix(vec3(0.010,0.013,0.026), vec3(0.044,0.026,0.028), smoothstep(0.0, 0.55, t));        // a cold blue-black sky overhead, warming toward the eruption glow
  col = mix(col, vec3(0.24,0.080,0.028), smoothstep(0.55, 1.0, t));
  // ash clouds, lit from below by the lava glow + surging magma overdrive
  vec2 q = vec2(px * 0.0042 + uTime * (0.006 + 0.008 * uCombo), py * 0.011);
  float n1 = fbm(q * 1.3 + uTime * 0.01);
  float cl = fbm(q * 2.2 + n1);
  float low = smoothstep(0.0, 1.0, t);
  float hotBoost = 1.0 + 0.45 * uCombo + 0.70 * uBurst + 0.25 * uBass;
  col += vec3(1.0,0.38,0.08) * pow(cl, 2.3) * low * low * (0.10 + 0.34 * uGlow + 0.18 * uPulse) * hotBoost;
  col += vec3(0.050, 0.065, 0.105) * pow(cl, 1.6) * (1.0 - low) * 0.55;                       // the upper ash is steel grey-blue, lit by the stars
  col *= 1.0 - 0.35 * smoothstep(0.45, 0.75, cl) * (1.0 - low);
  // volcanic lightning flickering inside dense ash plumes at medium/high energy or combo overdrive (rich preset)
  if (uRich > 0.5 && (uCombo > 0.18 || uBurst > 0.03 || uGlow > 0.55)) {
    float boltCell = floor(u * 4.0);
    float trigger = pow(0.5 + 0.5 * sin(uTime * 1.85 + boltCell * 2.7 + uTime * 0.7), 18.0);
    float env = clamp(trigger * (0.35 + 0.85 * uCombo) + uBurst * 0.85, 0.0, 1.0) * smoothstep(0.10, 0.55, t) * (1.0 - smoothstep(0.85, 1.0, t));
    float arc = pow(1.0 - abs(2.0 * vnoise(vec2(u * 14.0 + uTime * 2.1, t * 7.0 + n1 * 2.8)) - 1.0), 10.0);
    float flash = exp(-pow((u - (0.20 + 0.60 * fract(sin(floor(uTime * 0.6) * 19.3) * 437.5))) * 4.5, 2.0));
    col += mix(vec3(1.0, 0.58, 0.20), vec3(1.0, 0.88, 0.96), 0.55) * arc * (0.4 + 0.9 * flash) * env * 1.15;
  }
  col += vec3(0.75, 0.85, 1.0) * step(0.9975, h21(floor(vec2(px, py) / 6.0))) * smoothstep(0.35, 0.8, 1.0 - t) * 0.55;   // a few stars through the ash
  // caldera & horizon dome glow
  vec2 g = vec2((px - uW * 0.5) / (uW * 0.7), (py - uHor) / (uH * 0.30));
  float d = length(g);
  float a = (0.18 + 0.30 * uGlow + 0.14 * uPulse + 0.16 * uCombo + 0.28 * uBurst);
  col += (d < 0.45 ? mix(vec3(1.0,0.52,0.12) * a, vec3(1.0,0.30,0.02) * a * 0.45, d / 0.45) : mix(vec3(1.0,0.30,0.02) * a * 0.45, vec3(0.0), clamp((d - 0.45) / 0.55, 0.0, 1.0))) * (py < uHor + 2.0 ? 1.0 : 0.0);
  gl_FragColor = vec4(col, 1.0);
}`

const GROUND_VERT = `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const GROUND_FRAG = `
precision highp float;
varying vec3 vW;
uniform float uScroll, uTime, uGlow, uPulse, uFogG, uHalf, uCombo, uBurst, uBass;
uniform vec3 uFogCol;
${NOISE}
float cracks(vec2 p){
  vec2 n = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){
    vec2 g = vec2(float(i), float(j)); vec2 o = h22(n + g); vec2 r = g + o - f; float d = dot(r, r);
    if (d < d1){ d2 = d1; d1 = d; } else if (d < d2){ d2 = d; } }
  return sqrt(d2) - sqrt(d1);
}
void main(){
  vec2 p = vec2(vW.x, vW.z - uScroll);                       // the ground travels towards the player as uScroll grows
  float d = length(vW - cameraPosition);
  float det = 1.0 - smoothstep(45.0, 150.0, d);              // fine detail fades with distance (no shimmer at the horizon)
  float rz = p.y;
  float c1 = 7.6 + 2.6 * sin(rz * 0.085) + 1.2 * sin(rz * 0.21 + 1.3);
  float c2 = -(8.2 + 2.4 * sin(rz * 0.075 + 2.1) + 1.1 * sin(rz * 0.19));
  float wd = 2.3 + 0.9 * sin(rz * 0.12 + 0.6) + 0.35 * uCombo;
  float dr = min(abs(vW.x - c1), abs(vW.x - c2));
  float river = smoothstep(wd, wd * 0.5, dr);
  float lake = smoothstep(0.55 - 0.05 * uCombo, 0.68 - 0.05 * uCombo, fbm(p * 0.04 + 3.0)) * smoothstep(14.0, 22.0, abs(vW.x));
  float lava = max(river, lake);
  // lava surface: warped noise that flows downstream, faster with intensity and combo overdrive
  vec2 fp = vec2(p.x * 0.5, p.y * 0.34);
  fp.y -= uTime * (0.22 + 0.25 * uGlow + 0.20 * uCombo);
  vec2 wp = fp + 1.5 * vec2(vnoise(fp * 1.6 + uTime * 0.05), vnoise(fp * 1.6 + 5.0));
  float n = fbm(wp);
  vec3 lc = mix(vec3(0.50,0.05,0.0), vec3(1.0,0.42,0.04), smoothstep(0.25, 0.72, n));
  lc = mix(lc, vec3(1.0,0.90,0.48), smoothstep(0.62 - 0.12 * (uCombo + uBurst), 0.90, n) * (0.85 + 0.25 * uBurst));
  float crust = smoothstep(0.50 + 0.08 * uCombo, 0.66, fbm(wp * 2.1 + 7.0));
  lc = mix(lc, vec3(0.10,0.02,0.0), crust * 0.70 * (0.4 + 0.6 * det));
  // basalt with irregular glowing cracks surging with bass & combo
  vec2 pw = p + 3.0 * vec2(vnoise(p * 0.09), vnoise(p * 0.09 + 9.0));
  float cr = cracks(pw * 0.17);
  float vein = smoothstep(0.30 - 0.10 * uCombo, 0.80, fbm(p * 0.11 + vec2(0.0, uTime * 0.03)));
  float crackGlow = (1.0 - smoothstep(0.0, 0.055 + 0.025 * uBurst, cr)) * vein * det;
  vec3 rock = vec3(0.034,0.019,0.015) * (0.65 + 0.7 * fbm(p * 0.6)) * (0.5 + 0.5 * det) + vec3(0.03,0.012,0.006) * (1.0 - det);
  float heat = exp(-max(dr - wd, 0.0) * 0.45) * (1.0 - lava);
  vec3 crackCol = mix(vec3(1.0,0.27,0.03), vec3(1.0,0.68,0.18), 0.35 * uCombo + 0.50 * uBurst);
  vec3 col = rock + crackCol * (crackGlow * (0.55 + 0.6 * uGlow + 0.4 * uPulse + 0.35 * uCombo + 0.65 * uBurst) + heat * 0.24 * (0.5 + uGlow + 0.35 * uBass));
  col = mix(col, lc * (0.78 + 0.62 * uGlow + 0.5 * uPulse + 0.28 * uCombo + 0.45 * uBurst), lava);
  float fg = 1.0 - exp(-pow(d * uFogG, 2.0));
  gl_FragColor = vec4(mix(col, uFogCol, fg), 1.0);
}`

const MOUNT_VERT = `attribute float aH; varying vec3 vW; varying float vH; void main(){ vH = aH; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const MOUNT_FRAG = `
precision highp float; varying vec3 vW; varying float vH;
uniform float uGlow, uPulse, uFogM, uStreak, uTime, uCombo, uBurst; uniform vec3 uFogCol, uCen;
${NOISE}
void main(){
  float ang = atan(vW.x - uCen.x, vW.z - uCen.z);
  float s = fbm(vec2(ang * 5.0, vH * 2.5 - uTime * (0.02 + 0.02 * uCombo)));
  float lava = smoothstep(0.58 - 0.06 * uCombo, 0.70, s) * smoothstep(0.28, 0.95, vH) * uStreak;
  // faceted rock: the surface normal comes from the screen-space derivatives, bent by noise so a flat ridge is not a flat sheet
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); if (dot(n, cameraPosition - vW) < 0.0) n = -n;
  float rn = fbm(vec2(ang * 14.0, vH * 9.0)), rm = fbm(vW.xz * 0.045 + vH * 3.0);
  n = normalize(n + vec3(rn - 0.5, (rm - 0.5) * 0.6, rm - 0.5) * 0.9);
  float strata = 0.82 + 0.18 * sin(vW.y * 0.9 + rn * 5.0);
  float skyL = max(0.0, dot(n, normalize(vec3(-0.25, 0.40, 0.88))));                // dull red sky glow
  float lavaL = pow(clamp(0.5 - 0.5 * n.y, 0.0, 1.0), 1.4) * (1.0 - vH * 0.55);   // the lava field lights the undersides
  vec3 col = vec3(0.034,0.019,0.014) * (0.55 + 0.9 * rn) * strata * (0.35 + 1.5 * skyL);
  col += vec3(0.55,0.15,0.03) * lavaL * (0.30 + 0.55 * uGlow + 0.25 * uCombo);
  col += vec3(0.30,0.08,0.015) * pow(1.0 - vH, 3.0) * 0.5 * (0.4 + uGlow);       // lit from the glowing ground below
  col += mix(vec3(1.0,0.38,0.06), vec3(1.0,0.75,0.22), 0.35 * uBurst) * lava * (0.45 + 0.7 * uGlow + 0.4 * uPulse + 0.35 * uCombo + 0.5 * uBurst);
  col += vec3(1.0,0.58,0.14) * smoothstep(0.92, 1.0, vH) * uStreak * (0.5 + 0.8 * uGlow + 0.5 * uPulse + 0.4 * uCombo + 0.9 * uBurst);   // erupting crater glow
  float d = length(vW - cameraPosition);
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogM, 2.0))), 1.0);
}`

const ROCK_VERT = `
varying vec3 vW; varying vec3 vL;
void main(){
#ifdef USE_INSTANCING
  mat4 im = instanceMatrix;
#else
  mat4 im = mat4(1.0);
#endif
  vec4 w = modelMatrix * im * vec4(position, 1.0); vW = w.xyz; vL = position;
  gl_Position = projectionMatrix * viewMatrix * w;
}`
const ROCK_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vL;
uniform float uGlow, uPulse, uFogG, uGround, uCombo, uBurst; uniform vec3 uFogCol;
${NOISE}
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  float hgt = max(0.0, vW.y - uGround);
  float up = exp(-hgt * 0.55);                                   // lava light from the ground, strongest at the base
  float under = clamp(-n.y * 0.5 + 0.55, 0.0, 1.0);
  vec3 col = vec3(0.036,0.022,0.017) * (0.55 + 0.80 * vnoise(vec2((vL.x + vL.z) * 5.0, vL.y * 3.0)) + 0.35 * (vnoise(vL.xz * 9.0 + vL.y * 4.0) - 0.5));      // smooth striations, not blocky cells
  float surge = 1.0 + 0.40 * uCombo + 0.70 * uBurst;
  col += vec3(1.0,0.32,0.06) * up * under * (0.28 + 0.55 * uGlow + 0.40 * uPulse) * surge;
  col += vec3(0.07,0.09,0.16) * max(n.y, 0.0) * (0.55 + 0.4 * uGlow);            // cold sky light on upward faces: the rock is blue-black, the lava is the only warm thing
  float crk = 1.0 - smoothstep(0.0, 0.06, abs(vnoise(vL.xz * 2.6 + vL.y * 2.2) - 0.5));          // cooled fracture lines with lava still glowing in them
  col += mix(vec3(1.0, 0.34, 0.06), vec3(1.0, 0.72, 0.22), 0.3 * uCombo + 0.5 * uBurst) * crk * up * (0.18 + 0.50 * uGlow + 0.25 * uPulse) * surge;
  col *= 0.85 + 0.30 * vnoise(vL.xz * 14.0 + vL.y * 9.0);                                          // rough surface grain
  float d = length(vW - cameraPosition);
  col += mix(vec3(0.45, 0.14, 0.04), vec3(0.16, 0.24, 0.42), smoothstep(0.1, 0.8, n.y)) * pow(1.0 - clamp(dot(n, normalize(cameraPosition - vW)), 0.0, 1.0), 3.0) * 0.30 * (1.0 - smoothstep(40.0, 160.0, d));   // warm edges low, cold edges on top
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0);
}`

// basalt columns: clusters of hexagonal prisms with tilted tops, glowing at the base and in the seams
const COL_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vL;
uniform float uGlow, uPulse, uFogG, uGround, uCombo, uBurst; uniform vec3 uFogCol;
${NOISE}
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); vec3 vd = normalize(cameraPosition - vW);
  float d = length(vW - cameraPosition), det = 1.0 - smoothstep(30.0, 130.0, d);
  float hgt = max(0.0, vW.y - uGround), basal = exp(-hgt * 0.55);
  float ang = atan(vL.z, vL.x);
  vec3 col = vec3(0.040, 0.026, 0.022) * (0.55 + 0.9 * vnoise(vec2(ang * 3.0 + vL.x * 2.0, vL.y * 4.0)));        // vertical striations
  col *= mix(1.0, 0.7 + 0.6 * vnoise(vL.xz * 11.0 + vL.y * 6.0), det);
  float top = smoothstep(0.72, 0.95, n.y);
  col += vec3(0.07, 0.09, 0.15) * top * (0.55 + uGlow);                                                          // cold sky light on the cooled tops
  float surge = 1.0 + 0.45 * uCombo + 0.75 * uBurst;
  col += vec3(1.0, 0.30, 0.05) * basal * (0.30 + 0.60 * uGlow + 0.35 * uPulse) * surge * (1.0 - abs(n.y) * 0.6); // lava light up the sides
  col += vec3(1.0, 0.52, 0.12) * smoothstep(0.35, 0.0, hgt) * 0.5 * (0.5 + uGlow + 0.4 * uCombo + 0.5 * uBurst);  // seams at the foot
  col += vec3(0.50, 0.16, 0.05) * pow(1.0 - clamp(abs(dot(n, vd)), 0.0, 1.0), 3.0) * 0.32 * (0.5 + 0.5 * uGlow);   // glowing edges
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0);
}`

const EMBER_VERT = `
attribute vec4 aSeed; attribute vec3 aInfo;
uniform float uTime, uMotion, uCount, uScale, uAlive, uGround, uCombo, uBurst;
varying float vA; varying float vHot;
void main(){
  float u = fract(aSeed.y - aSeed.z * uTime * uMotion * (1.0 + 0.65 * uCombo));
  float x = aSeed.x + sin(uTime * (0.35 + 0.5 * uCombo) + aSeed.w) * (0.35 + 0.45 * uCombo) * uMotion;
  vec4 mv = viewMatrix * vec4(x, uGround + 0.2 + u * (16.0 + 4.0 * uCombo), -aInfo.x, 1.0);
  gl_Position = projectionMatrix * mv;
  float vis = step(float(gl_VertexID), uCount - 0.5) * uMotion;
  vA = (1.2 + 0.45 * uCombo + 0.75 * uBurst) * sin(u * 3.14159) * uAlive * (0.7 + 0.3 * sin(uTime * 1.3 + aSeed.w)) * vis;
  vHot = clamp(aInfo.z + 0.35 * uCombo + 0.5 * uBurst, 0.0, 1.0);
  gl_PointSize = max(1.5, aInfo.y * uScale * (34.0 + 14.0 * uCombo + 18.0 * uBurst) / -mv.z);
}`
const EMBER_FRAG = `
precision mediump float; varying float vA; varying float vHot;
void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float k = 1.0 - smoothstep(0.0, 1.0, d); k = k * (0.6 + 0.4 * k);
  vec3 c = mix(vec3(1.0,0.431,0.118), vec3(1.0,0.86,0.45), vHot); gl_FragColor = vec4(c * k * vA, 1.0); }`

const SMOKE_VERT = `
attribute vec4 aSeed; attribute vec3 aSrc;
uniform float uTime, uMotion, uScale, uAlive;
varying float vA; varying float vAge;
void main(){
  float u = fract(aSeed.x - uTime * 0.018 * uMotion * (0.7 + aSeed.y));
  vec3 p = aSrc + vec3((u * 60.0 + sin(aSeed.w + u * 3.0) * 6.0) * (aSeed.z - 0.35), u * 70.0 + 6.0, 0.0);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vAge = u; vA = sin(u * 3.14159) * 0.55 * uAlive;
  gl_PointSize = (30.0 + u * 90.0) * uScale * 100.0 / -mv.z;
}`
const SMOKE_FRAG = `
precision mediump float; varying float vA; varying float vAge; uniform float uGlow, uCombo, uBurst;
void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float k = pow(1.0 - smoothstep(0.0, 1.0, d), 1.5);
  vec3 c = mix(vec3(0.36,0.13,0.048) * (0.6 + uGlow + 0.4 * uCombo + 0.8 * uBurst), vec3(0.060,0.066,0.085), smoothstep(0.0, 0.6, vAge));
  gl_FragColor = vec4(c, k * vA); }`


export function buildEmberWorld(host: WorldHost): World {
  const { T: THREE, scene: world, U, fogCol } = host
  const V3 = THREE.Vector3
  let groundY = -1.6
  let rigY0 = 0
    const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    const skyU = { uRT: { value: new THREE.Vector2(2, 2) }, uK: { value: 1 }, uW: { value: 1 }, uH: { value: 1 }, uHor: { value: 1 }, uGlow: U.uGlow, uPulse: U.uPulse, uTime: U.uTime, uCombo: U.uCombo, uBurst: U.uBurst, uBass: U.uBass, uRich: { value: 1 } }
    const skyMat = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: skyU, depthTest: false, depthWrite: false })
    const sky = new THREE.Mesh(tri, skyMat); sky.frustumCulled = false; sky.renderOrder = -10; world.add(sky)

    const groundU = { ...U, uScroll: { value: 0 }, uHalf: { value: 0 } }
    const groundMat = new THREE.ShaderMaterial({ vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG, uniforms: groundU })
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 760, 1, 1), groundMat)
    ground.rotation.x = -Math.PI / 2; ground.position.set(0, groundY, -340); ground.frustumCulled = false; world.add(ground)

    // ridges and volcanoes
    const mountU = { ...U, uStreak: { value: 0 }, uCen: { value: new V3() } }
    const mkMountMat = (streak: number, cen: THREE_NS.Vector3) => new THREE.ShaderMaterial({ vertexShader: MOUNT_VERT, fragmentShader: MOUNT_FRAG, uniforms: { ...mountU, uStreak: { value: streak }, uCen: { value: cen } } })
    const mountGeos: THREE_NS.BufferGeometry[] = [], mountMats: THREE_NS.ShaderMaterial[] = [], mountMeshes: THREE_NS.Mesh[] = []
    const VOLC_H = [64, 92, 118]
    const addRidge = (z: number, hgt: number, seed: number) => {
      const seg = 160, g = new THREE.PlaneGeometry(1100, hgt, seg, 1), p = g.attributes.position as THREE_NS.BufferAttribute
      const aH = new Float32Array(p.count)
      for (let i = 0; i < p.count; i++) {
        const top = p.getY(i) > 0, x = p.getX(i)
        const hh = hgt * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(x * 0.013 + seed) * Math.cos(x * 0.031 + seed * 2) + 0.22 * (hash(Math.round(x / 7) + seed * 91) - 0.5)))
        p.setY(i, top ? hh : 0); aH[i] = top ? 1 : 0
      }
      g.setAttribute('aH', new THREE.BufferAttribute(aH, 1))
      const m = mkMountMat(0.0, new V3(0, 0, z)); const mesh = new THREE.Mesh(g, m)
      mesh.position.set(0, groundY - 0.2, z); mesh.frustumCulled = false; world.add(mesh); mountGeos.push(g); mountMats.push(m); mountMeshes.push(mesh)
    }
    addRidge(-330, 38, 1.3); addRidge(-250, 24, 4.1)
    const craters: THREE_NS.Vector3[] = []
    const addVolcano = (x: number, z: number, r: number, hgt: number) => {
      const prof: THREE_NS.Vector2[] = []
      const N = 14
      for (let i = 0; i <= N; i++) { const u = i / N; prof.push(new THREE.Vector2(r * (1 - u) ** 1.35 + (u > 0.93 ? 0 : 0) + r * 0.07 * (1 - u), hgt * u)) }
      prof.push(new THREE.Vector2(r * 0.05, hgt * 0.94))              // crater dip
      const g = new THREE.LatheGeometry(prof, 36), p = g.attributes.position as THREE_NS.BufferAttribute
      const aH = new Float32Array(p.count)
      for (let i = 0; i < p.count; i++) {
        const y = p.getY(i), a = Math.atan2(p.getX(i), p.getZ(i)), k = 1 + 0.16 * Math.sin(a * 5 + x) * (0.4 + y / hgt) + 0.07 * (hash(i + x) - 0.5)
        p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); aH[i] = Math.min(1, y / hgt)
      }
      g.setAttribute('aH', new THREE.BufferAttribute(aH, 1)); g.computeBoundingSphere()
      const cen = new V3(x, 0, z), m = mkMountMat(1.0, cen); const mesh = new THREE.Mesh(g, m)
      mesh.position.set(x, groundY - 0.2, z); mesh.frustumCulled = false; world.add(mesh); mountGeos.push(g); mountMats.push(m); mountMeshes.push(mesh)
      craters.push(new V3(x, groundY + hgt, z))
    }
    addVolcano(-95, -290, 62, 64); addVolcano(88, -330, 78, 92); addVolcano(6, -430, 110, 118)

    // volcanic rocks: one instanced mesh, they travel with the ground
    const rockG = new THREE.IcosahedronGeometry(1, 1), rp = rockG.attributes.position as THREE_NS.BufferAttribute
    for (let i = 0; i < rp.count; i++) { const k = 0.72 + 0.5 * hash(Math.round(rp.getX(i) * 40 + rp.getY(i) * 91 + rp.getZ(i) * 17)); rp.setXYZ(i, rp.getX(i) * k, rp.getY(i) * k * 0.9, rp.getZ(i) * k) }
    const rockU = { ...U, uGround: { value: groundY } }
    const rockMat = new THREE.ShaderMaterial({ vertexShader: ROCK_VERT, fragmentShader: ROCK_FRAG, uniforms: rockU })
    const rocks = new THREE.InstancedMesh(rockG, rockMat, ROCKS); rocks.frustumCulled = false; world.add(rocks)
    const rockInfo: number[][] = []
    for (let i = 0; i < ROCKS; i++) {
      const side = i % 2 ? 1 : -1, near = hash(i * 3 + 7)
      const x = side * (5.2 + Math.pow(hash(i * 5 + 1), 1.6) * 34)
      rockInfo.push([x, hash(i * 7 + 3) * ROCK_SPAN, 0.4 + Math.pow(hash(i * 11 + 5), 2.2) * 1.7 * (0.6 + near), hash(i * 13 + 9) * 6.28, 0.7 + hash(i * 17 + 2) * 0.9])
    }
    // basalt column clusters: seven hexagonal prisms of different heights packed together, tops tilted
    const colPos: number[] = []
    const hexOff: [number, number][] = [[0, 0], [0.56, 0], [-0.56, 0], [0.28, 0.485], [-0.28, 0.485], [0.28, -0.485], [-0.28, -0.485]]
    hexOff.forEach(([ox, oz], k) => {
      const h = 0.7 + 1.9 * hash(k * 7 + 3) * (k === 0 ? 1.2 : 0.8), g = new THREE.CylinderGeometry(0.30, 0.32, h, 6, 1).toNonIndexed(), pa = g.attributes.position as THREE_NS.BufferAttribute
      const tx = (hash(k * 5 + 1) - 0.5) * 0.35, tz = (hash(k * 9 + 4) - 0.5) * 0.35
      for (let i = 0; i < pa.count; i++) { const y = pa.getY(i); if (y > 0) pa.setY(i, y + tx * pa.getX(i) + tz * pa.getZ(i)); pa.setXYZ(i, pa.getX(i) + ox, pa.getY(i) + h / 2 - 0.05, pa.getZ(i) + oz) }
      colPos.push(...Array.from(pa.array)); g.dispose()
    })
    const colG = new THREE.BufferGeometry(); colG.setAttribute('position', new THREE.Float32BufferAttribute(colPos, 3))
    const colU = { ...U, uGround: { value: groundY } }
    const colMat = new THREE.ShaderMaterial({ vertexShader: ROCK_VERT, fragmentShader: COL_FRAG, uniforms: colU, side: THREE.DoubleSide })
    const cols = new THREE.InstancedMesh(colG, colMat, COLS); cols.frustumCulled = false; world.add(cols)
    const colInfo: number[][] = []
    for (let i = 0; i < COLS; i++) { const side = i % 2 ? 1 : -1; colInfo.push([side * (9 + Math.pow(hash(i * 5 + 21), 1.4) * 40), hash(i * 7 + 13) * ROCK_SPAN, 0.8 + Math.pow(hash(i * 11 + 15), 1.5) * 2.4, hash(i * 13 + 19) * 6.28]) }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), sc = new V3(), ps = new V3()

    // floating embers + smoke
    const mkPoints = (n: number, vert: string, frag: string, uni: Record<string, THREE_NS.IUniform>, blending: THREE_NS.Blending, attrs: Record<string, [Float32Array, number]>) => {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
      for (const k of Object.keys(attrs)) g.setAttribute(k, new THREE.BufferAttribute(attrs[k][0], attrs[k][1]))
      const m = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: uni, transparent: true, depthTest: false, depthWrite: false, blending })
      const p = new THREE.Points(g, m); p.frustumCulled = false; return { g, m, p }
    }
    const eSeed = new Float32Array(EMBERS * 4), eInfo = new Float32Array(EMBERS * 3)
    for (let i = 0; i < EMBERS; i++) {
      const depth = 5 + hash(i + 301) * 70
      eSeed.set([(hash(i + 3) - 0.5) * (8 + depth * 1.2), hash(i + 61), 0.006 + hash(i + 97) * 0.012, hash(i + 211) * 6.28], i * 4)
      eInfo.set([depth, 0.7 + hash(i + 171) * 1.2, hash(i + 251) > 0.55 ? 1 : 0], i * 3)
    }
    const emU = { uTime: U.uTime, uMotion: { value: 1 }, uCount: { value: 40 }, uScale: { value: 1 }, uAlive: { value: 1 }, uGround: { value: groundY }, uCombo: U.uCombo, uBurst: U.uBurst }
    const em = mkPoints(EMBERS, EMBER_VERT, EMBER_FRAG, emU, THREE.AdditiveBlending, { aSeed: [eSeed, 4], aInfo: [eInfo, 3] })
    em.p.renderOrder = 5; world.add(em.p)
    const sSeed = new Float32Array(SMOKE * 4), sSrc = new Float32Array(SMOKE * 3)
    for (let i = 0; i < SMOKE; i++) {
      const c = craters[i % craters.length]
      sSeed.set([hash(i + 501), hash(i + 531), hash(i + 561), hash(i + 591) * 6.28], i * 4)
      sSrc.set([c.x, c.y - 4, c.z], i * 3)
    }
    const smU = { uTime: U.uTime, uMotion: { value: 1 }, uScale: { value: 1 }, uAlive: { value: 1 }, uGlow: U.uGlow, uCombo: U.uCombo, uBurst: U.uBurst }
    const extras = buildEmberExtras(host, ROCK_SPAN)
    const sm = mkPoints(SMOKE, SMOKE_VERT, SMOKE_FRAG, smU, THREE.NormalBlending, { aSeed: [sSeed, 4], aSrc: [sSrc, 3] })
    sm.p.renderOrder = 4; world.add(sm.p)


  const self: World = {
    horizon: 'eye',
    heat: 1,
    setRig(r) {
      groundY = r.groundY; rigY0 = r.y0
      ground.position.y = groundY; groundU.uHalf.value = 0; rockU.uGround.value = groundY; colU.uGround.value = groundY; emU.uGround.value = groundY
      mountMeshes.forEach(mm => { mm.position.y = groundY - 0.2 })
      for (let i = 0; i < SMOKE; i++) sSrc[i * 3 + 1] = groundY + VOLC_H[i % 3] - 4
      ;(sm.g.attributes.aSrc as THREE_NS.BufferAttribute).needsUpdate = true
    },
    update(d, v) {
      const { L, alive, clock, reduced, pulse } = d
      const g = v.g
      fogCol.setRGB(0.052 + 0.15 * g + 0.04 * pulse, 0.040 + 0.050 * g, 0.050 + 0.042 * g)            // charcoal with a warm core, not a flat orange haze
      U.uFogG.value = 0.0060 + 0.0015 * (1 - L); U.uFogM.value = 0.0020 + 0.0006 * (1 - L)
      groundU.uScroll.value = d.phFloor * SCROLL_UNITS
      skyU.uRT.value.set(v.rtw, v.rth); skyU.uK.value = v.rtw / d.w; skyU.uW.value = d.w; skyU.uH.value = d.h; skyU.uHor.value = rigY0
      skyU.uRich.value = host.fx.rich ? 1 : 0
      // rocks pass the player with the ground
      const sc0 = d.phFloor * SCROLL_UNITS
      const share = host.fx.detail
      let rn = 0
      for (let i = 0; i < ROCKS; i++) {
        if (hash(i * 59 + 3) > share) continue                                  // graphics preset: the same rocks are always the ones kept
        const r = rockInfo[i], z = -ROCK_SPAN + 6 + ((r[1] + sc0) % ROCK_SPAN)
        const s = r[2]
        ps.set(r[0], groundY + s * 0.35, z); eu.set(0, r[3], 0); q.setFromEuler(eu); sc.set(s * r[4], s, s / r[4])
        m4.compose(ps, q, sc); rocks.setMatrixAt(rn++, m4)
      }
      rocks.count = rn; rocks.instanceMatrix.needsUpdate = true
      let cn = 0
      for (let i = 0; i < COLS; i++) { if (hash(i * 61 + 5) > share) continue; const r = colInfo[i], z = -ROCK_SPAN + 6 + ((r[1] + sc0) % ROCK_SPAN), s2 = r[2]; ps.set(r[0], groundY, z); eu.set(0, r[3], 0); q.setFromEuler(eu); sc.set(s2, s2, s2); m4.compose(ps, q, sc); cols.setMatrixAt(cn++, m4) }
      cols.count = cn; cols.instanceMatrix.needsUpdate = true
      extras.update(sc0, groundY, reduced ? 0 : 1, v.rth / 720, alive)
      self.heat = host.fx.rich ? 1 : host.fx.layers >= 2 ? 0.5 : 0                // heat shimmer: full on Ultra/High, half on Balanced, off on Performance
      const boostL = Math.min(1, L + 0.25 * (U.uCombo.value as number))
      emU.uMotion.value = reduced ? 0 : 1; emU.uCount.value = Math.round((28 + 62 * boostL) * host.fx.particles); emU.uScale.value = v.rth / 720; emU.uAlive.value = alive
      smU.uMotion.value = reduced ? 0 : 1; smU.uScale.value = v.rth / 720; smU.uAlive.value = alive
      sm.g.setDrawRange(0, Math.max(6, Math.round(SMOKE * Math.min(1, 0.3 + 0.7 * host.fx.particles))))
      void clock
    },
    dispose() {
      tri.dispose(); skyMat.dispose()
      ground.geometry.dispose(); groundMat.dispose(); mountGeos.forEach(g => g.dispose()); mountMats.forEach(m => m.dispose())
      extras.dispose(); rockG.dispose(); rockMat.dispose(); rocks.dispose(); colG.dispose(); colMat.dispose(); cols.dispose(); em.g.dispose(); em.m.dispose(); sm.g.dispose(); sm.m.dispose()
    },
  }
  return self
}
