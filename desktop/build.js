/*
 * Builds the portable desktop app:   out/SambaBeatmaster/SambaBeatmaster.exe   (a folder: copy it anywhere, no install needed)
 *
 *   cd desktop
 *   npm install
 *   npm run build            (needs internet ONCE, for Electron and Python packages; the result runs offline)
 *
 * What it does
 *   1. builds the web app in desktop mode (frontend/dist: one address for page, API and battle server)
 *   2. downloads the official Windows "embeddable" Python, adds pip, installs backend/requirements-desktop.txt into it
 *   3. packages Electron (the window) and copies in Python, the backend and the web app
 *   4. prepares the analysis engine once so the first song is fast (valid where the folder stays; a moved folder prepares itself again)
 *   5. writes the launcher for LAN battles and a short README next to the exe
 *
 * Options
 *   --target win32-x64 | linux-x64 | darwin-arm64 ...   default: this computer's platform (the Python step is Windows-only)
 *   --skip-frontend      reuse frontend/dist as it is
 *   --skip-python        do not bundle Python (development tests)
 *   --python-dir <dir>   use this ready Python folder instead of downloading (must contain python.exe and pip)
 *   (default)            copy the Python installed on this computer (3.10 - 3.13, 64-bit); no download from python.org
 *   --download-python    download the official embeddable Python 3.12 instead
 *   --no-warm            skip step 4
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const DESK = __dirname
const OUT = path.join(DESK, 'out')
const WORK = path.join(DESK, 'build-cache')
const PY_VERSION = '3.12.10'                               // the last 3.12 release with Windows binaries; every backend wheel exists for it
const PY_EMBED_URL = `https://www.python.org/ftp/python/${PY_VERSION}/python-${PY_VERSION}-embed-amd64.zip`
const GET_PIP_URL = 'https://bootstrap.pypa.io/get-pip.py'

const argv = process.argv.slice(2)
const flag = n => argv.includes('--' + n)
const opt = n => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : undefined }
const target = opt('target') || `${process.platform}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`
const [platform, arch] = target.split('-')
const hostWin = process.platform === 'win32'

let lastStep = 'starting'
let finished = false
const step = m => { lastStep = m; console.log(`\n=== ${m}`) }
function run(cmd, args, o = {}) {
  console.log(`> ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: hostWin && !/\.exe$/i.test(cmd), ...o })
  if (r.status !== 0) throw new Error(`${cmd} failed (exit ${r.status})`)
}
const { download } = require('./download')
const copyFiltered = (src, dst, skip) => fs.cpSync(src, dst, { recursive: true, filter: s => !skip(path.relative(src, s).split(path.sep).join('/')) })


// The Python installed on this computer: must be a real install (not the Microsoft Store stub, which cannot be copied), 3.10 - 3.13, 64-bit.
function findSystemPython() {
  const tries = [['py', ['-3']], ['python', []], ['python3', []]]
  const probe = 'import sys,struct;print(sys.base_prefix);print("%d.%d.%d"%sys.version_info[:3]);print(struct.calcsize("P")*8)'
  const problems = []
  for (const [cmd, pre] of tries) {
    const r = spawnSync(cmd, [...pre, '-c', probe], { encoding: 'utf8', shell: hostWin })
    if (r.status !== 0 || !r.stdout) { problems.push(`${cmd}: not found`); continue }
    const [prefix, version, bits] = r.stdout.trim().split(/\r?\n/)
    const [maj, min] = version.split('.').map(Number)
    if (/WindowsApps/i.test(prefix)) { problems.push(`${cmd}: ${prefix} is the Microsoft Store Python (cannot be copied)`); continue }
    if (!fs.existsSync(path.join(prefix, 'python.exe'))) { problems.push(`${cmd}: no python.exe in ${prefix}`); continue }
    if (maj !== 3 || min < 10 || min > 13) { problems.push(`${cmd}: Python ${version} (need 3.10 to 3.13)`); continue }
    if (bits !== '64') { problems.push(`${cmd}: ${bits}-bit Python (need 64-bit)`); continue }
    return { prefix, version }
  }
  throw new Error('No usable installed Python was found:\n  ' + problems.join('\n  ') + '\nInstall Python 3.12 or 3.13 (64-bit) from python.org, or run build_desktop.bat --download-python.')
}


// ---- Our own Electron assembly (replaces @electron/packager, which silently stopped on some Windows computers) ----
async function getElectronDist(plat, arch) {
  const ver = require('electron/package.json').version
  const exeName = plat === 'win32' ? 'electron.exe' : 'electron'
  const local = path.join(DESK, 'node_modules', 'electron', 'dist')
  const sameHost = plat === process.platform && arch === process.arch
  if (sameHost && fs.existsSync(path.join(local, exeName)) && fs.existsSync(path.join(local, 'resources', 'default_app.asar'))) {
    console.log(`Using the Electron ${ver} that npm already installed`); return local
  }
  const dist = path.join(WORK, `electron-${ver}-${plat}-${arch}`)
  if (!fs.existsSync(path.join(dist, exeName))) {
    fs.mkdirSync(WORK, { recursive: true })
    const zip = path.join(WORK, `electron-v${ver}-${plat}-${arch}.zip`)
    if (!fs.existsSync(zip) || fs.statSync(zip).size < 50e6) {
      console.log(`Downloading Electron ${ver} for ${plat}-${arch} (about 110 MB)`)
      await download(`https://github.com/electron/electron/releases/download/v${ver}/electron-v${ver}-${plat}-${arch}.zip`, zip)
    }
    fs.rmSync(dist, { recursive: true, force: true })
    await require('extract-zip')(zip, { dir: path.resolve(dist) })
  }
  return dist
}

async function setWindowsExeInfo(exePath, iconPath) {
  try {
    const { load } = require('resedit/cjs'); const R = await load()
    const exe = R.NtExecutable.from(fs.readFileSync(exePath)); const res = R.NtExecutableResource.from(exe)
    const groups = R.Resource.IconGroupEntry.fromEntries(res.entries)
    if (groups.length && fs.existsSync(iconPath)) {
      const icons = R.Data.IconFile.from(fs.readFileSync(iconPath)).icons.map(i => i.data)
      R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, groups[0].id, groups[0].lang, icons)
    }
    const vi = R.Resource.VersionInfo.fromEntries(res.entries)
    if (vi.length) {
      const langs = vi[0].getAllLanguagesForStringValues()
      if (langs.length) vi[0].setStringValues(langs[0], { FileDescription: 'Samba Beatmaster', ProductName: 'Samba Beatmaster', InternalName: 'SambaBeatmaster', OriginalFilename: 'SambaBeatmaster.exe', LegalCopyright: 'Samba Beatmaster' })
      vi[0].outputToResourceEntries(res.entries)
    }
    res.outputResource(exe)
    fs.writeFileSync(exePath, Buffer.from(exe.generate()))
  } catch (e) { console.log('NOTE: could not set the program icon (the game still works):', e.message) }
}

async function assembleElectron(plat, arch) {
  const appDir = path.join(OUT, `SambaBeatmaster-${plat}-${arch}`)
  const dist = await getElectronDist(plat, arch)
  step('Assembling the window program')
  fs.rmSync(appDir, { recursive: true, force: true })
  copyFiltered(dist, appDir, r => r === 'resources/default_app.asar')
  const exeNew = plat === 'win32' ? 'SambaBeatmaster.exe' : 'SambaBeatmaster'
  fs.renameSync(path.join(appDir, plat === 'win32' ? 'electron.exe' : 'electron'), path.join(appDir, exeNew))
  const stage = path.join(WORK, 'app-stage'); fs.rmSync(stage, { recursive: true, force: true }); fs.mkdirSync(stage, { recursive: true })
  for (const f of ['package.json', 'main.js', 'splash.html', 'icon.png']) fs.copyFileSync(path.join(DESK, f), path.join(stage, f))
  const res = path.join(appDir, 'resources'); fs.mkdirSync(res, { recursive: true })
  await require('@electron/asar').createPackage(stage, path.join(res, 'app.asar'))
  if (plat === 'win32') await setWindowsExeInfo(path.join(appDir, exeNew), path.join(DESK, 'icon.ico'))
  return appDir
}

async function bundlePython(dest) {
  if (opt('python-dir')) { step(`Using the Python in ${opt('python-dir')}`); fs.cpSync(opt('python-dir'), dest, { recursive: true }); return }
  if (!flag('download-python') && !opt('python-dir')) argv.push('--system-python')   // default: reuse the Python already installed (fast, no python.org download)
  if (flag('system-python')) {
    step('Looking for the Python installed on this computer')
    const base = findSystemPython()
    step(`Copying the Python installed on this computer (${base.version}, ${base.prefix}) instead of downloading one`)
    // Everything except its own packages (ours are installed fresh, so nothing of yours can conflict) and things a game never needs.
    copyFiltered(base.prefix, dest, r =>
      /^(Doc|Scripts|include|libs|Tools|tcl|share|Lib\/site-packages|Lib\/test|Lib\/idlelib|Lib\/turtledemo|Lib\/lib2to3)(\/|$)/.test(r) ||
      /(^|\/)__pycache__(\/|$)/.test(r) || /^(NEWS\.txt|vcruntime.*\.dll\.bak)$/.test(r))
    fs.mkdirSync(path.join(dest, 'Lib', 'site-packages'), { recursive: true })
    step('Adding pip to the copied Python')
    const pyExe = path.join(dest, 'python.exe')
    if (spawnSync(pyExe, ['-m', 'ensurepip', '--default-pip'], { stdio: 'inherit' }).status !== 0) {
      console.log('ensurepip is not in this Python; downloading get-pip.py instead')
      fs.mkdirSync(WORK, { recursive: true })
      const getPip = path.join(WORK, 'get-pip.py')
      if (!fs.existsSync(getPip)) await download(GET_PIP_URL, getPip)
      run(pyExe, [getPip, '--no-warn-script-location', '--no-cache-dir'])
    }
    return
  }
  step(`Downloading Python ${PY_VERSION} (embeddable, Windows 64-bit)`)
  fs.mkdirSync(WORK, { recursive: true })
  const zip = path.join(WORK, `python-${PY_VERSION}-embed-amd64.zip`)
  if (!fs.existsSync(zip) || fs.statSync(zip).size < 5e6) await download(PY_EMBED_URL, zip)
  const extract = require('extract-zip')
  await extract(zip, { dir: path.resolve(dest) })
  // Let the embeddable Python find pip's packages and the backend (a ._pth file replaces the normal search path completely).
  const pth = fs.readdirSync(dest).find(f => /^python\d+\._pth$/i.test(f))
  if (!pth) throw new Error('python*._pth not found in the embeddable Python.')
  const stem = pth.replace(/\._pth$/i, '')
  fs.writeFileSync(path.join(dest, pth), [`${stem}.zip`, '.', 'Lib\\site-packages', '..\\backend', 'import site', ''].join('\r\n'))
  const getPip = path.join(WORK, 'get-pip.py')
  if (!fs.existsSync(getPip)) await download(GET_PIP_URL, getPip)
  const py = path.join(dest, 'python.exe')
  step('Installing pip')
  run(py, [getPip, '--no-warn-script-location', '--no-cache-dir'])
}

function installRequirements(dest) {
  step('Installing the backend packages into the bundled Python (this is the long step)')
  const py = path.join(dest, 'python.exe')
  run(py, ['-m', 'pip', 'install', '--no-warn-script-location', '--no-cache-dir', '--only-binary=:all:', '-r', path.join(ROOT, 'backend', 'requirements-desktop.txt')])
  step('Checking the bundled Python can load everything')
  run(py, ['-c', 'import fastapi, uvicorn, socketio, numpy, pandas, scipy, sklearn, librosa, soundfile, imageio_ffmpeg, numba; print("imports ok")'])
}

async function main() {
  const t0 = Date.now()
  console.log(`Building Samba Beatmaster desktop for ${target}`)

  if (!flag('skip-frontend')) {
    step('Building the web app (desktop mode)')
    run('npm', ['install'], { cwd: path.join(ROOT, 'frontend') })
    run('npm', ['run', 'build'], { cwd: path.join(ROOT, 'frontend'), env: { ...process.env, VITE_SAMBA_DESKTOP: '1' } })
  }
  const web = path.join(ROOT, 'frontend', 'dist')
  if (!fs.existsSync(path.join(web, 'index.html'))) throw new Error('frontend/dist/index.html is missing.')

  step('Preparing the window (Electron)')
  fs.rmSync(OUT, { recursive: true, force: true })
  let appDir
  if (platform === 'darwin') {
    const packager = require('@electron/packager')
    ;[appDir] = await packager({ dir: DESK, out: OUT, overwrite: true, platform, arch, name: 'SambaBeatmaster', executableName: 'SambaBeatmaster', icon: path.join(DESK, 'icon'), prune: false, asar: true,
      ignore: [/^\/node_modules($|\/)/, /^\/out($|\/)/, /^\/build-cache($|\/)/, /^\/\.data($|\/)/, /^\/build\.js$/, /^\/README/, /^\/icon\.ico$/, /^\/\.gitignore$/] })
  } else appDir = await assembleElectron(platform, arch)
  const res = platform === 'darwin' ? path.join(appDir, 'SambaBeatmaster.app', 'Contents', 'Resources') : path.join(appDir, 'resources')
  step('Copying the backend and the web app')
  copyFiltered(path.join(ROOT, 'backend'), path.join(res, 'backend'), r =>
    /(^|\/)__pycache__(\/|$)/.test(r) || /^tests(\/|$)/.test(r) || /^data\/(library|processed|numba_cache|sessions)(\/|$)/.test(r) ||
    /^\.pytest_cache/.test(r) || /^notebooks(\/|$)/.test(r) || /\.pyc$/.test(r))
  copyFiltered(web, path.join(res, 'web'), () => false)

  if (!flag('skip-python')) {
    if (platform !== 'win32') console.log('NOTE: the Python bundling step is written for Windows; for another target pass --skip-python and set SAMBA_PYTHON.')
    else {
      const dest = path.join(res, 'python')
      await bundlePython(dest)
      installRequirements(dest)
    }
  }

  const data = path.join(appDir, 'data')
  fs.mkdirSync(data, { recursive: true })
  if (!flag('no-warm') && !flag('skip-python') && platform === 'win32' && hostWin) {
    step('Preparing the analysis engine (so the first song is fast)')
    try {
      run(path.join(res, 'python', 'python.exe'), ['-X', 'utf8', path.join(res, 'backend', 'scripts', 'warm_cache.py')],
        { env: { ...process.env, NUMBA_CACHE_DIR: path.join(data, 'numba_cache') } })
    } catch (e) { console.log('Warm-up skipped (the app prepares itself on first launch):', e.message) }
  }

  step('Writing launcher and README')
  const exe = platform === 'win32' ? 'SambaBeatmaster.exe' : 'SambaBeatmaster'
  if (platform === 'win32') {
    fs.writeFileSync(path.join(appDir, 'Samba Beatmaster (LAN battle).bat'),
      ['@echo off', 'rem Starts the game so other devices on the same Wi-Fi can join an Online Battle (the window title shows the address).',
        'rem Windows may ask once whether to allow the app through the firewall: allow it on PRIVATE networks.',
        'cd /d "%~dp0"', `start "" "${exe}" --lan`, ''].join('\r\n'))
  }
  fs.copyFileSync(path.join(DESK, 'README-DESKTOP.txt'), path.join(appDir, 'README.txt'))
  // Never say "done" unless everything is really there.
  const must = [path.join(appDir, exe), path.join(res, 'backend', 'desktop_server.py'), path.join(res, 'web', 'index.html')]
  if (platform === 'win32' && !flag('skip-python')) must.push(path.join(res, 'python', 'python.exe'), path.join(res, 'python', 'Lib', 'site-packages', 'librosa'))
  const missing = must.filter(f => !fs.existsSync(f))
  if (missing.length) throw new Error('The build finished but these are missing:\n  ' + missing.join('\n  '))
  finished = true
  console.log(`\nBUILD COMPLETE in ${Math.round((Date.now() - t0) / 1000)} s.\nThe app folder: ${appDir}\nStart it with: ${path.join(appDir, exe)}`)
}

// A promise that never settles makes Node exit quietly with code 0 (looking like success). Catch that and fail loudly instead.
process.on('beforeExit', () => { if (!finished && !process.exitCode) { console.error(`\nBUILD STOPPED UNEXPECTEDLY during: ${lastStep}\nNothing is finished. Check your internet connection and run build_desktop.bat again.`); process.exitCode = 1 } })
process.on('unhandledRejection', e => { console.error('\nBUILD FAILED (unhandled):', e && e.message || e); process.exit(1) })
main().catch(e => { console.error('\nBUILD FAILED during:', lastStep, '\n', e.message); process.exit(1) })
