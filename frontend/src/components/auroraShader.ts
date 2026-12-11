/**
 * The aurora curtains, drawn by one small WebGL fragment shader into a low-resolution offscreen canvas.
 * AuroraScene.ts then scales that canvas up (the smoothing gives the soft glow without any blur filter) and adds it to the sky.
 *
 * This is not a 3D engine: it is one full-screen triangle, no models, no textures, no assets, and it works offline.
 * The sky strip is small and the shader runs at a fraction of the stage size (1/2 to 1/4, adaptive), at about 15 Hz, and only when something changed
 * (it does not run while the game is paused). If WebGL is missing, fails to compile or the context is lost, create() returns
 * null / ok turns false and AuroraScene falls back to a 2D version of the same curtains.
 */

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;      // size of this canvas in pixels. y = 0 is the horizon, y = 1 the top of the stage
uniform float uT;       // aurora time (integrated by the game: it only ever changes speed with intensity, never jumps)
uniform float uGlow;    // 0.6 calm .. 1 intense
uniform float uH;       // how tall the curtains reach, about 0.9 .. 1.1
uniform float uVar;     // colour variety and fold richness, 0.4 calm .. 1 intense

float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm3(vec2 p){                       // large shapes need few octaves, which keeps this cheap on weak GPUs
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 3; i++) { s += a * vn(p); p = p * 2.03 + vec2(17.1, 3.7); a *= 0.5; }
  return s * 1.142857;                    // 0..1
}

// LAYER B, a main ribbon. Its lower edge is a long curve (tilted, arched, then warped by noise), so it sweeps across the sky
// instead of lying flat. Folds brighten where that edge turns steeply, the rays fan out and lean with the ribbon, and the
// colour varies along it: green is the body, a lime fringe sits at the bottom, turquoise and cyan show higher up, and violet
// or pink appear only in some folds.
vec3 ribbon(vec2 p, float ux, float k, float t, float b0, float slope, float arc, float hgt, float drift, float vio){
  float xs = p.x + drift * t;
  float w1 = fbm3(vec2(xs * 0.40 + k * 3.1, t * 0.045 + k * 1.7));                              // broad, slow warp
  float w2 = vn(vec2(xs * 1.45 + k * 7.3 + w1 * 2.2, t * 0.070 + k));                           // folds, warped by the broad shape
  float w3 = vn(vec2(xs * 1.45 + k * 7.3 + w1 * 2.2 + 0.10, t * 0.070 + k));                    // the same a hair to the side: w2 - w3 is the slope
  float base = b0 + slope * ux + arc * ux * ux + 0.46 * (w1 - 0.45) + uVar * 0.13 * (w2 - 0.5) + 0.020 * (vn(vec2(xs * 12.0 + k * 2.0, t * 0.14)) - 0.5);   // slightly ragged lower edge, like real rays
  float d = p.y - base, dp = max(d, 0.0);
  float reach = hgt * (0.55 + 0.80 * vn(vec2(xs * 0.65 - k * 2.0, t * 0.050 + k * 5.0))) * uH;  // how far this part rises
  float q = clamp(dp / reach, 0.0, 1.0);
  float pleat = 0.65 + 0.9 * uVar * smoothstep(0.0, 0.09, abs(w2 - w3));                       // folds seen edge-on are brighter
  float patch = smoothstep(0.27, 0.54, fbm3(vec2(xs * 0.36 + k * 13.0, t * 0.020 + k)));         // this ribbon comes and goes: dark gaps in between
  // fine rays: irregular spacing (the coordinate is warped), two sizes, slowly changing brightness
  float rx = xs + (0.30 * slope + 0.55 * ux) * dp;
  float wob = vn(vec2(rx * 2.7 + k * 3.0, t * 0.040));
  float r1 = vn(vec2(rx * 8.5 + wob * 3.5, t * 0.100 + dp * 0.12 + k * 11.0));          // rays stay coherent along their whole height
  float r2 = vn(vec2(rx * 19.0 + wob * 5.0 + 3.7, t * 0.170 + dp * 0.30 + k * 5.0));
  float r3 = vn(vec2(rx * 3.6 + wob * 2.0 + 9.0, t * 0.065 + k * 3.0));                         // broad beams, so ray widths are never all the same
  float reg = 0.45 + 0.75 * vn(vec2(rx * 1.1 + k * 4.0, t * 0.030));                            // some stretches of the ribbon are rayed, others are smooth
  float r4 = vn(vec2(rx * 52.0 + wob * 9.0 + 1.3, t * 0.28 + dp * 0.5 + k * 3.0));               // delicate hair-fine rays (about 6 px apart at full resolution)
  float fine = mix(1.0, 0.40 + 0.60 * smoothstep(0.18, 0.88, r4), 0.70 * clamp(reg, 0.0, 1.0));
  float rays = clamp(max(smoothstep(0.30, 0.72, r1) * (0.30 + 0.70 * r2), 0.85 * smoothstep(0.50, 0.92, r3)) * reg * fine, 0.0, 1.0);   // crisper ray edges, darker gaps between rays
  float below = smoothstep(-0.005, 0.007, d);                                                    // a crisp lower edge
  float body = below * (0.78 * exp(-q * 3.2) + 0.22 * exp(-q * 0.9)) * (0.07 + 0.93 * rays);   // bright near the base, a long faint tail upward
  float fringe = below * exp(-dp * 55.0) * (0.30 + 0.70 * rays);
  // colour
  vec3 c = mix(vec3(0.52, 1.00, 0.42), vec3(0.06, 0.95, 0.42), smoothstep(0.0, 0.20, q));      // lime to emerald
  c = mix(c, vec3(0.04, 0.86, 0.62), smoothstep(0.45, 0.90, q) * 0.60);                         // turquoise higher up
  float cy = smoothstep(0.55, 0.85, vn(vec2(xs * 0.60 + k * 5.0, t * 0.030 + 7.0)));
  c = mix(c, vec3(0.12, 0.80, 0.98), cy * 0.50 * smoothstep(0.25, 0.70, q));                    // patches of cyan
  float vm = smoothstep(0.50, 0.76, vn(vec2(xs * 0.80 + k * 17.0, t * 0.030 + 3.0 * k))) * uVar * vio;
  c = mix(c, vec3(0.58, 0.28, 0.98), vm * smoothstep(0.12, 0.70, q));                           // violet, only in some folds
  float pm = smoothstep(0.58, 0.82, vn(vec2(xs * 1.30 - k * 5.0 + 20.0, t * 0.040))) * uVar * vio;
  c = mix(c, vec3(0.96, 0.30, 0.64), pm * (1.0 - smoothstep(0.0, 0.40, q)));                    // a little pink low down in a few places
  vec3 fc = mix(vec3(0.55, 1.0, 0.70), vec3(1.0, 0.22, 0.62), clamp(pm * 1.25, 0.0, 1.0));                      // the bright lower edge turns pink where the pink is
  vec3 col = c * body * 1.75 * pleat + fc * fringe * 0.60 * pleat;
  return col * patch;
}

// LAYER A, distant curtains: broad, slow, soft, dim, with hardly any ray structure, high in the sky, leaning blue-teal and violet.
vec3 distant(vec2 p, float k, float t, float b0, float hgt, float drift){
  float xs = p.x + drift * t;
  float w1 = fbm3(vec2(xs * 0.28 + k * 5.3, t * 0.025 + k * 2.1));
  float base = b0 + 0.75 * (w1 - 0.45) + 0.25 * (vn(vec2(xs * 0.9 + k * 3.7, t * 0.03)) - 0.5);
  float d = p.y - base, dp = max(d, 0.0);
  float breathe = 0.85 + 0.30 * vn(vec2(k * 3.0, t * 0.035));                                   // gentle expansion and contraction
  float q = clamp(dp / (hgt * breathe * uH), 0.0, 1.0);
  float patch = smoothstep(0.28, 0.62, fbm3(vec2(xs * 0.30 + k * 9.0, t * 0.016 + k * 2.0)));
  float soft = 0.55 + 0.45 * vn(vec2(xs * 4.0 + k * 3.0, t * 0.05));
  float body = smoothstep(-0.06, 0.07, d) * exp(-q * 2.1) * soft * patch;
  float vi = smoothstep(0.35, 0.80, vn(vec2(xs * 0.5 + k * 11.0, t * 0.02)));
  vec3 c = mix(vec3(0.06, 0.70, 0.45), vec3(0.10, 0.50, 0.85), smoothstep(0.1, 0.9, q));
  c = mix(c, vec3(0.50, 0.28, 0.90), vi * (0.45 + 0.50 * uVar) * smoothstep(0.1, 0.8, q));
  return c * body * 0.40;
}

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  float asp = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * asp, uv.y);
  float ux = uv.x - 0.5;
  float t = uT;
  vec3 col = distant(p, 0.0, t * 0.80 + 5.0, 0.62, 0.50, 0.006) + distant(p, 1.0, t * 0.65 + 41.0, 0.78, 0.42, -0.004);
  col += ribbon(p, ux, 0.0, t * 1.00,        0.40,  0.50, -0.75, 0.62,  0.012, 1.0);   // the large primary formation, tilted and arched
  col += ribbon(p, ux, 1.0, t * 1.07 + 31.0, 0.36, -0.30,  0.55, 0.46, -0.008, 0.8) * 0.75;   // a lower, shorter ribbon that drifts the other way
  // high thin cloud: wisps stretched sideways, very faint, lit a little by whatever aurora is below them
  float cl = fbm3(vec2(p.x * 0.85 + t * 0.010 + 0.8 * vn(vec2(uv.y * 3.0, 1.0)), uv.y * 4.6 + 3.0 + 0.6 * vn(vec2(p.x * 0.6, t * 0.012))));
  float wisp = smoothstep(0.50, 0.82, cl) * smoothstep(0.38, 0.80, uv.y);
  col += (vec3(0.03, 0.055, 0.10) + col * 0.8) * wisp * 0.35;
  col *= uGlow * 1.65;
  col = 1.0 - exp(-col * 1.25);                                      // soft clip: bright areas glow, they do not burn out
  col *= 1.0 - 0.45 * smoothstep(0.86, 1.0, uv.y);                  // let it dissolve at the top edge
  col += (h21(gl_FragCoord.xy) - 0.5) / 255.0;                      // dither: no banding in the dark gradients
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}`

/** Lifetime counters (read by tests): every context that is created must be disposed. */
export const shaderCounts = { created: 0, disposed: 0 }

export class AuroraShader {
  readonly canvas: HTMLCanvasElement
  ok = true
  renders = 0
  private gl: WebGLRenderingContext
  private uRes: WebGLUniformLocation | null
  private uT: WebGLUniformLocation | null
  private uGlow: WebGLUniformLocation | null
  private uH: WebGLUniformLocation | null
  private uVar: WebGLUniformLocation | null
  private prog: WebGLProgram
  private buf: WebGLBuffer | null
  private onLost = (e: Event) => { e.preventDefault(); this.ok = false }

  private constructor(canvas: HTMLCanvasElement, gl: WebGLRenderingContext, prog: WebGLProgram, buf: WebGLBuffer | null) {
    this.canvas = canvas; this.gl = gl; this.prog = prog; this.buf = buf
    this.uRes = gl.getUniformLocation(prog, 'uRes'); this.uT = gl.getUniformLocation(prog, 'uT')
    this.uGlow = gl.getUniformLocation(prog, 'uGlow'); this.uH = gl.getUniformLocation(prog, 'uH'); this.uVar = gl.getUniformLocation(prog, 'uVar')
    canvas.addEventListener('webglcontextlost', this.onLost)
  }

  /** Returns null when WebGL is unavailable or the shader does not compile (the caller then uses the 2D fallback). */
  static create(): AuroraShader | null {
    try {
      const canvas = document.createElement('canvas')
      canvas.width = 2; canvas.height = 2
      const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'low-power' }) as WebGLRenderingContext | null
      if (!gl) return null
      const sh = (type: number, src: string) => {
        const s = gl.createShader(type)!
        gl.shaderSource(s, src); gl.compileShader(s)
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('Aurora shader:', gl.getShaderInfoLog(s)); return null }
        return s
      }
      const vs = sh(gl.VERTEX_SHADER, VERT), fs = sh(gl.FRAGMENT_SHADER, FRAG)
      if (!vs || !fs) return null
      const prog = gl.createProgram()!
      gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('Aurora shader link:', gl.getProgramInfoLog(prog)); return null }
      gl.deleteShader(vs); gl.deleteShader(fs)
      const buf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)   // one triangle covers the screen
      gl.useProgram(prog)
      const loc = gl.getAttribLocation(prog, 'p')
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
      shaderCounts.created++
      return new AuroraShader(canvas, gl, prog, buf)
    } catch { return null }
  }

  resize(w: number, h: number) {
    w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h))
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h }
  }

  render(t: number, glow: number, height: number, vari = 1) {
    if (!this.ok) return
    const gl = this.gl
    if (gl.isContextLost()) { this.ok = false; return }
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.uniform2f(this.uRes, this.canvas.width, this.canvas.height)
    gl.uniform1f(this.uT, t); gl.uniform1f(this.uGlow, glow); gl.uniform1f(this.uH, height); gl.uniform1f(this.uVar, vari)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    this.renders++
  }

  /** Frees the GPU context now (browsers allow only a limited number of them), so switching themes never leaks one. */
  dispose() {
    if (!this.ok && this.canvas.width === 0) return    // already disposed
    shaderCounts.disposed++
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    try {
      this.gl.deleteBuffer(this.buf); this.gl.deleteProgram(this.prog)
      this.gl.getExtension('WEBGL_lose_context')?.loseContext()
    } catch { /* already gone */ }
    this.ok = false
    this.canvas.width = 0; this.canvas.height = 0
  }
}
