/**
 * Renderer lifecycle (components/Gl3dHost.ts): failed scenes are recoverable, stale async inits cannot leak or overwrite a newer scene,
 * a lost context gets time to come back, and switching themes over and over can never disable 3D. Needs no browser (the scene is a test double).
 * Run: npm run check:gl
 */
import { GL_RULES, GlInitError, __testHooks, __testReset, getGL, glDiag, glStatus, hasGL3d, loadGL, releaseGL } from '../src/components/Gl3dHost'
import type { EmberGL, Gl3dKind } from '../src/components/Gl3d'
;(globalThis as { __sbQuiet?: boolean }).__sbQuiet = true

let pass = 0, fail = 0
const ok = (name: string, cond: boolean, detail?: unknown) => { if (cond) { pass++; console.log('  ok  ', name) } else { fail++; console.log('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }

let clock = 1000
let created = 0, disposed = 0
type Fake = EmberGL & { kind: Gl3dKind; lostFlag: 'none' | 'context' | 'perf'; isDisposed: boolean }
const fakes: Fake[] = []
type Pending = { resolve: (g: Fake) => void; reject: (e: unknown) => void; kind: Gl3dKind; cancelled: () => boolean }
let pending: Pending[] = []
let mode: 'instant' | 'manual' | 'fail-webgl' | 'fail-import' | 'fail-init' = 'instant'
const makeFake = (kind: Gl3dKind): Fake => {
  created++
  const f: Fake = {
    kind, lostFlag: 'none', isDisposed: false,
    renderBase: () => null, renderNotes: () => null,
    lost: () => f.lostFlag !== 'none',
    failure: () => (f.lostFlag === 'perf' ? { code: 'perf-fallback', message: '9 fps even at the lowest quality' } : f.lostFlag === 'context' ? { code: 'context-lost', message: 'lost' } : null),
    dispose: () => { if (!f.isDisposed) { f.isDisposed = true; disposed++ } },
  }
  fakes.push(f); return f
}
__testHooks({
  now: () => clock,
  factory: (kind, opts) => new Promise<EmberGL>((resolve, reject) => {
    if (mode === 'fail-webgl') return reject(new GlInitError('no-webgl', 'refused'))
    if (mode === 'fail-import') return reject(new GlInitError('import-failed', 'chunk'))
    if (mode === 'fail-init') return reject(new Error('shader exploded'))
    if (mode === 'instant') return resolve(makeFake(kind))
    pending.push({ kind, cancelled: opts.cancelled, resolve: g => resolve(g), reject })
  }),
})
const tick = () => new Promise<void>(r => setTimeout(r, 0))
const reset = () => { __testReset(); fakes.length = 0; pending = []; created = 0; disposed = 0; clock = 1000; mode = 'instant' }
const live = () => fakes.filter(f => !f.isDisposed).length
/** finish every pending init the way a real createGL would: a cancelled one builds nothing. */
const settle = async () => { const p = pending; pending = []; for (const x of p) { if (x.cancelled()) x.reject(new GlInitError('init-error', 'cancelled')); else x.resolve(makeFake(x.kind)) } await tick() }

;(async () => {
  console.log('\n-- basic life cycle --')
  reset()
  ok('the three themes (Aurora, Cosmos, Ember) have a three.js scene and a retired id has none', hasGL3d('ember') && hasGL3d('aurora') && hasGL3d('cosmic') && !hasGL3d('sunset' as never))
  ok('before anything is loaded: idle, no scene', glStatus('aurora').state === 'idle' && getGL('aurora') === null)
  loadGL('aurora', 'theme'); ok('loadGL starts loading', glStatus('aurora').state === 'loading'); await tick()
  ok('then ready, and getGL returns the scene', glStatus('aurora').state === 'ready' && getGL('aurora') === fakes[0])
  loadGL('aurora', 'theme'); await tick(); ok('loading an already-ready theme again does not create a second scene', created === 1)
  releaseGL('aurora'); ok('release frees it and goes back to idle', glStatus('aurora').state === 'idle' && live() === 0 && getGL('aurora') === null)

  console.log('\n-- each theme gets its own scene --')
  reset()
  loadGL('ember', 'theme'); loadGL('aurora', 'theme'); loadGL('cosmic', 'theme'); await tick()
  ok('three themes -> three separate scenes, each built for its own kind', fakes.map(f => f.kind).sort().join() === 'aurora,cosmic,ember' && (['ember', 'aurora', 'cosmic'] as const).every(k => (getGL(k) as Fake).kind === k))
  releaseGL(); ok('releaseGL() with no argument frees all of them', live() === 0)

  console.log('\n-- a failed scene is recoverable (the v6 bug: it stayed failed for the whole session) --')
  reset(); mode = 'fail-webgl'
  loadGL('cosmic', 'theme'); await tick()
  ok('no WebGL -> failed, with a visible reason', glStatus('cosmic').state === 'failed' && glStatus('cosmic').failure?.code === 'no-webgl' && glDiag.last?.code === 'no-webgl')
  mode = 'instant'; clock += 10
  loadGL('cosmic', 'resize'); await tick()
  ok('a resize right after the failure does NOT retry (cool-down)', glStatus('cosmic').state === 'failed' && created === 0)
  loadGL('cosmic', 'theme'); await tick()
  ok('choosing the theme again retries at once and recovers', glStatus('cosmic').state === 'ready' && getGL('cosmic') !== null && glStatus('cosmic').failure === null)
  reset(); mode = 'fail-import'; loadGL('aurora', 'theme'); await tick()
  ok('an import failure is reported as such', glStatus('aurora').failure?.code === 'import-failed')
  mode = 'instant'; releaseGL('aurora'); ok('release also clears a failed state (back to idle)', glStatus('aurora').state === 'idle')
  loadGL('aurora', 'theme'); await tick(); ok('...and the theme then loads normally', glStatus('aurora').state === 'ready')
  reset(); mode = 'fail-init'; loadGL('ember', 'theme'); await tick()
  ok('an unexpected error becomes an "init-error" with its message', glStatus('ember').failure?.code === 'init-error' && /shader exploded/.test(glStatus('ember').failure?.message ?? ''))

  console.log('\n-- retries are bounded (a dragged window cannot start an init per mouse move) --')
  reset(); mode = 'fail-init'
  for (let i = 0; i < 10; i++) { clock += GL_RULES.retryCooldownMs + 1; loadGL('aurora', 'resize'); await tick() }
  ok('"resize" retries stop after the allowed number of consecutive failures', glStatus('aurora').fails === GL_RULES.maxAutoFails, glStatus('aurora').fails)
  mode = 'instant'; loadGL('aurora', 'retry'); await tick()
  ok('...but the Retry button still works, and resets the count', glStatus('aurora').state === 'ready' && glStatus('aurora').fails === 0)

  console.log('\n-- stale asynchronous initialisation --')
  reset(); mode = 'manual'
  loadGL('cosmic', 'theme'); releaseGL('cosmic')                               // theme left while the scene was still loading
  loadGL('cosmic', 'theme')                                                    // ...and entered again
  ok('two inits are in flight', pending.length === 2)
  await settle()
  ok('only ONE scene exists (the stale init built nothing / disposed itself)', live() === 1 && glStatus('cosmic').state === 'ready', { live: live(), created, disposed })
  reset(); mode = 'manual'
  loadGL('aurora', 'theme'); const early = pending.shift()!
  releaseGL('aurora'); loadGL('aurora', 'theme'); const late = pending.shift()!
  late.resolve(makeFake('aurora')); await tick()
  const winner = getGL('aurora')
  early.resolve(makeFake('aurora')); await tick()                              // the OLD init finishes last and tries to overwrite
  ok('a late result from an old init is disposed and never replaces the current scene', getGL('aurora') === winner && live() === 1 && disposed === 1, { live: live(), disposed })
  reset(); mode = 'manual'
  loadGL('ember', 'theme'); releaseGL('ember'); await settle()
  ok('releasing while loading leaves nothing behind and no ready state', live() === 0 && glStatus('ember').state === 'idle')
  reset(); mode = 'manual'
  loadGL('ember', 'theme'); const stale = pending.shift()!; releaseGL('ember')
  stale.reject(new GlInitError('no-webgl', 'late failure')); await tick()
  ok('a stale FAILURE cannot mark a newer idle slot as failed', glStatus('ember').state === 'idle' && glDiag.last === null)

  console.log('\n-- switching themes over and over --')
  reset(); mode = 'manual'
  const order: Gl3dKind[] = ['ember', 'cosmic', 'aurora']
  let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  let cur: Gl3dKind | null = null
  for (let i = 0; i < 90; i++) {
    const next = order[i % 3]
    if (cur && cur !== next) releaseGL(cur)                                    // exactly what Highway.tsx does on a theme change
    cur = next; loadGL(next, 'theme')
    if (rnd() < 0.5) await settle()                                            // sometimes the init finishes before the next switch, sometimes after
    if (rnd() < 0.1) clock += 5000
  }
  await settle()
  ok('after 90 switches exactly one scene is alive', live() === 1, { live: live(), created, disposed })
  ok('...it is the current theme\'s, and it is ready', getGL(cur!) !== null && glStatus(cur!).state === 'ready')
  ok('every scene that was created and is not current has been disposed', created - disposed === 1)
  releaseGL(); ok('leaving the game frees the last one', live() === 0)
  reset(); mode = 'fail-init'
  for (let i = 0; i < 30; i++) { const k = order[i % 3]; releaseGL(); loadGL(k, 'theme'); await tick() }
  mode = 'instant'; releaseGL(); loadGL('cosmic', 'theme'); await tick()
  ok('even after 30 failed attempts in a row, the next theme choice works', glStatus('cosmic').state === 'ready')

  console.log('\n-- lost WebGL context --')
  reset(); loadGL('aurora', 'theme'); await tick()
  const f = fakes[0]
  f.lostFlag = 'context'
  ok('a lost context draws nothing (2D takes over) but is not given up on at once', getGL('aurora') === null && glStatus('aurora').state === 'restoring' && !f.isDisposed)
  clock += 1000; f.lostFlag = 'none'
  ok('when the browser restores it, the SAME scene resumes', getGL('aurora') === f && glStatus('aurora').state === 'ready')
  f.lostFlag = 'context'; getGL('aurora'); clock += GL_RULES.restoreWaitMs + 10
  ok('not restored in time -> disposed, reported as context-lost', getGL('aurora') === null && f.isDisposed && glDiag.last?.code === 'context-lost')
  mode = 'instant'; await tick()
  ok('...and one automatic retry builds a fresh scene', glStatus('aurora').state === 'ready' && live() === 1, glStatus('aurora'))

  console.log('\n-- performance hand-over --')
  reset(); loadGL('cosmic', 'theme'); await tick()
  fakes[0].lostFlag = 'perf'
  ok('the governor\'s hand-over frees the scene and says why', getGL('cosmic') === null && fakes[0].isDisposed && glStatus('cosmic').failure?.code === 'perf-fallback' && /9 fps/.test(glStatus('cosmic').failure!.message))
  clock += 10000; loadGL('cosmic', 'resize'); await tick()
  ok('housekeeping does not walk back into the same slow frames', glStatus('cosmic').state === 'failed' && created === 1)
  loadGL('cosmic', 'retry'); await tick()
  ok('but "Retry 3D" does, and recovers', glStatus('cosmic').state === 'ready' && created === 2)

  console.log('\n-- the diagnostic log --')
  ok('events are recorded with their reasons', glDiag.events.some(e => /performance|ready|retrying/.test(e.what)) && glDiag.events.length <= 60)

  console.log(fail ? `\n${fail} FAILED, ${pass} passed` : `\nall ${pass} checks passed`)
  process.exit(fail ? 1 : 0)
})()
