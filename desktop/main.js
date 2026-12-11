/*
 * Samba Beatmaster desktop shell (Electron).
 *
 * Starts the bundled Python server (backend/desktop_server.py: web app + analysis API + Online Battle on ONE local port), waits until it
 * has prepared the analysis engine, then shows the game in its own window. No browser, no internet, nothing to install.
 *
 *   packaged:  <app folder>/SambaBeatmaster.exe, resources/{python,backend,web}, data/ next to the exe (library, settings, logs)
 *   dev:       npx electron .   (set SAMBA_PYTHON to a Python that has the backend requirements; uses ../backend and ../frontend/dist)
 *
 * Options:   --lan         let other devices on the same Wi-Fi join an Online Battle (they open the address shown in the window title)
 *            --fullscreen  start full screen (F11 toggles it at any time)
 * Env:       SAMBA_PYTHON, SAMBA_DATA_DIR, SAMBA_PORT, SAMBA_DEBUG=1 (F12 opens the developer tools)
 */
const { app, BrowserWindow, Menu, shell, dialog } = require('electron')
const { spawn, spawnSync } = require('child_process')
const http = require('http')
const net = require('net')
const os = require('os')
const fs = require('fs')
const path = require('path')

const WIN = process.platform === 'win32'
const PACKAGED = app.isPackaged
const RES = process.resourcesPath
const BACKEND = process.env.SAMBA_BACKEND_DIR || (PACKAGED ? path.join(RES, 'backend') : path.join(__dirname, '..', 'backend'))
const WEB = process.env.SAMBA_WEB_DIR || (PACKAGED ? path.join(RES, 'web') : path.join(__dirname, '..', 'frontend', 'dist'))
const PYTHON = process.env.SAMBA_PYTHON || (PACKAGED ? path.join(RES, 'python', WIN ? 'python.exe' : 'bin/python3') : (WIN ? 'python' : 'python3'))
const LAN = process.argv.includes('--lan') || process.env.SAMBA_LAN === '1'
const DEBUG = process.env.SAMBA_DEBUG === '1'
// A FIXED port: the page's address is its storage key, so a different port every launch would forget the player's name, settings and scores.
const PREFERRED_PORT = Number(process.env.SAMBA_PORT) || 18771
const WARM_TIMEOUT_MS = 20 * 60 * 1000

// ---------------------------------------------------------------------------------------------- data folder (portable: next to the exe)
function pickDataDir() {
  const want = process.env.SAMBA_DATA_DIR || (PACKAGED ? path.join(path.dirname(process.execPath), 'data') : path.join(__dirname, '.data'))
  for (const dir of [want, path.join(app.getPath('appData'), 'SambaBeatmaster', 'data')]) {
    try {
      fs.mkdirSync(dir, { recursive: true })
      const t = path.join(dir, '.write-test'); fs.writeFileSync(t, 'x'); fs.unlinkSync(t)
      return dir
    } catch { /* read-only location (e.g. a locked pen drive or Program Files): try the next place */ }
  }
  throw new Error('No writable folder for the game data.')
}
const DATA = pickDataDir()
app.setPath('userData', path.join(DATA, 'window'))          // player name, settings, scores kept in the browser storage travel with the folder
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

// ---------------------------------------------------------------------------------------------- helpers
const sleep = ms => new Promise(r => setTimeout(r, ms))

function portFree(port, host) {
  return new Promise(res => {
    const s = net.createServer()
    s.once('error', () => res(false))
    s.once('listening', () => s.close(() => res(true)))
    s.listen(port, host)
  })
}
async function pickPort() {
  const host = LAN ? '0.0.0.0' : '127.0.0.1'
  for (let p = PREFERRED_PORT; p < PREFERRED_PORT + 20; p++) if (await portFree(p, host)) return p
  throw new Error(`No free port near ${PREFERRED_PORT}.`)
}
function getJson(port, route) {
  return new Promise(res => {
    const req = http.get({ host: '127.0.0.1', port, path: route, timeout: 1500 }, r => {
      let b = ''; r.on('data', d => (b += d)); r.on('end', () => { try { res(JSON.parse(b)) } catch { res(null) } })
    })
    req.on('error', () => res(null)); req.on('timeout', () => { req.destroy(); res(null) })
  })
}
function lanAddresses(port) {
  const out = []
  for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) {
    if (i.family === 'IPv4' && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address)) out.push(`http://${i.address}:${port}`)
  }
  return out
}

// ---------------------------------------------------------------------------------------------- backend process
let server = null, serverExit = null
const logDir = path.join(DATA, 'logs'); fs.mkdirSync(logDir, { recursive: true })
const logFile = path.join(logDir, 'backend.log')
function tailLog(n = 12) { try { return fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/).slice(-n).join('\n') } catch { return '' } }

function startServer(port) {
  fs.writeFileSync(logFile, `[${new Date().toISOString()}] starting ${PYTHON}\n`)
  const out = fs.openSync(logFile, 'a')
  const args = ['-X', 'utf8', ...(PACKAGED && WIN ? ['-s'] : []), path.join(BACKEND, 'desktop_server.py'), '--port', String(port), '--web', WEB, '--data', DATA, '--parent-pid', String(process.pid)]
  if (LAN) args.push('--lan')
  server = spawn(PYTHON, args, {
    cwd: BACKEND, windowsHide: true, stdio: ['ignore', out, out],
    env: { ...(PACKAGED ? { ...process.env, PYTHONHOME: '', PYTHONPATH: '' } : process.env), PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8', SAMBA_DATA_DIR: DATA },
  })
  server.on('error', e => { serverExit = `could not start Python (${e.message})` })
  server.on('exit', (code, sig) => { serverExit = `the server stopped (code ${code}${sig ? ', ' + sig : ''})` })
}
function stopServer() {
  if (!server || server.exitCode !== null) return
  try {
    if (WIN) spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { windowsHide: true })
    else server.kill('SIGTERM')
  } catch { /* already gone */ }
}

// ---------------------------------------------------------------------------------------------- windows
let splash = null, main = null, port = 0
const say = (m, s, err) => { try { splash && !splash.isDestroyed() && splash.webContents.executeJavaScript(`setStatus(${JSON.stringify(m)},${JSON.stringify(s || '')},${!!err})`) } catch { /* splash closing */ } }

function makeSplash() {
  splash = new BrowserWindow({ width: 560, height: 360, frame: false, resizable: false, show: false, backgroundColor: '#0b0a1f', icon: path.join(__dirname, 'icon.png'), title: 'Samba Beatmaster' })
  splash.once('ready-to-show', () => splash.show())
  splash.loadFile(path.join(__dirname, 'splash.html'))
}

function makeMain() {
  main = new BrowserWindow({
    width: 1280, height: 800, minWidth: 960, minHeight: 600, show: false, backgroundColor: '#0b0a1f', autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'), title: 'Samba Beatmaster', fullscreen: process.argv.includes('--fullscreen'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, devTools: DEBUG },
  })
  const origin = `http://127.0.0.1:${port}`
  const lan = LAN ? lanAddresses(port) : []
  main.setTitle('Samba Beatmaster' + (lan.length ? `   |   other devices on this Wi-Fi: ${lan.join('  or  ')}` : ''))
  main.on('page-title-updated', e => e.preventDefault())
  main.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' } })
  main.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(origin)) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url) } })
  main.webContents.session.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'fullscreen' || perm === 'clipboard-sanitized-write'))
  main.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F11') { main.setFullScreen(!main.isFullScreen()); e.preventDefault() }
    else if (DEBUG && input.key === 'F12') main.webContents.toggleDevTools()
  })
  main.webContents.on('render-process-gone', () => { if (main && !main.isDestroyed()) main.reload() })
  main.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (isMain && code !== -3) setTimeout(() => { if (main && !main.isDestroyed()) main.loadURL(origin) }, 800)
  })
  main.once('ready-to-show', () => { main.show(); if (splash && !splash.isDestroyed()) splash.close() })
  main.on('closed', () => { main = null; app.quit() })
  main.loadURL(origin)
}

// ---------------------------------------------------------------------------------------------- start up
async function boot() {
  makeSplash()
  try { port = await pickPort() } catch (e) { return fail(e.message) }
  if (!fs.existsSync(path.join(WEB, 'index.html'))) return fail(`The game files are missing (${WEB}). Rebuild the app.`)
  startServer(port)
  const t0 = Date.now()
  let reachable = false
  for (;;) {
    if (serverExit) return fail(`The game server could not start: ${serverExit}.`, tailLog())
    const h = await getJson(port, '/health')
    const secs = Math.round((Date.now() - t0) / 1000)
    if (h && h.status === 'ok') {
      reachable = true
      if (h.warm) break
      say('Preparing the analysis engine…', `First launch on a computer (or in a new folder) can take a few minutes. ${secs} s`)
    } else {
      say('Starting…', secs > 15 ? `${secs} s (loading the audio libraries)` : '')
    }
    if (Date.now() - t0 > WARM_TIMEOUT_MS) { if (reachable) break; return fail('The game server did not start in time.', tailLog()) }
    await sleep(500)
  }
  say('Opening the game…')
  makeMain()
}
function fail(msg, detail) {
  say('Something went wrong', msg, true)
  dialog.showErrorBox('Samba Beatmaster', `${msg}\n\n${detail ? detail + '\n\n' : ''}Log file:\n${logFile}`)
  stopServer(); app.quit()
}

if (!app.requestSingleInstanceLock()) { app.quit() } else {
  app.on('second-instance', () => { if (main) { if (main.isMinimized()) main.restore(); main.focus() } })
  app.whenReady().then(() => { Menu.setApplicationMenu(null); boot().catch(e => fail(String(e && e.message || e))) })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', stopServer)
  process.on('exit', stopServer)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stopServer(); process.exit(0) })
}
