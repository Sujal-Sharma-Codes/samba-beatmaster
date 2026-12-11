/**
 * V7.1 browser check of the graphics profiles and of resource cleanup, on the real three.js worlds (software WebGL is fine).
 *   node e2e/gfx_e2e.cjs
 *  1. every preset really changes the live feature set (scenery density, particles, atmosphere layers, LOD, shader extras)
 *  2. switching the environment 6 times in a row disposes every world: geometries and textures held by the renderer are 0 after the world, track and
 *     render target are disposed (before the renderer itself goes), for every environment, at Ultra and at Performance
 *  3. no page errors or shader compile errors in any of it
 */
const { chromium } = require('playwright')
const { execSync } = require('child_process')
const http = require('http'), fs = require('fs'), path = require('path')
const root = path.join(__dirname, '..'), dist = path.join(root, '.tmp/harness')
execSync(`npx esbuild e2e/harness/visual.tsx --bundle --splitting --format=esm --outdir=${dist} --define:import.meta.env.DEV=true --define:import.meta.env.BASE_URL='"/"' --log-level=error`, { cwd: root, stdio: 'inherit' })
fs.copyFileSync(path.join(root, 'e2e/harness/index.html'), path.join(dist, 'index.html'))
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'))
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.statusCode = 404; return res.end() }
  res.setHeader('content-type', f.endsWith('.html') ? 'text/html' : 'text/javascript'); res.end(fs.readFileSync(f))
})
let pass = 0, fail = 0
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ', m) } else { fail++; console.log('  FAIL', m) } }
;(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle'] })
  const feats = {}
  for (const gfx of ['ultra', 'high', 'medium', 'low']) {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 })
    const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (/error|fail/i.test(m.text()) && !/ERR_CONNECTION|favicon/i.test(m.text())) errs.push(m.text().slice(0, 160)) })
    await page.addInitScript(g => { globalThis.__emberNoGov = true; globalThis.__auroraLockQ = true; try { localStorage.setItem('sb.gfx3d', g) } catch {} }, gfx)
    await page.goto(`http://127.0.0.1:${port}/?theme=aurora&L=1&dense=1&t=30`); await page.waitForTimeout(6000)
    feats[gfx] = await page.evaluate(() => ({ ...globalThis.__sbFx }))
    console.log(`\n${gfx}: ${JSON.stringify(feats[gfx])}`)
    if (gfx === 'ultra' || gfx === 'low') {
      const order = ['cosmic', 'ember', 'aurora', 'cosmic', 'ember', 'aurora']
      for (const th of order) {
        await page.evaluate(t => window.__setTheme(t), th); await page.waitForTimeout(3500)
        const d = await page.evaluate(() => globalThis.__sbDispose || null)
        ok(d && d.after.geometries === 0 && d.after.textures === 0, `${gfx}: after switching to ${th} the previous world left 0 geometries / 0 textures (was ${d ? d.before.geometries + ' / ' + d.before.textures : 'no probe'})`)
      }
    }
    ok(errs.length === 0, `${gfx}: no page or shader errors ${errs.slice(0, 2).join(' | ')}`)
    await page.close()
  }
  const keys = ['detail', 'particles', 'layers', 'lod']
  console.log('')
  for (const k of keys) ok(feats.ultra[k] >= feats.high[k] && feats.high[k] >= feats.medium[k] && feats.medium[k] >= feats.low[k] && feats.ultra[k] > feats.low[k], `${k}: Ultra >= High >= Balanced >= Performance, and Ultra > Performance (${['ultra', 'high', 'medium', 'low'].map(g => feats[g][k]).join(' / ')})`)
  ok(feats.ultra.rich === true && feats.low.rich === false, 'shader extras on at Ultra, off at Performance')
  await browser.close(); server.close()
  console.log(`\n${fail ? `${pass} passed, ${fail} FAILED` : `all ${pass} checks passed`}`)
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
