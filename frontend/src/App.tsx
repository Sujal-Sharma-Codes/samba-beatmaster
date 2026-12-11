import { Activity, AudioLines, Award, BarChart3, Gamepad2, Trophy, Home as HomeIcon, Library as LibIcon, Settings as Cog, Swords, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { StoreProvider, useStore } from './store'
import type { Page } from './types'
import { HomePage } from './pages/Home'
import { AnalysePage } from './pages/Analyse'
import { PlayPage } from './pages/Play'
import { ResultsPage } from './pages/Results'
import { LibraryPage } from './pages/Library'
import { SettingsPage } from './pages/Settings'
import { LeaderboardPage } from './pages/Leaderboard'
import { AudioControls } from './components/AudioControls'
import { MenuBackdrop } from './components/menu/MenuBackdrop'
import { IdentityGate } from './components/IdentityGate'
import { TasksModal } from './components/TasksModal'
import { TASKS } from './engine/progression'
import { progressionStore, useProgress } from './engine/progressionStore'
import { useProfile } from './engine/profileStore'
import { ui } from './engine/uiAudio'
import { sceneForPage, transitionSound } from './engine/audioScenes'
import { browserSlot, captureInviteFromBrowser, clearInvite, peekInvite } from './engine/pendingInvite'

// A QR / invitation link (?battleRoom=CODE) is moved out of the address bar right away, so a refresh can never repeat it.
captureInviteFromBrowser()

// Online Battle (and its Socket.IO client) is loaded only when that page is opened: single-player never fetches it.
const BattlePage = lazy(() => import('./pages/Battle'))

const NAV: [Page, string, typeof HomeIcon, string][] = [
  ['home', 'Home', HomeIcon, 'Home'], ['analyse', 'Analyse', Activity, 'Analyse'], ['play', 'Play', Gamepad2, 'Play'],
  ['results', 'Results', BarChart3, 'Results'], ['leaderboard', 'Leaderboard', Trophy, 'Ranks'], ['library', 'Library', LibIcon, 'Library'], ['battle', 'Online Battle', Swords, 'Battle'], ['settings', 'Settings', Cog, 'Settings'],
]

function Brand() {
  return <div className="brand" title="Samba Beatmaster" role="img" aria-label="Samba Beatmaster"><div className="brand-mark"><AudioLines size={22} /></div></div>
}

function Shell({ children }: { children: ReactNode }) {
  const { page, setPage, track, backendUp, busy, error, clearError, battleActive } = useStore()
  const [tasksOpen, setTasksOpen] = useState(false)
  const { level, completedCount, toast } = useProgress()
  const needsTrack = (p: Page) => (p === 'analyse' || p === 'play' || p === 'results') && !track
  const idx = Math.max(0, NAV.findIndex(n => n[0] === page))
  return (
    <div className="app" data-page={page}>
      <MenuBackdrop />
      <aside className="sidebar rail">
        <Brand />
        <nav aria-label="Main" style={{ ['--idx' as string]: idx }}>
          <i className="rail-pill" aria-hidden="true" />
          {NAV.map(([id, label, Icon, short]) => (
            <button key={id} className={`nav-item ${page === id ? 'active' : ''}`} onClick={() => setPage(id)} aria-current={page === id ? 'page' : undefined} aria-label={label}
              disabled={battleActive && id !== 'battle'} title={battleActive && id !== 'battle' ? 'Finish or leave the battle first' : label}>
              <Icon size={19} /><span>{short}</span>
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <button
            className="rail-level-pill"
            onClick={() => setTasksOpen(true)}
            disabled={battleActive}
            style={{ ['--lvl-col' as string]: level.color, ['--lvl-glow' as string]: level.glow }}
            title={`${level.name} (${completedCount}/${TASKS.length} tasks) — Open progression & tasks`}
          >
            <Award size={15} style={{ color: level.color }} />
            <b>{level.name}</b>
            <small>{completedCount}/{TASKS.length}</small>
          </button>
          <AudioControls />
          <div className="engine-state" data-up={backendUp === true} title={backendUp === null ? 'Checking engine' : backendUp ? 'Analysis engine online' : 'Analysis engine offline'}>
            <i /><span className="sr-only">{backendUp === null ? 'Checking engine' : backendUp ? 'Analysis engine online' : 'Analysis engine offline'}</span>
          </div>
        </div>
      </aside>
      <main className="main">
        {error && <div className="banner error" role="alert"><span>{error}</span><button onClick={clearError} aria-label="Dismiss"><X size={16} /></button></div>}
        {toast && (
          <div className="prog-toast" role="status" style={{ ['--lvl-col' as string]: toast.leveledUpTo?.color ?? level.color }}>
            <Award size={18} style={{ color: toast.leveledUpTo?.color ?? level.color }} />
            <div className="pt-copy">
              <b>{toast.leveledUpTo ? `Level Up: ${toast.leveledUpTo.name}!` : `Task${toast.tasks.length > 1 ? 's' : ''} Completed!`}</b>
              <span className="muted small">{toast.tasks.map(t => t.title).join(' · ') || toast.leveledUpTo?.tagline}</span>
            </div>
            <button className="btn ghost" onClick={() => { progressionStore.dismissToast(); setTasksOpen(true) }}>View</button>
            <button className="icon-btn" onClick={() => progressionStore.dismissToast()} aria-label="Dismiss progress notification"><X size={15} /></button>
          </div>
        )}
        {busy && (
          <div className="overlay" role="status">
            <div className="spinner" />
            <h2>{busy.kind === 'analysing' ? 'Analysing' : 'Opening'} {busy.name}</h2>
            <p>{busy.kind === 'analysing'
              ? 'Decoding audio, tracking beats, measuring energy and clustering intensity. A 3-minute song usually takes 10–40 seconds.'
              : 'Loading the saved analysis and audio.'}</p>
          </div>
        )}
        <div className="page-enter" key={page}>{needsTrack(page) ? <NeedTrack /> : children}</div>
      </main>
      <TasksModal open={tasksOpen} onClose={() => setTasksOpen(false)} />
    </div>
  )
}

function NeedTrack() {
  const { setPage } = useStore()
  return (
    <div className="empty">
      <h1>No song loaded</h1>
      <p>Load a song on the Home page, or pick one from the Library.</p>
      <div className="row"><button className="btn primary" onClick={() => setPage('home')}>Go to Home</button><button className="btn" onClick={() => setPage('library')}>Open Library</button></div>
    </div>
  )
}

/** Application-level audio wiring: the launch attempt, the music scene of the current screen, and the screen-change sounds. */
function useAudioBindings(page: Page) {
  const prev = useRef<Page | null>(null)
  useEffect(() => { ui.install(); ui.attemptOnLaunch() }, [])
  useEffect(() => { if (page !== 'battle') ui.setScene(sceneForPage(page)) }, [page])   // the battle page chooses its own level
  useEffect(() => {
    const from = prev.current
    prev.current = page
    if (from === null || from === page) return                                          // first render, or a StrictMode re-run
    if (ui.recentlyPlayed('analysisDone', 1500)) return                                  // the analysis chime already marks this change
    ui.play(transitionSound(from, page))
  }, [page])
}

function Router() {
  const { page } = useStore()
  useAudioBindings(page)
  return (
    <Shell>
      {page === 'home' && <HomePage />}
      {page === 'analyse' && <AnalysePage />}
      {page === 'play' && <PlayPage />}
      {page === 'results' && <ResultsPage />}
      {page === 'library' && <LibraryPage />}
      {page === 'battle' && <Suspense fallback={<div className="empty"><p className="muted">Loading Online Battle…</p></div>}><BattlePage /></Suspense>}
      {page === 'leaderboard' && <LeaderboardPage />}
      {page === 'settings' && <SettingsPage />}
    </Shell>
  )
}

/** After the identity screen: a pending invitation opens the Online Battle join screen (the code is prefilled there; the guest presses JOIN). */
function InviteRouter({ locked }: { locked: boolean }) {
  const { setPage, battleActive } = useStore()
  const routed = useRef(false)                           // open the join screen once; afterwards the player navigates freely
  useEffect(() => {
    if (locked || routed.current) return                 // first-time identity setup comes first
    const inv = peekInvite(browserSlot)
    if (!inv) return
    routed.current = true
    if (battleActive) { clearInvite(browserSlot); return }        // already in a battle: never disturb it
    setPage('battle')
  }, [locked, battleActive, setPage])
  return null
}

/** Everything behind the identity screen is inert (not clickable, not focusable) until the player has continued. */
function Root() {
  const { profile, welcomed } = useProfile()
  const locked = !profile || !welcomed
  return (
    <>
      <div className="app-lock" {...(locked ? ({ inert: '', 'aria-hidden': true } as Record<string, unknown>) : {})}><Router /></div>
      <InviteRouter locked={locked} />
      <IdentityGate />
    </>
  )
}

export function App() { return <StoreProvider><Root /></StoreProvider> }
