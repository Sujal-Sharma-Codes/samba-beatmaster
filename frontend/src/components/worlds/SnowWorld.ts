/**
 * Snow world (the Aurora theme): a frozen night. Aurora curtains in the sky (flow speed follows the song's intensity, brightness follows
 * intensity, bass and the beat grid), a moon and stars, snow-capped ridges and three distant peaks lit by the moon, a snow-covered plain with
 * frozen rivers (glossy ice that reflects the aurora, with cracks), snow sparkle, instanced pines that travel with the ground, ice crystals
 * that pulse on the beat, falling snow and bluish depth fog. Plugged into the shared engine in Gl3d.ts.
 */
import type * as THREE_NS from 'three'
import { hash } from '../../engine/environment'
import { AURORA_FLOW_3D } from '../../engine/auroraEnv'
import { NOISE } from '../Gl3d'
import type { World, WorldHost } from '../Gl3d'
import { buildFormation } from './terrain'
import type { Formation } from './terrain'
import { buildSnowTrees } from './snowTrees'
import { buildSnowExtras } from './snowExtras'

const SCROLL_UNITS = 46
const CRYSTALS = 40, FLAKES = 320
const SPAN = 130

const SKY_VERT = `void main(){ gl_Position = vec4(position.xy, 0.9999, 1.0); }`
const SKY_FRAG = `
precision highp float;
uniform vec2 uRT; uniform float uK, uW, uH, uHor, uGlow, uPulse, uTime, uAur, uMotion, uRich, uCombo, uBurst, uBass;
${NOISE}
// One aurora curtain: a long, softly folding ribbon. Everything here moves slowly (t is already scaled down by AURORA_FLOW_3D): the fold line drifts over
// about 10 s, the vertical rays shimmer over about 6 s, and two domain-warped octaves make the transitions organic rather than a regular wave.
float curtain(vec2 uv, float seed, float t){
  float warp = vnoise(vec2(uv.x * 1.6 + seed, t * 0.10)) - 0.5;
  float yb = 0.27 + 0.11 * sin(uv.x * 2.6 + t * 0.30 + seed + warp * 2.4) + 0.05 * sin(uv.x * 5.5 - t * 0.22 + seed * 3.0 + warp * 3.0);
  float d = uv.y - yb;
  float body = exp(-pow(max(d, 0.0) * 1.7, 1.25)) * smoothstep(-0.09, 0.0, d);          // bright lower edge, long soft fall-off upwards (tall curtains)
  float rays = 0.58 + 0.42 * vnoise(vec2(uv.x * 26.0 + seed * 7.0 + warp * 4.0, t * 0.22));
  rays *= 0.65 + 0.35 * vnoise(vec2(uv.x * 6.0 + t * 0.05, d * 3.5 - t * 0.12));
  return body * rays;
}
void main(){
  float px = gl_FragCoord.x / uK, py = (uRT.y - gl_FragCoord.y) / uK;
  if (py > uHor + 24.0) { gl_FragColor = vec4(0.075, 0.19, 0.27, 1.0); return; }   // below the horizon the ground and mountains cover the sky: skip the work
  float v = clamp((uHor - py) / max(1.0, uHor), 0.0, 1.0);          // 0 at the horizon, 1 at the top
  vec2 uv0 = vec2(px / uW, v);
  vec3 col = mix(vec3(0.075,0.19,0.27), vec3(0.030,0.085,0.17), smoothstep(0.0, 0.45, v));
  col = mix(col, vec3(0.006,0.014,0.042), smoothstep(0.30, 1.0, v));
  // stars (twinkle), fewer near the horizon
  vec2 cell = floor(vec2(px, py) / 7.0);
  float hs = h21(cell), tw = 0.55 + 0.45 * sin(uTime * 1.7 + hs * 60.0 * uMotion);
  float star = step(0.985, hs) * smoothstep(0.08, 0.5, v) * tw;
  vec2 fc = fract(vec2(px, py) / 7.0) - 0.5; col += vec3(0.85,0.92,1.0) * star * smoothstep(0.6, 0.0, length(fc) * 2.0);
  // a second, sparser layer of larger stars with colour (blue-white, gold, rose) and slower, deeper twinkle, plus faint Milky Way & glacial meteors (rich presets)
  if (uRich > 0.5) {
    vec2 c2 = floor(vec2(px, py) / 23.0); float h2 = h21(c2 + 17.0), tw2 = 0.7 + 0.3 * sin(uTime * 0.9 + h2 * 40.0 * uMotion);
    vec2 f2 = fract(vec2(px, py) / 23.0) - 0.5; vec2 o2 = (h22(c2 + 3.0) - 0.5) * 0.5;
    vec3 sc2 = mix(mix(vec3(0.75,0.85,1.0), vec3(1.0,0.90,0.65), step(0.5, h21(c2 + 9.0))), vec3(1.0,0.72,0.80), step(0.85, h21(c2 + 21.0)));
    col += sc2 * step(0.93, h2) * smoothstep(0.10, 0.45, v) * tw2 * smoothstep(0.12, 0.0, length(f2 - o2)) * 1.3;
    float band = exp(-pow((uv0.y - 0.62 - 0.35 * (uv0.x - 0.5)) * 4.2, 2.0));
    col += vec3(0.22, 0.26, 0.42) * band * (0.35 + 0.65 * fbm(vec2(px, py) * 0.014)) * smoothstep(0.25, 0.7, v) * 0.22;
    if (uMotion > 0.5) {
      float mCycle = fract(uTime * 0.14);
      vec2 mOrigin = vec2(0.18 + 0.58 * fract(sin(floor(uTime * 0.14) * 37.2) * 437.5), 0.88);
      vec2 mp = uv0 - (mOrigin + vec2(0.26, -0.22) * mCycle);
      float along = dot(mp, normalize(vec2(0.26, -0.22))), perp = abs(dot(mp, normalize(vec2(0.22, 0.26))));
      float streak = exp(-perp * 260.0) * smoothstep(-0.08, 0.0, along) * (1.0 - smoothstep(0.0, 0.012, along)) * sin(mCycle * 3.14159);
      col += vec3(0.70, 0.96, 1.0) * streak * (0.9 + 0.8 * uCombo);
    }
  }
  // moon + soft frosted winter halo
  vec2 mc = vec2(uW * 0.76, uHor * 0.42); float md = length(vec2(px, py) - mc) / max(1.0, uHor * 0.075);
  float iceHalo = exp(-abs(md - 2.4) * 2.2) * (0.14 + 0.14 * uCombo + 0.20 * uBurst);
  col += vec3(0.80,0.88,1.0) * (1.0 - smoothstep(0.92, 1.0, md)) * 0.9 + vec3(0.25,0.38,0.60) * exp(-md * 1.3) * 0.45 + vec3(0.42,0.82,1.0) * iceHalo;
  // aurora: glowing curtains plus geomagnetic crown rays during combo overdrive and milestone arrivals
  float a = (0.55 + 1.05 * uGlow + 0.22 * uPulse + 0.38 * uCombo + 0.55 * uBurst);
  vec2 uv = vec2(px / uW, v);
  float c1 = curtain(uv, 1.3, uAur), c2 = curtain(uv + vec2(0.37, 0.0), 4.1, uAur * 0.8) * 0.7, c3 = (uRich > 0.5 ? curtain(uv * vec2(0.8, 1.0) + vec2(0.71, 0.0), 8.7, uAur * 0.6) * 0.45 : 0.0);
  vec3 low = mix(vec3(0.20,1.0,0.58), vec3(0.22,1.0,0.88), 0.35 * uCombo);
  vec3 high = mix(vec3(0.55,0.42,1.0), vec3(0.95,0.38,0.92), 0.45 * uCombo + 0.4 * uBurst);
  float mixH = smoothstep(0.25, 0.75, v);
  vec3 aurSum = mix(low, high, mixH) * c1 + mix(vec3(0.15,0.85,0.9), vec3(0.75,0.35,0.95), mixH) * c2 + mix(vec3(0.30,0.95,0.70), vec3(0.45,0.50,1.0), mixH) * c3;
  // converging zenith aurora crown rays on combo >= 25 or milestone bursts
  if (uCombo > 0.12 || uBurst > 0.01) {
    float cAng = atan(uv.x - 0.5, max(0.05, 1.15 - uv.y));
    float crRay = pow(0.5 + 0.5 * vnoise(vec2(cAng * 16.0 + uAur * 0.18, uAur * 0.08)), 2.4) * smoothstep(0.22, 0.95, v);
    vec3 crCol = mix(vec3(0.28, 0.96, 0.78), vec3(0.78, 0.48, 1.0), smoothstep(0.3, 0.9, v));
    aurSum += crCol * crRay * (0.28 * uCombo + 0.58 * uBurst);
  }
  col += aurSum * a * 0.75 * (py < uHor ? 1.0 : 0.0);
  gl_FragColor = vec4(col, 1.0);
}`

const GROUND_VERT = `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const GROUND_FRAG = `
precision highp float; varying vec3 vW;
uniform float uScroll, uTime, uGlow, uPulse, uFogG, uMotion, uCombo, uBurst, uBass; uniform vec3 uFogCol;
${NOISE}
float cracks(vec2 p){
  vec2 n = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){
    vec2 g = vec2(float(i), float(j)); vec2 o = h22(n + g); vec2 r = g + o - f; float d = dot(r, r);
    if (d < d1){ d2 = d1; d1 = d; } else if (d < d2){ d2 = d; } }
  return sqrt(d2) - sqrt(d1);
}
void main(){
  vec2 p = vec2(vW.x, vW.z - uScroll);
  float d = length(vW - cameraPosition);
  float det = 1.0 - smoothstep(45.0, 150.0, d);
  float side = vW.x < 0.0 ? -1.0 : 1.0;
  // a frozen lake fills the valley; the ice bridge crosses it. Irregular shore on both sides.
  float shore = 13.0 + 3.5 * sin(p.y * 0.04 + side * 1.3) + 2.0 * sin(p.y * 0.11 + side * 3.0) + 3.0 * (fbm(vec2(p.y * 0.04, side * 5.0)) - 0.5);
  float dr = abs(vW.x) - shore;
  float ice = 1.0 - smoothstep(-0.8, 0.5, dr);
  // moonlit snow on the shore: soft drifts, wind ripples and diamond dust
  float drift = fbm(p * 0.12), rip = fbm(vec2(p.x * 0.55, p.y * 0.16));
  vec3 snow = mix(vec3(0.085, 0.125, 0.20), vec3(0.24, 0.32, 0.47), smoothstep(0.30, 0.78, drift) * 0.8 + rip * 0.25) * (0.55 + 0.45 * det);
  vec2 sp = p * 2.6; vec2 sc = floor(sp); float sh = h21(sc);
  float tw = 0.5 + 0.5 * sin(uTime * 2.2 * uMotion + sh * 90.0);
  float spark = step(0.982 - 0.008 * uCombo, sh) * tw * det * (0.45 + 0.9 * uGlow + 0.6 * uCombo + 0.8 * uBurst) * (1.0 - smoothstep(0.0, 0.5, length(fract(sp) - 0.5)));
  snow += mix(vec3(0.7, 0.85, 1.0), vec3(0.55, 1.0, 0.88), step(0.6, fract(sh * 13.0))) * spark;
  // the lake: dark glossy ice that mirrors the aurora in long soft streaks, with glowing sub-glacial fractures
  float cr = cracks((p + 2.0 * vec2(vnoise(p * 0.2), vnoise(p * 0.2 + 7.0))) * 0.20);
  float crack = (1.0 - smoothstep(0.0, 0.05 + 0.02 * uBurst, cr)) * det;
  float streak = pow(fbm(vec2(vW.x * 0.30, p.y * 0.028 - uTime * 0.03 * uMotion)), 2.2) * 2.4;
  vec3 aur = mix(vec3(0.15, 0.95, 0.55), vec3(0.66, 0.38, 1.0), clamp(smoothstep(-16.0, 16.0, vW.x) + 0.35 * (streak - 0.5), 0.0, 1.0));
  vec3 iceCol = mix(vec3(0.010, 0.032, 0.075), aur, clamp(streak, 0.0, 1.0) * (0.06 + 0.38 * uGlow + 0.14 * uPulse + 0.22 * uCombo + 0.34 * uBurst) * (1.0 - 0.45 * smoothstep(0.0, 90.0, d)));
  iceCol += vec3(0.05, 0.38, 0.55) * smoothstep(0.55, 0.82, fbm(p * 0.09 + 3.0)) * (0.22 + 0.20 * uBass + 0.18 * uCombo);
  iceCol += mix(vec3(0.45, 0.78, 0.98), vec3(0.50, 1.0, 0.85), 0.4 * uCombo + 0.5 * uBurst) * crack * (0.30 + 0.45 * uCombo + 0.75 * uBurst);
  float rim = (1.0 - smoothstep(0.0, 1.8, abs(dr))) * (1.0 - ice);                       // bright frosted bank
  vec3 col = snow + vec3(0.12, 0.22, 0.34) * rim * (0.6 + 0.3 * uCombo);
  col = mix(col, iceCol, ice);
  float fg = 1.0 - exp(-pow(d * uFogG, 2.0));
  gl_FragColor = vec4(mix(col, uFogCol, fg), 1.0);
}`

const MOUNT_VERT = `attribute float aH; attribute float aR; varying vec3 vW; varying vec3 vN; varying float vH; varying float vR;
void main(){ vH = aH; vR = aR; vN = normal; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const MOUNT_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vN; varying float vH; varying float vR;
uniform float uGlow, uPulse, uFogM, uHazeMix; uniform vec3 uFogCol, uHaze;
${NOISE}
void main(){
  vec3 n0 = normalize(vN);
  float d = length(vW - cameraPosition);
  float detail = 1.0 - smoothstep(60.0, 420.0, d);                          // fine surface detail only where it can be seen
  vec3 pert = vec3(vnoise(vW.xz * 0.45 + vW.y * 0.3), vnoise(vW.xz * 0.45 + 5.0 + vW.y * 0.3), vnoise(vW.xz * 0.45 + 11.0)) - 0.5;
  vec3 n = normalize(n0 + pert * 0.60 * detail);
  float slope = 1.0 - n0.y;
  float hh = vH + 0.14 * (fbm(vW.xz * 0.06 + vW.y * 0.02) - 0.5);
  // snow settles on surfaces that face up and sit high; the steepest faces and wind-scoured crests stay bare rock
  float acc = mix(n0.y, n.y, 0.35) * 0.95 + hh * 0.80 - 0.30 + (fbm(vW.xz * 0.11 + vW.y * 0.09) - 0.5) * 0.14 + (fbm(vW.xz * 0.85 + vW.y * 0.55) - 0.5) * 0.18 * detail;   // big drifts + a fine ragged edge
  float snow = smoothstep(0.43, 0.53, acc) * (1.0 - smoothstep(0.62, 0.80, slope * 1.5 - hh * 0.25));      // a crisp snow line, not a soft smudge
  // rock: strata, crevices, warm and cool patches
  float strata = 0.5 + 0.5 * sin(vW.y * 0.9 + fbm(vW.xz * 0.09) * 6.0);
  float crev = 1.0 - smoothstep(0.0, 0.08, abs(fbm(vec2(vW.x * 0.40 + vW.z * 0.28, vW.y * 0.07)) - 0.5));
  vec3 rock = mix(vec3(0.075, 0.085, 0.135), vec3(0.22, 0.22, 0.29), strata * 0.22 + fbm(vW.xz * 0.2 + vW.y * 0.05) * 0.6);
  rock *= 1.0 - 0.45 * crev * detail;
  rock *= 1.9;                                                              // exposed rock must read as rock (strata, cracks) even in shade, never as a black stain
  rock = mix(rock, rock * vec3(1.25, 0.95, 0.90), vR * 0.30);
  // light: a cold key from the front-right, a cool sky fill, faint aurora spill on upward faces
  float lit = clamp(dot(n, normalize(vec3(0.55, 0.50, 0.65))), 0.0, 1.0);
  vec3 amb = vec3(0.16, 0.22, 0.40) * (0.45 + 0.55 * n.y);
  vec3 snowCol = mix(vec3(0.42, 0.55, 0.80), vec3(0.88, 0.95, 1.0), lit);
  vec3 col = mix(rock, snowCol, snow) * (amb * 1.7 + vec3(0.85, 0.90, 1.0) * lit * 0.80) + rock * (1.0 - snow) * vec3(0.10, 0.13, 0.25);   // cool sky fill on shaded rock
  col += vec3(0.05, 0.28, 0.24) * uGlow * 0.40 * smoothstep(0.1, 1.0, n.y) * (0.4 + 0.6 * vH);
  float rim = pow(1.0 - clamp(dot(n, normalize(cameraPosition - vW)), 0.0, 1.0), 3.0);
  col += vec3(0.30, 0.50, 0.85) * rim * 0.20 * snow;
  // atmospheric perspective: distance softens contrast and pulls everything toward a cool blue-violet haze
  float fog = 1.0 - exp(-pow(d * uFogM, 1.5));
  col = mix(col, mix(uFogCol, uHaze, uHazeMix), fog);
  gl_FragColor = vec4(col, 1.0);
}`

const INST_VERT = `
attribute float aHue; varying vec3 vW; varying vec3 vL; varying float vHue;
void main(){
#ifdef USE_INSTANCING
  mat4 im = instanceMatrix;
#else
  mat4 im = mat4(1.0);
#endif
  vec4 w = modelMatrix * im * vec4(position, 1.0); vW = w.xyz; vL = position; vHue = aHue;
  gl_Position = projectionMatrix * viewMatrix * w;
}`
const CRYSTAL_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vL; varying float vHue;
uniform float uGlow, uPulse, uFogG, uTime, uCombo, uBurst; uniform vec3 uFogCol;
${NOISE}
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  vec3 vd = normalize(cameraPosition - vW);
  float fres = pow(1.0 - abs(dot(n, vd)), 2.0);
  float beat = 0.30 + 0.55 * uGlow + 0.95 * uPulse + 0.35 * uCombo + 0.65 * uBurst;
  vec3 prism = 0.5 + 0.5 * cos(6.2831 * (fres * 0.9 + vL.y * 0.4 + vec3(0.0, 0.33, 0.67)));
  vec3 tint = mix(vec3(0.30, 0.85, 1.0), prism, 0.35 * uCombo + 0.45 * uBurst);
  vec3 col = vec3(0.04,0.16,0.26) + tint * (0.15 + 0.85 * fres) * beat + vec3(0.8,0.95,1.0) * smoothstep(0.7, 1.0, vL.y) * 0.4 * beat;
  float d = length(vW - cameraPosition);
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0);
}`

const ARCH_FRAG = `
precision highp float; varying vec3 vW; varying vec3 vL; varying float vHue;
uniform float uGlow, uPulse, uFogG, uTime, uCombo, uBurst; uniform vec3 uFogCol;
${NOISE}
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); vec3 vd = normalize(cameraPosition - vW);
  float fres = pow(1.0 - abs(dot(n, vd)), 2.0);
  float lit = clamp(0.35 + 0.65 * dot(n, normalize(vec3(0.6, 0.55, 0.45))), 0.0, 1.0);
  float layers = 0.6 + 0.4 * fbm(vec2(vW.x * 0.12 + vW.z * 0.07, vW.y * 0.6));
  vec3 col = mix(vec3(0.030, 0.070, 0.140), vec3(0.20, 0.46, 0.72), lit) * layers;
  vec3 rimTint = mix(vec3(0.25, 0.75, 1.0), vec3(0.35, 1.0, 0.78), 0.5 * uCombo);
  col += rimTint * fres * (0.25 + 0.45 * uGlow + 0.3 * uPulse + 0.35 * uCombo + 0.65 * uBurst);
  col += vec3(0.6, 0.85, 1.0) * smoothstep(0.7, 1.0, n.y) * (0.18 + 0.14 * uBurst);
  float d = length(vW - cameraPosition);
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0);
}`

const FLAKE_VERT = `
attribute vec4 aSeed; attribute vec2 aInfo;
uniform float uTime, uSnow, uMotion, uCount, uScale, uGround, uWind, uSpeed, uSize, uAlphaK, uDepthK;
varying float vA;
void main(){
  float u = fract(aSeed.y - uSnow * uSpeed * (0.7 + aSeed.z * 0.6));
  float x = aSeed.x + sin(uTime * 0.45 + aSeed.w * 6.28) * 0.8 * uMotion + uWind * (1.0 - u) * 3.0;
  vec4 mv = viewMatrix * vec4(x, uGround + u * 16.0, -aInfo.x * uDepthK, 1.0);
  gl_Position = projectionMatrix * mv;
  float vis = step(float(gl_VertexID), uCount - 0.5) * uMotion;
  vA = 0.85 * uAlphaK * smoothstep(0.0, 0.08, u) * vis;
  gl_PointSize = max(1.4, aInfo.y * uSize * uScale * 20.0 / -mv.z);
}`
const FLAKE_FRAG = `precision mediump float; varying float vA;
void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float k = 1.0 - smoothstep(0.0, 1.0, d); gl_FragColor = vec4(vec3(0.82,0.92,1.0) * k * vA, 1.0); }`

export function buildSnowWorld(host: WorldHost): World {
  const { T: THREE, scene: world, U, fogCol } = host
  const V3 = THREE.Vector3
  let groundY = -1.6, rigY0 = 0

  const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
  const skyU = { uRT: { value: new THREE.Vector2(2, 2) }, uK: { value: 1 }, uW: { value: 1 }, uH: { value: 1 }, uHor: { value: 1 }, uGlow: U.uGlow, uPulse: U.uPulse, uTime: U.uTime, uAur: { value: 0 }, uMotion: { value: 1 }, uRich: { value: 1 }, uCombo: U.uCombo, uBurst: U.uBurst, uBass: U.uBass }
  const skyMat = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: skyU, depthTest: false, depthWrite: false })
  const sky = new THREE.Mesh(tri, skyMat); sky.frustumCulled = false; sky.renderOrder = -10; world.add(sky)

  const groundU = { ...U, uScroll: { value: 0 }, uMotion: { value: 1 } }
  const groundMat = new THREE.ShaderMaterial({ vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG, uniforms: groundU })
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 760, 1, 1), groundMat)
  ground.rotation.x = -Math.PI / 2; ground.position.set(0, groundY, -340); ground.frustumCulled = false; world.add(ground)

  // mountains: real terrain formations in three depth layers. Large, differently shaped formations stand to the far left and right, mid-distance
  // massifs overlap at different distances, and low hazy ranges sit on the horizon with a clear pass in the middle (the road's vanishing point stays open).
  const layerMat = (fogM: number, hazeMix: number) => new THREE.ShaderMaterial({ vertexShader: MOUNT_VERT, fragmentShader: MOUNT_FRAG, uniforms: { ...U, uFogM: { value: fogM }, uHazeMix: { value: hazeMix }, uHaze: { value: new THREE.Color(0.22, 0.27, 0.54) } } })
  const mats = [layerMat(0.0009, 0.25), layerMat(0.0017, 0.55), layerMat(0.0030, 0.85)]
  const mountMat = { dispose: () => mats.forEach(m => m.dispose()) }
  const geos: THREE_NS.BufferGeometry[] = [], meshes: THREE_NS.Mesh[] = []
  const FORMS: [Formation, number][] = [
    [{ cx: -98, cz: -118, w: 104, d: 84, h: 29, seed: 3.1, style: 'alpine', rot: 0.25, nx: 110, nz: 84 }, 0],
    [{ cx: 86, cz: -96, w: 66, d: 62, h: 21, seed: 7.7, style: 'horn', rot: -0.4, ox: 0.3, oz: 0.05, nx: 84, nz: 72 }, 0],
    [{ cx: -64, cz: -205, w: 84, d: 72, h: 38, seed: 11.3, style: 'massif', rot: -0.2, nx: 84, nz: 66 }, 1],
    [{ cx: 72, cz: -245, w: 112, d: 80, h: 44, seed: 15.9, style: 'alpine', rot: 0.35, nx: 96, nz: 66 }, 1],
    [{ cx: -150, cz: -285, w: 160, d: 92, h: 48, seed: 19.2, style: 'ridge', rot: 0.1, pass: 0.45, nx: 120, nz: 50 }, 1],
    [{ cx: 168, cz: -322, w: 140, d: 90, h: 42, seed: 23.4, style: 'horn', rot: -0.15, ox: -0.25, oz: 0.1, nx: 90, nz: 60 }, 1],
    [{ cx: -76, cz: -392, w: 90, d: 60, h: 34, seed: 27.5, style: 'massif', rot: 0.2, nx: 70, nz: 50 }, 2],
    [{ cx: 104, cz: -420, w: 90, d: 60, h: 36, seed: 29.9, style: 'alpine', rot: -0.3, nx: 70, nz: 50 }, 2],
    [{ cx: -240, cz: -520, w: 460, d: 90, h: 36, seed: 31.2, style: 'ridge', rot: 0.0, pass: 0.0, nx: 170, nz: 22 }, 2],
    [{ cx: 250, cz: -540, w: 460, d: 90, h: 30, seed: 35.6, style: 'ridge', rot: 0.0, pass: 0.0, nx: 170, nz: 22 }, 2],
    [{ cx: 0, cz: -610, w: 900, d: 80, h: 26, seed: 39.8, style: 'ridge', rot: 0.0, pass: 0.88, nx: 240, nz: 14 }, 2],
  ]
  for (const [f, layer] of FORMS) {
    const g = buildFormation(THREE, f)
    const mesh = new THREE.Mesh(g, mats[layer]); mesh.position.set(0, groundY - 0.2, 0); mesh.frustumCulled = false; world.add(mesh); geos.push(g); meshes.push(mesh)
  }

  // evergreens: layered, snow-laden trees (snowTrees.ts), instanced, near/far detail, travelling with the ground
  const trees = buildSnowTrees(host, SPAN)

  // ice crystals: stretched octahedra that glow and pulse on the beat
  const crysG = new THREE.OctahedronGeometry(1, 0)
  crysG.setAttribute('aHue', new THREE.InstancedBufferAttribute(new Float32Array(CRYSTALS), 1))
  const crysU = { ...U }
  const crysMat = new THREE.ShaderMaterial({ vertexShader: INST_VERT, fragmentShader: CRYSTAL_FRAG, uniforms: crysU })
  const crys = new THREE.InstancedMesh(crysG, crysMat, CRYSTALS); crys.frustumCulled = false; world.add(crys)
  const crysInfo: number[][] = []
  for (let i = 0; i < CRYSTALS; i++) {
    const side = i % 2 ? 1 : -1
    const big = i % 5 === 0
    crysInfo.push([side * (big ? 16 + hash(i * 3 + 91) * 26 : 5.6 + hash(i * 3 + 91) * 20), hash(i * 5 + 17) * SPAN, big ? 2.2 + hash(i * 9 + 3) * 1.8 : 0.5 + hash(i * 9 + 3) * 1.0, hash(i * 7 + 6) * 6.28, (hash(i * 13 + 5) - 0.5) * 0.5])
  }
  // ruined ice arches: an upright half-torus on two pillars, drawn as one instanced mesh that travels with the ground
  const ARCHES = 7
  const archParts = [new THREE.TorusGeometry(1, 0.17, 5, 18, Math.PI).toNonIndexed(), new THREE.CylinderGeometry(0.17, 0.2, 1.5, 5).toNonIndexed(), new THREE.CylinderGeometry(0.17, 0.2, 1.5, 5).toNonIndexed()]
  archParts[0].translate(0, 1.5, 0); archParts[1].translate(1, 0.75, 0); archParts[2].translate(-1, 0.75, 0)
  const aPos: number[] = []; for (const g of archParts) { aPos.push(...Array.from(g.attributes.position.array)); g.dispose() }
  const archG = new THREE.BufferGeometry(); archG.setAttribute('position', new THREE.Float32BufferAttribute(aPos, 3))
  archG.setAttribute('aHue', new THREE.InstancedBufferAttribute(new Float32Array(ARCHES), 1))
  const archMat = new THREE.ShaderMaterial({ vertexShader: INST_VERT, fragmentShader: ARCH_FRAG, uniforms: { ...U } })
  const arches = new THREE.InstancedMesh(archG, archMat, ARCHES); arches.frustumCulled = false; world.add(arches)
  const archInfo: number[][] = []
  for (let i = 0; i < ARCHES; i++) { const side = i % 2 ? 1 : -1; archInfo.push([side * (24 + hash(i * 5 + 61) * 30), hash(i * 7 + 33) * SPAN, 5 + hash(i * 11 + 4) * 6, side * 0.5 + (hash(i * 13 + 2) - 0.5) * 0.8]) }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), sc = new V3(), ps = new V3()

  // falling snow
  const fSeed = new Float32Array(FLAKES * 4), fInfo = new Float32Array(FLAKES * 2)
  for (let i = 0; i < FLAKES; i++) {
    const depth = 3 + hash(i + 701) * 68
    fSeed.set([(hash(i + 3) - 0.5) * (9 + depth * 1.3), hash(i + 61), hash(i + 97), hash(i + 211)], i * 4)
    fInfo.set([depth, 0.6 + hash(i + 171) * 1.1], i * 2)
  }
  const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FLAKES * 3), 3))
  fg.setAttribute('aSeed', new THREE.BufferAttribute(fSeed, 4)); fg.setAttribute('aInfo', new THREE.BufferAttribute(fInfo, 2))
  // three snow layers (graphics preset): the base fall; a far, fine, slow layer (layers >= 2); a few near, large, soft flakes (layers >= 3).
  // They share one geometry and differ only in speed, size, depth range and brightness.
  const FLAKE_LAYERS = [
    { speed: 1.0, size: 1.0, alpha: 1.0, depth: 1.0, min: 1, share: 1.0 },
    { speed: 0.55, size: 0.62, alpha: 0.6, depth: 2.2, min: 2, share: 0.9 },
    { speed: 1.5, size: 2.6, alpha: 0.30, depth: 0.38, min: 3, share: 0.14 },
  ]
  const flakeUs = FLAKE_LAYERS.map(L => ({ uTime: U.uTime, uSnow: { value: 0 }, uMotion: { value: 1 }, uCount: { value: 200 }, uScale: { value: 1 }, uGround: { value: groundY }, uWind: { value: 0.3 }, uSpeed: { value: L.speed }, uSize: { value: L.size }, uAlphaK: { value: L.alpha }, uDepthK: { value: L.depth } }))
  const flakeMats = flakeUs.map(u => new THREE.ShaderMaterial({ vertexShader: FLAKE_VERT, fragmentShader: FLAKE_FRAG, uniforms: u, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }))
  const flakeSets = flakeMats.map(m => { const f = new THREE.Points(fg, m); f.frustumCulled = false; f.renderOrder = 5; world.add(f); return f })
  const extras = buildSnowExtras(host, SPAN)

  return {
    horizon: 'road',
    heat: 0,
    setRig(r) {
      groundY = r.groundY; rigY0 = r.y0
      ground.position.y = groundY; flakeUs.forEach(u => { u.uGround.value = groundY })
      meshes.forEach(m => { m.position.y = groundY - 0.2 })
    },
    update(d, v) {
      const { L, reduced, pulse, alive } = d
      const g = v.g
      fogCol.setRGB(0.030 + 0.05 * g + 0.02 * pulse, 0.060 + 0.09 * g, 0.115 + 0.08 * g)
      U.uFogG.value = 0.0058 + 0.0012 * (1 - L); U.uFogM.value = 0.0019 + 0.0005 * (1 - L)
      const mo = reduced ? 0 : 1
      skyU.uRT.value.set(v.rtw, v.rth); skyU.uK.value = v.rtw / d.w; skyU.uW.value = d.w; skyU.uH.value = d.h; skyU.uHor.value = rigY0
      skyU.uAur.value = d.phAur * AURORA_FLOW_3D; skyU.uMotion.value = mo; skyU.uRich.value = host.fx.rich ? 1 : 0
      groundU.uScroll.value = d.phFloor * SCROLL_UNITS; groundU.uMotion.value = mo
      const sc0 = d.phFloor * SCROLL_UNITS
      trees.update(sc0, groundY, reduced ? 1 : 1)
      let cc = 0
      for (let i = 0; i < CRYSTALS; i++) {
        if (hash(i * 41 + 7) > host.fx.detail) continue
        const r = crysInfo[i], z = -SPAN + 6 + ((r[1] + sc0) % SPAN), s = r[2]
        ps.set(r[0], groundY + s * 0.9, z); eu.set(r[4], r[3], r[4] * 0.6); q.setFromEuler(eu); sc.set(s * 0.45, s * 1.9, s * 0.45)
        m4.compose(ps, q, sc); crys.setMatrixAt(cc++, m4)
      }
      crys.count = cc; crys.instanceMatrix.needsUpdate = true
      for (let i = 0; i < ARCHES; i++) {
        const r = archInfo[i], z = -SPAN + 6 + ((r[1] + sc0) % SPAN), s = r[2]
        ps.set(r[0], groundY - 0.2, z); eu.set(0, r[3], 0); q.setFromEuler(eu); sc.set(s, s, s * 0.7)
        m4.compose(ps, q, sc); arches.setMatrixAt(i, m4)
      }
      arches.instanceMatrix.needsUpdate = true
      // wind: a steady breeze plus slow gusts (two incommensurate sines), stronger with the music; everything that blows (snow, drift, mist) reads it
      const tm = U.uTime.value as number, gust = 0.5 + 0.5 * Math.sin(tm * 0.37) * Math.sin(tm * 0.91 + 1.3), wind = (0.15 + 0.5 * L) * (0.65 + 0.7 * gust)
      const fxp = host.fx
      flakeSets.forEach((f, i) => {
        const u = flakeUs[i], Ly = FLAKE_LAYERS[i]
        f.visible = fxp.layers >= Ly.min
        u.uSnow.value = d.phSnow * 0.35; u.uMotion.value = mo; u.uScale.value = v.rth / 720; u.uWind.value = wind
        u.uCount.value = Math.round((130 + 190 * L) * Ly.share * fxp.particles)
      })
      extras.update(sc0, groundY, tm, wind, v.rth / 720, mo)
      void alive
    },
    dispose() {
      tri.dispose(); skyMat.dispose(); ground.geometry.dispose(); groundMat.dispose()
      geos.forEach(g => g.dispose()); mountMat.dispose()
      trees.dispose(); extras.dispose(); crysG.dispose(); crysMat.dispose(); crys.dispose(); archG.dispose(); archMat.dispose(); arches.dispose(); fg.dispose(); flakeMats.forEach(m => m.dispose())
    },
  }
}
