/** Pure audio preference helpers (no browser APIs), shared by the manager and the Node checks. */
export type Scene = 'menu' | 'lobby' | 'silent'
export type AudioPrefs = { musicOn: boolean; musicVolume: number; sfxVolume: number; muted: boolean }

export const PREFS_KEY = 'sb.audio'
export const DEFAULT_PREFS: AudioPrefs = { musicOn: true, musicVolume: 0.6, sfxVolume: 0.85, muted: false }
/** how loud the soundtrack sits in each scene, relative to the music volume setting */
export const SCENE_LEVEL: Record<Scene, number> = { menu: 1, lobby: 0.45, silent: 0 }
export const taper = (v: number) => v * v                          // slider position -> gain (ears are logarithmic)
export const clamp01 = (n: unknown, d: number) => (typeof n === 'number' && isFinite(n) ? Math.min(1, Math.max(0, n)) : d)

export function parsePrefs(raw: string | null): AudioPrefs {
  try {
    const o = raw ? JSON.parse(raw) : {}
    return {
      musicOn: typeof o.musicOn === 'boolean' ? o.musicOn : DEFAULT_PREFS.musicOn,
      musicVolume: clamp01(o.musicVolume, DEFAULT_PREFS.musicVolume),
      sfxVolume: clamp01(o.sfxVolume, DEFAULT_PREFS.sfxVolume),
      muted: typeof o.muted === 'boolean' ? o.muted : DEFAULT_PREFS.muted,
    }
  } catch { return { ...DEFAULT_PREFS } }
}
