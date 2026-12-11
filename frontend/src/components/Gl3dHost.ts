/**
 * Owns the three.js scene (Gl3d.ts + one world + one track) of the theme being played. Lazy: nothing is downloaded until a three.js theme is built.
 * Highway.tsx asks `getGL(kind)` every frame: it returns null while the scene is not ready, and the 2D highway draws meanwhile.
 *
 * LIFECYCLE (one slot per theme; each slot is a small state machine)
 *
 *     idle --loadGL--> loading --ok--> ready --release--> idle
 *                         |              |
 *                         |              +-- context lost --> (waits for the browser to restore it) --> ready
 *                         |                                        |  not restored in time
 *                         v                                        v
 *                       failed <-----------------------------------+      failed is NOT final: choosing the theme again,
 *                         |                                                the "Retry 3D" button, or one automatic retry starts a fresh init
 *                         +--loadGL(kind, 'theme' | 'retry')--> loading
 *
 * What v6 got wrong, and this file fixes:
 *   - `failed` stayed failed for the whole session (releaseGL even skipped it). Now every failure carries a reason and a recovery path.
 *   - releasing a slot while its init was still running let the late result overwrite (and leak) a newer renderer. Every init now has a
 *     generation number; a result that is no longer current disposes itself.
 *   - a lost context disposed the scene at once and made the failure permanent. Now a lost context gets time to be restored.
 *   - the reasons were never visible. Every state change is recorded in `glDiag` and shown by Play.tsx (see GlStatusChip).
 */
import type { EmberGL, Gl3dKind } from './Gl3d'

export type GlFailCode = 'no-webgl' | 'import-failed' | 'init-error' | 'context-lost' | 'perf-fallback'
export type GlFailure = { kind: Gl3dKind; code: GlFailCode; message: string; at: number }
export type GlEvent = { at: number; kind: Gl3dKind | 'all'; what: string; detail?: string }
export type InitOpts = { /** true once this init is no longer wanted: the factory must stop and free what it made */ cancelled: () => boolean }
export type GlFactory = (kind: Gl3dKind, opts: InitOpts) => Promise<EmberGL>

/** Why a three.js scene could not be created or had to be given up. Thrown by Gl3d.createGL. */
export class GlInitError extends Error {
  constructor(public code: GlFailCode, message: string) { super(message); this.name = 'GlInitError' }
}

type State = 'idle' | 'loading' | 'ready' | 'failed'
type Slot = {
  gl: EmberGL | null; state: State
  gen: number                       // bumped by every release and every new init: an init whose number is stale throws its result away
  failure: GlFailure | null
  fails: number                     // consecutive failures since the last success
  lostAt: number                    // when the context was lost (0 = not lost)
  autoRetried: boolean
}
const mk = (): Slot => ({ gl: null, state: 'idle', gen: 0, failure: null, fails: 0, lostAt: 0, autoRetried: false })
const slots: Record<Gl3dKind, Slot> = { ember: mk(), aurora: mk(), cosmic: mk() }

export const glStats = { mode: 'none' as 'none' | 'three' | '2d' }
/** Retry and timing rules (exported so the tests read the same numbers). */
export const GL_RULES = { restoreWaitMs: 3000, retryCooldownMs: 2000, maxAutoFails: 3 }

export const hasGL3d = (kind: string): kind is Gl3dKind => kind === 'ember' || kind === 'aurora' || kind === 'cosmic'

// ---------------------------------------------------------------- diagnostics
const LOG_MAX = 60
export const glDiag = { events: [] as GlEvent[], last: null as GlFailure | null }
const listeners = new Set<() => void>()
/** Subscribe to status changes (state, failure reason, performance step). Returns the unsubscribe function. */
export function onGlStatus(f: () => void) { listeners.add(f); return () => { listeners.delete(f) } }
const notify = () => listeners.forEach(f => { try { f() } catch { /* a listener must never break the renderer */ } })
let now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
export function logGl(kind: Gl3dKind | 'all', what: string, detail?: string) {
  glDiag.events.push({ at: now(), kind, what, detail }); if (glDiag.events.length > LOG_MAX) glDiag.events.shift()
  if (!(globalThis as { __sbQuiet?: boolean }).__sbQuiet && typeof console !== 'undefined') console.info(`[3d:${kind}] ${what}${detail ? ' — ' + detail : ''}`)
  notify()
}
if (typeof globalThis !== 'undefined' && (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) (globalThis as unknown as { __sbGl?: unknown }).__sbGl = { slots, glDiag, glStats }

let factory: GlFactory = (kind, opts) => import('./Gl3d').then(m => m.createGL(kind, opts))

function fail(kind: Gl3dKind, code: GlFailCode, message: string) {
  const s = slots[kind]
  s.state = 'failed'; s.fails++
  s.failure = { kind, code, message, at: now() }
  glDiag.last = s.failure
  logGl(kind, `failed: ${code}`, message)
}

/** The current status of a theme's three.js scene, for the UI. */
export function glStatus(kind: Gl3dKind): { state: State | 'restoring'; failure: GlFailure | null; fails: number } {
  const s = slots[kind]
  return { state: s.state === 'ready' && s.lostAt ? 'restoring' : s.state, failure: s.failure, fails: s.fails }
}

export type LoadWhy = 'theme' | 'retry' | 'resize'
/**
 * Make sure the three.js scene of `kind` is loading or ready.
 *  'theme'  : the player chose / entered this theme. A failed scene is ALWAYS tried again.
 *  'retry'  : the "Retry 3D" button. Same as 'theme'.
 *  'resize' : a layout change or other housekeeping. A failed scene is retried only after a cool-down and only a few times in a row,
 *             so a window being dragged cannot start an init per mouse move.
 */
export function loadGL(kind: Gl3dKind, why: LoadWhy = 'resize') {
  const s = slots[kind]
  if (s.state === 'loading' || s.state === 'ready') return
  if (s.state === 'failed') {
    const explicit = why !== 'resize'
    // housekeeping never retries a performance hand-over (it would only run into the same slow frames again), and never retries in a tight loop
    if (!explicit && (s.failure?.code === 'perf-fallback' || s.fails >= GL_RULES.maxAutoFails || now() - (s.failure?.at ?? 0) < GL_RULES.retryCooldownMs)) return
    logGl(kind, 'retrying', `after ${s.failure?.code ?? 'failure'} (${why})`)
  }
  if (why !== 'resize') s.fails = 0
  const gen = ++s.gen
  s.state = 'loading'; s.failure = why === 'resize' ? s.failure : null
  notify()
  const cancelled = () => s.gen !== gen
  let p: Promise<EmberGL>
  try { p = factory(kind, { cancelled }) } catch (e) { p = Promise.reject(e) }
  p.then(g => {
    if (cancelled()) { g.dispose(); logGl(kind, 'discarded a stale init'); return }     // released or restarted while loading: free it, never let it replace a newer one
    s.gl = g; s.state = 'ready'; s.fails = 0; s.failure = null; s.lostAt = 0; s.autoRetried = false
    logGl(kind, 'ready')
  }).catch(e => {
    if (cancelled()) return
    const err = e instanceof GlInitError ? e : new GlInitError('init-error', e instanceof Error ? e.message : String(e))
    fail(kind, err.code, err.message)
  })
}

/** The scene for this frame, or null (2D draws). Also supervises a lost context and a performance hand-over. */
export function getGL(kind: Gl3dKind): EmberGL | null {
  const s = slots[kind]
  const g = s.gl
  if (!g) return null
  const lost = g.lost()
  if (!lost) {
    if (s.lostAt) { logGl(kind, 'WebGL context restored', `after ${Math.round(now() - s.lostAt)} ms`); s.lostAt = 0; notify() }
    return g
  }
  const why = g.failure()                                   // 'perf-fallback' (the governor gave up) or 'context-lost'
  if (why?.code === 'perf-fallback') {
    g.dispose(); s.gl = null; fail(kind, 'perf-fallback', why.message); s.autoRetried = true      // a performance hand-over is not retried on its own
    return null
  }
  if (!s.lostAt) { s.lostAt = now(); logGl(kind, 'WebGL context lost', 'waiting for the browser to restore it'); notify() }
  if (now() - s.lostAt > GL_RULES.restoreWaitMs) {          // the browser did not give the context back: rebuild from scratch (once, automatically)
    g.dispose(); s.gl = null; s.lostAt = 0
    fail(kind, 'context-lost', 'the browser did not restore the WebGL context')
    if (!s.autoRetried) { s.autoRetried = true; loadGL(kind, 'retry') }
  }
  return null
}

/**
 * Frees the scene of one theme (or all). Safe at any moment: a scene still loading is cancelled, and a failed one goes back to `idle`
 * (so choosing the theme again starts clean). Never leaves a renderer behind.
 */
export function releaseGL(kind?: Gl3dKind) {
  for (const k of Object.keys(slots) as Gl3dKind[]) {
    if (kind && k !== kind) continue
    const s = slots[k]
    const had = s.state !== 'idle'
    s.gen++                                                 // invalidates an init in flight
    s.gl?.dispose(); s.gl = null
    s.state = 'idle'; s.lostAt = 0
    if (had) logGl(k, 'released')
  }
  glStats.mode = 'none'
  notify()
}

/** Tests only: replace the factory (and optionally the clock) so the lifecycle can be exercised without a browser. */
export function __testHooks(o: { factory?: GlFactory; now?: () => number }) {
  if (o.factory) factory = o.factory
  if (o.now) now = o.now
}
export function __testReset() {
  for (const k of Object.keys(slots) as Gl3dKind[]) { const s = slots[k]; s.gen++; try { s.gl?.dispose() } catch { /* test double */ } Object.assign(s, mk(), { gen: s.gen }) }
  glDiag.events.length = 0; glDiag.last = null; glStats.mode = 'none'
}
