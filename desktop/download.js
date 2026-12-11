/*
 * Download a file so that a dropped connection (common on Wi-Fi and mobile hotspots) resumes instead of failing or hanging.
 * Retries up to 15 times, asks the server to continue from the bytes already saved (HTTP Range), never leaves a half file under the final name.
 */
const fs = require('fs')
const http = require('http')
const https = require('https')

const sleep = ms => new Promise(r => setTimeout(r, ms))

function once(url, tmp, log, hops = 0, start = null) {
  return new Promise((resolve, reject) => {
    if (start === null) start = fs.existsSync(tmp) ? fs.statSync(tmp).size : 0
    if (hops > 8) return reject(new Error('too many redirects'))
    const lib = url.startsWith('http:') ? http : https
    const headers = { 'User-Agent': 'samba-beatmaster-build' }
    if (start > 0) headers.Range = `bytes=${start}-`
    let settled = false
    const fail = e => { if (!settled) { settled = true; reject(e) } }
    const req = lib.get(url, { headers }, res => {
      const code = res.statusCode
      if ([301, 302, 303, 307, 308].includes(code)) { res.resume(); return once(new URL(res.headers.location, url).href, tmp, log, hops + 1, start).then(resolve, reject) }
      if (code === 416) { res.resume(); try { fs.unlinkSync(tmp) } catch { /* nothing saved */ } return fail(new Error('server refused the resume; starting again')) }
      if (code !== 200 && code !== 206) { res.resume(); return fail(new Error(`HTTP ${code}`)) }
      const resumed = code === 206 && start > 0
      const have = resumed ? start : 0
      const len = Number(res.headers['content-length']) || 0
      const total = len ? have + len : 0
      let got = have, mark = Math.floor(have / 10e6) * 10e6
      const out = fs.createWriteStream(tmp, { flags: resumed ? 'a' : 'w' })
      res.on('data', d => { got += d.length; if (got - mark >= 10e6) { mark = Math.floor(got / 10e6) * 10e6; log(`  downloaded ${Math.round(got / 1e6)} MB${total ? ' of ' + Math.round(total / 1e6) : ''}`) } })
      res.on('error', e => { out.destroy(); fail(e) })
      // Node may close a cut connection WITHOUT an error event; that silent case is what used to freeze the build.
      res.on('close', () => { if (!res.complete) { out.end(() => fail(new Error('connection closed early'))) } })
      res.pipe(out)
      out.on('error', fail)
      out.on('finish', () => {
        if (settled) return
        if (total && got !== total) return fail(new Error(`incomplete (${got} of ${total} bytes)`))
        settled = true; resolve()
      })
    })
    req.setTimeout(30000, () => req.destroy(new Error('no data for 30 s')))
    req.on('error', fail)
  })
}

async function download(url, dest, log = console.log, tries = 15) {
  const tmp = dest + '.part'
  for (let n = 1; n <= tries; n++) {
    try { await once(url, tmp, log); fs.renameSync(tmp, dest); return } catch (e) {
      if (n === tries) throw new Error(`download failed after ${tries} tries (${e.message}): ${url}`)
      log(`  download interrupted (${e.message}); continuing, try ${n + 1} of ${tries}...`)
      await sleep(Math.min(1000 * n, 5000))
    }
  }
}
module.exports = { download }
