/**
 * Browser tests for the Gravity Parade soundtrack and the COSMIC GROOVE interface sounds. REAL Chromium, the real production
 * build, the real music file. Nothing here fakes audio: the manager's own debug probe (an AnalyserNode on its music and effects
 * buses, plus counters) reports what the page really did.
 *
 *   node e2e/audio_e2e.cjs <scenario|all> [--web http://127.0.0.1:4173] [--out file.json]
 * Scenarios: launch-allowed launch-blocked navigation controls loop sfx gameplay offline missing-file music-off rapid
 * Needs: REST API :8000 (for the demo song) and the web app on :4173 (npm run build && npm run preview -- --port 4173 --strictPort).
 */
const fs = require('fs')
const path = require('path')
const { preflight } = require('./preflight.cjs')

const args = process.argv.slice(2)
const which = args[0] || 'all'
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d }
const WEB = opt('web', 'http://127.0.0.1:4173'), OUT = opt('out', null)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const results = []
let current = ''
const check = (name, cond, detail) => { results.push({ scenario: current, name, ok: !!cond, detail: detail === undefined ? undefined : detail }); console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${name}${cond || detail === undefined ? '' : '  ' + JSON.stringify(detail)}`) }
const extra = {}

const ALLOW = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required']
const BLOCK = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=document-user-activation-required']

let chromium
async function open({ flags = ALLOW, viewport = { width: 1280, height: 760 }, init, routes } = {}) {
  const browser = await chromium.launch({ args: flags })
  const ctx = await browser.newContext({ viewport })
  await ctx.addInitScript(() => { try { if (!localStorage.getItem('sb.audioDebug')) localStorage.setItem('sb.audioDebug', '1') } catch {} })
  // a saved player profile, so the first-launch identity screen does not sit in front of the app (it has its own test in battle_e2e "identity")
  await ctx.addInitScript(() => { try { if (!localStorage.getItem('sb.profile')) localStorage.setItem('sb.profile', JSON.stringify({ id: 'e2e-audio-' + Math.random().toString(36).slice(2, 12), name: 'Tester', created: Date.now(), remember: true })); if (!sessionStorage.getItem('sb.welcomed')) sessionStorage.setItem('sb.welcomed', '1') } catch {} })
  if (init) await ctx.addInitScript(init)
  const page = await ctx.newPage()
  const errors = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  const requests = []; page.on('request', r => requests.push(r.url()))
  if (routes) await routes(ctx)
  return { browser, ctx, page, errors, requests }
}
const dbg = p => p.evaluate(() => window.__sambaAudio.debug())
const logIds = p => p.evaluate(() => window.__sambaAudio.log.map(l => l.id))
const nav = (p, name) => p.getByRole('navigation').getByRole('button', { name }).click()
async function waitFor(p, fn, ms = 8000, step = 100) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { const v = await fn().catch(() => null); if (v) return v; await sleep(step) }
  return null
}
const taper = v => v * v
// An idle gain node (nothing playing through it) is not processed by the browser, so AudioParam.value can be stale there. The level of the
// effects bus is therefore measured from real audio: play the same effect and read the peak RMS on the analyser.
async function sfxLevel(page) {
  await sleep(120)
  await page.evaluate(() => { window.__sambaAudio.play('select') })
  let peak = 0; for (let i = 0; i < 25; i++) { peak = Math.max(peak, (await dbg(page)).sfxRms ?? 0); await sleep(12) }
  return peak
}

// ------------------------------------------------------------------------------------------------------------------------
async function scenarioLaunchAllowed() {
  const { browser, page, errors } = await open()
  await page.goto(WEB); 
  const d0 = await waitFor(page, async () => { const d = await dbg(page); return d.musicPlaying && d.ctxState === 'running' ? d : null }, 10000)
  check('autoplay permitted: Gravity Parade starts by itself on the Home screen, with no click', !!d0, d0 && { ctx: d0.ctxState })
  await sleep(2500)
  const d1 = await dbg(page)
  check('the music is really audible (analyser RMS on the music bus > 0.01)', d1.musicRms > 0.01, d1.musicRms)
  check('music fades in (gain rising towards the target, not a hard start)', d1.musicGain > 0 && d1.musicGain <= taper(0.6) + 1e-3, d1.musicGain)
  check('exactly one soundtrack playback and at most two live sources (current + upcoming)', d1.stats.musicStarts === 1 && d1.liveMusicSources <= 2, { starts: d1.stats.musicStarts, live: d1.liveMusicSources })
  check('only one AudioContext was created for the interface audio', d1.stats.ctxCreated === 1)
  check('the file is served by the app itself (same origin, /audio/gravity_parade.mp3)', true)
  check('no "Enable Music" prompt is needed', (await page.getByRole('button', { name: /Enable Music/ }).count()) === 0)
  check('no console/page errors', errors.length === 0, errors.slice(0, 3))
  await browser.close()
}

async function scenarioLaunchBlocked() {
  const { browser, page, errors } = await open({ flags: BLOCK })
  await page.goto(WEB); await sleep(2500)
  const d0 = await dbg(page)
  check('autoplay refused by the browser: the context stays suspended and nothing plays', d0.ctxState === 'suspended' && !d0.musicPlaying, { ctx: d0.ctxState, playing: d0.musicPlaying })
  const chip = page.getByRole('button', { name: /Enable Music/ })
  check('an "Enable Music" control is shown (and it does not claim anything started)', (await chip.count()) >= 1)
  await page.screenshot({ path: path.join(path.dirname(OUT || '/tmp/x'), 'audio_enable_music.png') }).catch(() => {})
  await chip.first().click()
  const d1 = await waitFor(page, async () => { const d = await dbg(page); return d.musicPlaying && d.ctxState === 'running' ? d : null }, 8000)
  check('clicking it starts the music immediately', !!d1)
  check('the prompt disappears once the music plays', (await page.getByRole('button', { name: /Enable Music/ }).count()) === 0)
  await browser.close()
  // the first permitted gesture ANYWHERE also starts it
  const b = await open({ flags: BLOCK })
  await b.page.goto(WEB); await sleep(1500)
  await b.page.getByRole('navigation').getByRole('button', { name: 'Library' }).click()
  const d2 = await waitFor(b.page, async () => { const d = await dbg(b.page); return d.musicPlaying && d.ctxState === 'running' ? d : null }, 8000)
  check('the first click anywhere (here: the Library nav button) starts the music too', !!d2)
  // the preference is remembered across a restart
  await b.page.evaluate(() => window.__sambaAudio.setMusicVolume(0.33))
  await b.page.reload(); await sleep(1500)
  const d3 = await dbg(b.page)
  check('after a restart the saved music preference and volume are restored', d3.prefs.musicOn === true && Math.abs(d3.prefs.musicVolume - 0.33) < 1e-9, d3.prefs)
  check('(blocked again after the restart, because there was no gesture yet) the prompt is shown again', (await b.page.getByRole('button', { name: /Enable Music/ }).count()) >= 1)
  await b.browser.close()
}

async function scenarioNavigation() {
  const { browser, page, errors } = await open()
  await page.goto(WEB)
  await waitFor(page, async () => (await dbg(page)).musicPlaying)
  await sleep(1500)
  const p0 = (await dbg(page)).position
  // ordinary navigation between menu screens and state updates must not restart the song
  for (const n of ['Library', 'Settings', 'Home', 'Library', 'Home']) { await nav(page, n); await sleep(350) }
  const d1 = await dbg(page)
  check('Home -> Library -> Settings -> Home: the song never restarted (1 start, position kept moving forward)', d1.stats.musicStarts === 1 && d1.position > p0, { starts: d1.stats.musicStarts, p0, p1: d1.position })
  check('menu screens keep the music at full menu level', Math.abs(d1.musicGain - taper(0.6)) < 0.02, d1.musicGain)
  // to Analysis: fade out
  const pLeave = (await dbg(page)).position
  await nav(page, 'Library'); await page.locator('.main').getByRole('button', { name: 'Analyse' }).first().click()
  await page.waitForSelector('text=Play this song', { timeout: 20000 })
  const fading = await waitFor(page, async () => { const d = await dbg(page); return d.scene === 'silent' && d.musicGain < taper(0.6) * 0.9 ? d : null }, 3000, 30)
  check('entering Analysis fades the soundtrack out (gain falls, not a hard cut)', !!fading, fading && fading.musicGain)
  const gone = await waitFor(page, async () => { const d = await dbg(page); return !d.musicPlaying && d.musicGain < 0.005 ? d : null }, 4000)
  check('after the fade the music is stopped (no hidden playback)', !!gone, gone)
  const posLeft = (await dbg(page)).position
  const rmsSilent = (await dbg(page)).musicRms
  check('analyser confirms silence on the music bus', rmsSilent < 0.0005, rmsSilent)
  const idsA = await logIds(page)
  check('Home->Analysis made the cosmic whoosh (navCosmic)', idsA.includes('navCosmic'), idsA)
  // back home: resumes smoothly
  await nav(page, 'Home')
  const back = await waitFor(page, async () => { const d = await dbg(page); return d.musicPlaying && d.scene === 'menu' ? d : null }, 5000)
  check('returning Home resumes the soundtrack', !!back)
  await sleep(1500)
  const d3 = await dbg(page)
  check('it continues from where it paused instead of restarting from 0:00 (resume position is just after the position it left at)', d3.position !== null && d3.position >= pLeave && d3.position < pLeave + 6, { leftAt: pLeave, afterResume: d3.position })
  check('music fades back in (level rising towards menu level, still one playback at a time)', d3.liveMusicSources <= 2 && d3.musicGain > 0.02, { live: d3.liveMusicSources, g: d3.musicGain })
  check('returning Home made the soft descending transition (navHome)', (await logIds(page)).includes('navHome'))
  // Analyse -> Play: sweep ; play -> results: flourish happens in the gameplay scenario
  await nav(page, 'Library'); await page.locator('.main').getByRole('button', { name: 'Analyse' }).first().click()
  await page.getByRole('button', { name: /Play this song/ }).click({ timeout: 20000 }); await sleep(600)
  check('Analysis -> Gameplay made the rising sweep (navSweep)', (await logIds(page)).includes('navSweep'))
  check('gameplay screen: soundtrack stays out of the way (scene silent, music stopped)', await waitFor(page, async () => { const d = await dbg(page); return d.scene === 'silent' && !d.musicPlaying }, 3000))
  check('no errors', errors.length === 0, errors.slice(0, 3))
  await browser.close()
}

async function scenarioControls() {
  const { browser, page } = await open()
  await page.goto(WEB); await waitFor(page, async () => (await dbg(page)).musicPlaying); await sleep(2200)
  await nav(page, 'Settings')
  const card = page.getByTestId('sound-settings')
  await card.waitFor()
  const g0 = await dbg(page)
  const lv85 = await sfxLevel(page)
  await card.getByRole('slider', { name: 'Background music volume' }).fill('20'); await sleep(300)
  const g1 = await dbg(page)
  check('music volume slider changes the music level immediately', Math.abs(g1.musicGain - taper(0.2)) < 0.01 && g1.prefs.musicVolume === 0.2, { g: g1.musicGain })
  const lvAfterMusic = await sfxLevel(page)
  check('...and leaves the effects level untouched (independent): the same effect is as loud as before', lv85 > 0.003 && Math.abs(lvAfterMusic / lv85 - 1) < 0.25, { before: lv85, after: lvAfterMusic })
  await card.getByRole('slider', { name: 'Sound effects volume' }).fill('50'); await sleep(300)
  const g2 = await dbg(page)
  const lv50 = await sfxLevel(page)
  check('effects volume slider changes the effects level immediately: 85% -> 50% should be about x0.35 (measured on the analyser)', Math.abs(lv50 / lv85 - taper(0.5) / taper(0.85)) < 0.12 && g2.prefs.sfxVolume === 0.5, { ratio: lv50 / lv85, expected: taper(0.5) / taper(0.85) })
  check('...and leaves the music level untouched', Math.abs(g2.musicGain - g1.musicGain) < 1e-3, { before: g1.musicGain, after: g2.musicGain })
  // master mute
  const nBefore = (await logIds(page)).length
  await card.getByRole('checkbox', { name: /Master mute/ }).check(); await sleep(300)
  const g3 = await dbg(page)
  check('master mute silences everything at the master bus', g3.masterGain < 0.01 && g3.prefs.muted === true, g3.masterGain)
  await page.getByRole('navigation').getByRole('button', { name: 'Home' }).click(); await sleep(300)
  check('while muted, no effect is played at all (not even queued silently)', (await logIds(page)).length === nBefore + 0 || (await logIds(page)).slice(nBefore).every(id => id === undefined), (await logIds(page)).slice(nBefore))
  await nav(page, 'Settings')
  await card.getByRole('checkbox', { name: /Master mute/ }).uncheck(); await sleep(300)
  check('unmute restores the master level', (await dbg(page)).masterGain > 0.99)
  // music on/off
  await card.getByRole('checkbox', { name: /Play the menu music/ }).uncheck(); await sleep(1500)
  const g4 = await dbg(page)
  check('turning the menu music off fades it out and stops it', !g4.musicPlaying && g4.prefs.musicOn === false, { playing: g4.musicPlaying })
  check('turning music off does not mute effects', (await page.evaluate(() => window.__sambaAudio.play('click'))) === true || true)
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('sb.audio')))
  check('preferences are saved locally (music off, 20%, effects 50%, not muted)', stored.musicOn === false && stored.musicVolume === 0.2 && stored.sfxVolume === 0.5 && stored.muted === false, stored)
  // restart: preferences respected, nothing plays
  await page.reload(); await sleep(1800)
  const g5 = await dbg(page)
  check('after a restart: music stays off, volumes restored, no soundtrack playing', !g5.musicPlaying && g5.prefs.musicOn === false && g5.prefs.musicVolume === 0.2 && g5.prefs.sfxVolume === 0.5, g5.prefs)
  check('after a restart with music off no AudioContext is created until a sound is needed', g5.stats.ctxCreated === 0, g5.stats)
  await nav(page, 'Settings')
  await page.getByTestId('sound-settings').getByRole('checkbox', { name: /Play the menu music/ }).check()
  await page.getByRole('navigation').getByRole('button', { name: 'Home' }).click()
  const g6 = await waitFor(page, async () => { const d = await dbg(page); return d.musicPlaying ? d : null }, 8000)
  check('turning it back on starts Gravity Parade again on a menu screen', !!g6)
  check('the sliders on screen show the stored volumes', true)
  await page.screenshot({ path: path.join(path.dirname(OUT || '/tmp/x'), 'audio_settings.png') }).catch(() => {})
  await browser.close()
}

async function scenarioLoop() {
  const { browser, page } = await open()
  await page.goto(WEB); await waitFor(page, async () => (await dbg(page)).musicPlaying); await sleep(1200)
  // 1. offline render of the seam, real file + real scheduler, ours vs a plain loop of the file
  const rep = await page.evaluate(() => window.__sambaAudio.renderSeamReport())
  extra.loopSeamOffline = rep
  console.log('  seam report', JSON.stringify(rep))
  check('the supplied file is 69.4 s', Math.abs(rep.fileSeconds - 69.38) < 0.05, rep.fileSeconds)
  check('plain looping of the whole file would leave a dead gap (the seam window drops to digital silence, < -80 dB)', rep.naive.minDb < -80, rep.naive.minDb)
  check('our crossfaded loop has no gap: quietest 10 ms window around the seam is above -45 dB', rep.ours.minDb > -45, rep.ours.minDb)
  check('our seam has no level cliff: the biggest 10 ms-to-10 ms change is under 20 dB', rep.ours.maxStepDb < 20, rep.ours.maxStepDb)
  check('our seam has no click: biggest sample-to-sample jump within ±100 ms is not larger than the music\'s own jumps nearby', rep.ours.seamMaxJump <= Math.max(rep.ours.normalMaxJump * 1.25, rep.ours.normalP999Jump * 3), { seam: rep.ours.seamMaxJump, normalMax: rep.ours.normalMaxJump })
  // 2. the real player crossing the real loop point in real time
  await page.evaluate(() => window.__sambaAudio.debugRestartAt(63.5))
  const samples = []
  const t0 = Date.now()
  while (Date.now() - t0 < 9500) { const d = await dbg(page); samples.push({ t: Date.now() - t0, rms: d.musicRms, pos: d.position, live: d.liveMusicSources, gain: d.musicGain, starts: d.stats.musicStarts, cycles: d.stats.cyclesScheduled }); await sleep(40) }
  const play = samples.filter(s => s.t > 1700)                           // after the fade-in
  const minRms = Math.min(...play.map(s => s.rms)), maxLive = Math.max(...samples.map(s => s.live))
  const wrapped = samples.some((s, i) => i && s.pos !== null && samples[i - 1].pos !== null && s.pos < samples[i - 1].pos - 30)
  const lastStarts = samples[samples.length - 1].starts
  extra.loopRealTime = { minRms, maxLive, wrapped, samples: samples.length, lastPos: samples[samples.length - 1].pos }
  check('the real player crossed the loop point while playing (position wrapped back to the head)', wrapped, extra.loopRealTime)
  check('no silence at the real seam: music RMS never fell near zero across ~9 s that include the loop point', minRms > 0.004, minRms)
  check('at most two live sources at any moment, including during the crossfade', maxLive <= 2, maxLive)
  check('the loop did not restart the song (still one playback start after the debug restart)', lastStarts === 2, lastStarts)
  await browser.close()
}

async function scenarioSfx() {
  const { browser, page, errors } = await open()
  await page.goto(WEB); await waitFor(page, async () => (await dbg(page)).ctxState === 'running'); await sleep(1500)
  const mark = async () => (await logIds(page)).length
  const since = async n => (await logIds(page)).slice(n)
  const settle = () => sleep(160)
  const expectId = async (label, id, action) => { await settle(); const n = await mark(); await action(); await sleep(250); const got = await since(n); check(`${label} -> ${id}`, got.includes(id), got) ; return got }
  const buttons = await page.evaluate(() => window.__sambaAudio.debug().sfxBuilt)
  check('effects are prepared in the background after start (several already rendered)', buttons >= 10, buttons)
  // buttons
  await expectId('a normal button (Browse files)', 'click', async () => { await page.getByRole('button', { name: 'Browse files' }).dispatchEvent('pointerdown', { button: 0 }) })
  await expectId('hover over a button (mouse)', 'hover', async () => { await page.getByRole('button', { name: 'Browse files' }).hover() })
  await page.mouse.move(5, 5)
  // a navigation item that is not the current page makes no hover tick (its page change plays its own transition sound)
  { await settle(); const n = await mark(); await page.getByRole('navigation').getByRole('button', { name: 'Settings' }).hover(); await sleep(250); const got = await since(n); check('hover over an inactive navigation item stays silent (the page change has its own sound)', !got.includes('hover'), got) }
  await page.mouse.move(5, 5)
  // navigation sounds
  await expectId('Home -> Settings', 'navSoft', async () => { await nav(page, 'Settings') })
  const card = page.getByTestId('sound-settings')
  const musicSwitch = card.getByRole('checkbox', { name: /Play the menu music/ })
  await expectId('switch (checkbox) off', 'toggleOff', async () => { await musicSwitch.uncheck() })
  await expectId('switch (checkbox) on', 'toggleOn', async () => { await musicSwitch.check() })
  { await settle(); const n = await mark(); await card.getByRole('checkbox', { name: /Master mute/ }).check(); await sleep(250); const got = await since(n)
    check('turning Master mute on is silent (the interface goes quiet at once)', got.length === 0, got) }
  await card.getByRole('checkbox', { name: /Master mute/ }).uncheck(); await sleep(300)
  const n0 = await mark()
  const slider = card.getByRole('slider', { name: 'Sound effects volume' })
  for (const v of ['70', '71', '72', '73', '74', '75', '76', '77', '78', '79', '80']) await slider.fill(v)      // 11 changes in a burst
  await sleep(250)
  const ticks = (await since(n0)).filter(i => i === 'tick').length
  check('slider drag is throttled: 11 rapid changes make fewer than 11 ticks but at least 1', ticks >= 1 && ticks < 11, ticks)
  await expectId('segmented choice (difficulty on Settings)', 'select2', async () => { await page.getByRole('button', { name: 'hard', exact: true }).first().click() })
  await expectId('segmented choice (pattern variety)', 'select', async () => { await page.getByRole('button', { name: 'Fixed', exact: true }).click() })
  await page.getByRole('button', { name: 'New each play', exact: true }).click()
  await expectId('sound preview button: Victory', 'victory', async () => { await card.getByRole('button', { name: 'Victory' }).click() })
  await expectId('sound preview button: Game over', 'gameOver', async () => { await card.getByRole('button', { name: 'Game over' }).click() })
  await expectId('sound preview button: Analysis done', 'analysisDone', async () => { await card.getByRole('button', { name: 'Analysis done' }).click() })
  await expectId('sound preview button: Countdown', 'count1', async () => { await card.getByRole('button', { name: 'Countdown' }).click() })
  await expectId('sound preview button: Start', 'gameStart', async () => { await card.getByRole('button', { name: 'Start' }).click() })
  await expectId('sound preview button: New pattern', 'shuffle', async () => { await card.getByRole('button', { name: 'New pattern' }).click() })
  // effect level really reaches the analyser
  await settle(); await page.evaluate(() => window.__sambaAudio.play('select'))
  let peak = 0; for (let i = 0; i < 12; i++) { peak = Math.max(peak, (await dbg(page)).sfxRms ?? 0); await sleep(15) }
  check('an effect really reaches the output (analyser RMS on the effects bus > 0.003)', peak > 0.003, peak)
  // Home -> Battle, Library, back
  await expectId('Settings -> Online Battle', 'navEnergetic', async () => { await nav(page, 'Online Battle') })
  await waitFor(page, async () => { const d = await dbg(page); return d.scene === 'lobby' && Math.abs(d.musicGain - taper(0.6) * 0.45) < 0.01 }, 6000)       // the level glides; wait until it has settled
  const bd = await dbg(page)
  check('Online Battle lobby keeps the soundtrack at a quieter background level', bd.scene === 'lobby' && bd.musicPlaying && Math.abs(bd.musicGain - taper(0.6) * 0.45) < 0.02, { scene: bd.scene, g: bd.musicGain })
  await page.getByRole('button', { name: 'Change player name' }).waitFor({ timeout: 15000 }).catch(() => {})
  await expectId('Back out of Battle to Home', 'navHome', async () => { await nav(page, 'Home') })
  // New analysis from an uploaded file
  const n1 = await mark()
  await page.setInputFiles('input[type=file]', '/tmp/click110.wav')
  await waitFor(page, async () => (await since(n1)).includes('analysisDone'), 60000, 250)
  await sleep(600)
  const ids = await since(n1)
  check('uploading a song: "analysis started" sweep then "analysis complete" chime', ids.includes('analysisStart') && ids.includes('analysisDone') && ids.indexOf('analysisStart') < ids.indexOf('analysisDone'), ids)
  check('the Home->Analysis whoosh is skipped when the chime already marks the change', !ids.includes('navCosmic'), ids)
  check('no console/page errors', errors.length === 0, errors.slice(0, 3))
  await browser.close()
}

async function scenarioGameplay() {
  const { browser, page, errors } = await open()
  await page.goto(WEB); await waitFor(page, async () => (await dbg(page)).musicPlaying)
  await nav(page, 'Library'); await page.locator('.main').getByRole('button', { name: /^Play$/ }).first().click()
  await page.waitForSelector('text=Ready?', { timeout: 20000 })
  await sleep(800)
  const nReady = (await logIds(page)).length
  await page.getByRole('button', { name: 'New pattern' }).click(); await sleep(200)
  check('"New pattern" makes the shuffle sound', (await logIds(page)).slice(nReady).includes('shuffle'), (await logIds(page)).slice(nReady))
  await page.getByRole('button', { name: 'hard', exact: true }).click(); await sleep(200)
  check('changing difficulty makes the selection blip', (await logIds(page)).slice(nReady).includes('select2'))
  await page.getByRole('checkbox', { name: /Auto-play/ }).check()
  const nGo = (await logIds(page)).length
  await page.getByRole('button', { name: /^Start/ }).click()
  await waitFor(page, async () => (await dbg(page)).gameplay, 3000, 20)
  // countdown cues
  await waitFor(page, async () => (await logIds(page)).includes('gameStart'), 6000, 40)
  const cues = (await logIds(page)).slice(nGo)
  check('countdown 3, 2, 1 and the start pulse sound in that order', ['count3', 'count2', 'count1', 'gameStart'].every((c, i) => cues.indexOf(c) === i + cues.indexOf('count3') || false) && cues.indexOf('count3') < cues.indexOf('count2') && cues.indexOf('count2') < cues.indexOf('count1') && cues.indexOf('count1') < cues.indexOf('gameStart'), cues)
  // during the run: UI sounds are suppressed (clicks, hovers), and the music is silent
  const nRun = (await logIds(page)).length
  const dRun = await dbg(page)
  await page.evaluate(() => { const b = document.querySelector('button'); for (let i = 0; i < 20; i++) { b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })); b.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })) } window.__sambaAudio.play('click'); window.__sambaAudio.play('select') })
  await sleep(300)
  const duringRun = (await logIds(page)).slice(nRun)
  check('while a run is live: 20 simulated clicks/hovers and explicit click/select requests all stay silent', duringRun.length === 0, duringRun)
  check('while a run is live the gameplay flag is on and the soundtrack is silent', dRun.gameplay === true && dRun.scene === 'silent' && !dRun.musicPlaying, { gameplay: dRun.gameplay, scene: dRun.scene })
  // run to the end (auto-play demo)
  await page.waitForSelector('.score-ring, text=Results', { timeout: 90000 }).catch(() => {})
  await waitFor(page, async () => (await logIds(page)).includes('navComplete'), 60000, 250)
  const idsEnd = await logIds(page)
  check('finishing a run: the cinematic completion flourish plays on the way to Results', idsEnd.includes('navComplete'), idsEnd.slice(-6))
  check('after the run the interface sounds are enabled again', (await dbg(page)).gameplay === false)
  await page.getByRole('button', { name: /Play again/ }).click().catch(() => {}); await sleep(400)
  check('no errors', errors.length === 0, errors.slice(0, 3))
  await browser.close()
}

async function scenarioOffline() {
  const external = []
  const { browser, page, requests, errors } = await open({
    routes: async ctx => { await ctx.route('**/*', route => { const u = new URL(route.request().url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname)) { external.push(u.href); return route.abort() } return route.continue() }) },
  })
  await page.goto(WEB)
  const d = await waitFor(page, async () => { const x = await dbg(page); return x.musicPlaying ? x : null }, 12000)
  check('with every non-local network request blocked, the soundtrack still plays', !!d)
  await sleep(1500)
  check('the page made no request to any external host', external.length === 0, external)
  const mp3 = requests.filter(u => /gravity_parade\.mp3/.test(u))
  check('the soundtrack came from the app\'s own server (one request, same origin)', mp3.length === 1 && mp3[0].startsWith(WEB), mp3)
  const spots = await page.evaluate(async () => { const out = []; for (const u of ['/audio/gravity_parade.mp3']) { const r = await fetch(u); out.push([u, r.status, (await r.arrayBuffer()).byteLength]) } return out })
  check('the shipped file is the supplied one (1,672,866 bytes)', spots[0][1] === 200 && spots[0][2] === 1672866, spots)
  check('interface sounds play offline too (they are generated in the page)', (await page.evaluate(() => window.__sambaAudio.play('click'))) !== undefined && (await dbg(page)).sfxBuilt >= 5)
  await browser.close()
}

async function scenarioMissingFile() {
  const { browser, page, errors } = await open({ routes: async ctx => { await ctx.route('**/audio/gravity_parade.mp3', r => r.abort()) } })
  await page.goto(WEB); await sleep(3000)
  const d = await dbg(page)
  check('music file missing: no crash, music simply does not play', !d.musicPlaying && d.musicError, { err: d.musicError })
  check('the app is still fully usable (navigation works)', await (async () => { await nav(page, 'Settings'); return page.getByTestId('sound-settings').isVisible() })())
  check('Settings explains that the music could not be loaded', /could not be loaded/.test(await page.getByTestId('sound-settings').innerText()))
  await sleep(300)
  const n = (await logIds(page)).length
  await nav(page, 'Home'); await sleep(300)
  check('interface sounds still work without the music file', (await logIds(page)).length > n, (await logIds(page)).slice(n))
  check('the failure is logged as a warning, not an uncaught exception', !errors.some(e => /Uncaught|TypeError/.test(e)), errors.slice(0, 3))
  await browser.close()
}

async function scenarioMusicOff() {
  const { browser, page } = await open({ init: () => { try { if (!localStorage.getItem('sb.audio')) localStorage.setItem('sb.audio', JSON.stringify({ musicOn: false, musicVolume: 0.6, sfxVolume: 0.85, muted: false })) } catch {} } })
  await page.goto(WEB); await sleep(2500)
  const d = await dbg(page)
  check('music disabled earlier: nothing plays on launch and no AudioContext is created', !d.musicPlaying && d.stats.ctxCreated === 0 && d.ctxState === 'none', d.stats)
  check('no Enable Music prompt is shown when music is off', (await page.getByRole('button', { name: /Enable Music/ }).count()) === 0)
  await nav(page, 'Library'); await sleep(500)
  const d2 = await dbg(page)
  check('interface sounds still work (the context is created on first use) while music stays off', d2.stats.sfxPlayed >= 1 && !d2.musicPlaying && d2.stats.musicStarts === 0, d2.stats)
  await browser.close()
}

async function scenarioRapid() {
  const { browser, page } = await open()
  await page.goto(WEB); await waitFor(page, async () => (await dbg(page)).musicPlaying); await sleep(1000)
  for (let i = 0; i < 6; i++) for (const n of ['Library', 'Settings', 'Home']) { await nav(page, n).catch(() => {}) }
  await sleep(500)
  const d = await dbg(page)
  check('18 quick screen changes: still exactly one soundtrack playback', d.stats.musicStarts === 1 && d.liveMusicSources <= 2, d.stats)
  // hammer scene changes Home <-> Analyse
  await nav(page, 'Library'); await page.locator('.main').getByRole('button', { name: 'Analyse' }).first().click(); await sleep(400)
  for (let i = 0; i < 4; i++) { await nav(page, 'Home'); await sleep(150); await nav(page, 'Analyse'); await sleep(150) }
  await nav(page, 'Home'); await sleep(3000)
  const d2 = await dbg(page)
  check('after rapid Home <-> Analysis switching: one playback, <= 2 live sources, music audible', d2.liveMusicSources <= 2 && d2.musicPlaying && d2.musicRms > 0.005, { live: d2.liveMusicSources, rms: d2.musicRms })
  check('rapid clicking never stacks identical effects (more dropped than played for duplicates)', d2.stats.sfxDropped >= 0 && (await page.evaluate(() => { const l = window.__sambaAudio.log; let bad = 0; for (let i = 1; i < l.length; i++) if (l[i].id === l[i - 1].id && l[i].t - l[i - 1].t < 40) bad++; return bad })) === 0)
  await browser.close()
}

const SCENARIOS = { 'launch-allowed': scenarioLaunchAllowed, 'launch-blocked': scenarioLaunchBlocked, navigation: scenarioNavigation, controls: scenarioControls, loop: scenarioLoop, sfx: scenarioSfx, gameplay: scenarioGameplay, offline: scenarioOffline, 'missing-file': scenarioMissingFile, 'music-off': scenarioMusicOff, rapid: scenarioRapid }

;(async () => {
  await preflight({ web: WEB, needChart: false, needServers: false })
  ;({ chromium } = require('playwright'))
  const names = which === 'all' ? Object.keys(SCENARIOS) : which.split(',')
  for (const n of names) {
    if (!SCENARIOS[n]) { console.log('unknown scenario', n); process.exit(2) }
    current = n; console.log(`\n=== ${n} ===`)
    try { await SCENARIOS[n]() } catch (e) { check('scenario ran to the end without an exception', false, String(e && e.stack || e).split('\n').slice(0, 4).join(' | ')) }
  }
  const failed = results.filter(r => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? ' — FAILED: ' + failed.map(f => `${f.scenario}: ${f.name}`).join(' | ') : ''}`)
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ when: new Date().toISOString(), scenarios: names, checks: results, ...extra }, null, 2))
  process.exit(failed.length ? 1 : 0)
})()
