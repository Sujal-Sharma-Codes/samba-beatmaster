import { levelsFromSpectrum, levelFor, stepDown, autoStartLevel, isMenuFxPref, FX_SPECS, POSES, ENV, MENU_FX_ORDER, MENU_FX_LABELS, resolveMenuLook, lookVars, mixHex, CHROME, APPEARANCE_CAST, menuRetryPlan, retryOnNavigate, MENU_RULES, setMenuStatus, menuStatus, onMenuStatus, registerMenuRetry, retryMenu } from '../src/engine/menuEnv'
import type { MenuEnv } from '../src/engine/menuEnv'
import type { Page } from '../src/types'
import { APPEARANCE_ORDER } from '../src/engine/appearance'
let pass = 0, fail = 0
const ck = (n: string, ok: boolean) => { if (ok) pass++; else { fail++; console.log('FAIL', n) } }
const fft = 1024, sr = 48000, bins = new Uint8Array(fft / 2)
ck('silence → zeros', levelsFromSpectrum(bins, sr, fft).bass === 0 && levelsFromSpectrum(bins, sr, fft).level === 0)
const hz = sr / fft; for (let i = Math.round(40 / hz); i <= Math.round(120 / hz); i++) bins[i] = 255
const a = levelsFromSpectrum(bins, sr, fft)
ck('bass-only spectrum → high bass, low overall', a.bass > 0.6 && a.level < 0.3 && a.level > 0)
const hi = new Uint8Array(fft / 2); for (let i = Math.round(2000 / hz); i < Math.round(4000 / hz); i++) hi[i] = 255
const b = levelsFromSpectrum(hi, sr, fft); ck('treble-only spectrum → no bass', b.bass === 0 && b.level > 0)
ck('values stay within 0..1', [a.bass, a.level, b.bass, b.level].every(v => v >= 0 && v <= 1))
ck('off → null level', levelFor('off') === null); ck('explicit levels map to themselves', levelFor('low') === 'low' && levelFor('high') === 'high')
ck('auto is medium on a weak machine, high on a strong one', autoStartLevel(4, 8) === 'medium' && autoStartLevel(8, 2) === 'medium' && autoStartLevel(8, 8) === 'high')
ck('step down chain ends at low', stepDown('high') === 'medium' && stepDown('medium') === 'low' && stepDown('low') === null)
ck('pref validation', MENU_FX_ORDER.every(isMenuFxPref) && !isMenuFxPref('ultra') && !isMenuFxPref(null))
ck('every pref has a label', MENU_FX_ORDER.every(p => MENU_FX_LABELS[p].name && MENU_FX_LABELS[p].note))
ck('levels get cheaper: particles, pixels and fps strictly decrease', FX_SPECS.high.particles > FX_SPECS.medium.particles && FX_SPECS.medium.particles > FX_SPECS.low.particles && FX_SPECS.high.maxPx > FX_SPECS.low.maxPx && FX_SPECS.high.fps >= FX_SPECS.low.fps)
ck('idle fps never above active fps', Object.values(FX_SPECS).every(s => s.fpsIdle <= s.fps))
const PAGES: Page[] = ['home', 'analyse', 'play', 'results', 'leaderboard', 'library', 'battle', 'settings']
ck('every application page has a camera pose; Home is undimmed', PAGES.every(p => !!POSES[p]) && Object.keys(POSES).length === PAGES.length && POSES.home.dim === 0)
ck('all three environments have distinct horizon and accent colours', Object.keys(ENV).length === 3 && new Set(Object.values(ENV).map(e => e.horizon)).size === 3 && new Set(Object.values(ENV).map(e => e.a + e.b)).size >= 3)
// ---- V7: the look resolver (appearance x environment) ----
const ENVS = Object.keys(ENV) as MenuEnv[]
for (const ap of APPEARANCE_ORDER) for (const w of ENVS) {
  const l = resolveMenuLook(ap, w)
  ck(`${ap}/${w}: the 3D world is always the chosen environment (never disabled or swapped by the appearance)`, l.world === w)
  ck(`${ap}/${w}: all colours are valid #rrggbb`, [l.scene.top, l.scene.mid, l.scene.horizon, l.scene.ground, ...l.scene.ridge, l.chrome.a, l.chrome.b, l.chrome.c].every(c => /^#[0-9a-f]{6}$/.test(c)))
  const v = lookVars(l); ck(`${ap}/${w}: every CSS variable is defined`, ['--env-a', '--env-b', '--env-c', '--env-rgb', '--env-top', '--env-mid', '--env-hor', '--glass-bg', '--glass-bg-strong', '--glass-line', '--glass-hi'].every(k => !!v[k]))
}
for (const w of ENVS) {
  const c = resolveMenuLook('cosmic', w)
  ck(`cosmic/${w}: identical to the original v6 scene and chrome`, c.scene === ENV[w] && c.chrome === CHROME[w])
  const e = resolveMenuLook('ember', w)
  ck(`ember/${w}: interface accent is ember orange whatever the environment`, e.chrome.a === '#ff7a18' && e.chrome.rgb === '255,122,24')
  ck(`ember/${w}: sky identity colours (a, b, c, top, mid) are untouched`, e.scene.a === ENV[w].a && e.scene.b === ENV[w].b && e.scene.c === ENV[w].c && e.scene.top === ENV[w].top && e.scene.mid === ENV[w].mid)
  if (w !== 'ember') ck(`ember/${w}: the warm cast moves the horizon towards ember, by a small fixed amount`, e.scene.horizon === mixHex(ENV[w].horizon, ENV.ember.horizon, APPEARANCE_CAST) && e.scene.horizon !== ENV[w].horizon)
  else ck('ember/ember: no cast needed (same palette)', e.scene === ENV.ember)
}
ck('cast is subtle (<= 30%)', APPEARANCE_CAST > 0 && APPEARANCE_CAST <= 0.3)
ck('the two appearances over one environment differ in chrome but share the world', resolveMenuLook('ember', 'aurora').world === resolveMenuLook('cosmic', 'aurora').world && resolveMenuLook('ember', 'aurora').chrome.a !== resolveMenuLook('cosmic', 'aurora').chrome.a)
ck('look keys are unique per pair', new Set(APPEARANCE_ORDER.flatMap(a => ENVS.map(w => resolveMenuLook(a, w).key))).size === APPEARANCE_ORDER.length * ENVS.length)
ck('mixHex endpoints and midpoint', mixHex('#000000', '#ffffff', 0) === '#000000' && mixHex('#000000', '#ffffff', 1) === '#ffffff' && mixHex('#000000', '#ffffff', 0.5) === '#808080')

// ---- V7: failure is visible and recoverable ----
ck('a lost context is retried by itself, up to the budget', menuRetryPlan('context-lost', 0) === 'auto' && menuRetryPlan('context-lost', MENU_RULES.maxAutoRetries - 1) === 'auto' && menuRetryPlan('context-lost', MENU_RULES.maxAutoRetries) === 'manual')
ck('missing WebGL / load / init failures wait for the player', (['no-webgl', 'import-failed', 'init-error'] as const).every(c => menuRetryPlan(c, 0) === 'manual'))
ck('a new screen retries after a failure, except where WebGL is absent', retryOnNavigate('context-lost', 1) && retryOnNavigate('import-failed', 1) && !retryOnNavigate('no-webgl', 0))
ck('the retry budget is finite (no endless loop)', !retryOnNavigate('context-lost', MENU_RULES.maxAutoRetries + 2))
ck('restore wait is long enough for a browser to restore (>= 2 s) but short enough to notice (<= 6 s)', MENU_RULES.restoreWaitMs >= 2000 && MENU_RULES.restoreWaitMs <= 6000)
let notified = 0; const off = onMenuStatus(() => notified++)
setMenuStatus({ state: 'failed', code: 'context-lost', tries: 1 }); ck('status store publishes failures', menuStatus().state === 'failed' && menuStatus().code === 'context-lost' && notified === 1)
let retried = 0; registerMenuRetry(() => retried++); retryMenu(); ck('retry hook is called by the chip / Settings button', retried === 1); registerMenuRetry(null); retryMenu(); ck('no hook: retry is a harmless no-op', retried === 1)
off(); setMenuStatus({ state: 'on', tries: 1 }); ck('unsubscribed listeners are not called', notified === 1)
console.log(fail ? `${fail} FAILED, ${pass} passed` : `all menu checks passed (${pass} passed)`); process.exit(fail ? 1 : 0)
