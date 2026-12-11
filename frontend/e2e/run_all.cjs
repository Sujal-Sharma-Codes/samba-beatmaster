/**
 * Runs every Online Battle E2E scenario one after another and prints a summary. Each scenario's JSON goes to .tmp/e2e/.
 *   npm run e2e:all [-- --web http://127.0.0.1:4173] [-- --only basic,reload]
 * Nothing is faked: a scenario passes only if its own process exits 0 (all its checks passed).
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const { preflight } = require('./preflight.cjs')

const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d }
const web = opt('web', 'http://127.0.0.1:4173')
const SCENARIOS = [
  ['basic', []], ['reconnect', []], ['reload', []], ['latency', ['--delay-ms', '60', '--jitter-ms', '20']],
  ['errors', []], ['mismatch-ui', []], ['sync-fail', []], ['sync-fail-reload', []], ['forfeit', []], ['rematch', []], ['mobile', []], ['offline', []], ['perf-sp', []],
  ['identity', []], ['lobby', []], ['lobby-edge', []], ['results', []], ['flows', []], ['responsive', []],
]
const only = opt('only', null)

;(async () => {
  await preflight({ web })
  const out = path.join(__dirname, '../.tmp/e2e'); fs.mkdirSync(out, { recursive: true })
  const rows = []
  for (const [name, extra] of SCENARIOS) {
    if (only && !only.split(',').includes(name)) continue
    const file = path.join(out, `${name}.json`)
    process.stdout.write(`\n=== ${name} ===\n`)
    const r = spawnSync(process.execPath, [path.join(__dirname, 'battle_e2e.cjs'), name, '--web', web, '--out', file, ...extra], { stdio: 'inherit', timeout: 300000 })
    let passed = '?', total = '?'
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); total = j.checks.length; passed = j.checks.filter(c => c.ok).length } catch {}
    rows.push({ name, status: r.status === 0 ? 'PASS' : 'FAIL', checks: `${passed}/${total}` })
  }
  console.log('\n=== E2E summary ===')
  rows.forEach(r => console.log(`  ${r.status}  ${r.name.padEnd(18)} ${r.checks}`))
  process.exit(rows.every(r => r.status === 'PASS') ? 0 : 1)
})()
