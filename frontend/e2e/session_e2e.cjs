/* Browser test of the session rules on the REAL Play page (the fix for "FLAWLESS VICTORY after End run").
   Needs: the REST API on :8000 (backend), `npm run build && npx vite preview --port 4173`, a short audio file.
   Usage: node e2e/session_e2e.cjs <audio-file> [url]                                                                                         */
const { chromium } = require('playwright')
const file = process.argv[2], URL = process.argv[3] || 'http://127.0.0.1:4173/'
if (!file) { console.error('usage: node e2e/session_e2e.cjs <audio-file> [url]'); process.exit(2) }
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL  ' + m) } }
const sleep = ms => new Promise(r => setTimeout(r, ms))
;(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] })
  const ctx = await b.newContext({ viewport: { width: 1360, height: 820 } })
  await ctx.addInitScript(() => { localStorage.setItem('sb.menuFx', '"off"'); localStorage.setItem('sb.voice', 'true'); localStorage.setItem('sb.theme', '"aurora"') })
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)))
  const saves = []; p.on('request', r => { if (/score/i.test(r.url()) && r.method() !== 'GET') saves.push(r.url()) })
  await p.goto(URL); await sleep(1200)
  await p.fill('input[placeholder="Enter player name"]', 'Tester'); await p.click('text=Continue'); await sleep(2000)
  const nav = t => p.locator('.rail .nav-item', { hasText: t }).first().click()
  const body = () => p.evaluate(() => document.body.innerText)
  const flawless = async () => /flawless victory/i.test(await body())

  // 0. leaving Play before starting: no result, no victory
  await nav('Play'); await sleep(700); await nav('Results'); await sleep(700)
  ok(/No results yet|No song loaded/i.test(await body()), 'exit before start -> Results still empty'); ok(!(await flawless()), 'exit before start -> no victory text')

  // load a song
  await nav('Home'); await sleep(500)
  await p.setInputFiles('input[type=file]', file); await p.waitForSelector('.ok-chip, .file-chip, text=Analysis', { timeout: 5000 }).catch(() => {})
  await p.waitForFunction(() => /analysed|Analysis:/i.test(document.body.innerText) && !document.querySelector('.bar i'), null, { timeout: 120000 }).catch(() => {})
  await sleep(1500)
  await nav('Play'); await sleep(1500)
  const startBtn = p.locator('button.btn.primary.big', { hasText: 'Start' })
  ok(await startBtn.count() === 1, 'Play page offers Start for the analysed song')
  if (await startBtn.count() !== 1) { console.log((await body()).slice(0, 400)); console.log(`${pass} passed, ${fail} failed`); await b.close(); process.exit(1) }

  // 1. start, then End run straight away (pause -> End run): ABANDONED
  await startBtn.click(); await p.waitForSelector('.play-foot .icon-btn.big:not([disabled])', { timeout: 15000 }); await sleep(600)
  await p.locator('.play-foot .icon-btn.big').click(); await sleep(400)
  ok(await p.locator('text=Paused').count() > 0, 'pause shows the Paused card')
  await p.locator('button', { hasText: 'End run' }).click(); await sleep(1200)
  let t = await body()
  ok(!(await flawless()), 'start + End run immediately -> no FLAWLESS VICTORY'); ok(/Analysis:/i.test(t), 'abandoned run goes back to the song\'s analysis page'); ok(!/Results: /i.test(t), 'abandoned run does not open a results page')
  await nav('Results'); await sleep(600); ok(/No results yet/i.test(await body()), 'abandoned run leaves Results empty'); ok(saves.length === 0, 'abandoned run saved no score (requests: ' + saves.length + ')')

  // 2. a partial run (a few seconds of play), then End run
  await nav('Play'); await sleep(800); await p.locator('button.btn.primary.big', { hasText: 'Start' }).click()
  await p.waitForSelector('.play-foot .icon-btn.big:not([disabled])', { timeout: 15000 }); await sleep(5000)
  await p.locator('.play-foot .icon-btn.big').click(); await sleep(400); await p.locator('button', { hasText: 'End run' }).click(); await sleep(1200)
  ok(!(await flawless()) && /Analysis:/i.test(await body()), 'partial run + End run -> abandoned, no victory'); ok(saves.length === 0, 'partial abandoned run saved no score')

  // 3. a genuine finish (auto-play demo plays the whole song): COMPLETED -> results page; the demo never saves a score
  await nav('Play'); await sleep(800)
  await p.locator('label.toggle', { hasText: 'Auto-play demo' }).locator('input').check()
  await p.locator('button.btn.primary.big', { hasText: 'Start' }).click()
  await p.waitForFunction(() => /Results: /.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {})
  t = await body(); ok(/Results: /.test(t), 'a song played to its end opens the results page'); ok(saves.length === 0, 'the auto-play demo is not saved as a score')
  const dups = await p.evaluate(() => document.querySelectorAll('h1').length); ok(dups === 1, 'exactly one results heading (no duplicate finish)')
  ok(errs.length === 0, 'no page errors: ' + errs.slice(0, 2).join(' | '))
  console.log(`${pass} passed, ${fail} failed`); await b.close(); process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
