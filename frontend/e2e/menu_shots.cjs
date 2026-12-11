/**
 * Screenshots of the 3D MENU for each environment (V7.1). Needs a production build: npm run build.
 *   node e2e/menu_shots.cjs [outDir] [url]    (starts its own static server on dist/ when no url is given)
 */
const { chromium } = require('playwright')
const http = require('http'), fs = require('fs'), path = require('path')
const root = path.join(__dirname, '..'), dist = path.join(root, 'dist')
const out = path.resolve(process.argv[2] || path.join(root, '.tmp/menu_shots'))
fs.mkdirSync(out, { recursive: true })
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' }
const server = http.createServer((req, res) => {
  let f = path.join(dist, decodeURIComponent(req.url.split('?')[0])); if (!f.startsWith(dist)) { res.statusCode = 403; return res.end() }
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html')
  res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream'); res.end(fs.readFileSync(f))
})
const sleep = ms => new Promise(r => setTimeout(r, ms))
;(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const url = process.argv[3] || `http://127.0.0.1:${server.address().port}/`
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle'] })
  for (const env of ['aurora', 'cosmic', 'ember']) for (const fx of ['high', 'low']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await ctx.addInitScript(([e, q]) => { localStorage.setItem('sb.menuFx', q); localStorage.setItem('sb.appearance', JSON.stringify(e)); localStorage.setItem('sb.theme', JSON.stringify(e)) }, [env, fx])
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()) })
    await p.goto(url); await sleep(1200)
    await p.fill('input[placeholder="Enter player name"]', 'Tester').catch(() => {}); await p.click('text=Continue').catch(() => {}); await sleep(4500)
    const file = path.join(out, `menu_${env}_${fx}.png`); await p.screenshot({ path: file })
    const st = await p.evaluate(() => window.__sbMenu && window.__sbMenu()).catch(() => null)
    console.log(env, fx, file, JSON.stringify(st && { env: st.env, lost: st.lost, level: st.level }), errs.slice(0, 2).join(' | '))
    await ctx.close()
  }
  await browser.close(); server.close()
})().catch(e => { console.error(e); process.exit(1) })
