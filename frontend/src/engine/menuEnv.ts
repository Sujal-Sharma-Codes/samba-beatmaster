/**
 * Menu environments: the 3D backdrop behind every screen except gameplay (which has its own renderer).
 *
 * The backdrop follows the player's GAMEPLAY ENVIRONMENT (engine/themes.ts), so the menus and the game share one world:
 *   aurora -> Aurora Highway, cosmic -> Cosmic Bioluminescence, ember -> Ember Highway.
 * It is purely cosmetic and never touches the audio engine, the analysis, the chart or the scoring.
 *
 * "Menu effects" is a separate, saved setting so a slow laptop can switch the 3D backdrop down or off without touching the gameplay graphics quality:
 *   auto (default), high, medium, low, off (a static CSS backdrop; the interface is fully usable without WebGL).
 */
import type { Page } from '../types'
import type { AppearanceId } from './appearance'
import type { ThemeId } from './themes'

export type MenuEnv = ThemeId
export type MenuFxPref = 'auto' | 'high' | 'medium' | 'low' | 'off'
export type MenuFxLevel = 'high' | 'medium' | 'low'
export const MENU_FX_KEY = 'sb.menuFx'
export const MENU_FX_ORDER: MenuFxPref[] = ['auto', 'high', 'medium', 'low', 'off']

export const MENU_FX_LABELS: Record<MenuFxPref, { name: string; note: string }> = {
  auto:   { name: 'Auto',   note: 'Picks a level for this computer and steps down by itself if the backdrop ever drops frames.' },
  high:   { name: 'High',   note: 'Full detail: layered scenery, dense particles, up to 1.5x pixel ratio, 60 frames per second on the Home screen.' },
  medium: { name: 'Balanced', note: 'Fewer particles and a lower pixel ratio, 45 frames per second on Home. A good choice for integrated graphics.' },
  low:    { name: 'Performance', note: 'Minimal particles at native pixel ratio, 30 frames per second. The scenery is kept.' },
  off:    { name: 'Off',    note: 'No 3D backdrop: a static gradient and a CSS-only glow. Uses no graphics resources at all.' },
}

export type FxSpec = { dpr: number; maxPx: number; particles: number; fps: number; fpsIdle: number; layers: number }
export const FX_SPECS: Record<MenuFxLevel, FxSpec> = {
  high:   { dpr: 1.5, maxPx: 3_000_000, particles: 1500, fps: 60, fpsIdle: 30, layers: 3 },
  medium: { dpr: 1.25, maxPx: 1_700_000, particles: 700, fps: 45, fpsIdle: 24, layers: 3 },
  low:    { dpr: 1,   maxPx: 1_000_000, particles: 260, fps: 30, fpsIdle: 20, layers: 2 },
}

export const isMenuFxPref = (x: unknown): x is MenuFxPref => typeof x === 'string' && (MENU_FX_ORDER as string[]).includes(x)
export function readMenuFx(): MenuFxPref { try { const v = localStorage.getItem(MENU_FX_KEY); return isMenuFxPref(v) ? v : 'auto' } catch { return 'auto' } }
const listeners = new Set<(p: MenuFxPref) => void>()
export function setMenuFx(p: MenuFxPref) { try { localStorage.setItem(MENU_FX_KEY, p) } catch { /* storage unavailable */ } listeners.forEach(f => f(p)) }
export function onMenuFx(f: (p: MenuFxPref) => void) { listeners.add(f); return () => { listeners.delete(f) } }

/** The level Auto starts at: a modest machine (few cores or little memory) starts one step down. */
export function autoStartLevel(cores = (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 8) || 8, mem = (typeof navigator !== 'undefined' ? (navigator as unknown as { deviceMemory?: number }).deviceMemory : undefined) ?? 8): MenuFxLevel {
  return cores <= 4 || mem <= 4 ? 'medium' : 'high'
}
export const levelFor = (pref: MenuFxPref): MenuFxLevel | null => (pref === 'off' ? null : pref === 'auto' ? autoStartLevel() : pref)
export const stepDown = (l: MenuFxLevel): MenuFxLevel | null => (l === 'high' ? 'medium' : l === 'medium' ? 'low' : null)

/** Camera pose per screen: the backdrop glides between these when the page changes (a few units of movement, never a cut). `dim` darkens the scene behind busy screens. */
export type Pose = { x: number; y: number; z: number; yaw: number; pitch: number; fov: number; dim: number; busy: boolean }
export const POSES: Record<Page, Pose> = {
  home:     { x: 0,    y: 1.7, z: 7,   yaw: 0,     pitch: 0.06, fov: 56, dim: 0.00, busy: false },
  analyse:  { x: 0.6,  y: 1.3, z: 3.5, yaw: -0.05, pitch: 0.02, fov: 52, dim: 0.46, busy: true },
  play:     { x: 0,    y: 1.7, z: 7,   yaw: 0,     pitch: 0.06, fov: 56, dim: 0.5,  busy: true },
  results:  { x: 0,    y: 2.6, z: 5,   yaw: 0,     pitch: 0.13, fov: 58, dim: 0.34, busy: false },
  leaderboard: { x: 0, y: 2.1, z: 5.4, yaw: 0, pitch: 0.09, fov: 56, dim: 0.44, busy: false },
  library:  { x: 2.2,  y: 1.6, z: 5.5, yaw: -0.14, pitch: 0.05, fov: 54, dim: 0.40, busy: false },
  settings: { x: -2.2, y: 1.5, z: 5.5, yaw: 0.14,  pitch: 0.04, fov: 54, dim: 0.42, busy: false },
  battle:   { x: 0,    y: 1.9, z: 6,   yaw: 0,     pitch: 0.05, fov: 56, dim: 0.46, busy: true },
}

/** Per-environment colours: used by the 3D scene AND, as CSS variables on <html data-env>, by the interface (ember.css / menu.css). */
export type EnvPalette = { top: string; mid: string; horizon: string; ground: string; a: string; b: string; c: string; ridge: [string, string, string] }
export const ENV: Record<MenuEnv, EnvPalette> = {
  aurora: { top: '#04091c', mid: '#0a2a52', horizon: '#1a6a86', ground: '#06142a', a: '#5dffd0', b: '#8ad7ff', c: '#b08cff', ridge: ['#0a1c3c', '#10305a', '#1a4872'] },
  cosmic: { top: '#06041a', mid: '#2a0c5c', horizon: '#7a2aa8', ground: '#0a0620', a: '#35e8ff', b: '#ff4fc8', c: '#a66cff', ridge: ['#160a38', '#220f52', '#341570'] },
  ember:  { top: '#0a0302', mid: '#3a0d05', horizon: '#ff5a00', ground: '#120604', a: '#ff7a18', b: '#ffc65c', c: '#ff3a1a', ridge: ['#160604', '#240a06', '#38100a'] },
}
export const ENV_NAMES: Record<MenuEnv, string> = { aurora: 'Aurora Highway', cosmic: 'Cosmic Bioluminescence', ember: 'Ember Highway' }

/** Bass and overall level (0..1) from a byte frequency spectrum (the menu soundtrack's analyser). Pure, so it is unit-tested. */
export function levelsFromSpectrum(bins: ArrayLike<number>, sampleRate: number, fftSize: number): { bass: number; level: number } {
  const hz = sampleRate / fftSize
  const lo = Math.max(1, Math.round(30 / hz)), hi = Math.max(lo + 1, Math.round(160 / hz))
  let b = 0, n = 0
  for (let i = lo; i <= hi && i < bins.length; i++) { b += bins[i]; n++ }
  const top = Math.min(bins.length, Math.round(6000 / hz)); let s = 0
  for (let i = lo; i < top; i++) s += bins[i]
  return { bass: n ? b / n / 255 : 0, level: top > lo ? s / (top - lo) / 255 : 0 }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// THE LOOK: one resolver decides what the 3D scene AND the interface chrome use, for every (appearance, environment) pair.
//
//   world    = the player's gameplay ENVIRONMENT. It decides the sky, terrain, props and particles, under both appearances.
//   chrome   = the APPEARANCE decides the interface accent (rail, logo, pills, buttons, glass tint):
//                Cosmic Violet -> the accent of the environment (the original v6 behaviour, unchanged),
//                Ember Flow    -> molten orange / amber / red-orange, whatever the environment is.
//   cast     = under Ember Flow a faint warm light is cast on a world that is not Ember: the horizon haze, the ground and the far ridges lean
//              a little towards the ember palette, so the glass and the scene read as one lit space. The sky colours that give a world its
//              identity (aurora curtains, nebula, lava) are NOT touched, so Aurora stays green and Cosmic stays violet.
// Nothing here ever turns the 3D scene off: "Menu effects: Off" and a genuine WebGL failure are the only two ways it goes away.
// ---------------------------------------------------------------------------------------------------------------------------------
export const APPEARANCE_CAST = 0.22

const rgbOf = (h: string): [number, number, number] => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] }
const hexOf = (c: number[]) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
/** Linear blend of two #rrggbb colours (t = 0 -> a, t = 1 -> b). */
export function mixHex(a: string, b: string, t: number): string { const x = rgbOf(a), y = rgbOf(b); return hexOf(x.map((v, i) => v + (y[i] - v) * t)) }

/** Glass tokens per environment (previously only in menu.css); `rgb` is the accent as "r,g,b" for rgba(var(--env-rgb), .x). */
export type Chrome = { a: string; b: string; c: string; rgb: string; glassBg: string; glassStrong: string; glassLine: string; glassHi: string }
export const CHROME: Record<MenuEnv, Chrome> = {
  aurora: { a: '#5dffd0', b: '#8ad7ff', c: '#b08cff', rgb: '93,255,208', glassBg: 'rgba(6,18,40,.5)', glassStrong: 'rgba(5,14,32,.76)', glassLine: 'rgba(170,230,255,.16)', glassHi: 'rgba(255,255,255,.07)' },
  cosmic: { a: '#35e8ff', b: '#ff4fc8', c: '#a66cff', rgb: '166,108,255', glassBg: 'rgba(14,8,40,.52)', glassStrong: 'rgba(10,6,30,.76)', glassLine: 'rgba(200,170,255,.16)', glassHi: 'rgba(255,255,255,.07)' },
  ember:  { a: '#ff7a18', b: '#ffc65c', c: '#ff3a1a', rgb: '255,122,24', glassBg: 'rgba(20,8,4,.54)', glassStrong: 'rgba(14,6,3,.78)', glassLine: 'rgba(255,170,100,.17)', glassHi: 'rgba(255,255,255,.07)' },
}

export type MenuLook = { appearance: AppearanceId; world: MenuEnv; scene: EnvPalette; chrome: Chrome; key: string }
export function resolveMenuLook(appearance: AppearanceId, world: MenuEnv): MenuLook {
  const base = ENV[world]
  const warm = appearance === 'ember' && world !== 'ember'
  const e = ENV.ember, k = APPEARANCE_CAST
  const scene: EnvPalette = warm
    ? { ...base, horizon: mixHex(base.horizon, e.horizon, k), ground: mixHex(base.ground, e.ground, k), ridge: base.ridge.map((r, i) => mixHex(r, e.ridge[i], k)) as [string, string, string] }
    : base
  const chrome = appearance === 'ember' ? CHROME.ember : CHROME[world]
  return { appearance, world, scene, chrome, key: `${appearance}|${world}` }
}

/** CSS custom properties for a look (set on <html>; menu.css registers them so the change animates). */
export function lookVars(l: MenuLook): Record<string, string> {
  const c = l.chrome, s = l.scene
  return { '--env-a': c.a, '--env-b': c.b, '--env-c': c.c, '--env-rgb': c.rgb, '--env-top': s.top, '--env-mid': s.mid, '--env-hor': s.horizon,
    '--glass-bg': c.glassBg, '--glass-bg-strong': c.glassStrong, '--glass-line': c.glassLine, '--glass-hi': c.glassHi }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// STATUS + RECOVERY of the 3D menu. A failure is never silent and never permanent: it is shown (chip + Settings), retried by itself where that
// makes sense, and can always be retried by hand. Pure rules here so they are unit-tested.
// ---------------------------------------------------------------------------------------------------------------------------------
export type MenuFailCode = 'no-webgl' | 'import-failed' | 'init-error' | 'context-lost'
export type MenuStatus = { state: 'off' | 'loading' | 'on' | 'restoring' | 'failed'; code?: MenuFailCode; level?: MenuFxLevel; tries: number }
export const MENU_FAIL_TEXT: Record<MenuFailCode, string> = {
  'no-webgl': 'WebGL is not available in this browser',
  'import-failed': 'the 3D engine could not be loaded',
  'init-error': 'the 3D scene could not be built',
  'context-lost': 'the graphics context was lost',
}
export const MENU_RULES = { restoreWaitMs: 3000, autoRetryDelayMs: 2000, maxAutoRetries: 3, stableAfterMs: 20000 }

/** What to do after a failure: retry by itself (a lost context usually comes back), or wait for the player (no WebGL will not fix itself). */
export function menuRetryPlan(code: MenuFailCode, autoTries: number): 'auto' | 'manual' {
  return code === 'context-lost' && autoTries < MENU_RULES.maxAutoRetries ? 'auto' : 'manual'
}
/** Moving to another screen is a natural moment to try again, except where WebGL is simply absent or the budget is spent. */
export function retryOnNavigate(code: MenuFailCode, tries: number): boolean { return code !== 'no-webgl' && tries < MENU_RULES.maxAutoRetries + 2 }

let status: MenuStatus = { state: 'loading', tries: 0 }
const sl = new Set<() => void>()
let retryFn: (() => void) | null = null
export const menuStatus = () => status
export function setMenuStatus(s: MenuStatus) { status = s; sl.forEach(f => f()) }
export function onMenuStatus(f: () => void) { sl.add(f); return () => { sl.delete(f) } }
export function registerMenuRetry(f: (() => void) | null) { retryFn = f }
export function retryMenu() { retryFn?.() }
