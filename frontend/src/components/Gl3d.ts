/**
 * Ember Highway, three.js version (WebGL). Loaded lazily (its own chunk) the first time Ember is shown.
 *
 * What it draws
 *   WORLD (rendered into a small render target, about 30 times a second): a volcanic landscape. A flowing-lava shader on the ground
 *   (rivers that meander, glowing cracks, crusted plates, heat that spills onto the rock), jagged volcanic rocks that pass the player,
 *   two dark mountain ridges, three distant volcanoes with lava streaks and rising smoke, floating embers, depth fog and a glowing sky.
 *   ROAD + NOTES (every frame, full resolution, the same camera maths as the 2D highway): the obsidian road with its lane lines, light bands
 *   and edge pulses, the hit-zone glow, lane tints, 3D notes with a lit top face, 3D hit rings and expanding hit rings.
 *
 * What it does NOT touch
 *   Timing and scoring. A note's depth comes from the same (note.time - t) / APPROACH as the 2D highway and the camera is built so that
 *   the hit line lands on exactly the same pixel row as in 2D (see `rig`). Key letters, judgement words, hit sparks, rare-grade bursts
 *   and the pause dim stay in the 2D layer (Highway.tsx), drawn between the two GL passes so incoming notes are never covered by a word.
 *
 * What it reads (all from the existing analysis, nothing is estimated here)
 *   L (the song's Low/Medium/High intensity, smoothed), bass energy, the beat-grid pulse (engine/cosmicEnv.ts), the integrated travel
 *   phases (floor speed follows the intensity), and the note list / judgements for the road.
 *
 * Failure handling: createGL THROWS a GlInitError (with a reason) when WebGL is missing, an import fails or a world cannot be built; Gl3dHost.ts records
 * the reason, shows it, and lets the player retry. A lost context is given time to come back (three.js re-creates its GPU objects by itself, see onRestored).
 * The frame-rate governor first makes the picture cheaper (preset steps, then a dynamic resolution scale) and hands over to the 2D highway only when
 * the game would be genuinely unplayable even at the cheapest picture (about 15 fps for several seconds).
 */
import type * as THREE_NS from 'three'
import { laneResponse } from '../engine/environment'
import { THEMES } from '../engine/themes'

export type EmberGameData = {
  w: number; h: number
  /** pixel ratio of the 2D game canvas the picture is copied into (the 3D canvas is drawn at exactly this size, so nothing is stretched) */ dpr: number
  horizon: number; hitY: number; bottomHalf: number; K: number; approach: number
  t: number; perfNow: number
  notes: { time: number; lane: number; kind: string }[]; status: Uint8Array
  pressed: boolean[]
  flashes: { lane: number; at: number; color: string }[]
  laneGlowAt: number[]; laneGlowS: number[]
  L: number; alive: number; clock: number; reduced: boolean; pulse: number; bass: number
  phFloor: number; phBands: number; phEdge: number
  phAur: number; phTree: number; phSnow: number; phNeb: number; phFlora: number; phSpore: number   // per-theme travelling phases (integrated by Highway.tsx)
  bands: { z: number; alpha: number; thick: number }[]
  edgeAlphaL: number; edgeAlphaR: number
  lanes: string[]
  combo?: number; comboTier?: number; milestonePulse?: number
}
export function themeOverdrive(combo?: number, comboTier?: number, milestonePulse?: number, reduced?: boolean) {
  if (reduced) return { combo01: 0, tier01: 0, burst: 0 }
  const c = Math.max(0, combo ?? 0)
  const combo01 = Math.min(1, c / 100)
  const tier01 = Math.min(1, Math.max(0, comboTier ?? 0) / 7)
  const burst = Math.min(1, Math.max(0, milestonePulse ?? 0))
  return { combo01, tier01, burst }
}
export type Gl3dKind = 'ember' | 'aurora' | 'cosmic'
export type Rig = { groundY: number; H: number; d0: number; y0: number }
export type WorldHost = {
  T: typeof THREE_NS; scene: THREE_NS.Scene
  U: { uGlow: THREE_NS.IUniform<number>; uPulse: THREE_NS.IUniform<number>; uFogG: THREE_NS.IUniform<number>; uFogM: THREE_NS.IUniform<number>; uTime: THREE_NS.IUniform<number>; uFogCol: THREE_NS.IUniform<THREE_NS.Color>; uCombo: THREE_NS.IUniform<number>; uBurst: THREE_NS.IUniform<number>; uBass: THREE_NS.IUniform<number> }
  fogCol: THREE_NS.Color
  /** the live feature set of the active graphics preset (scenery density, particle budget, atmosphere layers, LOD distance, shader extras) */
  fx: GfxFeatures
}
/** One themed environment that plugs into the shared engine. The engine owns the camera, the render target and the safety net; the world paints everything around the road. */
export interface World {
  /** 'eye': the world horizon is the camera's true eye level (rises above the road end); 'road': it sits on the road's far end. */
  horizon: 'eye' | 'road'
  /** Strength of the heat-shimmer copy pass (0 = none). */
  heat: number
  setRig(r: Rig): void
  /** Called ~30 times a second with the frame data. Sets uniforms and moves things. `g` is the 0..1 light level (intensity, bass, alive). */
  update(d: EmberGameData, v: { rtw: number; rth: number; g: number }): void
  dispose(): void
}
/** What a track gets from the engine. Lane l is at x = l - 1.5; the hit line is zn = 0; zOf(zn) is the world depth of a road position. */
export type TrackCtx = {
  T: typeof THREE_NS
  road: THREE_NS.Scene            // opaque pass, drawn at full resolution over the world with the road camera
  notes: THREE_NS.Scene           // transparent pass, copied on top of the 2D words
  rig: { groundY: number; H: number; d0: number; c: number; K: number; zNear: number; zFar: number; depthT: number }
  zOf(zn: number): number
  worldTex: THREE_NS.Texture      // the rendered world (for planar-style reflections)
  horV: THREE_NS.IUniform<number> // horizon row of the world, 0..1 from the bottom
  res: THREE_NS.IUniform<THREE_NS.Vector2>   // size of the main canvas in pixels
  px: number                      // stage height / 720, for point sizes
  pal: Record<string, string | number | string[]>
  rgb(str: string): THREE_NS.Vector3
}
/** A theme's own road: surface, edge structures, notes, hit-zone receptor, shock-waves and particles. All of it follows the shared lane coordinates. */
export interface Track {
  /** How far the deck is raised above the world's ground (a bridge over lava, a causeway over a frozen lake ...). */
  drop: number
  setRig(c: TrackCtx): void
  /** Road pass (before the 2D words). Update uniforms and moving pieces. */
  base(d: EmberGameData, c: TrackCtx): void
  /** Notes pass (after the 2D words). */
  notes(d: EmberGameData, c: TrackCtx): void
  dispose(): void
}
export type EmberGL = {
  /** World + road. Opaque. Call first. */
  renderBase(d: EmberGameData): HTMLCanvasElement | null
  /** Notes + hit effects on a transparent canvas. Call after renderBase (and after drawing the 2D words), copy it on top. */
  renderNotes(d: EmberGameData): HTMLCanvasElement | null
  /** true while this scene cannot draw: the context is lost, or the governor handed over (see failure()) */
  lost(): boolean
  /** why lost() is true, or null */
  failure(): { code: 'context-lost' | 'perf-fallback'; message: string } | null
  dispose(): void
}

import { GFX_PRESETS, GFX_ORDER, readGfxPref, startLevel, gfxStats, gfxFeatures, onGfxPref } from './gfxQuality'
import { GlInitError, logGl } from './Gl3dHost'
import type { GfxFeatures, GfxLevel, GfxPref } from './gfxQuality'

const FOV = 50
const WR = 2                     // road half-width in world units (a lane is 1 unit wide)
// Frame-rate governor (see `govern` below). The 2D highway is the last resort, not the first reaction to a slow patch.
const SLOW_MS = 30              // average frame gap above this (under ~33 fps) over a window: make the picture cheaper
const SEVERE_MS = 66            // under ~15 fps at the cheapest picture, for two windows in a row: genuinely unplayable, hand over to 2D (with the reason shown)
const WINDOW = 90               // frames per measurement
const STEP_COOLDOWN_MS = 2500   // minimum time between two quality steps, so a step has time to show its effect
const RECOVER_WINDOWS = 8       // this many good windows in a row (about 12 s) bring the dynamic resolution back up one step (Auto only)
const DYN_SCALE = [1, 0.85, 0.72, 0.6]   // canvas scale steps below the cheapest preset (the picture is simply upscaled when it is copied into the 2D game canvas)

export const NOISE = `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 h22(vec2 p){ float n = h21(p); return vec2(n, h21(p + n + 7.7)); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
`

// ---------------------------------------------------------------------------------------------------------------------------------------
// WORLD shaders
// ---------------------------------------------------------------------------------------------------------------------------------------
// Post copy: draws the world render target to the main canvas with a little heat shimmer near the horizon (the one cheap post effect)
const COPY_VERT = `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.9999, 1.0); }`
const COPY_FRAG = `
precision highp float; varying vec2 vUv; uniform sampler2D uTex; uniform float uTime, uAmp, uHorV, uSharp, uCombo, uBurst, uBass, uRich; uniform vec2 uTexel; uniform vec3 uEdgeCol;
void main(){
  float band = smoothstep(0.30, 0.0, abs(vUv.y - uHorV));
  vec2 o = vec2(sin(vUv.y * 140.0 + uTime * 2.6) * 0.0016, sin(vUv.x * 70.0 + uTime * 1.9) * 0.0008) * band * (uAmp + uBurst * 0.65);
  // keep the central highway corridor undistorted; radiate milestone shockwave & chromatic fringe outward on the wings
  float sideMask = smoothstep(0.26, 0.68, abs(vUv.x - 0.5) * 2.0);
  vec2 fromHit = vUv - vec2(0.5, 0.16);
  float distH = length(fromHit);
  float shockR = (1.0 - uBurst) * 1.15;
  float shock = uBurst * smoothstep(0.18, 0.0, abs(distH - shockR)) * sideMask;
  vec2 dirH = fromHit / max(distH, 0.001);
  vec2 uv = clamp(vUv + o + dirH * shock * 0.012, vec2(0.002), vec2(0.998));
  vec3 c = texture2D(uTex, uv).rgb;
  if (uRich > 0.5 && (uCombo > 0.15 || uBurst > 0.01)) {
    float split = (0.0008 * max(0.0, uCombo - 0.15) + 0.0024 * uBurst) * sideMask;
    float rCh = texture2D(uTex, clamp(uv + dirH * split, vec2(0.002), vec2(0.998))).r;
    float bCh = texture2D(uTex, clamp(uv - dirH * split, vec2(0.002), vec2(0.998))).b;
    c = vec3(mix(c.r, rCh, 0.65), c.g, mix(c.b, bCh, 0.65));
  }
  // edge-preserving sharpen: the world layer is a little smaller than the canvas, so bring its edges back; clamped to the local min/max so it can never ring or halo
  vec3 n = texture2D(uTex, uv + vec2(0.0, uTexel.y)).rgb, s = texture2D(uTex, uv - vec2(0.0, uTexel.y)).rgb;
  vec3 e = texture2D(uTex, uv + vec2(uTexel.x, 0.0)).rgb, w = texture2D(uTex, uv - vec2(uTexel.x, 0.0)).rgb;
  vec3 lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
  vec3 sharp = clamp(c + (4.0 * c - n - s - e - w) * uSharp * 0.5, lo, hi);
  // overdrive atmospheric glow on the outer periphery & horizon on bass/combo/milestone arrival
  float periph = pow(sideMask, 1.3) * (0.35 + 0.65 * vUv.y);
  float aura = periph * (0.06 * uCombo + 0.05 * uBass + 0.22 * uBurst) + shock * 0.24;
  sharp += uEdgeCol * aura;
  gl_FragColor = vec4(sharp, 1.0);
}`

export async function createGL(kind: Gl3dKind, opts: { cancelled: () => boolean } = { cancelled: () => false }): Promise<EmberGL> {
  if (typeof document === 'undefined') throw new GlInitError('no-webgl', 'no document (not running in a browser)')
  const abort = () => { if (opts.cancelled()) throw new GlInitError('init-error', 'cancelled') }
  let THREE: typeof THREE_NS
  try { THREE = await import('three') } catch (e) { throw new GlInitError('import-failed', `three.js could not be loaded: ${e instanceof Error ? e.message : e}`) }
  abort()
  THREE.ColorManagement.enabled = false                       // colours are written as plain sRGB values, exactly like the 2D canvas
  const canvas = document.createElement('canvas')
  let renderer: THREE_NS.WebGLRenderer
  try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true, premultipliedAlpha: true }) }
  catch (e) { throw new GlInitError('no-webgl', `the browser refused a WebGL context (${e instanceof Error ? e.message.split('\n')[0] : e})`) }
  // anything created below is freed again if the init fails or is cancelled half way
  const undo: (() => void)[] = [() => { renderer.dispose(); renderer.forceContextLoss() }]
  try {
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    gfxStats.maxAniso = renderer.capabilities.getMaxAnisotropy(); try { const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info'); gfxStats.gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '' } catch { /* not exposed */ }
    renderer.autoClear = false
    // Context loss: the browser may take the GPU context away (GPU reset, too many contexts, driver update). preventDefault() asks it to give the context
    // back; three.js re-creates its GPU objects by itself when it does, and onRestored makes this file redraw everything (world layer, size, rig).
    let ctxLost = false, perfGiveUp: string | null = null, disposed = false
    const onLost = (e: Event) => { e.preventDefault(); ctxLost = true; logGl(kind, 'webglcontextlost event') }
    const onRestored = () => { ctxLost = false; haveWorld = false; rigKey = ''; cw = ch = rtw = rth = 0; gapSum = 0; gapN = 0; logGl(kind, 'webglcontextrestored event') }
    canvas.addEventListener('webglcontextlost', onLost); canvas.addEventListener('webglcontextrestored', onRestored)
    undo.push(() => { canvas.removeEventListener('webglcontextlost', onLost); canvas.removeEventListener('webglcontextrestored', onRestored) })
    if (renderer.getContext().isContextLost()) throw new GlInitError('no-webgl', 'the WebGL context was lost right after it was created')

    // ================================== WORLD + TRACK (plugged in, one pair per theme) ==================================
    const world = new THREE.Scene()
    const fogCol = new THREE.Color(0.2, 0.075, 0.03)
    const camW = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.1, 700)
    const rt = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: true, samples: GFX_PRESETS[startLevel(readGfxPref())].samples, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
    undo.push(() => rt.dispose())
    const U = {   // uniforms shared by the world materials
      uGlow: { value: 0.3 }, uPulse: { value: 0 }, uFogG: { value: 0.0065 }, uFogM: { value: 0.0022 }, uTime: { value: 0 }, uFogCol: { value: fogCol },
      uCombo: { value: 0 }, uBurst: { value: 0 }, uBass: { value: 0 },
    }
    const host: WorldHost = { T: THREE, scene: world, U, fogCol, fx: gfxFeatures }
    const road = new THREE.Scene(), notesScene = new THREE.Scene()
    const camR = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.05, 200)
    const edgeTint = kind === 'ember' ? new THREE.Vector3(1.0, 0.42, 0.08) : kind === 'aurora' ? new THREE.Vector3(0.22, 0.96, 0.72) : new THREE.Vector3(0.45, 0.65, 1.0)
    const copyU = {
      uTex: { value: rt.texture }, uTime: U.uTime, uAmp: { value: 1 }, uHorV: { value: 0.7 }, uSharp: { value: 0.3 }, uTexel: { value: new THREE.Vector2(1 / 4, 1 / 4) },
      uCombo: U.uCombo, uBurst: U.uBurst, uBass: U.uBass, uRich: { value: 1 }, uEdgeCol: { value: edgeTint },
    }
    const rig = { groundY: -1.6, H: 1.6, d0: 3, c: 1, K: 6, zNear: -3, zFar: -30, depthT: 0.7 }
    const ctx: TrackCtx = {
      T: THREE, road, notes: notesScene, rig, worldTex: rt.texture, horV: copyU.uHorV, res: { value: new THREE.Vector2(2, 2) }, px: 1,
      zOf: (zn: number) => -rig.d0 * (1 + zn * rig.K),
      pal: THEMES[kind].palette as unknown as TrackCtx['pal'],
      rgb: (str: string) => { const n = str.match(/[\d.]+/g)!.map(Number); return new THREE.Vector3(n[0] / 255, n[1] / 255, n[2] / 255) },
    }
    // Each theme has its own World and Track (never a shared blueprint). A theme's modules are loaded here and nowhere else.
    let worldObj: World, track: Track
    try {
      if (kind === 'ember') {
        const [w, t] = await Promise.all([import('./worlds/EmberWorld'), import('./tracks/EmberTrack')]); abort()
        worldObj = w.buildEmberWorld(host); undo.push(() => worldObj.dispose()); track = t.buildEmberTrack(ctx); undo.push(() => track.dispose())
      } else if (kind === 'aurora') {
        const [w, t] = await Promise.all([import('./worlds/SnowWorld'), import('./tracks/IceTrack')]); abort()
        worldObj = w.buildSnowWorld(host); undo.push(() => worldObj.dispose()); track = t.buildIceTrack(ctx); undo.push(() => track.dispose())
      } else {
        const [w, t] = await Promise.all([import('./worlds/CosmosWorld'), import('./tracks/CrystalTrack')]); abort()
        worldObj = w.buildCosmosWorld(host); undo.push(() => worldObj.dispose()); track = t.buildCrystalTrack(ctx); undo.push(() => track.dispose())
      }
    } catch (e) {
      if (e instanceof GlInitError) throw e
      throw new GlInitError(/import|fetch|chunk|module/i.test(String(e)) ? 'import-failed' : 'init-error', `the ${kind} world could not be built: ${e instanceof Error ? e.message : e}`)
    }
    abort()
    const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))

    // copy pass (world render target -> main canvas, with the heat shimmer)
    const copyMat = new THREE.ShaderMaterial({ vertexShader: COPY_VERT, fragmentShader: COPY_FRAG, uniforms: copyU, depthTest: false, depthWrite: false })
    const copyScene = new THREE.Scene(); const copyMesh = new THREE.Mesh(tri, copyMat); copyMesh.frustumCulled = false; copyScene.add(copyMesh)
    const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)

    // ================================== frame machinery ==================================
    let cw = 0, ch = 0, rtw = 0, rth = 0, lastWorld = -1e9, lastClock = -1, haveWorld = false
    let rigKey = '', rigY0 = 0
    // quality: one of the Ultra / High / Medium / Low presets (gfxQuality.ts), then a dynamic resolution scale below the cheapest preset.
    // The governor steps DOWN when the average frame gap stays above SLOW_MS, and (Auto only) slowly back UP when the machine has headroom.
    let level: GfxLevel = startLevel(readGfxPref()), lastCall = 0, gapSum = 0, gapN = 0
    let P = GFX_PRESETS[level]; Object.assign(gfxFeatures, P.features)
    let dyn = 0, goodWindows = 0, severeWindows = 0, lastStep = 0
    const applyLevel = (l: GfxLevel, resetDyn = true) => {
      level = l; P = GFX_PRESETS[l]; gfxStats.level = l; Object.assign(gfxFeatures, P.features)
      if (resetDyn) dyn = 0
      gfxStats.dyn = DYN_SCALE[dyn]
      if (rt.samples !== P.samples) { rt.samples = P.samples; rt.dispose() }      // re-created with the new sample count on next use
      cw = ch = rtw = rth = 0; rigKey = ''; gapSum = 0; gapN = 0; copyU.uSharp.value = P.sharpen
    }
    gfxStats.level = level; gfxStats.pref = readGfxPref(); copyU.uSharp.value = P.sharpen; gfxStats.dyn = 1
    const offPref = onGfxPref((p: GfxPref) => { applyLevel(startLevel(p)); severeWindows = 0; goodWindows = 0 })
    const govern = (now: number) => {
      const dev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV && (globalThis as unknown as { __emberNoGov?: boolean }).__emberNoGov
      const gap = now - lastCall; lastCall = now
      if (dev || gap > 250 || gap <= 0) return                    // pauses, a hidden tab and the first frame do not count
      gapSum += gap; if (++gapN < WINDOW) return
      const avg = gapSum / gapN; gapSum = 0; gapN = 0
      gfxStats.fps = Math.round(1000 / avg)
      if (avg <= SLOW_MS) {
        severeWindows = 0
        if (dyn > 0 && ++goodWindows >= RECOVER_WINDOWS && readGfxPref() === 'auto') { dyn--; goodWindows = 0; cw = ch = rtw = rth = 0; rigKey = ''; gfxStats.dyn = DYN_SCALE[dyn]; logGl(kind, 'resolution restored', `scale ${DYN_SCALE[dyn]} (${gfxStats.fps} fps)`) }
        return
      }
      goodWindows = 0
      if (now - lastStep < STEP_COOLDOWN_MS) return
      const next = GFX_ORDER[GFX_ORDER.indexOf(level) + 1]
      if (next) { lastStep = now; logGl(kind, `slow (${gfxStats.fps} fps)`, `quality ${level} -> ${next}`); applyLevel(next, false); return }       // 1) a lighter preset
      if (dyn < DYN_SCALE.length - 1) { lastStep = now; dyn++; cw = ch = rtw = rth = 0; rigKey = ''; gfxStats.dyn = DYN_SCALE[dyn]; logGl(kind, `slow (${gfxStats.fps} fps)`, `resolution scale ${DYN_SCALE[dyn]}`); return }   // 2) fewer pixels
      // 3) the cheapest picture and still slow. 20-30 fps in 3D is playable, so only a severe, sustained drop hands over to 2D.
      if (avg > SEVERE_MS && ++severeWindows >= 2) { perfGiveUp = `${gfxStats.fps} fps even at the lowest quality (${gfxStats.gpu || 'unknown GPU'})`; logGl(kind, 'performance fallback', perfGiveUp) }
      else if (avg <= SEVERE_MS) severeWindows = 0
    }

    function setupSize(d: EmberGameData) {
      // the drawing buffer is the 2D game canvas's own size (css size x its pixel ratio): copying it in is 1:1. Only the preset's caps can make it smaller.
      const pr = Math.min(d.dpr || 1, P.dpr, Math.sqrt(P.maxPx / Math.max(1, d.w * d.h))) * DYN_SCALE[dyn]
      const fw = Math.max(2, Math.round(d.w * pr)), fh = Math.max(2, Math.round(d.h * pr))
      if (fw !== cw || fh !== ch) { renderer.setPixelRatio(1); renderer.setSize(fw, fh, false); cw = fw; ch = fh; ctx.res.value.set(fw, fh); gfxStats.canvasW = fw; gfxStats.canvasH = fh; gfxStats.pixelRatio = pr; const bs = renderer.getDrawingBufferSize(new THREE.Vector2()); gfxStats.bufferW = bs.x; gfxStats.bufferH = bs.y }
      ctx.px = d.h / 720
      const nw = Math.max(2, Math.round(fw * P.worldK)), nh = Math.max(2, Math.round(fh * P.worldK))        // the world layer is sized from the canvas, so it follows the display resolution
      if (nw !== rtw || nh !== rth) { rt.setSize(nw, nh); rtw = nw; rth = nh; haveWorld = false; copyU.uTexel.value.set(1 / nw, 1 / nh); gfxStats.worldW = nw; gfxStats.worldH = nh; gfxStats.samples = rt.samples }
      // the rig: same perspective as the 2D highway (y = vanish + c * s, half = bottomHalf * s, s = 1 / (1 + K z))
      const key = `${d.w}|${d.h}|${d.horizon}|${d.hitY}|${d.bottomHalf}|${d.K}`
      if (key !== rigKey) {
        rigKey = key
        const sFar = 1 / (1 + d.K), c = (d.hitY - d.horizon) / (1 - sFar), y0 = d.horizon - c * sFar
        const fpx = (d.h / 2) / Math.tan((FOV / 2) * Math.PI / 180)
        rigY0 = y0; rig.c = c; rig.d0 = fpx * WR / d.bottomHalf; rig.H = c * WR / d.bottomHalf; rig.K = d.K
        for (const cam of [camR, camW]) { cam.fov = FOV; cam.aspect = d.w / d.h; cam.setViewOffset(d.w, d.h, 0, d.h / 2 - (cam === camW && worldObj.horizon === 'road' ? d.horizon : y0), d.w, d.h); cam.position.set(0, 0, 0); cam.updateProjectionMatrix() }
        rig.groundY = -rig.H
        rig.zNear = -rig.d0 * (1 - 0.07 * d.K); rig.zFar = -rig.d0 * (1 + 1.4 * d.K)
        rig.depthT = rig.d0 * 40 / rig.c             // world depth of a note at the hit line (the 2D note is 40 px tall there)
        // the world's ground lies `drop` below the deck (the road is a bridge/causeway over it)
        worldObj.setRig({ groundY: rig.groundY - track.drop, H: rig.H, d0: rig.d0, y0: worldObj.horizon === 'road' ? d.horizon : y0 })
        track.setRig(ctx)
      }
    }

    function drawWorld(d: EmberGameData, now: number) {
      const { L, alive, clock, reduced, pulse, bass } = d
      const { combo01, burst } = themeOverdrive(d.combo, d.comboTier, d.milestonePulse, reduced)
      U.uCombo.value = combo01; U.uBurst.value = burst; U.uBass.value = reduced ? 0 : bass * alive
      if (haveWorld && Math.abs(clock - lastClock) < 1e-6 && now - lastWorld < 250) return     // paused: nothing moved
      if (haveWorld && burst < 0.05 && now - lastWorld < P.worldGapMs) return
      lastWorld = now; lastClock = clock; haveWorld = true
      const g = Math.min(1, 0.12 + 0.62 * L + 0.30 * bass + 0.12 * combo01 + 0.22 * burst) * alive
      U.uGlow.value = g; U.uPulse.value = reduced ? 0 : Math.min(1, pulse + burst * 0.45); U.uTime.value = reduced ? 0 : clock
      worldObj.update(d, { rtw, rth, g })
      // the world camera: a slow drift plus a soft swell on the beat grid (plus subtle overdrive FOV warp at high combos; camR stays locked for notes)
      camW.fov = FOV - (reduced ? 0 : 1.4 * pulse) + (reduced ? 0 : 1.8 * combo01 + 1.4 * burst)
      camW.position.set(reduced ? 0 : Math.sin(clock * 0.07) * (0.35 + 0.15 * combo01), reduced ? 0 : 0.05 * Math.sin(clock * 0.11), 0)
      camW.updateProjectionMatrix(); camW.updateMatrixWorld()
      renderer.setRenderTarget(rt); renderer.setViewport(0, 0, rtw, rth); renderer.setClearColor(0x000000, 1); renderer.clear()
      renderer.render(world, camW)
      renderer.setRenderTarget(null)
    }

    return {
      lost: () => ctxLost || perfGiveUp !== null,
      failure: () => (perfGiveUp !== null ? { code: 'perf-fallback' as const, message: perfGiveUp } : ctxLost ? { code: 'context-lost' as const, message: 'the WebGL context was lost' } : null),

      renderBase(d) {
        if (ctxLost || perfGiveUp !== null) return null
        const now = performance.now()
        govern(now)
        if (perfGiveUp !== null) return null
        setupSize(d)
        const { combo01, burst } = themeOverdrive(d.combo, d.comboTier, d.milestonePulse, d.reduced)
        U.uCombo.value = combo01; U.uBurst.value = burst; U.uBass.value = d.reduced ? 0 : d.bass * d.alive
        copyU.uRich.value = gfxFeatures.rich ? 1 : 0
        drawWorld(d, now)
        track.base(d, ctx)
        renderer.setRenderTarget(null); renderer.setViewport(0, 0, cw, ch)
        renderer.setClearColor(0x000000, 1); renderer.clear()
        copyU.uAmp.value = d.reduced ? 0 : (0.6 + 0.7 * d.L + 0.45 * combo01) * worldObj.heat; copyU.uHorV.value = 1 - (worldObj.horizon === 'road' ? d.horizon : rigY0) / d.h
        renderer.render(copyScene, ortho)
        renderer.clearDepth()
        camR.updateMatrixWorld()
        renderer.render(road, camR)
        return canvas
      },

      renderNotes(d) {
        if (ctxLost || perfGiveUp !== null) return null
        track.notes(d, ctx)
        renderer.setRenderTarget(null); renderer.setViewport(0, 0, cw, ch)
        renderer.setClearColor(0x000000, 0); renderer.clear()
        camR.updateMatrixWorld()
        renderer.render(notesScene, camR)
        return canvas
      },

      dispose() {
        if (disposed) return
        disposed = true
        offPref(); tri.dispose(); copyMat.dispose()
        const mem = renderer.info.memory, before = { geometries: mem.geometries, textures: mem.textures }
        // the renderer is the LAST thing undone, so everything before it (world, track, render target) must already have given its GPU resources back
        const last = undo[0]; const rest = undo.slice(1).reverse()
        for (const f of rest) { try { f() } catch { /* already gone */ } }
        if ((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) (globalThis as unknown as { __sbDispose?: unknown }).__sbDispose = { before, after: { geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }, programs: renderer.info.programs?.length ?? 0 }
        try { last() } catch { /* already gone */ }                                               // renderer + context
      },
    }
  } catch (e) {
    for (const f of undo.reverse()) { try { f() } catch { /* already gone */ } }                // a failed or cancelled init leaves nothing behind
    throw e instanceof GlInitError ? e : new GlInitError('init-error', e instanceof Error ? e.message : String(e))
  }
}
