/**
 * Cosmos world (the Cosmic theme): an ALIEN BIOLUMINESCENT PLANET at dusk. A giant ringed planet and a violet-to-pink sky with soft clouds, jagged alien
 * mountains and rock spires, a luminous pool that fills the valley (the road crosses it on a crystal bridge), a dark glowing shore, giant mushrooms with
 * glowing gills and spotted caps, twisted alien trees with luminous canopies, bioluminescent bulbs and moss, floating crystals, drifting spores and dust.
 * Light level follows the song's intensity; mushrooms, crystals and spores swell on the beat grid (never a flash); everything travels with the road.
 * Plugged into the shared engine in Gl3d.ts.
 */
import type * as THREE_NS from 'three'
import { hash } from '../../engine/environment'
import { NOISE } from '../Gl3d'
import type { World, WorldHost } from '../Gl3d'
import { TERR_GLSL } from './cosmicTerrain'
import { buildFlora } from './cosmicFlora'
import { buildCosmicExtras } from './cosmicExtras'

const SCROLL_UNITS = 46
const BULBS = 90, CRYS = 20, ORBS = 140, DUST = 240
const SPAN = 130

const SKY_VERT = `void main(){ gl_Position = vec4(position.xy, 0.9999, 1.0); }`
const SKY_FRAG = `
precision highp float;
uniform vec2 uRT; uniform float uK, uW, uH, uHor, uGlow, uPulse, uTime, uNeb, uMotion, uRich, uCombo, uBurst, uBass;
${NOISE}
void main(){
  float px = gl_FragCoord.x / uK, py = (uRT.y - gl_FragCoord.y) / uK;
  if (py > uHor + 24.0) { gl_FragColor = vec4(0.36, 0.20, 0.52, 1.0); return; }   // below the horizon the ground covers the sky: skip the work
  vec2 P = vec2(px, py);
  float v = clamp((uHor - py) / max(1.0, uHor), 0.0, 1.0);           // 0 at the horizon, 1 at the top
  float u = px / uW;
  vec2 sp = vec2(px, uHor - py) / uHor;                              // sky coordinates in units of the sky's height, so clouds are not stretched sideways
  // dusk: deeper cosmic indigo; pink-lavender near the horizon
  vec3 col = mix(vec3(0.40, 0.21, 0.56), vec3(0.10, 0.07, 0.32), smoothstep(0.0, 0.32, v));
  col = mix(col, vec3(0.020, 0.018, 0.12), smoothstep(0.22, 1.0, v));
  col += vec3(0.30, 0.55, 0.85) * exp(-v * 4.0) * 0.08;
  // THE NEBULA: broad, domain-warped cloud field intensifying under combo overdrive & milestones
  vec2 np = sp * 0.85;
  float w1 = fbm(np + vec2(uNeb * 0.0035, 0.0));
  float w2 = fbm(np * 1.9 + w1 * 1.7 + vec2(-uNeb * 0.0030, 4.0));
  float dens = smoothstep(0.28, 0.76, w2 * 0.72 + w1 * 0.38);
  float cover = smoothstep(0.03, 0.26, v) * (1.0 - 0.25 * smoothstep(0.85, 1.0, v));
  float zone = clamp(u + 0.42 * (w1 - 0.5), 0.0, 1.0);
  vec3 cy = vec3(0.05, 0.78, 0.98), vi = vec3(0.42, 0.22, 0.98), mg = vec3(1.0, 0.24, 0.72);
  vec3 nc = mix(mix(cy, vi, smoothstep(0.12, 0.50, zone)), mg, smoothstep(0.48, 0.92, zone));
  nc = mix(nc, vec3(1.0, 0.86, 0.97), pow(dens, 3.0) * (0.38 + 0.28 * uBurst));
  float fil = pow(1.0 - abs(2.0 * fbm(np * 3.4 + w2 * 2.2 + 9.0) - 1.0), 5.0) * dens;
  float neb = (dens * 0.80 + fil * (0.60 + 0.35 * uCombo)) * cover * (0.82 + 0.20 * uGlow + 0.08 * uPulse + 0.22 * uCombo + 0.45 * uBurst);
  col = col * (1.0 - 0.45 * dens * cover) + nc * neb;
  // second, farther nebula veil & occasional drifting astral comet (rich presets)
  if (uRich > 0.5) {
    vec2 n2 = sp * 1.35 + vec2(7.3 - uNeb * 0.0016, 2.1);
    float d2n = smoothstep(0.40, 0.80, fbm(n2 + fbm(n2 * 1.7) * 1.4));
    float fil2 = pow(1.0 - abs(2.0 * fbm(n2 * 2.6 + 4.0) - 1.0), 6.0) * d2n;
    col += mix(vec3(1.0, 0.62, 0.45), vec3(0.95, 0.25, 0.70), u) * (d2n * 0.20 + fil2 * (0.30 + 0.25 * uCombo)) * smoothstep(0.18, 0.5, v) * (1.0 - 0.5 * dens * cover);
    if (uMotion > 0.5) {
      vec2 uv0 = vec2(u, v);
      float cCycle = fract(uTime * 0.11);
      vec2 cStart = vec2(0.12 + 0.65 * fract(sin(floor(uTime * 0.11) * 23.7) * 291.3), 0.85);
      vec2 cp = uv0 - (cStart + vec2(0.24, -0.18) * cCycle);
      float along = dot(cp, normalize(vec2(0.24, -0.18))), perp = abs(dot(cp, normalize(vec2(0.18, 0.24))));
      float comet = exp(-perp * 250.0) * smoothstep(-0.08, 0.0, along) * (1.0 - smoothstep(0.0, 0.012, along)) * sin(cCycle * 3.14159);
      col += mix(vec3(0.45, 0.95, 1.0), vec3(1.0, 0.55, 0.95), fract(u + v)) * comet * (0.9 + 0.9 * uCombo);
    }
  }
  // stars, only in the upper sky
  for (int i = 0; i < 2; i++){
    float sz = 6.0 + float(i) * 5.0; vec2 cell = floor(P / sz); float hs = h21(cell + float(i) * 17.0);
    float tw = 0.55 + 0.45 * sin(uTime * (1.2 + float(i)) * uMotion + hs * 80.0);
    float st = step(0.972 + 0.01 * float(i), hs) * tw * smoothstep(0.14, 0.50, v) * (1.0 - 0.75 * dens * cover);
    vec2 fc = fract(P / sz) - 0.5; col += vec3(0.80, 0.88, 1.0) * st * smoothstep(0.55, 0.0, length(fc) * 2.0);
  }
  // giant ringed planet: cyclone bands, cyan plasma rim, polar pulsar corona & ionized ring arcs
  vec2 pc = vec2(uW * 0.70, uHor * 0.50); float R = uHor * 0.40; vec2 rp = P - pc; float dd = length(rp) / R;
  float inDisc = 1.0 - smoothstep(0.985, 1.0, dd);
  vec3 nrm = vec3(rp / R, sqrt(max(0.0, 1.0 - dd * dd)));
  float lit = clamp(dot(nrm, normalize(vec3(-0.55, 0.55, 0.62))), 0.0, 1.0);
  float bands = 0.5 + 0.5 * sin(nrm.y * 11.0 + fbm(vec2(nrm.x * 3.0 - uTime * 0.02 * uMotion, nrm.y * 4.0)) * 3.5);
  vec3 pcol = mix(vec3(0.30, 0.52, 0.88), vec3(0.72, 0.84, 1.0), bands) * (0.36 + 0.95 * pow(lit, 0.8));
  pcol += vec3(0.35, 0.95, 1.0) * pow(1.0 - nrm.z, 3.0) * (0.30 + 0.7 * lit + 0.45 * uCombo + 0.65 * uBurst);
  float polarAur = exp(-pow(abs(nrm.y) - 0.86, 2.0) * 60.0) * (0.15 + 0.50 * uCombo + 0.90 * uBurst);
  pcol += mix(vec3(0.25, 1.0, 0.88), vec3(1.0, 0.40, 0.90), 0.5 + 0.5 * sin(nrm.x * 8.0 + uTime)) * polarAur;
  float tilt = -0.28; vec2 rq = vec2(rp.x * cos(tilt) - rp.y * sin(tilt), rp.x * sin(tilt) + rp.y * cos(tilt));
  float ringR = length(vec2(rq.x, rq.y / 0.24)) / (R * 2.10);
  float ringA = smoothstep(0.58, 0.62, ringR) * (1.0 - smoothstep(0.97, 1.0, ringR)) * (0.62 + 0.20 * sin(ringR * 80.0))
              * (1.0 - 0.75 * smoothstep(0.78, 0.80, ringR) * (1.0 - smoothstep(0.80, 0.83, ringR)));
  vec3 ringBase = mix(vec3(0.86, 0.80, 1.0), vec3(0.40, 0.96, 1.0), 0.35 * uCombo + 0.45 * uBurst);
  vec3 ringC = ringBase * (0.45 + 0.55 * (0.5 + 0.5 * dot(normalize(vec2(-0.6, 0.5)), normalize(rp + 1e-3)))) * (1.0 + 0.25 * uCombo + 0.45 * uBurst);
  float front = rq.y > 0.0 ? 1.0 : 0.0;
  // subtle spin-axis pulsar beacon beam radiating out during overdrive & milestones
  float beam = exp(-abs(rq.x) / max(1.0, R * 0.09)) * exp(-dd * 0.55) * (0.12 * uCombo + 0.48 * uBurst);
  col += mix(vec3(0.28, 0.92, 1.0), vec3(0.85, 0.40, 1.0), 0.4) * beam;
  col = mix(col, pcol, inDisc);
  col += ringC * ringA * (front + (1.0 - front) * (1.0 - inDisc)) * 0.95;
  col += vec3(0.30, 0.65, 1.0) * exp(-max(dd - 1.0, 0.0) * 2.6) * (0.30 + 0.16 * uCombo + 0.28 * uBurst) * (1.0 - inDisc);
  // cratered second moon
  vec2 m2 = vec2(uW * 0.15, uHor * 0.42); float r2 = uHor * 0.05; vec2 q2 = (P - m2) / r2; float d2 = length(q2);
  float in2 = 1.0 - smoothstep(0.93, 1.0, d2);
  vec3 n2 = vec3(q2, sqrt(max(0.0, 1.0 - d2 * d2))); float l2 = clamp(dot(normalize(n2), normalize(vec3(-0.5, 0.6, 0.6))), 0.0, 1.0);
  col = mix(col, mix(vec3(0.42, 0.38, 0.66), vec3(0.92, 0.88, 1.0), fbm(q2 * 2.4 + 3.0)) * (0.30 + 0.80 * l2), in2);
  col += vec3(0.50, 0.35, 0.95) * exp(-max(d2 - 1.0, 0.0) * 3.0) * 0.18 * (1.0 - in2);
  // warm haze on the horizon breathing with music + combo
  col += vec3(0.70, 0.35, 0.85) * exp(-abs(py - uHor) / (uH * 0.06)) * (0.16 + 0.24 * uGlow + 0.14 * uPulse + 0.14 * uCombo + 0.24 * uBurst) * (py < uHor ? 1.0 : 0.5);
  gl_FragColor = vec4(col, 1.0);
}`

const GROUND_VERT = `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const GROUND_FRAG = `
precision highp float; varying vec3 vW;
uniform float uScroll, uTime, uGlow, uPulse, uFogG, uMotion, uCombo, uBurst, uBass; uniform vec3 uFogCol;
${NOISE}
${TERR_GLSL}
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
  float shore = 10.0 + 3.2 * sin(p.y * 0.045 + side * 1.7) + 1.6 * sin(p.y * 0.13 + side * 4.0) + 2.4 * (fbm(vec2(p.y * 0.05, side * 3.0)) - 0.5);
  float dw = abs(vW.x) - shore;
  float water = 1.0 - smoothstep(-0.7, 0.7, dw);
  // luminous pool: deep indigo-teal with drifting turquoise glow patches, caustics and glints
  float rip = fbm(p * vec2(0.45, 0.8) * 0.6 + vec2(0.0, -uTime * 0.12 * uMotion));
  vec3 wc = mix(vec3(0.012, 0.040, 0.150), vec3(0.020, 0.220, 0.360), rip);
  float pl = smoothstep(0.50 - 0.08 * uCombo, 0.85, fbm(p * 0.10 + 7.0 + vec2(0.0, uTime * 0.01)));
  wc += mix(vec3(0.04, 0.70, 0.88), vec3(0.45, 0.90, 1.0), uBurst) * pl * 0.50 * (0.40 + uGlow + 0.3 * uPulse + 0.28 * uCombo + 0.50 * uBurst);
  vec2 cw = p * 0.8 + 3.0 * vec2(vnoise(p * 0.3 + uTime * 0.06 * uMotion), vnoise(p * 0.3 + 9.0));
  float ca = pow(1.0 - abs(sin(cw.x * 1.7) * sin(cw.y * 1.9)), 6.0);
  wc += vec3(0.10, 0.60, 0.82) * ca * (0.10 + 0.12 * uCombo + 0.20 * uBurst) * det * (0.5 + uGlow);
  vec2 sp = p * 2.6; float sh = h21(floor(sp));
  float tw = 0.5 + 0.5 * sin(uTime * 2.0 * uMotion + sh * 80.0);
  wc += mix(vec3(0.3, 0.95, 1.0), vec3(1.0, 0.45, 0.95), step(0.5, h21(floor(sp) + 3.0))) * step(0.986 - 0.006 * uCombo, sh) * tw * det * (0.7 + 0.8 * uGlow + 0.8 * uPulse + 0.4 * uCombo) * (1.0 - smoothstep(0.0, 0.5, length(fract(sp) - 0.5)));
  // dark shore: purple-red soil, glowing moss and travelling mycelium root-vein pulse waves
  float th = terrH(vW.x, p.y), e = 0.5;
  vec3 tn = normalize(vec3(-(terrH(vW.x + e, p.y) - terrH(vW.x - e, p.y)) / (2.0 * e), 1.0, -(terrH(vW.x, p.y + e) - terrH(vW.x, p.y - e)) / (2.0 * e)));
  float tl = clamp(dot(tn, normalize(vec3(-0.45, 0.65, 0.60))), 0.0, 1.0);
  float pa = fbm(p * 0.22), pb = fbm(p * 0.07 + 11.0);
  vec3 soil = mix(mix(vec3(0.050, 0.022, 0.090), vec3(0.150, 0.050, 0.180), pa), vec3(0.028, 0.060, 0.125), smoothstep(0.45, 0.78, pb));
  soil *= (0.50 + 0.95 * (0.30 + 0.70 * tl)) * (0.86 + 0.28 * det * fbm(p * 2.2));
  float vcr = cracks((p + 2.5 * vec2(vnoise(p * 0.15), vnoise(p * 0.15 + 7.0))) * 0.16);
  float bioWave = 0.75 + 0.55 * pow(0.5 + 0.5 * sin(p.y * 0.22 + uTime * 2.8 * uMotion), 3.0) * (0.25 + uCombo + uBurst);
  float vein = (1.0 - smoothstep(0.0, 0.05 + 0.02 * uBurst, vcr)) * smoothstep(0.35 - 0.08 * uCombo, 0.75, fbm(p * 0.09 + 4.0)) * det;
  soil += mix(vec3(0.10, 0.85, 0.90), vec3(0.90, 0.28, 0.95), pb) * vein * 0.26 * (0.5 + uGlow + 0.45 * uCombo + 0.75 * uBurst) * bioWave;
  soil += vec3(0.05, 0.45, 0.40) * smoothstep(0.35, 1.4, th) * 0.20 * (0.5 + uGlow + 0.25 * uBass) * (0.5 + 0.5 * vnoise(p * 0.9));
  soil += vec3(0.35, 0.28, 0.55) * pow(clamp(dot(reflect(-normalize(vec3(-0.45, 0.65, 0.60)), tn), normalize(cameraPosition - vW)), 0.0, 1.0), 16.0) * 0.06 * det * (0.4 + fbm(p * 0.5));
  float moss = smoothstep(0.58, 0.86, fbm(p * 0.30 + 3.0));
  soil += vec3(0.05, 0.55, 0.50) * moss * 0.20 * (0.5 + uGlow + 0.3 * uCombo);
  vec2 gp = p * 3.2; float gh = h21(floor(gp));
  vec3 gcol = gh < 0.34 ? vec3(1.0, 0.45, 0.80) : (gh < 0.67 ? vec3(0.40, 0.75, 1.0) : vec3(1.0, 0.70, 0.30));
  soil += gcol * step(0.955 - 0.01 * uCombo, h21(floor(gp) + 5.0)) * det * (0.5 + 0.9 * uGlow + 0.5 * uPulse + 0.5 * uCombo) * (1.0 - smoothstep(0.0, 0.5, length(fract(gp) - 0.5))) * 0.9;
  vec3 col = mix(soil, wc, water);
  col += vec3(0.22, 0.86, 1.0) * (1.0 - smoothstep(0.0, 0.85, abs(dw))) * 0.22 * (0.5 + uGlow + 0.4 * uCombo + 0.6 * uBurst);
  float fg = 1.0 - exp(-pow(d * uFogG, 2.0));
  gl_FragColor = vec4(mix(col, uFogCol, fg), 1.0);
}`

const MOUNT_VERT = `attribute float aH; varying vec3 vW; varying float vH; void main(){ vH = aH; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
const MOUNT_FRAG = `
precision highp float; varying vec3 vW; varying float vH;
uniform float uGlow, uPulse, uFogM; uniform vec3 uFogCol;
${NOISE}
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  float k = fbm(vec2(vW.x * 0.05, vH * 7.0));
  float lit = clamp(0.45 + 0.7 * dot(n, normalize(vec3(-0.5, 0.45, 0.6))), 0.0, 1.0);
  vec3 col = mix(vec3(0.050, 0.040, 0.150), vec3(0.19, 0.14, 0.38), vH * 0.8 + k * 0.25) * (0.55 + 0.6 * lit);
  col += vec3(0.65, 0.35, 0.85) * smoothstep(0.8, 1.0, vH) * 0.18 * (0.5 + uGlow);           // the sky's glow on the crests
  col += vec3(0.05, 0.35, 0.50) * (1.0 - vH) * 0.10 * (0.5 + uGlow);                         // pool light at the base
  float d = length(vW - cameraPosition);
  gl_FragColor = vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogM, 2.0))), 1.0);
}`

const INST_VERT = `
attribute float aPart; attribute float aHue; varying vec3 vW; varying vec3 vL; varying float vPart; varying float vHue;
void main(){
#ifdef USE_INSTANCING
  mat4 im = instanceMatrix;
#else
  mat4 im = mat4(1.0);
#endif
  vec4 w = modelMatrix * im * vec4(position, 1.0); vW = w.xyz; vL = position; vPart = aPart; vHue = aHue;
  gl_Position = projectionMatrix * viewMatrix * w;
}`
const INST_HEAD = `precision highp float; varying vec3 vW; varying vec3 vL; varying float vPart; varying float vHue; uniform float uGlow, uPulse, uFogG, uTime, uCombo, uBurst; uniform vec3 uFogCol;
${NOISE}
vec3 flatN(){ vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); return dot(n, cameraPosition - vW) < 0.0 ? -n : n; }
vec3 hueCol(float h){ return h < 0.34 ? vec3(0.70, 0.22, 1.0) : (h < 0.67 ? vec3(0.28, 0.45, 1.0) : vec3(1.0, 0.30, 0.72)); }
vec4 fogOut(vec3 col){ float d = length(vW - cameraPosition); return vec4(mix(col, uFogCol, 1.0 - exp(-pow(d * uFogG, 2.0))), 1.0); }
`
const BULB_FRAG = `${INST_HEAD}
void main(){
  float beat = 0.55 + 0.6 * uGlow + 0.7 * uPulse + 0.4 * uCombo + 0.7 * uBurst; vec3 hc = vHue < 0.34 ? vec3(1.0, 0.50, 0.85) : (vHue < 0.67 ? vec3(0.35, 0.80, 1.0) : vec3(1.0, 0.72, 0.28));
  vec3 col = vPart < 0.5 ? vec3(0.04, 0.12, 0.12) + hc * 0.06 : hc * (0.65 + 0.8 * beat);
  gl_FragColor = fogOut(col);
}`
const CRYSTAL_FRAG = `${INST_HEAD}
void main(){
  vec3 n = flatN(); vec3 vd = normalize(cameraPosition - vW);
  float fres = pow(1.0 - abs(dot(n, vd)), 2.0), beat = 0.30 + 0.55 * uGlow + 1.0 * uPulse + 0.45 * uCombo + 0.80 * uBurst;
  vec3 tint = mix(vec3(0.25, 0.95, 0.95), vec3(0.85, 0.35, 1.0), step(0.0, vL.x));
  vec3 col = vec3(0.05, 0.05, 0.16) + tint * (0.15 + 0.85 * fres) * beat + vec3(1.0) * smoothstep(0.7, 1.0, vL.y) * 0.35 * beat;
  gl_FragColor = fogOut(col);
}`

const POINT_VERT = `
attribute vec4 aSeed; attribute vec3 aInfo;
uniform float uTime, uSpore, uMotion, uCount, uScale, uGround, uPulse, uSize, uRise, uSway, uCombo, uBurst;
varying float vA; varying vec3 vC;
void main(){
  float u = fract(aSeed.y - uSpore * (0.6 + aSeed.z * 0.8) * (1.0 + 0.45 * uCombo));
  float x = aSeed.x + sin(uTime * (0.4 + 0.4 * uCombo) + aSeed.w * 6.28) * (uSway + 0.35 * uCombo) * uMotion;
  vec4 mv = viewMatrix * vec4(x, uGround + 0.3 + u * uRise, -aInfo.x, 1.0);
  gl_Position = projectionMatrix * mv;
  float vis = step(float(gl_VertexID), uCount - 0.5) * uMotion;
  float tw = 0.7 + 0.3 * sin(uTime * 1.6 + aSeed.w * 30.0);
  vA = sin(u * 3.14159) * tw * vis * (1.0 + 0.35 * uCombo + 0.65 * uBurst);
  vC = aInfo.z < 0.33 ? vec3(0.25, 0.92, 1.0) : (aInfo.z < 0.66 ? vec3(1.0, 0.32, 0.80) : vec3(1.0, 0.78, 0.40));
  gl_PointSize = max(1.3, aInfo.y * uScale * uSize * (1.0 + 0.5 * uPulse + 0.35 * uCombo + 0.55 * uBurst) / -mv.z);
}`
const POINT_FRAG = `precision mediump float; varying float vA; varying vec3 vC; uniform float uBright;
void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float k = 1.0 - smoothstep(0.0, 1.0, d); k = k * k; gl_FragColor = vec4(vC * k * vA * uBright, 1.0); }`

export function buildCosmosWorld(host: WorldHost): World {
  const { T: THREE, scene: world, U, fogCol } = host
  const V3 = THREE.Vector3
  let groundY = -1.6, rigY0 = 0
  const disposables: { dispose(): void }[] = []
  const keep = <A extends { dispose(): void }>(x: A): A => { disposables.push(x); return x }

  const tri = keep(new THREE.BufferGeometry()); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
  const skyU = { uRT: { value: new THREE.Vector2(2, 2) }, uK: { value: 1 }, uW: { value: 1 }, uH: { value: 1 }, uHor: { value: 1 }, uGlow: U.uGlow, uPulse: U.uPulse, uTime: U.uTime, uNeb: { value: 0 }, uMotion: { value: 1 }, uRich: { value: 1 }, uCombo: U.uCombo, uBurst: U.uBurst, uBass: U.uBass }
  const skyMat = keep(new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: skyU, depthTest: false, depthWrite: false }))
  const sky = new THREE.Mesh(tri, skyMat); sky.frustumCulled = false; sky.renderOrder = -10; world.add(sky)

  const groundU = { ...U, uScroll: { value: 0 }, uMotion: { value: 1 } }
  const groundMat = keep(new THREE.ShaderMaterial({ vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG, uniforms: groundU }))
  const ground = new THREE.Mesh(keep(new THREE.PlaneGeometry(900, 760, 1, 1)), groundMat)
  ground.rotation.x = -Math.PI / 2; ground.position.set(0, groundY, -340); ground.frustumCulled = false; world.add(ground)
  groundMat.polygonOffset = true; groundMat.polygonOffsetFactor = 2; groundMat.polygonOffsetUnits = 2
  // relief: two displaced shore meshes (outside the pool) share the ground's own fragment shader; the road, the pool and the shoreline stay flat
  const SHORE_VERT = `uniform float uScroll; varying vec3 vW;\n${TERR_GLSL}\nvoid main(){ vec4 w = modelMatrix * vec4(position, 1.0); w.y += terrH(w.x, w.z - uScroll); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
  const shoreMat = keep(new THREE.ShaderMaterial({ vertexShader: SHORE_VERT, fragmentShader: GROUND_FRAG, uniforms: groundU }))
  const shoreMeshes: THREE_NS.Mesh[] = []
  for (const sd of [-1, 1]) {
    const g = keep(new THREE.PlaneGeometry(82, 310, 82, 200)); g.rotateX(-Math.PI / 2)
    const m = new THREE.Mesh(g, shoreMat); m.position.set(sd * (14 + 41), groundY, -145); m.frustumCulled = false; world.add(m); shoreMeshes.push(m)
  }

  // alien mountains: two jagged ridges and a few tall rock spires
  const mountMat = keep(new THREE.ShaderMaterial({ vertexShader: MOUNT_VERT, fragmentShader: MOUNT_FRAG, uniforms: { ...U } }))
  const meshes: THREE_NS.Mesh[] = []
  const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
  const addRidge = (z: number, hgt: number, seed: number, open0: number, open1: number) => {
    const g = keep(new THREE.PlaneGeometry(1100, hgt, 260, 1)), p = g.attributes.position as THREE_NS.BufferAttribute
    const aH = new Float32Array(p.count)
    for (let i = 0; i < p.count; i++) {
      const top = p.getY(i) > 0, x = p.getX(i)
      const mesa = Math.min(1, Math.max(0, (Math.sin(x * 0.011 + seed) * 0.8 + Math.sin(x * 0.027 + seed * 2) * 0.5) * 1.6))              // flat-topped mesas
      const spire = Math.pow(1 - Math.abs(Math.sin(x * 0.019 + seed * 3.1)), 3.5) * 0.9
      // the ridge is lowest in the middle: the road's sightline to the planet and nebula stays open (about +-6 degrees fully, rising to full height beyond +-30)
      const dip = 0.28 + 0.72 * smoothstep(open0, open1, Math.abs(x))
      const pk = (0.25 + 0.5 * mesa + 0.6 * spire + 0.12 * hash(Math.round(x / 6) + seed * 77)) * dip
      p.setY(i, top ? hgt * Math.min(1, pk) : 0); aH[i] = top ? 1 : 0
    }
    g.setAttribute('aH', new THREE.BufferAttribute(aH, 1))
    const mesh = new THREE.Mesh(g, mountMat); mesh.position.set(0, groundY - 0.2, z); mesh.frustumCulled = false; world.add(mesh); meshes.push(mesh)
  }
  // Heights are chosen so the mountains fill the lower quarter of the sky at most; the nebula and the planet own the rest.
  addRidge(-330, 34, 1.4, 35, 170); addRidge(-240, 19, 4.6, 25, 120)
  const addSpire = (x: number, z: number, r: number, hgt: number) => {
    const prof: THREE_NS.Vector2[] = []
    for (let i = 0; i <= 10; i++) { const u = i / 10; prof.push(new THREE.Vector2(r * Math.pow(1 - u, 0.85) * (1 + 0.25 * Math.sin(u * 14 + x)), hgt * u)) }
    const g = keep(new THREE.LatheGeometry(prof, 6)), p = g.attributes.position as THREE_NS.BufferAttribute
    const aH = new Float32Array(p.count)
    for (let i = 0; i < p.count; i++) aH[i] = Math.min(1, p.getY(i) / hgt)
    g.setAttribute('aH', new THREE.BufferAttribute(aH, 1)); g.computeBoundingSphere()
    const mesh = new THREE.Mesh(g, mountMat); mesh.position.set(x, groundY - 0.2, z); mesh.frustumCulled = false; world.add(mesh); meshes.push(mesh)
  }
  // rock spires stand off to the sides (never within about 18 degrees of the centre) and stay below about 40 % of the sky's height
  addSpire(-190, -300, 13, 34); addSpire(-125, -345, 12, 40); addSpire(175, -310, 14, 32); addSpire(240, -360, 16, 38)

  // geometry helpers: merge pieces into one unit shape tagged with an `aPart` id
  const merge = (parts: { g: THREE_NS.BufferGeometry; part: number }[]) => {
    const pos: number[] = [], pt: number[] = []
    for (const { g, part } of parts) {
      const ng = g.index ? g.toNonIndexed() : g, a = ng.attributes.position.array
      for (let i = 0; i < a.length; i++) pos.push(a[i]); for (let i = 0; i < a.length / 3; i++) pt.push(part)
      if (ng !== g) ng.dispose(); g.dispose()
    }
    const out = keep(new THREE.BufferGeometry()); out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute('aPart', new THREE.Float32BufferAttribute(pt, 1)); return out
  }
  const withHue = (g: THREE_NS.BufferGeometry, n: number, hueOf: (i: number) => number) => {
    const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = hueOf(i)
    g.setAttribute('aHue', new THREE.InstancedBufferAttribute(a, 1)); return g
  }
  const inst = (g: THREE_NS.BufferGeometry, frag: string, n: number) => {
    const m = keep(new THREE.ShaderMaterial({ vertexShader: INST_VERT, fragmentShader: frag, uniforms: { ...U } }))
    const im = new THREE.InstancedMesh(g, m, n); im.frustumCulled = false; world.add(im); disposables.push(im); return im
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), sc = new V3(), ps = new V3()

  // the alien ecosystem (mushroom species, plants, crystals, far silhouettes, floating islands): cosmicFlora.ts
  const flora = buildFlora(host, SPAN)
  const extras = buildCosmicExtras(host, SPAN)
  // bioluminescent bulbs on thin stalks
  const bst = new THREE.CylinderGeometry(0.012, 0.02, 1, 4, 1); bst.translate(0, 0.5, 0)
  const bbl = new THREE.IcosahedronGeometry(0.06, 0); bbl.translate(0, 1.02, 0)
  const bulbG = withHue(merge([{ g: bst, part: 0 }, { g: bbl, part: 1 }]), BULBS, i => hash(i * 3 + 61))
  const bulbs = inst(bulbG, BULB_FRAG, BULBS)
  const bulbInfo: number[][] = []
  for (let i = 0; i < BULBS; i++) { const side = i % 2 ? 1 : -1; bulbInfo.push([side * (6.5 + Math.pow(hash(i * 5 + 11), 1.3) * 30), hash(i * 7 + 33) * SPAN, 0.25 + hash(i * 11 + 6) * 0.8, hash(i * 13 + 17) * 6.28]) }
  // floating crystals
  const crysG = withHue(keep(new THREE.OctahedronGeometry(1, 0)), CRYS, () => 0)
  const crys = inst(crysG, CRYSTAL_FRAG, CRYS)
  const crysInfo: number[][] = []
  for (let i = 0; i < CRYS; i++) { const side = i % 2 ? 1 : -1; crysInfo.push([side * (6 + hash(i * 3 + 91) * 22), hash(i * 5 + 17) * SPAN, 0.4 + hash(i * 9 + 3) * 0.9, hash(i * 7 + 6) * 6.28, 1.2 + hash(i * 11 + 2) * 4]) }

  // spores (large soft) and dust (tiny, many): one Points shader, two parameter sets
  const mkPts = (n: number, depthMin: number, depthRange: number, spread: number, size: number, bright: number, rise: number, sway: number, seedOff: number) => {
    const seed = new Float32Array(n * 4), info = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const depth = depthMin + hash(i + seedOff + 301) * depthRange
      seed.set([(hash(i + seedOff + 3) - 0.5) * (spread + depth * 1.3), hash(i + seedOff + 61), hash(i + seedOff + 97), hash(i + seedOff + 211)], i * 4)
      info.set([depth, 0.6 + hash(i + seedOff + 171) * 1.2, hash(i + seedOff + 251)], i * 3)
    }
    const g = keep(new THREE.BufferGeometry()); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4)); g.setAttribute('aInfo', new THREE.BufferAttribute(info, 3))
    const u = { uTime: U.uTime, uSpore: { value: 0 }, uMotion: { value: 1 }, uCount: { value: n }, uScale: { value: 1 }, uGround: { value: groundY }, uPulse: U.uPulse, uSize: { value: size }, uRise: { value: rise }, uSway: { value: sway }, uBright: { value: bright }, uCombo: U.uCombo, uBurst: U.uBurst }
    const m = keep(new THREE.ShaderMaterial({ vertexShader: POINT_VERT, fragmentShader: POINT_FRAG, uniforms: u, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }))
    const p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = 5; world.add(p)
    return { u }
  }
  const orbs = mkPts(ORBS, 4, 64, 8, 34, 0.9, 9, 0.9, 1000)
  const dust = mkPts(DUST, 3, 70, 10, 8, 0.7, 14, 0.4, 3000)

  const place = (mesh: THREE_NS.InstancedMesh, i: number, x: number, y: number, z: number, ry: number, sx: number, sy: number, sz: number) => {
    ps.set(x, y, z); eu.set(0, ry, 0); q.setFromEuler(eu); sc.set(sx, sy, sz); m4.compose(ps, q, sc); mesh.setMatrixAt(i, m4)
  }
  return {
    horizon: 'road',
    heat: 0,
    setRig(r) {
      groundY = r.groundY; rigY0 = r.y0
      ground.position.y = groundY; shoreMeshes.forEach(m => { m.position.y = groundY }); orbs.u.uGround.value = groundY; dust.u.uGround.value = groundY
      meshes.forEach(m => { m.position.y = groundY - 0.2 })
    },
    update(d, v) {
      const { L, reduced, pulse } = d
      const g = v.g
      fogCol.setRGB(0.20 + 0.07 * g + 0.03 * pulse, 0.12 + 0.05 * g, 0.34 + 0.08 * g)
      U.uFogG.value = 0.0050 + 0.0010 * (1 - L); U.uFogM.value = 0.0019
      const mo = reduced ? 0 : 1
      skyU.uRT.value.set(v.rtw, v.rth); skyU.uK.value = v.rtw / d.w; skyU.uW.value = d.w; skyU.uH.value = d.h; skyU.uHor.value = rigY0
      skyU.uNeb.value = d.phNeb * 6.0; skyU.uMotion.value = mo; skyU.uRich.value = host.fx.rich ? 1 : 0
      groundU.uScroll.value = d.phFloor * SCROLL_UNITS; groundU.uMotion.value = mo
      const sc0 = d.phFloor * SCROLL_UNITS, tm = d.clock
      const zOf = (r1: number) => -SPAN + 6 + ((r1 + sc0) % SPAN)
      flora.update(sc0, groundY, tm, mo, d.phNeb)
      extras.update(sc0, groundY, tm, mo)
      const fxd = host.fx.detail, fxp = host.fx.particles
      let bn = 0
      for (let i = 0; i < BULBS; i++) { if (hash(i * 43 + 5) > fxd) continue; const r = bulbInfo[i]; const sw = Math.sin(tm * 0.6 * mo + r[3]) * 0.04; place(bulbs, bn++, r[0] + sw, groundY, zOf(r[1]), r[3], 1, r[2], 1) }
      bulbs.count = bn; bulbs.instanceMatrix.needsUpdate = true
      let cn = 0
      for (let i = 0; i < CRYS; i++) {
        if (hash(i * 47 + 9) > fxd) continue
        const r = crysInfo[i], s = r[2]
        ps.set(r[0], groundY + r[4] + Math.sin(tm * 0.5 * mo + r[3]) * 0.25 * mo, zOf(r[1])); eu.set(0.2 * Math.sin(r[3]), r[3] + tm * 0.2 * mo, 0.1); q.setFromEuler(eu); sc.set(s * 0.45, s * 1.8, s * 0.45)
        m4.compose(ps, q, sc); crys.setMatrixAt(cn++, m4)
      }
      crys.count = cn; crys.instanceMatrix.needsUpdate = true
      const sp = d.phSpore * 0.05
      orbs.u.uSpore.value = sp; orbs.u.uMotion.value = mo; orbs.u.uCount.value = Math.round((70 + 70 * L) * fxp); orbs.u.uScale.value = v.rth / 720
      dust.u.uSpore.value = sp * 0.6; dust.u.uMotion.value = mo; dust.u.uCount.value = Math.round((130 + 110 * L) * fxp); dust.u.uScale.value = v.rth / 720
    },
    dispose() { flora.dispose(); extras.dispose(); disposables.forEach(x => x.dispose()) },
  }
}
