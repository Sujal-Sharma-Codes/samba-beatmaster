/**
 * Pre-flight checks for the end-to-end tests. Prints ONE clear message per missing requirement and exits with code 3,
 * instead of letting a test fail later with a confusing timeout.
 */
const fs = require('fs')
const http = require('http')
const path = require('path')

function get(url, ms = 2500) {
  return new Promise(resolve => {
    const req = http.get(url, res => { res.resume(); resolve(res.statusCode) })
    req.setTimeout(ms, () => { req.destroy(); resolve(0) })
    req.on('error', () => resolve(0))
  })
}

async function preflight({ web = 'http://127.0.0.1:4173', needServers = true, needChart = true } = {}) {
  const problems = []
  try { require.resolve('playwright') } catch {
    problems.push('Playwright is not installed. Run:  npm install   (it is a devDependency), then:  npm run e2e:install')
  }
  if (!problems.length) {
    try {
      const { chromium } = require('playwright')
      const exe = chromium.executablePath()
      if (!exe || !fs.existsSync(exe)) problems.push(`The Playwright Chromium browser is not installed (looked for ${exe}). Run:  npm run e2e:install   (on a fresh Linux machine: npx playwright install --with-deps chromium)`)
    } catch (e) { problems.push('Could not locate the Playwright browser: ' + e.message) }
  }
  if (needChart && !fs.existsSync(path.join(__dirname, '../.tmp/chart_for_e2e.cjs'))) {
    problems.push('The chart helper bundle is missing. Run:  npm run e2e:build   (npm run e2e:battle and e2e:all do this for you)')
  }
  if (needServers) {
    const [rest, mp, page] = await Promise.all([get('http://127.0.0.1:8000/health'), get('http://127.0.0.1:8001/health'), get(web + '/')])
    if (rest !== 200) problems.push('The REST API is not answering on http://127.0.0.1:8000.  Start it:  cd backend && python -m uvicorn api.app:app --host 127.0.0.1 --port 8000')
    if (mp !== 200) problems.push('The battle server is not answering on http://127.0.0.1:8001.  Start it:  cd backend && python -m uvicorn multiplayer.asgi:app --host 127.0.0.1 --port 8001')
    if (page !== 200) problems.push(`The web app is not answering on ${web}.  Build and serve it:  npm run build && npm run preview -- --port 4173 --strictPort`)
  }
  if (problems.length) {
    console.error('\nE2E setup problem' + (problems.length > 1 ? 's' : '') + ':')
    problems.forEach((p, i) => console.error(`  ${i + 1}. ${p}`))
    console.error('\nSee README.md → "Testing Online Battle" for the full setup.\n')
    process.exit(3)
  }
}
module.exports = { preflight }
