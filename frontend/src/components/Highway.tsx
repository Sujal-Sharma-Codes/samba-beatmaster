import { useEffect, useRef } from 'react'
import type { Grade, Note } from '../types'
import { LANES, GRADE_RANK } from '../engine/game'
import {
  hash as rnd, clamp01, frac, smoothToward, LEVEL_TAU, parallax, roadBands, laneEdgeAlpha, laneResponse, bandSpeed, edgePulseSpeed, floorSpeed,
} from '../engine/environment'
import type { RoadBand } from '../engine/environment'
import { THEMES, DEFAULT_THEME } from '../engine/themes'
import type { ThemeId } from '../engine/themes'
import { auroraSpeed, treeSpeed, snowSpeed } from '../engine/auroraEnv'
import { buildAuroraLayers, disposeAuroraLayers, drawAuroraBackdrop, releaseAuroraShader, auroraStats, timing as auroraTiming } from './AuroraScene'
import type { AuroraLayers, AuroraFrame } from './AuroraScene'
import { floraSpeed, nebulaSpeed, sporeSpeed, beatLevel, beatDensity01, pulseTarget, pulseStep, DENSITY_TAU } from '../engine/cosmicEnv'
import { buildCosmicLayers, disposeCosmicLayers, drawCosmicBackdrop, releaseCosmicShader, cosmicStats } from './CosmicScene'
import type { CosmicLayers, CosmicFrame } from './CosmicScene'
import { buildEmberLayers, disposeEmberLayers, drawEmberBackdrop, emberStats } from './EmberScene'
import { getGL, glStats, hasGL3d, loadGL, releaseGL } from './Gl3dHost'
import type { LoadWhy } from './Gl3dHost'
import type { Gl3dKind } from './Gl3d'
import type { EmberLayers, EmberFrame } from './EmberScene'
import type { EmberGameData } from './Gl3d'
import { currentComboTier, getComboMilestone } from '../engine/comboEffects'

export type Flash = { lane: number; at: number; color: string; grade?: Grade }
export type Pop = { text: string; color: string; at: number; grade: Grade; lane: number }
export type ComboBurst = { combo: number; at: number }
export type Frame = {
  t: number
  notes: Note[]
  status: Uint8Array          // 0 pending, 1 hit, 2 missed
  beats: number[]
  energy01: number            // current RMS, 0..1 relative to the song
  bass01: number              // current low-band energy, 0..1 relative to the song
  level01: number             // song intensity right now: Low ~0.2, Medium ~0.55, High 1 (falls back to energy if unreliable)
  combo: number
  comboBurst?: ComboBurst | null
  pressed: boolean[]
  flashes: Flash[]
  pops: Pop[]
  perfNow: number
  paused: boolean
}

export const APPROACH = 1.9   // seconds a note travels from the horizon to the hit line
const K = 6                   // perspective strength
const SILENCE = 0.05          // same cut-off the chart uses: below 5% of the loud level the scene goes quiet
const PAD = 12                // extra width of the skyline layer so it can drift a few pixels without showing an edge
const MAX_PARTS = 120         // hard cap on hit particles

const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const hex = (c: string) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]
const mix = (a: string, b: string, k: number) => { const x = hex(a), y = hex(b); return `rgb(${Math.round(lerp(x[0], y[0], k))},${Math.round(lerp(x[1], y[1], k))},${Math.round(lerp(x[2], y[2], k))})` }
const rgbCache = new Map<string[], string[]>()
/** "r,g,b" strings of an environment's four lane colours (cached: no allocation per frame). */
const laneRgb = (cols: string[]) => { let v = rgbCache.get(cols); if (!v) { v = cols.map(c => hex(c).join(',')); rgbCache.set(cols, v) } return v }

function geometry(w: number, h: number) {
  const horizon = h * 0.3, hitY = h * 0.82, cx = w / 2, bottomHalf = Math.min(w * 0.42, h * 0.78)
  const sFar = 1 / (1 + K)
  // z: 0 at hit line .. 1 at horizon
  const proj = (z: number) => {
    const s = 1 / (1 + K * z)
    const f = (s - sFar) / (1 - sFar)   // 1 at hit line, 0 at horizon
    return { y: horizon + (hitY - horizon) * f, half: bottomHalf * s, s }
  }
  return { horizon, hitY, cx, bottomHalf, proj, K, sFar }
}

// ---- live scene state (module-level: there is only ever one highway on screen) ----------------
type Part = { x: number; y: number; vx: number; vy: number; life: number; max: number; col: string; size: number }
type LaneGlow = { at: number; s: number }
const newGlow = (): LaneGlow[] => Array.from({ length: 4 }, () => ({ at: -1e9, s: 0 }))
const newPhase = () => ({ floor: 0, bands: 0, edge: 0, aur: 40, tree: 0, snow: 0, neb: 0, flora: 0, spore: 0 })   // aur/tree/snow: Aurora theme only; neb/flora/spore: Cosmic theme only
const scene = {
  clock: 0,            // animation clock in seconds; stops while paused so the scene freezes with the game
  lastNow: 0,
  level: 0.4,          // smoothed song intensity (Low ~0.2, Medium ~0.55, High 1)
  quiet: 0,            // smoothed "the song is silent" amount
  bass: 0,             // low-band energy, smoothed slowly (a swell, not a beat flash)
  flare: 0,            // small glow lift after Exceptional / Anomaly, decays by itself
  pulse: 0,            // Cosmic only: the nebula's soft swell after a beat (0..1, smoothed)
  dens: 0.5,           // Cosmic only: beat density of the last few seconds (0..1, smoothed over about 2.5 s)
  laneGlow: newGlow(), // hit-zone response per lane: when it happened and how strong
  ph: newPhase(),      // integrated phases of everything that travels (see engine/environment.ts)
  parts: [] as Part[],
  lastPopAt: 0,
  lastBurstAt: 0,
  reduced: false,      // prefers-reduced-motion
  bands: [] as RoadBand[],
  par: { foreground: 0, midground: 0, skyline: 0, stars: 0 },
  sun: { x: 0, r: 0 },
}
function resetScene() {
  Object.assign(scene, { clock: 0, lastNow: 0, level: 0.4, quiet: 0, bass: 0, flare: 0, pulse: 0, dens: 0.5, laneGlow: newGlow(), ph: newPhase(), parts: [], lastPopAt: 0, lastBurstAt: 0, bands: [] })
}
/** Everything that belongs to ONE environment (its travelling phases, beat swell, particles, road bands, lane glow). The clock and the judgement time stamps carry on. */
function resetThemeState() {
  Object.assign(scene, { level: 0.4, quiet: 0, bass: 0, flare: 0, pulse: 0, dens: 0.5, laneGlow: newGlow(), ph: newPhase(), parts: [], bands: [] })
}

// Lifecycle counters, exposed to tests in dev builds only (see the end of the file)
const live = { loops: 0, frames: 0, draws: 0, drawMs: 0 }   // drawMs: running average of the time one drawHighway call takes

type Layers = AuroraLayers | CosmicLayers | EmberLayers
const CF: CosmicFrame = { L: 0, alive: 1, clock: 0, reduced: false, parStars: 0, parSkyline: 0, phNeb: 0, phFlora: 0, phSpore: 0, pulse: 0, dens: 0.5 }
const EF: EmberFrame = { L: 0, alive: 1, clock: 0, reduced: false, pulse: 0, phFloor: 0 }
// Everything the three.js Ember scene needs for one frame (filled in place each frame, no allocation). Timing comes straight from the Frame.
const EG: EmberGameData = {
  dpr: 1, w: 0, h: 0, horizon: 0, hitY: 0, bottomHalf: 0, K, approach: 1, t: 0, perfNow: 0, notes: [], status: new Uint8Array(0), pressed: [], flashes: [],
  laneGlowAt: [0, 0, 0, 0], laneGlowS: [0, 0, 0, 0], L: 0, alive: 1, clock: 0, reduced: false, pulse: 0, bass: 0, phFloor: 0, phBands: 0, phEdge: 0,
  phAur: 0, phTree: 0, phSnow: 0, phNeb: 0, phFlora: 0, phSpore: 0,
  bands: [], edgeAlphaL: 1, edgeAlphaR: 1, lanes: [],
  combo: 0, comboTier: 0, milestonePulse: 0,
}
const AF: AuroraFrame = { L: 0, alive: 1, clock: 0, reduced: false, parStars: 0, parSkyline: 0, phAur: 0, phTree: 0, phSnow: 0 }

function spawn(x: number, y: number, n: number, col: string, speed: number) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random())
    scene.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.7 - speed * 0.4, life: 0, max: 0.35 + Math.random() * 0.35, col, size: 1.3 + Math.random() * 1.8 })
  }
  if (scene.parts.length > MAX_PARTS) scene.parts.splice(0, scene.parts.length - MAX_PARTS)
}

const HIT_PARTS = [0, 2, 3, 6, 9, 12]       // per grade rank (MISS, GOOD, GREAT, PERFECT, EXCEPTIONAL, ANOMALY): kept small and close to the lane
const LANE_PARTS = [0, 0, 0, 2, 3, 4]       // extra lane-coloured sparks for the top grades
const LANE_STRENGTH = [0, 0.35, 0.5, 0.7, 0.9, 1]


export function drawHighway(ctx: CanvasRenderingContext2D, w: number, h: number, f: Frame, layers: Layers | null) {
  const geo = geometry(w, h)
  const { horizon, hitY, cx, proj } = geo
  const pal = THEMES[layers?.kind ?? DEFAULT_THEME].palette
  const LC = pal.lanes, LRGB = laneRgb(LC)         // the four lane colours of this environment (the original three use the game's own)
  const t = f.t
  const now = f.perfNow
  const reduced = scene.reduced
  live.draws++
  let dt = scene.lastNow ? Math.min(0.1, Math.max(0, (now - scene.lastNow) / 1000)) : 0
  scene.lastNow = now
  if (f.paused) dt = 0                       // paused: the whole scene freezes (clock, smoothing, travelling phases, particles)
  scene.clock += dt
  const clock = scene.clock

  // slow low-band swell (about 0.6 s), not a beat flash
  scene.bass = smoothToward(scene.bass, f.bass01, dt, 0.6)

  // smoothed scene mood from the EXISTING intensity analysis: Low = calm, Medium = stronger horizon and road glow, High = most vivid.
  // About a 1.2 s glide between levels. A long combo adds at most 6% on top.
  const silentNow = f.energy01 < SILENCE
  scene.level = smoothToward(scene.level, clamp01(f.level01 + Math.min(0.06, f.combo / 2000)), dt, LEVEL_TAU)
  scene.quiet = smoothToward(scene.quiet, silentNow ? 1 : 0, dt, 0.6)
  const L = scene.level, Q = scene.quiet, alive = 1 - Q * 0.7
  scene.flare = Math.max(0, scene.flare - dt * 0.9)

  // Travelling things advance by dt * speed(L): a level change alters how fast they move, never where they are.
  if (!reduced) {
    scene.ph.floor += dt * floorSpeed(L, Q)
    scene.ph.bands += dt * bandSpeed(L)
    scene.ph.edge += dt * edgePulseSpeed(L)
    scene.ph.aur += dt * auroraSpeed(L)                       // Aurora theme only: flow, trees and snow are integrated phases too
    scene.ph.tree += dt * treeSpeed(L) * (1 - 0.5 * Q)
    scene.ph.snow += dt * snowSpeed(L)
    scene.ph.neb += dt * nebulaSpeed(L)                       // Cosmic theme only: nebula drift, plants, mushrooms and spores
    scene.ph.flora += dt * floraSpeed(L) * (1 - 0.5 * Q)
    scene.ph.spore += dt * sporeSpeed(L)
  }

  // new judgements -> lane-specific particles and a hit-zone glow in that lane only
  const hp0 = proj(0)
  for (const p of f.pops) {
    if (p.at <= scene.lastPopAt) continue
    scene.lastPopAt = p.at
    const r = GRADE_RANK[p.grade]
    if (r === 0) continue
    const x = cx + (p.lane - 1.5) * (hp0.half / 2)
    const col = r >= 3 ? p.color : LC[p.lane]
    if (!reduced) {
      spawn(x, hitY, HIT_PARTS[r], col, h * (0.14 + 0.03 * r))
      if (r >= 3) spawn(x, hitY, LANE_PARTS[r], LC[p.lane], h * 0.16)
    }
    const g = scene.laneGlow[p.lane]
    if (LANE_STRENGTH[r] >= laneResponse(p.at - g.at, g.s).alpha) { g.at = p.at; g.s = LANE_STRENGTH[r] }
    if (r >= 4) scene.flare = Math.max(scene.flare, 0.6)
  }

  // Dramatic combo milestone eruption (10, 20, 30, 40, 50, 75, 100)
  if (f.comboBurst && f.comboBurst.at > scene.lastBurstAt) {
    scene.lastBurstAt = f.comboBurst.at
    const info = getComboMilestone(f.comboBurst.combo)
    if (info) {
      scene.flare = 1
      scene.pulse = Math.max(scene.pulse, 0.85)
      if (!reduced) {
        const half = hp0.half
        for (let k = 0; k < info.sparks; k++) {
          const fracPos = -1 + (2 * k) / Math.max(1, info.sparks - 1)
          const sx = cx + fracPos * half * 0.95
          const col = k % 3 === 0 ? info.accent : k % 2 === 0 ? info.color : info.glow
          spawn(sx, hitY, 1, col, h * (0.28 + info.tier * 0.045))
        }
      }
    }
  }

  // parallax: a very slow camera drift (Aurora and Cosmos 2D skies only).
  const par = parallax(clock, reduced)
  scene.par = par

  // The three.js scene for this theme, if it is ready: it draws the world + road (below) and the notes + rings (further down). Else the 2D drawing runs.
  let gl3d = null as ReturnType<typeof getGL>
  const tryGL3d = (kind: Gl3dKind) => {
    gl3d = getGL(kind)
    if (!gl3d) return
    scene.bands = roadBands(scene.ph.bands, L, reduced, scene.bands)
    EG.dpr = ctx.getTransform().a || 1; EG.w = w; EG.h = h; EG.horizon = horizon; EG.hitY = hitY; EG.bottomHalf = geo.bottomHalf; EG.approach = APPROACH
    EG.t = t; EG.perfNow = now; EG.notes = f.notes; EG.status = f.status; EG.pressed = f.pressed; EG.flashes = f.flashes
    for (let l = 0; l < 4; l++) { EG.laneGlowAt[l] = scene.laneGlow[l].at; EG.laneGlowS[l] = scene.laneGlow[l].s }
    EG.L = L; EG.alive = alive; EG.clock = clock; EG.reduced = reduced; EG.pulse = scene.pulse; EG.bass = scene.bass
    EG.phFloor = scene.ph.floor; EG.phBands = scene.ph.bands; EG.phEdge = scene.ph.edge; EG.bands = scene.bands
    EG.phAur = scene.ph.aur; EG.phTree = scene.ph.tree; EG.phSnow = scene.ph.snow; EG.phNeb = scene.ph.neb; EG.phFlora = scene.ph.flora; EG.phSpore = scene.ph.spore
    EG.edgeAlphaL = laneEdgeAlpha(L, clock, 0, reduced); EG.edgeAlphaR = laneEdgeAlpha(L, clock, 2.1, reduced); EG.lanes = LC
    EG.combo = f.combo
    EG.comboTier = currentComboTier(f.combo)?.tier ?? 0
    EG.milestonePulse = f.comboBurst && now >= f.comboBurst.at && now - f.comboBurst.at < 1400 ? Math.pow(1 - (now - f.comboBurst.at) / 1400, 1.4) : 0
    const base = gl3d.renderBase(EG)
    if (base) { ctx.drawImage(base, 0, 0, w, h); glStats.mode = 'three' } else gl3d = null
  }
  if (layers && layers.kind === 'ember') {
    // beat-reactive light: the same soft swell the Cosmic nebula uses (engine/cosmicEnv.ts): never a flash, none with reduced motion, frozen while paused
    scene.dens = smoothToward(scene.dens, beatDensity01(f.beats, t), dt, DENSITY_TAU)
    scene.pulse = pulseStep(scene.pulse, reduced ? 0 : pulseTarget(beatLevel(f.beats, t), scene.dens, L, scene.bass), dt)
    EF.L = L; EF.alive = alive; EF.clock = clock; EF.reduced = reduced; EF.pulse = scene.pulse; EF.phFloor = scene.ph.floor
    tryGL3d('ember')
    if (!gl3d) { glStats.mode = '2d'; drawEmberBackdrop(ctx, w, h, geo, layers, EF) }
  } else if (layers && layers.kind === 'cosmic') {
    CF.L = L; CF.alive = alive; CF.clock = clock; CF.reduced = reduced; CF.parStars = par.stars; CF.parSkyline = par.skyline
    CF.phNeb = scene.ph.neb; CF.phFlora = scene.ph.flora; CF.phSpore = scene.ph.spore
    // the nebula's response to the beat grid: a smooth swell, never a flash (engine/cosmicEnv.ts); none with reduced motion, frozen while paused (dt = 0)
    scene.dens = smoothToward(scene.dens, beatDensity01(f.beats, t), dt, DENSITY_TAU)
    scene.pulse = pulseStep(scene.pulse, reduced ? 0 : pulseTarget(beatLevel(f.beats, t), scene.dens, L, scene.bass), dt)
    CF.pulse = scene.pulse; CF.dens = scene.dens
    tryGL3d('cosmic')
    if (!gl3d) { glStats.mode = '2d'; drawCosmicBackdrop(ctx, w, h, geo, layers, CF) }
  } else if (layers && layers.kind === 'aurora') {
    AF.L = L; AF.alive = alive; AF.clock = clock; AF.reduced = reduced; AF.parStars = par.stars; AF.parSkyline = par.skyline
    AF.phAur = scene.ph.aur; AF.phTree = scene.ph.tree; AF.phSnow = scene.ph.snow
    scene.dens = smoothToward(scene.dens, beatDensity01(f.beats, t), dt, DENSITY_TAU)
    scene.pulse = pulseStep(scene.pulse, reduced ? 0 : pulseTarget(beatLevel(f.beats, t), scene.dens, L, scene.bass), dt)
    tryGL3d('aurora')
    if (!gl3d) { glStats.mode = '2d'; drawAuroraBackdrop(ctx, w, h, geo, layers, AF) }
  }

  if (!gl3d) {        // the 2D road and hit-zone light (the three.js scene draws its own, in its two GL passes)
  // calm lighting: when the song is Low the whole backdrop sits a little darker; the road and notes are drawn after this
  if (L < 0.95) { ctx.fillStyle = `rgba(${pal.dim},${pal.calm * (1 - L)})`; ctx.fillRect(0, 0, w, h) }

  // road
  const top = proj(1), bot = proj(-0.07)
  const roadPath = () => { ctx.beginPath(); ctx.moveTo(cx - top.half, top.y); ctx.lineTo(cx + top.half, top.y); ctx.lineTo(cx + bot.half, bot.y); ctx.lineTo(cx - bot.half, bot.y); ctx.closePath() }
  ctx.save()
  const road = ctx.createLinearGradient(0, horizon, 0, h)
  road.addColorStop(0, pal.roadTop); road.addColorStop(1, pal.roadBottom)
  ctx.fillStyle = road; roadPath(); ctx.fill()
  // soft underlight along the road, stronger at Medium and High
  const ul = ctx.createLinearGradient(0, horizon, 0, hitY)
  ul.addColorStop(0, `rgba(${pal.underlight},${(0.03 + 0.20 * L) * alive * pal.underlightK})`); ul.addColorStop(1, `rgba(${pal.underlight},0)`)
  ctx.fillStyle = ul; roadPath(); ctx.fill()

  // light bands travelling down the road towards the player, following its perspective (no objects, just light)
  scene.bands = roadBands(scene.ph.bands, L, reduced, scene.bands)
  for (const b of scene.bands) {
    const a = b.alpha * alive
    if (a < 0.004) continue
    const zn = Math.max(0, b.z - b.thick / 2), zf = Math.min(1, b.z + b.thick / 2)
    const pn = proj(zn), pf = proj(zf)
    const bg = ctx.createLinearGradient(0, pf.y, 0, pn.y)
    bg.addColorStop(0, `rgba(${pal.band},0)`); bg.addColorStop(0.5, `rgba(${pal.band},${a})`); bg.addColorStop(1, `rgba(${pal.band},0)`)
    ctx.fillStyle = bg
    ctx.beginPath(); ctx.moveTo(cx - pf.half, pf.y); ctx.lineTo(cx + pf.half, pf.y); ctx.lineTo(cx + pn.half, pn.y); ctx.lineTo(cx - pn.half, pn.y); ctx.closePath(); ctx.fill()
  }

  // scrolling cross-lines on the road (tied to the song position, as before)
  const scroll = (t / APPROACH) % 0.12
  ctx.lineWidth = 1
  for (let k = -1; k < 14; k++) {
    const zz = ((k * 0.12 - scroll) + 1.2) % 1.2
    if (zz < 0 || zz > 1) continue
    const p = proj(zz)
    ctx.strokeStyle = `rgba(${pal.cross},${0.12 + 0.3 * (1 - zz)})`
    ctx.beginPath(); ctx.moveTo(cx - p.half, p.y); ctx.lineTo(cx + p.half, p.y); ctx.stroke()
  }
  // lane dividers. The two outer neon edges get a soft glow pass (two strokes, no shadow blur) whose brightness
  // rises with the intensity and shimmers very slowly; they never drop below half brightness, so the lanes stay readable.
  for (let i = 0; i <= 4; i++) {
    const edge = i === 0 || i === 4
    const x0 = cx + ((i - 2) / 2) * top.half, x1 = cx + ((i - 2) / 2) * bot.half
    if (edge) {
      const rgb = i ? pal.edgeR : pal.edgeL
      const a = laneEdgeAlpha(L, clock, i ? 2.1 : 0, reduced)
      ctx.strokeStyle = `rgba(${rgb},${a * 0.2})`; ctx.lineWidth = 7 + 7 * L
      ctx.beginPath(); ctx.moveTo(x0, top.y); ctx.lineTo(x1, bot.y); ctx.stroke()
      ctx.strokeStyle = `rgba(${rgb},${a})`; ctx.lineWidth = 2.2
    } else { ctx.strokeStyle = pal.divider; ctx.lineWidth = 1 }
    ctx.beginPath(); ctx.moveTo(x0, top.y); ctx.lineTo(x1, bot.y); ctx.stroke()
  }
  // small neon light pulses travelling down the two outer edges
  if (!reduced) {
    ctx.lineCap = 'round'
    for (let e = 0; e < 2; e++) for (let k = 0; k < 3; k++) {
      const z = 1 - frac(scene.ph.edge + k / 3 + e * 0.17)
      if (z < 0.04) continue
      const a = proj(z), b = proj(Math.max(0, z - 0.07))
      const sx0 = e ? 1 : -1
      const fade = Math.min(1, (1 - z) * 6) * Math.min(1, z * 6)
      ctx.strokeStyle = e ? `rgba(${pal.pulseR},${0.55 * fade * (0.35 + 0.65 * L) * alive})` : `rgba(${pal.pulseL},${0.55 * fade * (0.35 + 0.65 * L) * alive})`
      ctx.lineWidth = 1.5 + 2.5 * a.s
      ctx.beginPath(); ctx.moveTo(cx + sx0 * a.half, a.y); ctx.lineTo(cx + sx0 * b.half, b.y); ctx.stroke()
    }
  }
  ctx.restore()

  // Ember Highway only: beat-reactive road light and the molten glow around the hit line. Drawn under the notes, low alpha.
  if (layers && layers.kind === 'ember') {
    const pu = scene.pulse
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const rl = ctx.createLinearGradient(0, horizon, 0, hitY)
    rl.addColorStop(0, 'rgba(255,90,0,0)'); rl.addColorStop(1, `rgba(255,110,20,${(0.02 + 0.11 * pu) * alive})`)
    ctx.fillStyle = rl; roadPath(); ctx.fill()
    const hw = hp0.half * 1.08, hy = hitY
    ctx.translate(cx, hy); ctx.scale(1, 0.16)
    const mg = ctx.createRadialGradient(0, 0, 0, 0, 0, hw)
    mg.addColorStop(0, `rgba(255,140,40,${0.40 + 0.12 * L + 0.16 * pu})`); mg.addColorStop(0.5, `rgba(255,90,0,${0.18 + 0.06 * pu})`); mg.addColorStop(1, 'rgba(255,60,0,0)')
    ctx.fillStyle = mg; ctx.fillRect(-hw, -hw, hw * 2, hw * 2)
    ctx.restore()
  }

  // slow low-band glow rising from the hit line
  if (scene.bass > 0.05) {
    const gl = ctx.createLinearGradient(0, hitY - h * 0.3, 0, h)
    gl.addColorStop(0, `rgba(${pal.bassTop},0)`); gl.addColorStop(1, `rgba(${pal.bass},${0.03 + 0.12 * scene.bass})`)
    ctx.fillStyle = gl; ctx.beginPath(); ctx.moveTo(cx - proj(0.5).half, proj(0.5).y); ctx.lineTo(cx + proj(0.5).half, proj(0.5).y)
    ctx.lineTo(cx + bot.half, bot.y); ctx.lineTo(cx - bot.half, bot.y); ctx.closePath(); ctx.fill()
  }

  // hit zone: the lane that was hit glows where the note landed. The glow grows a little (to 1.3x) and fades on its own.
  // Held keys also tint their lane. Everything here is drawn UNDER the notes.
  {
    const laneW = hp0.half / 2
    const p0 = proj(0.55), p1 = proj(0)
    const lx = (k: number, p: { half: number }) => cx + ((k - 2) / 2) * p.half
    for (let l = 0; l < 4; l++) {
      const g = scene.laneGlow[l], r = laneResponse(now - g.at, g.s)
      const held = f.pressed[l] ? 0.2 : 0
      const colA = Math.min(1, held + r.alpha * 0.2)
      if (colA > 0.01) {
        ctx.globalAlpha = colA; ctx.fillStyle = LC[l]
        ctx.beginPath(); ctx.moveTo(lx(l, p0), p0.y); ctx.lineTo(lx(l + 1, p0), p0.y); ctx.lineTo(lx(l + 1, p1), p1.y); ctx.lineTo(lx(l, p1), p1.y); ctx.closePath(); ctx.fill()
        ctx.globalAlpha = 1
      }
      if (r.alpha > 0.01) {
        const x = cx + (l - 1.5) * laneW, rad = laneW * 0.62 * r.scale
        ctx.save(); ctx.globalCompositeOperation = 'lighter'
        ctx.translate(x, hitY); ctx.scale(1, 0.4)
        const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, rad)
        rg.addColorStop(0, `rgba(${LRGB[l]},${r.alpha * 0.5})`); rg.addColorStop(1, `rgba(${LRGB[l]},0)`)
        ctx.fillStyle = rg; ctx.fillRect(-rad, -rad, rad * 2, rad * 2)
        ctx.restore()
      }
    }
  }

  }

  // judgement word: drawn UNDER the notes so incoming notes always stay visible
  const pops = f.pops
  let show: Pop | null = pops.length ? pops[pops.length - 1] : null
  if (show) {
    for (const p of pops) if (GRADE_RANK[p.grade] >= 4 && now - p.at < 400 && p.at !== show.at && GRADE_RANK[show.grade] < GRADE_RANK[p.grade]) show = p
    drawPop(ctx, show, now, cx, hitY, hp0.half, h, reduced)
  }

  // notes: far to near so closer notes paint over distant ones. With the three.js scene they are 3D, drawn on top of the word above.
  if (gl3d) { const nc = gl3d.renderNotes(EG); if (nc) ctx.drawImage(nc, 0, 0, w, h) }
  else {
  const lo = t - 0.25, hi = t + APPROACH
  const visible: number[] = []
  for (let i = 0; i < f.notes.length; i++) { const n = f.notes[i]; if (n.time >= lo && n.time <= hi) visible.push(i); else if (n.time > hi) break }
  for (let vi = visible.length - 1; vi >= 0; vi--) {
    const i = visible[vi], n = f.notes[i]
    if (f.status[i] === 1) continue
    const z = Math.max(-0.07, (n.time - t) / APPROACH)
    const p = proj(z)
    const laneW = p.half / 2
    const nx = cx + (n.lane - 1.5) * laneW
    const nw = laneW * 0.86, nh = Math.max(6, 40 * p.s)
    const missed = f.status[i] === 2
    const col = LC[n.lane]
    ctx.save()
    ctx.globalAlpha = missed ? 0.28 : Math.min(1, 0.35 + (1 - z) * 1.2)
    ctx.shadowColor = col; ctx.shadowBlur = missed ? 0 : 6 + 14 * p.s
    const g = ctx.createLinearGradient(nx - nw / 2, 0, nx + nw / 2, 0)
    g.addColorStop(0, col + '55'); g.addColorStop(0.5, '#ffffff'); g.addColorStop(1, col + '55')
    ctx.fillStyle = g
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, 2 * p.s)
    ctx.beginPath(); ctx.roundRect(nx - nw / 2, p.y - nh / 2, nw, nh, nh / 2.4); ctx.fill(); ctx.stroke()
    if (n.kind === 'onset' && !missed) { ctx.fillStyle = '#ffd166'; ctx.fillRect(nx - nw * 0.12, p.y - nh / 2, nw * 0.24, nh) }
    ctx.restore()
  }

  }

  // hit rings + key caps (with the three.js scene only the key letters are drawn here; the rings are 3D)
  const ringY = hitY, hp = hp0
  for (let l = 0; l < 4; l++) {
    const laneW = hp.half / 2, x = cx + (l - 1.5) * laneW, rx = laneW * 0.44, ry = rx * 0.4
    const col = LC[l], on = f.pressed[l]
    if (!gl3d) {
    ctx.save()
    ctx.shadowColor = col; ctx.shadowBlur = on ? 28 : 10
    ctx.lineWidth = on ? 4 : 2.4; ctx.strokeStyle = on ? '#fff' : col
    ctx.fillStyle = on ? col + '66' : 'rgba(8,6,30,.55)'
    ctx.beginPath(); ctx.ellipse(x, ringY, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
    ctx.restore()
    }
    ctx.fillStyle = on ? '#fff' : '#cdd3ff'
    ctx.font = `700 ${Math.max(14, h * 0.032)}px Orbitron, sans-serif`
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText(LANES[l], x, ringY + ry + h * 0.06)
  }

  // lane-specific hit bursts
  for (const fl of f.flashes) {
    const age = (f.perfNow - fl.at) / 320
    if (age < 0 || age > 1) continue
    const laneW = hp.half / 2, x = cx + (fl.lane - 1.5) * laneW
    if (!gl3d) {
    ctx.save(); ctx.globalAlpha = 1 - age
    ctx.strokeStyle = fl.color; ctx.lineWidth = 3; ctx.shadowColor = fl.color; ctx.shadowBlur = 12
    ctx.beginPath(); ctx.ellipse(x, ringY, laneW * (0.44 + age * 0.5), laneW * (0.18 + age * 0.22), 0, 0, Math.PI * 2); ctx.stroke()
    ctx.restore()
    }
    // The two rare grades get a little more, inside the same burst (no second popup system): kept small and low, so no note is hidden.
    const gr = fl.grade ? GRADE_RANK[fl.grade] : 0
    if (gr >= 4) drawRareBurst(ctx, x, ringY, laneW, h, (f.perfNow - fl.at) / 1000, gr === 5, reduced)
  }

  // lane particles (compacted in place, no per-frame allocation)
  if (scene.parts.length) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    let k = 0
    for (let i = 0; i < scene.parts.length; i++) {
      const p = scene.parts[i]
      p.life += dt; if (p.life >= p.max) continue
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += h * 0.9 * dt
      ctx.globalAlpha = 1 - p.life / p.max; ctx.fillStyle = p.col; ctx.fillRect(p.x, p.y, p.size, p.size)
      scene.parts[k++] = p
    }
    scene.parts.length = k
    ctx.restore()
  }

  drawComboMilestoneEffects(ctx, w, h, geo, f, now, clock, reduced, layers?.kind ?? DEFAULT_THEME, L, alive)

  if (f.paused) {
    ctx.fillStyle = `rgba(${pal.dim},.55)`; ctx.fillRect(0, 0, w, h)
  }
}

/**
 * Flashy combo aura, themed peripheral speed-lines, and milestone arrival shockwave + sky callout (10, 20, 30, 40, 50, 75, 100).
 * Rendered on the outer rails, peripheral screen wings, hit line, and upper sky above the horizon so incoming notes stay 100% readable.
 */
function drawComboMilestoneEffects(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  geo: ReturnType<typeof geometry>,
  f: Frame,
  now: number,
  clock: number,
  reduced: boolean,
  themeKind: Layers['kind'],
  L: number,
  alive: number,
) {
  const { horizon, hitY, cx, proj } = geo
  const activeTier = currentComboTier(f.combo)
  const overdriveCol = themeKind === 'ember' ? '#ff9f28' : themeKind === 'aurora' ? '#58ffd4' : '#7ae8ff'
  const overdriveSec = themeKind === 'ember' ? '#ff4818' : themeKind === 'aurora' ? '#9b7cff' : '#ff4fd8'

  if (activeTier) {
    const top = proj(0.95), bot = proj(-0.06)
    const breathe = reduced ? 0.5 : 0.45 + 0.35 * Math.sin(clock * (3 + activeTier.tier * 0.6))
    const edgeA = Math.min(0.78, (0.14 + activeTier.tier * 0.065) * breathe)
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.strokeStyle = activeTier.color
    ctx.shadowColor = activeTier.glow
    ctx.shadowBlur = 14 + activeTier.tier * 2
    ctx.globalAlpha = edgeA
    ctx.lineWidth = 3 + activeTier.tier * 0.7
    ctx.beginPath(); ctx.moveTo(cx - top.half, top.y); ctx.lineTo(cx - bot.half, bot.y); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(cx + top.half, top.y); ctx.lineTo(cx + bot.half, bot.y); ctx.stroke()

    // Peripheral overdrive energy wings + warp speed lines strictly outside the highway walls (tier >= 2)
    if (activeTier.tier >= 2 && !reduced) {
      const tierRatio = Math.min(1, (activeTier.tier - 1) / 6)
      const streaks = Math.min(18, 4 + activeTier.tier * 2)
      const vpY = horizon
      for (let i = 0; i < streaks; i++) {
        const side = i % 2 === 0 ? -1 : 1
        const phase = ((clock * (1.2 + (i % 4) * 0.28 + tierRatio * 0.9) + i * 0.37) % 1)
        const ang = (0.28 + 0.42 * ((i * 19) % 11) / 11) * (Math.PI * 0.42)
        const r0 = Math.max(w * 0.22, bot.half * 0.95) + phase * w * 0.42
        const r1 = r0 + (18 + 38 * tierRatio) * (0.4 + phase)
        const sx = cx + side * Math.cos(ang) * r0
        const sy = vpY + Math.sin(ang) * r0 * 0.62
        const ex = cx + side * Math.cos(ang) * r1
        const ey = vpY + Math.sin(ang) * r1 * 0.62
        if (Math.abs(sx - cx) < bot.half * 0.98 && sy > horizon) continue
        ctx.strokeStyle = i % 3 === 0 ? overdriveSec : overdriveCol
        ctx.shadowBlur = 0
        ctx.globalAlpha = Math.sin(phase * Math.PI) * (0.14 + 0.26 * tierRatio) * alive
        ctx.lineWidth = 1.1 + 1.4 * tierRatio * phase
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke()
      }

      // Soft outer corner vignette aura at 50+ combo
      if (activeTier.tier >= 5) {
        const va = (0.06 + 0.04 * L + 0.03 * Math.sin(clock * 4)) * alive
        for (const side of [-1, 1]) {
          const gx = side < 0 ? 0 : w
          const wg = ctx.createRadialGradient(gx, h * 0.62, 4, gx, h * 0.62, w * 0.34)
          wg.addColorStop(0, side < 0 ? overdriveCol : overdriveSec)
          wg.addColorStop(1, 'rgba(0,0,0,0)')
          ctx.globalAlpha = va
          ctx.fillStyle = wg
          ctx.fillRect(side < 0 ? 0 : w * 0.5, 0, w * 0.5, h)
        }
      }
    }
    ctx.restore()
  }

  const burst = f.comboBurst
  if (!burst) return
  const info = getComboMilestone(burst.combo)
  if (!info) return
  const ageMs = now - burst.at
  if (ageMs < 0 || ageMs > 1550) return

  const hp = proj(0)
  if (ageMs < 900 && !reduced) {
    const u = ageMs / 900
    const fade = Math.pow(1 - u, 1.5)
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'

    const rx = hp.half * (0.95 + u * (0.55 + info.tier * 0.12))
    const ry = h * (0.045 + u * 0.08)
    ctx.lineWidth = Math.max(1.5, (5 + info.tier * 1.1) * (1 - u))
    ctx.strokeStyle = info.color
    ctx.shadowColor = info.glow
    ctx.shadowBlur = 20
    ctx.globalAlpha = 0.85 * fade
    ctx.beginPath(); ctx.ellipse(cx, hitY, rx, ry, 0, 0, Math.PI * 2); ctx.stroke()

    if (info.tier >= 3) {
      ctx.lineWidth = Math.max(1, 3 * (1 - u))
      ctx.strokeStyle = info.accent
      ctx.globalAlpha = 0.65 * fade
      ctx.beginPath(); ctx.ellipse(cx, hitY, rx * 1.18, ry * 1.3, 0, 0, Math.PI * 2); ctx.stroke()
    }

    const beamH = h * (0.35 + info.tier * 0.06) * Math.min(1, u * 4.5)
    const beamW = Math.max(14, hp.half * 0.09)
    for (const dir of [-1, 1]) {
      const bx = cx + dir * hp.half
      const g = ctx.createLinearGradient(0, hitY, 0, hitY - beamH)
      g.addColorStop(0, info.color)
      g.addColorStop(0.5, info.glow)
      g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.globalAlpha = 0.45 * fade
      ctx.fillStyle = g
      ctx.fillRect(bx - beamW / 2, hitY - beamH, beamW, beamH)
    }

    if (ageMs < 320) {
      const fa = (1 - ageMs / 320) * (0.14 + info.tier * 0.03)
      const vg = ctx.createRadialGradient(cx, hitY, hp.half * 0.3, cx, hitY, Math.max(w, h) * 0.72)
      vg.addColorStop(0, 'rgba(0,0,0,0)')
      vg.addColorStop(1, info.glow)
      ctx.globalAlpha = fa
      ctx.fillStyle = vg
      ctx.fillRect(0, 0, w, h)
    }
    ctx.restore()
  }

  const bannerU = ageMs / 1550
  const enter = Math.min(1, ageMs / 160)
  const overshoot = reduced ? 1 : enter < 1 ? 1 + (1 - enter) * 0.48 : 1 + Math.sin(enter * Math.PI) * 0.04
  const fadeOut = bannerU < 0.65 ? 1 : Math.max(0, 1 - (bannerU - 0.65) / 0.35)
  const cy = Math.min(horizon * 0.56, h * 0.165)

  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(overshoot, overshoot)
  ctx.globalAlpha = fadeOut

  const haloR = Math.min(w * 0.36, 260)
  const bg = ctx.createRadialGradient(0, 0, 8, 0, 0, haloR)
  bg.addColorStop(0, info.glow + '55')
  bg.addColorStop(0.6, info.color + '22')
  bg.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = bg
  ctx.fillRect(-haloR, -haloR * 0.45, haloR * 2, haloR * 0.9)

  const titleSize = Math.max(20, Math.min(46, h * (0.044 + info.tier * 0.003)))
  ctx.font = `900 ${titleSize}px Orbitron, Audiowide, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  if (info.tier >= 3 && !reduced) {
    const jitter = (1 - Math.min(1, ageMs / 450)) * 3.5
    ctx.fillStyle = info.accent
    ctx.globalAlpha = fadeOut * 0.7
    ctx.fillText(info.title, -jitter, 0)
    ctx.fillStyle = info.glow
    ctx.fillText(info.title, jitter, 0)
    ctx.globalAlpha = fadeOut
  }

  ctx.shadowColor = info.glow
  ctx.shadowBlur = 18 + info.tier * 2
  ctx.lineWidth = Math.max(2.5, titleSize * 0.11)
  ctx.strokeStyle = 'rgba(6, 3, 18, 0.92)'
  ctx.strokeText(info.title, 0, 0)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(info.title, 0, 0)

  const subSize = Math.max(10, titleSize * 0.34)
  ctx.shadowBlur = 10
  ctx.font = `700 ${subSize}px Orbitron, Manrope, sans-serif`
  ctx.fillStyle = info.color
  ctx.fillText(info.subtitle, 0, titleSize * 0.72)
  ctx.restore()
}

/**
 * Extra light for the two rare grades, drawn inside the lane's normal hit burst (320 ms) so it needs no popup of its own.
 *   EXCEPTIONAL: a refined warm-gold second ring and a soft gold bloom on the hit ring.
 *   ANOMALY:     a cyan/magenta double ring and one thin vertical beam rising a short way up the lane (about 22% of the stage height).
 * Everything is additive, low alpha and short; with reduced motion the rings stay put and the beam is dropped.
 */
function drawRareBurst(ctx: CanvasRenderingContext2D, x: number, y: number, laneW: number, h: number, sec: number, anomaly: boolean, reduced: boolean) {
  const life = anomaly ? 0.56 : 0.46
  const age = sec / life
  if (age < 0 || age > 1) return
  const k = reduced ? 0.4 : age
  const fade = 1 - age
  ctx.save(); ctx.globalCompositeOperation = 'lighter'
  if (anomaly) {
    ctx.lineWidth = 2
    ctx.globalAlpha = 0.8 * fade; ctx.strokeStyle = '#35e8ff'
    ctx.beginPath(); ctx.ellipse(x, y, laneW * (0.5 + k * 0.62), laneW * (0.2 + k * 0.26), 0, 0, Math.PI * 2); ctx.stroke()
    ctx.globalAlpha = 0.8 * fade; ctx.strokeStyle = '#ff3df2'
    ctx.beginPath(); ctx.ellipse(x, y, laneW * (0.44 + k * 0.82), laneW * (0.18 + k * 0.34), 0, 0, Math.PI * 2); ctx.stroke()
    if (!reduced) {
      const bh = h * 0.22 * Math.min(1, age * 3.2), bw = laneW * 0.16
      const g = ctx.createLinearGradient(0, y, 0, y - bh)
      g.addColorStop(0, `rgba(255,255,255,${0.55 * fade})`); g.addColorStop(1, 'rgba(255,61,242,0)')
      ctx.fillStyle = g; ctx.fillRect(x - bw / 2, y - bh, bw, bh)
    }
  } else {
    ctx.lineWidth = 1.6
    ctx.globalAlpha = 0.75 * fade; ctx.strokeStyle = '#ffd23f'
    ctx.beginPath(); ctx.ellipse(x, y, laneW * (0.52 + k * 0.7), laneW * (0.21 + k * 0.29), 0, 0, Math.PI * 2); ctx.stroke()
    ctx.save(); ctx.translate(x, y); ctx.scale(1, 0.4)
    const rad = laneW * 0.55
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rad)
    g.addColorStop(0, `rgba(255,214,90,${0.38 * fade})`); g.addColorStop(1, 'rgba(255,190,40,0)')
    ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(-rad, -rad, rad * 2, rad * 2)
    ctx.restore()
  }
  ctx.restore()
}

type Style = { font: string; size: number; life: number; fill: string | [string, string]; glow: string; spacing: number; label: string }
// Sizes are fractions of the stage height. Judgement words are deliberately small and sit just above the hit zone so they never hide incoming notes.
const STYLES: Record<Grade, Style> = {
  MISS: { font: 'Manrope', size: 0.022, life: 400, fill: '#ff5577', glow: '#ff5577', spacing: 1, label: 'miss' },
  GOOD: { font: 'Manrope', size: 0.024, life: 420, fill: '#b7a6ff', glow: '#b7a6ff', spacing: 2, label: 'good' },
  GREAT: { font: 'Bungee', size: 0.030, life: 460, fill: '#7cff9b', glow: '#3dff7a', spacing: 2, label: 'GREAT' },
  PERFECT: { font: 'Monoton', size: 0.038, life: 520, fill: '#35e8ff', glow: '#35e8ff', spacing: 3, label: 'PERFECT' },
  EXCEPTIONAL: { font: 'Audiowide', size: 0.036, life: 640, fill: ['#fff6b0', '#ffb300'], glow: '#ffd23f', spacing: 4, label: 'EXCEPTIONAL' },
  ANOMALY: { font: 'Rubik Glitch', size: 0.044, life: 720, fill: '#ffffff', glow: '#ff3df2', spacing: 5, label: 'ANOMALY' },
}

function drawPop(ctx: CanvasRenderingContext2D, p: Pop, now: number, cx: number, hitY: number, roadHalf: number, h: number, reduced: boolean) {
  const st = STYLES[p.grade]
  const age = (now - p.at) / st.life
  if (age < 0 || age > 1) return
  const rank = GRADE_RANK[p.grade]
  const enter = Math.min(1, (now - p.at) / 100)
  const scale = reduced || rank === 0 ? 1 : 1 + (1 - enter) * 0.2                         // tiny settle, no big slam
  const rise = reduced ? 0 : age * h * 0.03                                                // short upward movement
  const y = hitY - h * 0.075 - rise + (rank === 0 && !reduced ? age * h * 0.02 + rise : 0) // just above the hit zone; misses sink instead
  const fade = age < 0.45 ? 1 : 1 - (age - 0.45) / 0.55
  ctx.save()
  ctx.globalAlpha = Math.max(0, fade) * 0.95
  ctx.translate(cx, y); ctx.scale(scale, scale)
  let size = h * st.size
  const font = (s: number) => `${st.font === 'Manrope' ? 800 : 400} ${s}px "${st.font}", Orbitron, sans-serif`
  if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${st.spacing}px`
  ctx.font = font(size)
  const maxW = roadHalf * 1.0
  const mw = ctx.measureText(st.label).width
  if (mw > maxW) { size *= maxW / mw; ctx.font = font(size) }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'

  if (p.grade === 'ANOMALY') {
    // glitch: a small RGB split and shifted strips that settle as the word fades (smooth, not strobing)
    const j = reduced ? 0 : 1 - age
    const dx = (1.2 + 2.4 * j) * Math.sin(now * 0.03)
    ctx.shadowColor = st.glow; ctx.shadowBlur = 12
    ctx.fillStyle = 'rgba(53,232,255,.85)'; ctx.fillText(st.label, -dx, 0)
    ctx.fillStyle = 'rgba(255,61,242,.85)'; ctx.fillText(st.label, dx, 0)
    ctx.shadowBlur = 0
    const strips = 4, sh = size * 1.3
    for (let i = 0; i < strips; i++) {
      ctx.save()
      ctx.beginPath(); ctx.rect(-roadHalf * 2, -sh / 2 + (sh / strips) * i, roadHalf * 4, sh / strips); ctx.clip()
      ctx.fillStyle = '#fff'; ctx.fillText(st.label, Math.sin(now * 0.02 + i * 1.7) * 4 * j, 0)
      ctx.restore()
    }
  } else if (p.grade === 'EXCEPTIONAL') {
    const g = ctx.createLinearGradient(0, -size / 2, 0, size / 2)
    const [a, b] = st.fill as [string, string]
    g.addColorStop(0, a); g.addColorStop(1, b)
    ctx.shadowColor = st.glow; ctx.shadowBlur = 12
    ctx.lineWidth = Math.max(1.5, size * 0.05); ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.strokeText(st.label, 0, 0)
    ctx.fillStyle = g; ctx.fillText(st.label, 0, 0)
    if (!reduced) {                                  // one soft highlight travels across the word while it is on screen
      const tw = ctx.measureText(st.label).width, sx = -tw / 2 + (tw + size) * Math.min(1, age * 1.25) - size * 0.5
      const sh = ctx.createLinearGradient(sx - size * 0.6, 0, sx + size * 0.6, 0)
      sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(0.5, 'rgba(255,255,235,.85)'); sh.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.shadowBlur = 0; ctx.fillStyle = sh; ctx.fillText(st.label, 0, 0)
    }
  } else if (p.grade === 'PERFECT') {
    ctx.shadowColor = st.glow; ctx.shadowBlur = 10
    ctx.fillStyle = st.fill as string; ctx.fillText(st.label, 0, 0)
  } else if (p.grade === 'GREAT') {
    ctx.shadowColor = st.glow; ctx.shadowBlur = 8
    ctx.lineWidth = Math.max(2, size * 0.08); ctx.strokeStyle = '#06210f'; ctx.strokeText(st.label, 0, 0)
    ctx.fillStyle = st.fill as string; ctx.fillText(st.label, 0, 0)
  } else {
    ctx.shadowColor = st.glow; ctx.shadowBlur = 5
    ctx.fillStyle = st.fill as string; ctx.fillText(st.label, 0, 0)
  }
  ctx.restore()
}

/** Snapshot of the environment for tests. Only reachable in dev builds (see below); production builds drop it. */
export function sceneStats() {
  return {
    clock: scene.clock, level: scene.level, quiet: scene.quiet, bass: scene.bass, reduced: scene.reduced,
    parts: scene.parts.length, bands: scene.bands.map(b => ({ ...b })),
    phase: { ...scene.ph }, parallax: { ...scene.par },
    laneGlow: scene.laneGlow.map(g => ({ ...g })),
    loops: live.loops, frames: live.frames, draws: live.draws, drawMs: live.drawMs,
    aurora: { ...auroraStats, timing: { ...auroraTiming }, ph: { aur: scene.ph.aur, tree: scene.ph.tree, snow: scene.ph.snow } },
    cosmic: { ...cosmicStats, pulse: scene.pulse, dens: scene.dens, ph: { neb: scene.ph.neb, flora: scene.ph.flora, spore: scene.ph.spore } },
    ember: { ...emberStats, pulse: scene.pulse, dens: scene.dens },
  }
}
function stats() {
  const s = sceneStats()
  return s
}

/** `why`: 'theme' = the player just chose / entered this theme (a failed three.js scene is always tried again); 'resize' = only the layout changed. */
function buildTheme(theme: ThemeId, w: number, h: number, dpr: number, why: LoadWhy): Layers {
  if (hasGL3d(theme)) loadGL(theme, why)
  if (theme === 'aurora') {
    const geo = geometry(w, h)
    return buildAuroraLayers(w, h, geo, z => geo.proj(z).y, dpr)
  }
  if (theme === 'cosmic') {
    const geo = geometry(w, h)
    return buildCosmicLayers(w, h, geo, z => geo.proj(z).y, dpr)
  }
  if (theme === 'ember') return buildEmberLayers(w, h, geometry(w, h))
  const geo = geometry(w, h)                       // Cosmos is the default world (and the only one left that no other branch has taken)
  return buildCosmicLayers(w, h, geo, z => geo.proj(z).y, dpr)
}

function freeLayers(ly: Layers | null) {
  if (!ly) return
  if (ly.kind === 'aurora') disposeAuroraLayers(ly)
  else if (ly.kind === 'cosmic') disposeCosmicLayers(ly)
  else if (ly.kind === 'ember') disposeEmberLayers(ly)
}

export function Highway({ getFrame, theme = DEFAULT_THEME }: { getFrame: () => Frame; theme?: ThemeId }) {
  // While a road is on screen the page's decorative animation is paused (see ember.css, `data-live`): the frame budget belongs to the game.
  useEffect(() => {
    const root = document.documentElement
    root.setAttribute('data-live', '1')
    return () => root.removeAttribute('data-live')
  }, [])
  const ref = useRef<HTMLCanvasElement>(null)
  const getRef = useRef(getFrame)
  getRef.current = getFrame
  const themeRef = useRef(theme)
  themeRef.current = theme          // read by the animation loop, which rebuilds the layers when it changes (no remount, no restart)
  useEffect(() => {
    const canvas = ref.current!
    resetScene()
    live.loops++
    if (import.meta.env.DEV) (globalThis as unknown as { __sambaScene?: () => unknown }).__sambaScene = stats
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    scene.reduced = !!mq?.matches
    const onMq = () => { scene.reduced = !!mq?.matches }
    mq?.addEventListener?.('change', onMq)
    void Promise.all(['Manrope', 'Bungee', 'Monoton', 'Audiowide', 'Rubik Glitch'].map(f => document.fonts?.load(`40px "${f}"`))).catch(() => undefined)
    let raf = 0, layers: Layers | null = null, bw = 0, bh = 0, bdpr = 0, lastPausedDraw = 0, lt: ThemeId = themeRef.current
    let built = false, shaderFreed = false, frames3d = 0
    const loop = () => {
      live.frames++
      const frame = getRef.current()
      // while paused nothing moves, so redraw only a few times per second instead of every frame
      const skip = frame.paused && layers && lt === themeRef.current && performance.now() - lastPausedDraw < 250
      if (!skip) {
        if (frame.paused) lastPausedDraw = performance.now()
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const w = canvas.clientWidth, h = canvas.clientHeight
        if (w && h) {
          if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr) }
          if (!layers || bw !== w || bh !== h || lt !== themeRef.current || ((lt === 'aurora' || lt === 'cosmic') && bdpr !== dpr)) {
            const themeChanged = !built || lt !== themeRef.current
            freeLayers(layers)
            if (themeRef.current !== 'aurora') { releaseAuroraShader(); auroraStats.mode = 'none' }   // leaving Aurora frees its GPU context
            if (themeRef.current !== 'cosmic') { releaseCosmicShader(); cosmicStats.mode = 'none' }   // and so does leaving Cosmic
            if (themeRef.current !== 'ember') releaseGL('ember')   // and leaving a three.js theme frees its context
            if (themeRef.current !== 'aurora') releaseGL('aurora')
            if (themeRef.current !== 'cosmic') releaseGL('cosmic')
            lt = themeRef.current
            if (themeChanged) resetThemeState()                 // a new environment starts from its own state, not the previous one's phases and particles
            layers = buildTheme(lt, w, h, dpr, themeChanged ? 'theme' : 'resize'); bw = w; bh = h; bdpr = dpr
            built = true; shaderFreed = false; frames3d = 0
          }
          const ctx = canvas.getContext('2d')!
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, w, h)
          const d0 = performance.now()
          drawHighway(ctx, w, h, frame, layers)
          live.drawMs += (performance.now() - d0 - live.drawMs) * 0.05
          // The 2D Aurora / Cosmos sky owns a second WebGL context (its shader). While the three.js scene is drawing it is not needed:
          // free it (GPU memory, one context less), and rebuild it only if the three.js scene is lost or handed over.
          if (lt === 'aurora' || lt === 'cosmic') {
            if (glStats.mode === 'three') {
              if (!shaderFreed && ++frames3d > 60) { if (lt === 'aurora') { releaseAuroraShader(); auroraStats.mode = 'none' } else { releaseCosmicShader(); cosmicStats.mode = 'none' } shaderFreed = true }
            } else if (shaderFreed && glStats.mode === '2d') { freeLayers(layers); layers = null; shaderFreed = false; frames3d = 0 }   // rebuilt next frame (with its own sky shader)
          }
        }
      }
      raf = requestAnimationFrame(loop)
    }
    loop()
    return () => {            // leaving the Play page (or switching song) ends the loop and frees everything the scene held
      cancelAnimationFrame(raf); mq?.removeEventListener?.('change', onMq)
      live.loops--
      freeLayers(layers); releaseAuroraShader(); auroraStats.mode = 'none'; releaseCosmicShader(); cosmicStats.mode = 'none'; releaseGL()
      layers = null
      scene.parts.length = 0; scene.bands = []
    }
  }, [])
  return <canvas ref={ref} className="highway-canvas" />
}



