import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import * as api from './api'
import { engine } from './engine/audio'
import { ui } from './engine/uiAudio'
import { modeFromTap } from './engine/analysis'
import { THEME_STORAGE_KEY, resolveStoredTheme } from './engine/themes'
import type { ThemeId } from './engine/themes'
import { APPEARANCE_STORAGE_KEY, appearanceFromStorage, applyAppearance } from './engine/appearance'
import type { AppearanceId } from './engine/appearance'
import { progressionStore } from './engine/progressionStore'
import type { HighlightRange } from './engine/highlight'
import type { ChartMode, Difficulty, Variety, LibraryMeta, Page, RunResult, Track } from './types'

type Store = {
  page: Page; setPage: (p: Page) => void
  track: Track | null
  library: LibraryMeta[]; libraryBytes: number; refreshLibrary: () => Promise<void>
  backendUp: boolean | null
  busy: { kind: 'analysing' | 'loading'; name: string; since: number } | null
  error: string | null; clearError: () => void
  openTrack: (id: string, then?: Page) => Promise<void>
  analyseFile: (f: File) => Promise<void>
  removeTrack: (id: string) => Promise<void>
  wipeLibrary: () => Promise<void>
  mode: ChartMode; setMode: (m: ChartMode) => void
  difficulty: Difficulty; setDifficulty: (d: Difficulty) => void
  calibrationMs: number; setCalibrationMs: (n: number) => void
  variety: Variety; setVariety: (v: Variety) => void
  voiceOn: boolean; setVoiceOn: (v: boolean) => void
  theme: ThemeId; setTheme: (t: ThemeId) => void     // cosmetic gameplay environment; saved on this computer only
  appearance: AppearanceId; setAppearance: (a: AppearanceId) => void   // look of the whole interface (Cosmic Violet / Ember Flow); separate from the environment
  replaySeed: number; setReplaySeed: (n: number) => void
  playRange: HighlightRange | null; setPlayRange: (r: HighlightRange | null) => void   // Highlight Mode: the section to play (null = the full song)
  result: RunResult | null; setResult: (r: RunResult | null) => void
  updateMeta: (m: LibraryMeta) => void
  battleActive: boolean; setBattleActive: (b: boolean) => void   // a live online match: the sidebar is locked so it cannot be left by accident
}

const Ctx = createContext<Store>(null as unknown as Store)
export const useStore = () => useContext(Ctx)

const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d } catch { return d } }
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* storage unavailable */ } }

export function StoreProvider({ children }: { children: ReactNode }) {
  const [page, setPage] = useState<Page>('home')
  const [track, setTrack] = useState<Track | null>(null)
  const [library, setLibrary] = useState<LibraryMeta[]>([])
  const [libraryBytes, setBytes] = useState(0)
  const [backendUp, setUp] = useState<boolean | null>(null)
  const [busy, setBusy] = useState<Store['busy']>(null)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<ChartMode>('normal')
  const [difficulty, setDifficultyS] = useState<Difficulty>(() => load('sb.difficulty', 'normal'))
  const [calibrationMs, setCalS] = useState<number>(() => load('sb.cal', 0))
  const [variety, setVarietyS] = useState<Variety>(() => load('sb.variety', 'fixed'))
  const [voiceOn, setVoiceS] = useState<boolean>(() => load('sb.voice', true))
  const [theme, setThemeS] = useState<ThemeId>(() => {
    const r = resolveStoredTheme(load(THEME_STORAGE_KEY, null))          // Sunset (retired in V7.1) becomes Cosmos; the corrected value is saved straight away
    if (r.migrated) save(THEME_STORAGE_KEY, r.id)
    return r.id
  })
  const [appearance, setAppearanceS] = useState<AppearanceId>(() => appearanceFromStorage(load(APPEARANCE_STORAGE_KEY, null)))
  const [replaySeed, setReplayS] = useState<number>(() => load('sb.replaySeed', 4821))
  const [result, setResult] = useState<RunResult | null>(null)
  const [battleActive, setBattleActive] = useState(false)
  const [playRange, setPlayRange] = useState<HighlightRange | null>(null)

  const refreshLibrary = useCallback(async () => {
    try {
      const r = await api.listLibrary()
      setLibrary(r.items); setBytes(r.size_bytes); setUp(true)
    } catch { setUp(false) }
  }, [])

  useEffect(() => { applyAppearance(appearance) }, [appearance])

  useEffect(() => {
    void refreshLibrary()
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') void api.health().then(setUp) }, 8000)
    return () => clearInterval(id)
  }, [refreshLibrary])

  const openTrack = useCallback(async (id: string, then: Page = 'analyse') => {
    setError(null)
    setBusy({ kind: 'loading', name: library.find(l => l.id === id)?.name ?? 'track', since: Date.now() })
    try {
      engine.ensure()
      const t = await api.getTrack(id)
      await engine.load(id, api.audioUrl(id))
      setTrack(t); setPlayRange(null); setMode(modeFromTap(t.analysis.tempo.bpm, t.meta.tap_bpm)); setResult(null); setPage(then)
    } catch (e) { setError((e as Error).message) } finally { setBusy(null) }
  }, [library])

  const analyseFile = useCallback(async (f: File) => {
    setError(null)
    engine.ensure()
    setBusy({ kind: 'analysing', name: f.name, since: Date.now() })
    ui.play('analysisStart')
    try {
      const a = await api.uploadSong(f, () => setBusy({ kind: 'analysing', name: f.name + '  (re-reading with the browser decoder)', since: Date.now() }))
      const id = a.library_id!
      await engine.load(id, api.audioUrl(id))
      const lib = await api.listLibrary()
      setLibrary(lib.items); setBytes(lib.size_bytes)
      const meta = lib.items.find(m => m.id === id)!
      progressionStore.onSongAnalysed(id, meta.name, !!meta.builtin)
      ui.play('analysisDone')
      setTrack({ meta, analysis: a }); setPlayRange(null); setMode('normal'); setResult(null); setPage('analyse')
    } catch (e) {
      const m = (e as Error).message
      setError(m === 'Failed to fetch' ? 'The analysis service is not running. Start it with run_web.sh (or run_web.bat), then try again.' : m)
    } finally { setBusy(null) }
  }, [])

  const removeTrack = useCallback(async (id: string) => {
    await api.deleteTrack(id)
    if (track?.meta.id === id) { engine.unload(); setTrack(null) }
    await refreshLibrary()
  }, [track, refreshLibrary])

  const wipeLibrary = useCallback(async () => {
    await api.clearLibrary()
    if (track && !track.meta.builtin) { engine.unload(); setTrack(null) }
    await refreshLibrary()
  }, [track, refreshLibrary])

  const updateMeta = useCallback((m: LibraryMeta) => {
    setLibrary(l => l.map(x => (x.id === m.id ? m : x)))
    setTrack(t => (t && t.meta.id === m.id ? { ...t, meta: m } : t))
  }, [])

  const value = useMemo<Store>(() => ({
    page, setPage, track, library, libraryBytes, refreshLibrary, backendUp, busy, error, clearError: () => setError(null),
    openTrack, analyseFile, removeTrack, wipeLibrary, mode, setMode,
    difficulty, setDifficulty: d => { setDifficultyS(d); save('sb.difficulty', d) },
    calibrationMs, setCalibrationMs: n => { setCalS(n); save('sb.cal', n) },
    variety, setVariety: v => { setVarietyS(v); save('sb.variety', v) },
    voiceOn, setVoiceOn: v => { setVoiceS(v); save('sb.voice', v) },
    theme, setTheme: t => { const k = resolveStoredTheme(t).id; setThemeS(k); save(THEME_STORAGE_KEY, k) },
    appearance, setAppearance: (a: AppearanceId) => { const k = appearanceFromStorage(a); applyAppearance(k); setAppearanceS(k); save(APPEARANCE_STORAGE_KEY, k) },
    replaySeed, setReplaySeed: n => { const k = Math.max(0, Math.min(999999, Math.floor(n) || 0)); setReplayS(k); save('sb.replaySeed', k) },
    playRange, setPlayRange, result, setResult, updateMeta, battleActive, setBattleActive,
  }), [playRange, battleActive, theme, appearance, variety, voiceOn, replaySeed, page, track, library, libraryBytes, refreshLibrary, backendUp, busy, error, openTrack, analyseFile, removeTrack, wipeLibrary, mode, difficulty, calibrationMs, result, updateMeta])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
