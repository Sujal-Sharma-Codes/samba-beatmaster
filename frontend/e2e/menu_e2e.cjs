/* Browser test of the 3D menu: it must survive appearance / environment changes, recover from a lost WebGL context, and be off ONLY when asked.
   Needs a running preview server (npm run build && npx vite preview --port 4173) and Playwright's Chromium (software WebGL is fine).  Usage: node e2e/menu_e2e.cjs [url] */
const { chromium } = require('playwright')
const URL = process.argv[2] || 'http://127.0.0.1:4173/'
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL  ' + m) } }
const SLOW = Number(process.env.E2E_SLOW || 1)                                  // software WebGL is slow: stretch every wait
const sleep = ms => new Promise(r => setTimeout(r, ms * SLOW))
;(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } })
  await ctx.addInitScript(() => { localStorage.setItem('sb.menuFx', 'high'); localStorage.setItem('sb.appearance', '"cosmic"'); localStorage.setItem('sb.theme', '"cosmic"') })
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)))
  await p.goto(URL); await sleep(1200)
  await p.fill('input[placeholder="Enter player name"]', 'Tester'); await p.click('text=Continue'); await sleep(2500)
  const st = () => p.evaluate(() => ({ s: window.__sbMenu && window.__sbMenu(), canvas: !!document.querySelector('.menu-bg-canvas'), chip: document.querySelector('.menu-chip')?.textContent || '', look: document.documentElement.dataset.look, envA: getComputedStyle(document.documentElement).getPropertyValue('--env-a').trim() }))
  const nav = t => p.locator('.rail .nav-item', { hasText: t }).first().click()

  // 1. baseline
  let s = await st(); ok(s.canvas && s.s && s.s.env === 'cosmic', 'scene runs on Home (cosmic)'); ok(s.look === 'cosmic|cosmic', 'look key cosmic|cosmic')
  const cosmicA = s.envA
  await nav('Settings'); await sleep(1500)

  // 2. switching appearance never disables the scene and recolours the chrome
  await p.locator('.appearance-card.ap-ember').click(); await sleep(200)
  let mid = await st(); ok(mid.canvas, 'canvas stays mounted while the appearance changes')
  await sleep(1800); s = await st()
  ok(s.canvas && s.s, 'scene still running under Ember Flow'); ok(s.look === 'ember|cosmic', 'look key ember|cosmic'); ok(s.s.env === 'cosmic', 'world stays cosmic (environment unchanged)')
  ok(s.envA.replace(/\s/g, '') === 'rgb(255,122,24)' || s.envA.toLowerCase() === '#ff7a18', 'chrome accent is ember orange (got ' + s.envA + ')'); ok(s.envA !== cosmicA, 'accent changed')
  ok(!s.s.swapping, 'veil swap finished (not stuck)'); ok(s.s.veil === 0, 'veil fully lifted')
  await p.locator('.appearance-card.ap-cosmic').click(); await sleep(2200); s = await st()
  ok(s.canvas && s.s && s.look === 'cosmic|cosmic', 'back to Cosmic Violet, scene still running'); ok(s.envA === cosmicA, 'accent restored')

  // 3. a rapid sweep over every environment under both appearances: no gap, no error, ends consistent
  for (const ap of ['ember', 'cosmic']) {
    await p.locator(`.appearance-card.ap-${ap}`).click()
    for (const env of ['aurora', 'ember', 'cosmic']) {
      const card = p.locator('.theme-card').filter({ hasText: { aurora: 'Aurora', ember: 'Ember', cosmic: 'Cosmic' }[env] }).first()
      await card.click(); await sleep(120); const m = await st(); ok(m.canvas, `canvas mounted right after ${ap}/${env} click`)
    }
    await sleep(2500); s = await st(); ok(s.s && s.s.env === 'cosmic' && !s.s.swapping, `settled on cosmic after sweep (${ap})`)
  }

  // 4. lost context that comes back
  const lose = (restoreAfter) => p.evaluate(async (ra) => {
    const cv = document.querySelector('.menu-bg-canvas'); const gl = cv.getContext('webgl2') || cv.getContext('webgl'); const e = gl.getExtension('WEBGL_lose_context')
    e.loseContext(); if (ra >= 0) setTimeout(() => e.restoreContext(), ra)
  }, restoreAfter)
  await lose(600); await sleep(300); s = await st(); ok(s.s && s.s.lost, 'scene reports the context as lost'); 
  const restoring = await p.evaluate(() => document.querySelector('.menu-chip')?.textContent || '')
  ok(/restoring/i.test(restoring), 'chip says "restoring graphics" (got "' + restoring + '")')
  await sleep(1800); s = await st(); ok(s.canvas && s.s && !s.s.lost, 'scene recovered after the context was restored'); ok(!s.chip, 'chip gone after recovery')

  // 5. lost context that does NOT come back: visible, then retried by itself
  await lose(-1); await sleep(3600); s = await st()
  ok(!s.canvas && /paused/i.test(s.chip), 'after the wait the scene is paused and the chip explains it (got "' + s.chip + '")')
  await sleep(2600); s = await st(); ok(s.canvas && s.s && !s.s.lost && !s.chip, 'automatic retry brought the 3D menu back')

  // 6. Off is honoured, and turning it back on works
  const fx = p.locator('.card', { hasText: 'Menu effects' })
  await fx.locator('.seg button', { hasText: /^Off$/ }).click(); await sleep(600); s = await st()
  ok(!s.canvas && !s.chip, 'Menu effects: Off removes the canvas, with no failure chip'); ok(await p.locator('.menu-status', { hasText: 'off' }).count() === 1, 'Settings says the menu is off by choice')
  await fx.locator('.seg button', { hasText: /^High$/ }).click(); await sleep(2000); s = await st()
  ok(s.canvas && s.s, 'choosing High again restores the scene')

  // 7. navigation across every menu page keeps it on
  for (const pg of ['Home', 'Analyse', 'Results', 'Library', 'Settings']) { await nav(pg); await sleep(900); s = await st(); ok(s.canvas && s.s, 'scene present on ' + pg) }
  ok(errs.length === 0, 'no page errors: ' + errs.slice(0, 2).join(' | '))
  console.log(`${pass} passed, ${fail} failed`); await b.close(); process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
