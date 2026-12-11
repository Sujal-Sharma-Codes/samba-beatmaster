/**
 * The Cosmic Bioluminescence sky, drawn by small WebGL fragment shaders (one context, two programs) into an offscreen canvas that
 * CosmicScene.ts copies into 2D canvases. It is its own picture, not a recoloured aurora:
 *   NEBULA   (program 1, sky strip, re-rendered about 6 times a second at the adaptive sky quality): a domain-warped noise field of broad
 *            clouds, bright filaments, dust lanes and a second, deeper layer, concentrated along a diagonal arm. Its colour follows the
 *            music level: deep indigo / violet / blue when calm, cyan, turquoise and magenta filaments in the middle, richer layered
 *            structure and a brighter core when intense. Plus a small crescent moon and wisps of mist along the horizon.
 *   PLANET   (program 2, its own small square, rendered at the screen's REAL pixel density whatever the sky quality is, and only about once a
 *            second because it turns very slowly): a gas giant with irregular banded clouds, swirling storms, a lit side and a night side,
 *            scattering in the atmosphere, and a detailed ring system with distinct bands, dark divisions and gaps, the planet's shadow on
 *            the ring and the ring's shadow on the planet.
 * Same rules as the aurora shader: one full-screen triangle, no 3D engine, no textures, no assets, works offline; if WebGL is missing or
 * fails, create() returns null and CosmicScene draws a 2D version.
 */

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;      // size of this canvas in pixels (the sky strip: y = 0 is the horizon, y = 1 the top)
uniform float uT;       // nebula time, integrated by the game (changes speed with intensity, never jumps)
uniform float uGlow;    // 0.55 calm .. 1 intense: nebula and atmosphere brightness
uniform float uVar;     // 0.4 calm .. 1 intense (= 0.4 + 0.6 * music level): how much of the palette and structure is shown

float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * vn(p); p = vec2(1.6 * p.x + 1.2 * p.y, -1.2 * p.x + 1.6 * p.y) + 3.1; a *= 0.5; }
  return s;
}
float fbm3(vec2 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 3; i++) { s += a * vn(p); p = vec2(1.7 * p.x + 1.1 * p.y, -1.1 * p.x + 1.7 * p.y) + 5.3; a *= 0.5; }
  return s;
}
float mx(vec3 c){ return max(c.r, max(c.g, c.b)); }
vec4 over(vec4 top, vec4 bottom){ return top + bottom * (1.0 - top.a); }   // premultiplied

void main(){
  float asp = uRes.x / uRes.y;
  vec2 q = gl_FragCoord.xy / uRes.y;           // x: 0..asp, y: 0 (horizon) .. 1 (top)
  float t = uT;
  float L = clamp((uVar - 0.4) / 0.6, 0.0, 1.0);       // the music level, 0 calm .. 1 intense
  float mid = smoothstep(0.12, 0.55, L);                // cyan, turquoise and magenta filaments come in
  float hi = smoothstep(0.50, 1.0, L);                  // deeper layers, a brighter core

  // ---- nebula ----------------------------------------------------------------------------------------------------------
  vec2 p = q * 1.25 + vec2(3.7, 1.9);
  vec2 w1 = vec2(fbm3(p * 1.1 + vec2(0.0, t * 0.020)), fbm3(p * 1.1 + vec2(5.2, 1.3 - t * 0.016)));
  vec2 pw = p + 1.7 * (w1 - 0.5);
  float n1 = fbm(pw * 1.2 + vec2(t * 0.013, 0.0));
  float n2 = fbm(pw * 2.4 + 7.0 - vec2(0.0, t * 0.010));
  float arm = exp(-pow((q.y * 0.95 + (asp * 0.5 - q.x) * 0.15 - 0.50) / 0.55, 2.0));      // a diagonal bright arm across the sky
  // more definition with the music: the cloud edges sharpen
  float body = smoothstep(mix(0.30, 0.26, mid), mix(0.74, 0.60, 0.7 * mid + 0.3 * hi), n1) * (0.40 + 0.60 * arm);
  float fil = pow(1.0 - abs(2.0 * n2 - 1.0), 7.0) * smoothstep(0.40, 0.72, n1) * (0.20 + 0.80 * arm);
  float dust = smoothstep(0.50 - 0.05 * hi, 0.74, fbm3(pw * 3.2 + 3.0));
  float hue = fbm3(q * 0.9 + vec2(2.0, 4.0) + t * 0.004);
  vec3 cI = vec3(0.12, 0.07, 0.52), cV = vec3(0.32, 0.13, 0.80), cB = vec3(0.10, 0.25, 0.80);
  vec3 cM = vec3(0.74, 0.15, 0.55), cC = vec3(0.08, 0.50, 0.84), cT = vec3(0.06, 0.78, 0.72);
  // calm: indigo, violet and blue only. Medium: turquoise pockets and magenta in the warm patches. Intense: more of both.
  vec3 neb = mix(cI, cV, smoothstep(0.30, 0.62, hue));
  neb = mix(neb, cB, (1.0 - smoothstep(0.24, 0.46, hue)) * 0.80);
  neb = mix(neb, cM, smoothstep(0.55, 0.76, hue) * mid * (0.55 + 0.35 * hi));
  neb = mix(neb, cT, (1.0 - smoothstep(0.16, 0.32, hue)) * 0.55 * mid);
  vec3 filC = mix(vec3(0.36, 0.28, 0.95), mix(cC, cT, n2), mid);
  vec3 col = neb * body * 0.56 + filC * fil * (0.20 + 0.30 * mid + 0.12 * hi);
  col *= 1.0 - (0.72 + 0.10 * hi) * dust * min(1.0, body * 1.6);
  col += vec3(0.20, 0.10, 0.45) * 0.10 * arm * (0.5 + 0.5 * n1);                         // a faint violet haze under the arm
  // a second, deeper layer of cloud (only when the music is intense): more visible layering
  float n3 = fbm(pw * 0.75 + vec2(11.0, 2.0) + vec2(t * 0.007, 0.0));
  float layer2 = smoothstep(0.42, 0.78, n3) * (0.30 + 0.70 * arm) * hi;
  col += mix(cV, cC, 0.35 + 0.5 * n2) * layer2 * 0.30;
  // a brighter core in the middle of the arm
  vec2 cd = (q - vec2(asp * 0.56, 0.47)) * vec2(0.8, 1.5);
  float core = exp(-dot(cd, cd) * 1.6);
  col += (neb * 0.6 + 0.08) * core * (0.4 + 0.6 * body) * (0.06 * mid + 0.30 * hi);
  // thin mist along the horizon: long streaks, drifting
  float mist = smoothstep(0.45, 0.85, fbm3(vec2(q.x * 0.9 + t * 0.012, q.y * 7.0 + 2.0))) * (1.0 - smoothstep(0.0, 0.55, q.y));
  col += mix(vec3(0.10, 0.45, 0.62), vec3(0.34, 0.16, 0.66), vn(q * 2.2 + 8.0)) * mist * (0.18 + 0.12 * mid);
  // the planet's light spills into the cloud around it (the planet itself is drawn on its own layer)
  vec2 pc = vec2(asp * 0.17, 0.52);
  float pg = exp(-length((q - pc) / 0.36) * 1.5);
  col += mix(vec3(0.30, 0.22, 0.85), vec3(0.15, 0.55, 0.95), 0.4) * pg * (0.06 + 0.06 * mid);
  col *= uGlow;
  vec4 res = vec4(col, clamp(mx(col), 0.0, 1.0));

  // ---- a small crescent moon ---------------------------------------------------------------------------------------------
  vec2 mc = vec2(asp * 0.83, 0.70); float mr = 0.075;
  vec2 md = (q - mc) / mr; float m2 = dot(md, md);
  float mhalo = exp(-(sqrt(m2) - 1.0) * 5.0) * step(1.0, sqrt(m2)) * 0.10;
  res.rgb += vec3(0.30, 0.55, 0.95) * mhalo; res.a = max(res.a, mhalo);
  if (m2 < 1.0) {
    vec3 mn = vec3(md, sqrt(1.0 - m2));
    float ml = smoothstep(0.05, 0.70, dot(mn, normalize(vec3(-0.75, 0.30, 0.55))));
    vec3 mcol = vec3(0.66, 0.70, 1.0) * (0.04 + 0.95 * ml) * (0.85 + 0.15 * vn(md * 6.0));
    float mcv = 1.0 - smoothstep(0.94, 1.0, sqrt(m2));
    res = over(vec4(mcol * mcv, mcv), res);
  }

  // tone-map the nebula's soft highs, then dither (premultiplied: colour never exceeds alpha)
  res.rgb = 1.0 - exp(-res.rgb * 1.25); res.rgb /= 0.713;
  res.rgb += (h21(gl_FragCoord.xy) - 0.5) / 255.0 * res.a;
  res.rgb = min(res.rgb, vec3(res.a));
  gl_FragColor = res;
}
`

/** Half the width of the planet's square, in planet radii: the ring (out to 2.0 R) and the atmosphere fit inside. */
export const PLANET_EXT = 2.15

const PFRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform float uSize;    // side of the square canvas in pixels
uniform float uT;       // spin time (the same slow clock as the nebula)
uniform float uGlow;    // 0.55 calm .. 1 intense: atmosphere brightness
const float EXT = ${PLANET_EXT.toFixed(2)};
const float TILT = -0.30;           // the ring and the equator are tilted this much on screen
const float SINE = 0.27;            // sine of the angle between the line of sight and the ring plane (the ring's flattening)

float h31(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float vn3(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(mix(h31(i), h31(i + vec3(1.0, 0.0, 0.0)), f.x), mix(h31(i + vec3(0.0, 1.0, 0.0)), h31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(h31(i + vec3(0.0, 0.0, 1.0)), h31(i + vec3(1.0, 0.0, 1.0)), f.x), mix(h31(i + vec3(0.0, 1.0, 1.0)), h31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}
float fbm6(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++) { s += a * vn3(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; } return s; }
float fbm4(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vn3(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; } return s; }
float mx(vec3 c){ return max(c.r, max(c.g, c.b)); }
vec4 over(vec4 top, vec4 bottom){ return top + bottom * (1.0 - top.a); }   // premultiplied
float notch(float r, float c, float w){ return 1.0 - smoothstep(0.0, w, abs(r - c)); }
vec3 rotAxis(vec3 v, vec3 a, float ang){ float c = cos(ang), s = sin(ang); return v * c + cross(a, v) * s + a * dot(a, v) * (1.0 - c); }

// ---- the ring system: density as a function of the radius (in planet radii) -------------------------------------------------
float ringD(float r){
  float edge = smoothstep(1.30, 1.355, r) * (1.0 - smoothstep(2.0, 2.04, r));
  float a = vn3(vec3(r * 14.0, 1.7, 0.3)), b = vn3(vec3(r * 52.0, 4.1, 2.2)), c = vn3(vec3(r * 190.0, 7.7, 5.5));
  float d = 0.28 + 0.60 * a + 0.38 * (b - 0.5) + 0.20 * (c - 0.5);
  d *= 0.70 + 0.55 * smoothstep(1.42, 1.56, r) * (1.0 - smoothstep(1.67, 1.72, r));              // a brighter, denser inner band
  float gap = smoothstep(1.715, 1.735, r) * (1.0 - smoothstep(1.79, 1.81, r));                  // the main division
  d *= 1.0 - 0.94 * gap;
  d += 0.20 * gap * notch(r, 1.765, 0.010);                                                       // with a thin ringlet inside it
  d *= (1.0 - 0.72 * notch(r, 1.525, 0.009)) * (1.0 - 0.62 * notch(r, 1.625, 0.007)) * (1.0 - 0.68 * notch(r, 1.905, 0.008));  // narrow dark divisions
  d += 0.10 * smoothstep(1.205, 1.30, r) * (1.0 - smoothstep(1.30, 1.34, r));                      // a faint inner ring
  d += 0.30 * notch(r, 1.985, 0.012);                                                             // a thin bright outer ringlet
  return clamp(d, 0.0, 1.0) * edge;
}
vec3 ringCol(float r){
  vec3 inner = vec3(0.88, 0.62, 0.92), outer = vec3(0.42, 0.80, 1.0);
  vec3 c = mix(inner, outer, smoothstep(1.50, 1.98, r));
  return c * (0.80 + 0.35 * vn3(vec3(r * 31.0, 3.3, 8.8)));
}

void main(){
  vec2 d = (gl_FragCoord.xy - 0.5 * uSize) / (uSize / (2.0 * EXT));      // planet radii, y up
  float rpx = uSize / (2.0 * EXT);
  float aa = 1.5 / rpx;
  float rl = length(d);
  vec3 Lv = normalize(vec3(0.92, 0.36, 0.22));                           // the light comes from the right and a little above
  float ct = cos(TILT), st = sin(TILT);
  float cE = sqrt(1.0 - SINE * SINE);
  vec3 Lt = vec3(ct * Lv.x - st * Lv.y, st * Lv.x + ct * Lv.y, Lv.z);   // the light in the ring's own frame (x along the ring, y across, z to the viewer)
  vec3 Nr = vec3(0.0, cE, SINE);                                         // ring plane normal in that frame

  vec4 res = vec4(0.0);

  // ---- atmosphere glow outside the disc ---------------------------------------------------------------------------------------
  float lit0 = clamp(dot(normalize(vec3(d, 0.35)), Lv) * 0.7 + 0.5, 0.0, 1.0);
  float ro = max(rl, 1.0);
  float halo = exp(-(ro - 1.0) * 10.0) * 0.9 + exp(-(ro - 1.0) * 2.6) * 0.10;
  vec3 haloCol = mix(vec3(0.30, 0.20, 0.85), vec3(0.20, 0.80, 1.0), lit0) * halo * (0.20 + 0.30 * uGlow) * (0.25 + 0.75 * lit0);
  res.rgb += haloCol; res.a = clamp(mx(haloCol), 0.0, 1.0);

  // ---- the ring, in its own frame ---------------------------------------------------------------------------------------------
  vec2 rv = vec2(ct * d.x - st * d.y, st * d.x + ct * d.y);              // screen point rotated into the ring frame
  float tz = -rv.y * cE / SINE;                                          // depth of the ring plane at this screen point (> 0: in front of the planet)
  vec3 Rp = vec3(rv.x, rv.y, tz);
  float rr = length(Rp);
  float dens = ringD(rr);
  vec4 ringPx = vec4(0.0);
  if (dens > 0.004) {
    float along = dot(Rp, Lt);
    float perp = length(Rp - along * Lt);
    float shadow = step(along, 0.0) * (1.0 - smoothstep(0.93, 1.07, perp));         // the planet's shadow falls on the ring's night side
    float side = 0.42 + 0.58 * smoothstep(-1.6, 1.4, along);                        // the ring is brighter on the side that faces the light
    vec3 rc = ringCol(rr) * (0.14 + 0.95 * side * (1.0 - 0.90 * shadow)) * (0.55 + 0.55 * dens);
    float ra = clamp(dens * 0.92, 0.0, 1.0);
    ringPx = vec4(rc * ra, ra);
  }
  if (tz < 0.0) res = over(ringPx, res);                                  // the far half goes behind the planet

  // ---- the planet --------------------------------------------------------------------------------------------------------------
  if (rl < 1.0 + aa) {
    float rc2 = min(rl, 1.0);
    float z = sqrt(max(0.0, 1.0 - rc2 * rc2));
    vec3 n = vec3(d / max(rl, 1.0) * rc2, z);
    vec3 P = vec3(ct * n.x - st * n.y, st * n.x + ct * n.y, n.z);          // the surface point in the ring frame
    vec3 ax = Nr, e1 = vec3(1.0, 0.0, 0.0), e2 = cross(ax, e1);             // the planet's axis is the ring's normal
    vec3 q = vec3(dot(P, e1), dot(P, ax), dot(P, e2));                       // planet frame: y is the rotation axis
    // differential rotation: each latitude spins at its own rate, which shears the cloud into long streaks
    float spin = uT * 0.022 * (1.0 + 0.50 * cos(q.y * 3.0));
    float cs = cos(spin), sn = sin(spin);
    q = vec3(cs * q.x + sn * q.z, q.y, -sn * q.x + cs * q.z);

    // two storms: the air is rotated about the storm's axis, so the bands wind into a spiral around it
    vec3 s1 = normalize(vec3(0.62, -0.30, 0.72)), s2 = normalize(vec3(-0.50, 0.42, 0.76));
    float a1 = acos(clamp(dot(q, s1), -1.0, 1.0)), a2 = acos(clamp(dot(q, s2), -1.0, 1.0));
    vec3 qs = rotAxis(q, s1, 4.2 * exp(-pow(a1 / 0.34, 2.0)));
    qs = rotAxis(qs, s2, -3.2 * exp(-pow(a2 / 0.20, 2.0)));

    float sl = qs.y;
    float warp = fbm4(vec3(qs.x * 1.8, sl * 2.4, qs.z * 1.8) + 3.7);
    float bandC = sl * 5.4 + (warp - 0.5) * 1.15;
    float v1 = 0.5 + 0.5 * sin(bandC * 5.6), v2 = 0.5 + 0.5 * sin(bandC * 13.5 + 1.7);
    vec3 cA = vec3(0.07, 0.04, 0.30), cB = vec3(0.22, 0.11, 0.60), cC = vec3(0.66, 0.34, 0.92), cD = vec3(0.08, 0.52, 0.80), cE2 = vec3(0.90, 0.30, 0.72);
    vec3 base = mix(cA, cB, smoothstep(0.30, 0.70, v1));
    base = mix(base, cC, smoothstep(0.55, 0.95, v1 * 0.65 + v2 * 0.35) * 0.62);
    base = mix(base, cD, smoothstep(0.62, 0.92, 1.0 - v1) * smoothstep(0.35, 0.65, warp) * 0.55);

    // turbulence: stretched along the bands, with a domain warp, so it reads as streaks, curls and wisps
    vec3 cp = vec3(qs.x * 3.4, sl * 22.0, qs.z * 3.4);
    float w = fbm4(cp * 0.45 + 3.0);
    float cloud = fbm6(cp + 2.6 * vec3(w, 0.5 * w, 0.8 * w));
    float cloud2 = fbm4(cp + 2.6 * vec3(w, 0.5 * w, 0.8 * w) + vec3(0.10, 0.06, 0.0));
    float shade = smoothstep(0.28, 0.72, cloud);
    float rid = 1.0 - abs(2.0 * vn3(cp * 3.1 + 11.0) - 1.0);
    float fine = vn3(cp * 9.0 + 5.0);
    vec3 surf = base * (0.62 + 0.62 * shade);
    surf += vec3(0.80, 0.62, 1.00) * pow(shade, 3.0) * 0.22;                                       // pale tops of the highest cloud
    surf += vec3(0.10, 0.72, 0.98) * pow(rid, 6.0) * smoothstep(0.40, 0.70, cloud) * 0.22;           // thin cyan filaments
    surf *= 0.84 + 0.30 * fine;                                                                     // fine grain
    surf *= 1.0 + clamp((cloud - cloud2) * 5.0, -0.35, 0.35);                                       // cloud tops catch the light, their lee side is darker
    // the storms' own colour: a pink-violet eye, a bright rim around it
    float e1v = exp(-pow(a1 / 0.17, 2.0)), r1v = exp(-pow((a1 - 0.25) / 0.045, 2.0));
    float e2v = exp(-pow(a2 / 0.095, 2.0)), r2v = exp(-pow((a2 - 0.13) / 0.030, 2.0));
    surf = mix(surf, cE2 * (0.55 + 0.45 * shade), e1v * 0.55);
    surf += vec3(0.95, 0.60, 0.95) * r1v * 0.20;
    surf = mix(surf, cD * (0.70 + 0.5 * shade), e2v * 0.50);
    surf += vec3(0.55, 0.95, 1.00) * r2v * 0.16;

    float dif = dot(n, Lv);
    float lit = smoothstep(-0.06, 0.78, dif);
    float limb = pow(z, 0.42);
    vec3 pcol = surf * (0.020 + 1.55 * pow(lit, 1.25)) * (0.58 + 0.42 * limb);
    pcol += vec3(0.035, 0.02, 0.10) * (1.0 - lit);                                                  // the night side is not black
    pcol += surf * vec3(0.25, 0.30, 0.70) * 0.10 * (1.0 - lit);                                     // faint colour on the night side (light from the nebula)
    // light scattering in the atmosphere: a warm violet-magenta glow at the terminator, a cyan rim on the lit limb, a faint rim on the night limb
    float term = exp(-pow(dif / 0.20, 2.0));
    pcol += vec3(0.90, 0.32, 0.62) * term * pow(1.0 - z, 0.8) * 0.20;
    float fres = pow(1.0 - z, 3.0);
    pcol += vec3(0.25, 0.82, 1.0) * fres * (0.06 + 1.15 * pow(lit, 1.3)) * (0.70 + 0.30 * uGlow);
    pcol += vec3(0.50, 0.35, 1.0) * pow(1.0 - z, 1.6) * 0.12 * (0.4 + 0.6 * lit);
    pcol += vec3(0.10, 0.20, 0.55) * fres * (1.0 - lit) * 0.40;
    pcol += vec3(0.60, 0.95, 1.0) * smoothstep(0.94, 1.0, rc2) * lit * 0.35;                       // a thin bright limb
    // the ring's shadow on the planet: follow the light from this point to the ring plane
    float s = -dot(Nr, P) / dot(Nr, Lt);
    if (s > 0.0) { vec3 H = P + s * Lt; float rh = length(H); pcol *= 1.0 - 0.80 * ringD(rh); }
    float cover = 1.0 - smoothstep(1.0 - aa, 1.0, rl);
    res = over(vec4(min(pcol, vec3(1.0)) * cover, cover), res);
  }
  if (tz >= 0.0) res = over(ringPx, res);                                  // the near half passes in front of the planet

  res.rgb = min(res.rgb * 1.02, vec3(res.a));
  gl_FragColor = res;
}
`

export const cosmicShaderCounts = { created: 0, disposed: 0 }
type GL = WebGLRenderingContext

export class CosmicShader {
  readonly canvas: HTMLCanvasElement
  ok = true
  renders = 0
  planetRenders = 0
  private gl: GL
  private neb: { prog: WebGLProgram; uRes: WebGLUniformLocation | null; uT: WebGLUniformLocation | null; uGlow: WebGLUniformLocation | null; uVar: WebGLUniformLocation | null }
  private pla: { prog: WebGLProgram; uSize: WebGLUniformLocation | null; uT: WebGLUniformLocation | null; uGlow: WebGLUniformLocation | null }
  private cur: WebGLProgram | null = null
  private buf: WebGLBuffer | null
  private nw = 2; private nh = 2                     // the nebula's size; the canvas is borrowed for the planet's square now and then
  private onLost = (e: Event) => { e.preventDefault(); this.ok = false }

  private constructor(canvas: HTMLCanvasElement, gl: GL, neb: CosmicShader['neb'], pla: CosmicShader['pla'], buf: WebGLBuffer | null) {
    this.canvas = canvas; this.gl = gl; this.neb = neb; this.pla = pla; this.buf = buf
    canvas.addEventListener('webglcontextlost', this.onLost)
  }

  /** Returns null when WebGL is unavailable or a shader does not compile (the caller then uses the 2D fallback). */
  static create(): CosmicShader | null {
    try {
      const canvas = document.createElement('canvas')
      canvas.width = 2; canvas.height = 2
      const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'low-power' }) as GL | null
      if (!gl) return null
      const sh = (type: number, src: string) => {
        const s = gl.createShader(type)!
        gl.shaderSource(s, src); gl.compileShader(s)
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('Cosmic shader:', gl.getShaderInfoLog(s)); return null }
        return s
      }
      const vs = sh(gl.VERTEX_SHADER, VERT)
      const link = (frag: string) => {
        const fs = sh(gl.FRAGMENT_SHADER, frag)
        if (!vs || !fs) return null
        const prog = gl.createProgram()!
        gl.attachShader(prog, vs); gl.attachShader(prog, fs)
        gl.bindAttribLocation(prog, 0, 'p')                                    // both programs read the same triangle from attribute 0
        gl.linkProgram(prog)
        gl.deleteShader(fs)
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('Cosmic shader link:', gl.getProgramInfoLog(prog)); return null }
        return prog
      }
      const pn = link(FRAG), pp = link(PFRAG)
      if (vs) gl.deleteShader(vs)
      if (!pn || !pp) return null
      const buf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)   // one triangle covers the screen
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
      const u = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n)
      cosmicShaderCounts.created++
      return new CosmicShader(canvas, gl,
        { prog: pn, uRes: u(pn, 'uRes'), uT: u(pn, 'uT'), uGlow: u(pn, 'uGlow'), uVar: u(pn, 'uVar') },
        { prog: pp, uSize: u(pp, 'uSize'), uT: u(pp, 'uT'), uGlow: u(pp, 'uGlow') }, buf)
    } catch { return null }
  }

  /** Size of the nebula's canvas (the sky strip). */
  resize(w: number, h: number) {
    this.nw = Math.max(2, Math.round(w)); this.nh = Math.max(2, Math.round(h))
    if (this.canvas.width !== this.nw || this.canvas.height !== this.nh) { this.canvas.width = this.nw; this.canvas.height = this.nh }
  }

  render(t: number, glow: number, vari: number) {
    if (!this.ok) return
    const gl = this.gl
    if (gl.isContextLost()) { this.ok = false; return }
    if (this.canvas.width !== this.nw || this.canvas.height !== this.nh) { this.canvas.width = this.nw; this.canvas.height = this.nh }   // give the canvas back after a planet render
    if (this.cur !== this.neb.prog) { gl.useProgram(this.neb.prog); this.cur = this.neb.prog }
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.uniform2f(this.neb.uRes, this.canvas.width, this.canvas.height)
    gl.uniform1f(this.neb.uT, t); gl.uniform1f(this.neb.uGlow, glow); gl.uniform1f(this.neb.uVar, vari)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    this.renders++
  }

  /** Renders the planet into a size x size square at the given pixel size (independent of the sky's quality). The caller copies the canvas at once. */
  renderPlanet(size: number, t: number, glow: number) {
    if (!this.ok) return
    const gl = this.gl
    if (gl.isContextLost()) { this.ok = false; return }
    size = Math.max(16, Math.round(size))
    if (this.canvas.width !== size || this.canvas.height !== size) { this.canvas.width = size; this.canvas.height = size }
    if (this.cur !== this.pla.prog) { gl.useProgram(this.pla.prog); this.cur = this.pla.prog }
    gl.viewport(0, 0, size, size)
    gl.uniform1f(this.pla.uSize, size); gl.uniform1f(this.pla.uT, t); gl.uniform1f(this.pla.uGlow, glow)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    this.planetRenders++
  }

  /** Frees the GPU context now (browsers allow only a limited number of them), so switching themes never leaks one. */
  dispose() {
    if (!this.ok && this.canvas.width === 0) return    // already disposed
    cosmicShaderCounts.disposed++
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    try {
      this.gl.deleteBuffer(this.buf); this.gl.deleteProgram(this.neb.prog); this.gl.deleteProgram(this.pla.prog)
      this.gl.getExtension('WEBGL_lose_context')?.loseContext()
    } catch { /* already gone */ }
    this.ok = false
    this.canvas.width = 0; this.canvas.height = 0
  }
}
