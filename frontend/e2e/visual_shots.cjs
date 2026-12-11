/**
 * Renders the real three.js environments in a headless browser (software WebGL if there is no GPU) and saves screenshots.
 *   node e2e/visual_shots.cjs [outDir] [theme[:L[:dense[:t]]] ...]
 * e.g. node e2e/visual_shots.cjs .tmp/shots aurora:1:1:30 cosmic:0.55:0:30
 */
const { chromium } = require('playwright')
const { execSync } = require('child_process')
const http = require('http'), fs = require('fs'), path = require('path')
const root = path.join(__dirname, '..')
const out = path.resolve(process.argv[2] || path.join(root, '.tmp/shots'))
const specs = process.argv.slice(3).length ? process.argv.slice(3) : ['aurora:1:1:30', 'cosmic:1:1:30', 'ember:1:1:30']
const dist = path.join(root, '.tmp/harness')
fs.mkdirSync(out, { recursive: true })
execSync(`npx esbuild e2e/harness/visual.tsx --bundle --splitting --format=esm --outdir=${dist} --define:import.meta.env.DEV=true --define:import.meta.env.BASE_URL='"/"' --jsx=automatic --log-level=error --loader:.css=empty`, { cwd: root, stdio: 'inherit' })
fs.copyFileSync(path.join(root, 'e2e/harness/index.html'), path.join(dist, 'index.html'))
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'))
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.statusCode = 404; return res.end() }
  res.setHeader('content-type', f.endsWith('.html') ? 'text/html' : 'text/javascript'); res.end(fs.readFileSync(f))
})
;(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle'] })
  for (const spec of specs) {
    const [theme, L = '1', dense = '0', t = '30'] = spec.split(':')
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
    const logs = []
    page.on('console', m => logs.push(m.text())); page.on('pageerror', e => logs.push('PAGEERROR ' + e.message))
    const gfx = process.env.GFX || 'ultra'                                        // ultra | high | medium | low (Balanced / Performance in the UI)
    await page.addInitScript(g => { globalThis.__emberNoGov = true; globalThis.__auroraLockQ = true; try { localStorage.setItem('sb.gfx3d', g) } catch {} }, gfx)
    await page.goto(`http://127.0.0.1:${port}/?theme=${theme}&L=${L}&dense=${dense}&t=${t}`)
    await page.waitForTimeout(Number(process.env.WAIT || 9000))                   // software WebGL: let the scene load and a few frames render
    const file = path.join(out, `${theme}_${gfx}_L${L}_d${dense}.png`)
    await page.screenshot({ path: file })
    const info = await page.evaluate(() => { const s = globalThis.__sambaScene && globalThis.__sambaScene(); return { mode: s && (s.aurora.mode + '/' + s.cosmic.mode), ph: s && s.phase, gfx: globalThis.__sbGfx, gl: globalThis.__sbGl && globalThis.__sbGl.glDiag.events.slice(-6) } })
    console.log(theme, file, JSON.stringify(info), logs.filter(l => /error|fail|WARN/i.test(l)).slice(0, 5).join(' | '))
    await page.close()
  }
  await browser.close(); server.close()
})().catch(e => { console.error(e); process.exit(1) })
