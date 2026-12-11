/**
 * Graphics quality for the three.js worlds. Four presets, one preference (auto / ultra / high / medium / low) kept in localStorage. Shown to the
 * player as Ultra / High / Balanced / Performance; the stored keys stay ultra / high / medium / low so an existing setting keeps working
 * ("balanced" and "performance" are accepted as aliases of medium and low).
 * Since V7.1 a preset changes WHAT is drawn as well as how sharp: see GfxFeatures (scenery density, particle budget, atmosphere layers,
 * level-of-detail distance, costlier shader extras).
 * 'auto' starts on High (native resolution) and the frame-rate governor in Gl3d.ts steps it down (ultra -> high -> medium -> low -> a dynamic
 * resolution scale) if the machine cannot keep up; the 2D highway takes over only for a severe, sustained drop at the cheapest picture.
 * A chosen preset is the starting point; the governor still protects against an unplayable frame rate.
 * Nothing here touches gameplay: it only changes how many pixels the 3D picture is drawn with.
 */
export type GfxLevel = 'ultra' | 'high' | 'medium' | 'low'
export type GfxPref = 'auto' | GfxLevel
/** What a preset draws. Worlds build everything once at full capacity and then read these LIVE (the engine changes them when the preset changes). */
export type GfxFeatures = {
  /** 0..1: share of the scenery instances (trees, rocks, crystals, flora, ice) that is drawn */ detail: number
  /** 0..1: share of the particle budget (snow, spores, embers, ash) that is drawn */ particles: number
  /** 1..3: atmosphere layers (1 = base fog only; 2 adds ground mist / a second particle layer; 3 adds the farthest layers and volumetric extras) */ layers: number
  /** multiplier of the distance up to which the detailed (near) model of a tree or rock is used */ lod: number
  /** costlier shader extras on (extra aurora/nebula octaves, shimmer, fine surface detail) */ rich: boolean
}
export type GfxPreset = {
  /** highest pixel ratio the 3D canvas uses (it never exceeds the 2D game canvas's own ratio, so the picture is copied 1:1) */ dpr: number
  /** most pixels the 3D canvas draws; above it the picture is scaled down to fit */ maxPx: number
  /** world layer (sky, mountains, trees, ground) size relative to the 3D canvas */ worldK: number
  /** MSAA samples on the world layer (0 = off) */ samples: number
  /** world re-render interval in ms (the road and notes render every frame) */ worldGapMs: number
  /** edge-preserving sharpening applied when the world layer is copied up to the canvas (0 = off) */ sharpen: number
  /** the scene content this preset draws */ features: GfxFeatures
}
export const GFX_PRESETS: Record<GfxLevel, GfxPreset> = {
  ultra:  { dpr: 2,    maxPx: 8_300_000, worldK: 1.00, samples: 4, worldGapMs: 25, sharpen: 0, features: { detail: 1.00, particles: 1.00, layers: 3, lod: 1.35, rich: true } },
  high:   { dpr: 1.5,  maxPx: 2_400_000, worldK: 1.00, samples: 4, worldGapMs: 33, sharpen: 0, features: { detail: 0.85, particles: 0.80, layers: 2, lod: 1.00, rich: true } },
  medium: { dpr: 1.25, maxPx: 2_000_000, worldK: 0.80, samples: 2, worldGapMs: 33, sharpen: 0.20, features: { detail: 0.60, particles: 0.55, layers: 2, lod: 0.80, rich: false } },
  low:    { dpr: 1,    maxPx:   900_000, worldK: 0.55, samples: 0, worldGapMs: 40, sharpen: 0.30, features: { detail: 0.35, particles: 0.30, layers: 1, lod: 0.60, rich: false } },
}
export const GFX_ORDER: GfxLevel[] = ['ultra', 'high', 'medium', 'low']
export const GFX_STORAGE_KEY = 'sb.gfx3d'
export const GFX_LABELS: Record<GfxPref, { name: string; note: string }> = {
  auto:   { name: 'Auto', note: 'Starts at High (native resolution) and lowers itself if the game stutters.' },
  ultra:  { name: 'Ultra', note: 'Everything: the densest scenery, all particles, three atmosphere layers, the finest detail, and up to 2x the screen pixel ratio. Needs a good graphics card.' },
  high:   { name: 'High', note: 'Native-resolution picture with the full scenery; slightly thinner particles and two atmosphere layers.' },
  medium: { name: 'Balanced', note: 'About 60 % of the scenery and half the particles, simpler shaders. Balanced for ordinary laptops.' },
  low:    { name: 'Performance', note: 'About a third of the scenery, few particles, no extra layers, lower resolution. Smoothest on older or integrated graphics. Notes and the road are drawn exactly the same.' },
}

const isPref = (x: unknown): x is GfxPref => x === 'auto' || x === 'ultra' || x === 'high' || x === 'medium' || x === 'low'
const ALIASES: Record<string, GfxPref> = { balanced: 'medium', performance: 'low' }
/** A stored value (current key, display-name alias, or damaged) as a preference; anything unknown is Auto. */
export function parseGfxPref(v: unknown): GfxPref {
  const k = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return isPref(k) ? k : ALIASES[k] ?? 'auto'
}
export function readGfxPref(): GfxPref {
  try { return parseGfxPref(localStorage.getItem(GFX_STORAGE_KEY)) } catch { return 'auto' }
}
export const startLevel = (p: GfxPref): GfxLevel => (p === 'auto' ? 'high' : p)
/** The live feature set the worlds read. Gl3d copies the active preset's features into it, so a preset change is felt without rebuilding a world. */
export const gfxFeatures: GfxFeatures = { ...GFX_PRESETS.high.features }

/** What the engine is doing right now (read by tests and debug overlays). */
export const gfxStats = { pref: 'auto' as GfxPref, level: 'high' as GfxLevel, canvasW: 0, canvasH: 0, worldW: 0, worldH: 0, pixelRatio: 1, bufferW: 0, bufferH: 0, samples: 0, maxAniso: 0, gpu: '', fps: 0, dyn: 1 }
// dev builds only: lets a test or the debug overlay read the real renderer numbers
if (import.meta.env?.DEV) (globalThis as unknown as { __sbGfx?: unknown }).__sbGfx = gfxStats

const listeners = new Set<(p: GfxPref) => void>()
export function setGfxPref(p: GfxPref) {
  try { localStorage.setItem(GFX_STORAGE_KEY, p) } catch { /* private mode: the choice lasts until reload */ }
  gfxStats.pref = p
  listeners.forEach(f => f(p))
}
export function onGfxPref(f: (p: GfxPref) => void) { listeners.add(f); return () => { listeners.delete(f) } }

// dev / test hook: the browser tests read the live feature set to prove that a preset really changes what is drawn
if (typeof globalThis !== 'undefined' && (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) (globalThis as unknown as { __sbFx?: GfxFeatures }).__sbFx = gfxFeatures
