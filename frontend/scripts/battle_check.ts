// Online Battle: checks for the pure parts and for the audio engine's scheduled start (against a fake audio clock).
// Run: npm run check:battle
import * as fs from 'fs'
import * as path from 'path'
import { planChart } from '../src/engine/game'
import { ClockSync, Outbox, SYNC_LIMITS, awaitSync, syncVerdict, chartChecksum, countdownLabel, scheduleVerdict, lateJoinPosition, CHART_GENERATOR_VERSION } from '../src/engine/battle'
import type { Analysis } from '../src/types'
import { AudioEngine } from '../src/engine/audio'

let pass = 0, fail = 0
const ok = (name: string, cond: boolean, detail?: unknown) => { if (cond) { pass++; console.log('  ok  ', name) } else { fail++; console.log('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol

// ---------------------------------------------------------------------------------------------- chart identity
console.log('\nChart checksum (must equal the server\'s Python value for the same chart)')
const demo = JSON.parse(fs.readFileSync(path.join(__dirname, '../../backend/data/analysis/demo_synthetic_100bpm.json'), 'utf8')) as Analysis
const SERVER: [string, string, number | null, number, string][] = [   // produced by backend/multiplayer/chart.py (see tests/test_mp_chart.py)
  ['normal', 'normal', 4821, 52, 'd27e01a93ac99b63'], ['hard', 'double', 1000, 100, '16a57f0d42e1d803'],
  ['easy', 'half', null, 12, 'caac7a41c1fa2507'], ['normal', 'normal', 999999, 45, '4e3494b2479e3358'],
]
for (const [d, m, seed, n, cs] of SERVER) {
  const notes = planChart(demo, d as never, m as never, seed).notes
  ok(`${d}/${m}/seed ${seed}: ${n} notes and checksum ${cs}`, notes.length === n && chartChecksum(notes, d, m, seed) === cs, { n: notes.length, cs: chartChecksum(notes, d, m, seed) })
}
{
  const a = planChart(demo, 'normal', 'normal', 7).notes, b = planChart(demo, 'normal', 'normal', 7).notes
  ok('the same seed always gives the same chart and checksum', chartChecksum(a, 'normal', 'normal', 7) === chartChecksum(b, 'normal', 'normal', 7))
  const c = planChart(demo, 'normal', 'normal', 8).notes
  ok('a different seed gives a different checksum', chartChecksum(c, 'normal', 'normal', 8) !== chartChecksum(a, 'normal', 'normal', 7))
  const bent = a.map((n, i) => (i === 3 ? { ...n, time: n.time + 0.002 } : n))
  ok('moving one note by 2 ms changes the checksum', chartChecksum(bent, 'normal', 'normal', 7) !== chartChecksum(a, 'normal', 'normal', 7))
  const lane = a.map((n, i) => (i === 3 ? { ...n, lane: (n.lane + 1) % 4 } : n))
  ok('changing one note\'s lane changes the checksum', chartChecksum(lane, 'normal', 'normal', 7) !== chartChecksum(a, 'normal', 'normal', 7))
  ok('the generator version is the one the server expects', CHART_GENERATOR_VERSION === 'planchart-2')
}

// ---------------------------------------------------------------------------------------------- clock estimator
console.log('\nClock estimator')
function simulate(trueOffset: number, up: () => number, down: () => number, n: number, sync = new ClockSync()) {
  let t = 1000
  for (let i = 0; i < n; i++) {
    const u = up(), d = down()
    const t0 = t, serverAtArrival = t0 + u + trueOffset, t1 = t0 + u + d
    sync.add(t0, t1, serverAtArrival)
    t = t1 + 100
  }
  return sync
}
let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
{
  const TRUE = 1_794_671_872_498.7
  const s = simulate(TRUE, () => 20, () => 20, 10)
  ok('symmetric 40 ms link: exact offset', near(s.offsetMs, TRUE, 0.001) && near(s.rttMs, 40, 1e-6), { err: s.offsetMs - TRUE })
  const s2 = simulate(TRUE, () => 15 + rnd() * 60, () => 15 + rnd() * 60, 24)
  ok('jittery link (15-75 ms each way): error within the uncertainty bound', Math.abs(s2.offsetMs - TRUE) <= s2.uncertaintyMs + 1e-6, { err: s2.offsetMs - TRUE, bound: s2.uncertaintyMs })
  const s3 = simulate(TRUE, () => 30, () => 90, 12)
  ok('asymmetric link (30 up, 90 down): error is half the asymmetry, never more than rtt/2', near(Math.abs(s3.offsetMs - TRUE), 30, 1e-6) && Math.abs(s3.offsetMs - TRUE) <= s3.uncertaintyMs, { err: s3.offsetMs - TRUE })
  const s4 = new ClockSync()
  simulate(TRUE, () => 10, () => 10, 8, s4)
  for (let i = 0; i < 6; i++) s4.add(0, 900, TRUE + 5000)        // slow, wildly wrong samples
  ok('a few terrible round trips do not move the estimate (the best samples win)', near(s4.offsetMs, TRUE, 0.001))
  const s5 = new ClockSync()
  ok('rejects a negative round trip', s5.add(100, 90, 5) === false)
  ok('rejects a 6 s round trip', s5.add(100, 6100, 5) === false)
  ok('rejects a non-finite server time', s5.add(100, 110, NaN) === false && s5.count === 0)
  ok('not ready until 3 samples', !s5.ready && (s5.add(0, 10, 5), s5.add(0, 10, 5), !s5.ready) && (s5.add(0, 10, 5), s5.ready))
  s5.reset(); ok('reset empties it', s5.count === 0 && !s5.ready)
  const s6 = simulate(TRUE, () => 25, () => 25, 5)
  const perf = 54321.5
  ok('serverNow and perfAt are inverses', near(s6.perfAt(s6.serverNow(perf)), perf, 1e-6))
  const s7 = new ClockSync(8, 2); simulate(TRUE, () => 20, () => 20, 40, s7)
  ok('keeps only the most recent samples', s7.count === 8)
  ok('on a perfectly steady link the spread is 0', s6.spreadMs === 0)
  // two clients with different local clocks agree on the shared start instant to within their bounds
  const startServer = TRUE + 5000
  const A = simulate(TRUE, () => 3 + rnd() * 6, () => 3 + rnd() * 6, 12), B = simulate(TRUE + 7e5, () => 30 + rnd() * 50, () => 30 + rnd() * 50, 12)
  const trueLocalA = startServer - TRUE, trueLocalB = startServer - (TRUE + 7e5)      // where each local clock really is at that instant
  const errA = A.perfAt(startServer) - trueLocalA, errB = B.perfAt(startServer) - trueLocalB
  ok('two clients with a 0.7 s skew and different links both land within their bounds of the true start', Math.abs(errA) <= A.uncertaintyMs + 1e-6 && Math.abs(errB) <= B.uncertaintyMs + 1e-6, { errA, errB, boundA: A.uncertaintyMs, boundB: B.uncertaintyMs })
}

// ---------------------------------------------------------------------------------------------- outbox
console.log('\nEvent outbox')
{
  const o = new Outbox()
  const e1 = o.push({ k: 'h', n: 0, l: 1, o: 3 }), e2 = o.push({ k: 'm', n: 1 }), e3 = o.push({ k: 's', l: 2, t: 1.5 })
  ok('events are numbered 1, 2, 3 in order', e1.q === 1 && e2.q === 2 && e3.q === 3 && o.lastQ === 3)
  const b1 = o.next(2); ok('a batch holds at most the limit', b1.length === 2 && b1[1].q === 2)
  const b2 = o.next(); ok('the next batch continues after what is already in flight', b2.length === 1 && b2[0].q === 3)
  ok('nothing new to send', o.next().length === 0)
  o.ack(2); ok('ack removes acknowledged events', o.size === 1)
  o.rewind(); const b3 = o.next(); ok('after a dropped connection the unacknowledged events are sent again', b3.length === 1 && b3[0].q === 3)
  o.ack(3); ok('all acknowledged: empty', o.size === 0 && o.acked === 3)
  o.ack(1); ok('a late, lower ack never moves the watermark back', o.acked === 3)
  o.push({ k: 'm', n: 9 }); ok('numbering continues', o.lastQ === 4)
  const r = new Outbox(); r.restore(40); const e = r.push({ k: 'm', n: 5 })
  ok('after a page reload numbering continues from the server\'s ack', e.q === 41 && r.size === 1)
  const resend = new Outbox(); resend.push({ k: 'm', n: 1 }); resend.push({ k: 'm', n: 2 }); resend.next()
  ok('resend mode returns everything unacknowledged again', resend.next(64, true).length === 2)
}

// ---------------------------------------------------------------------------------------------- pure scheduling helpers
console.log('\nCountdown and scheduling verdicts')
ok('more than 3 s to go: "Get ready"', countdownLabel(4.2) === 'Get ready')
ok('shows 3, 2, 1 in the last 3 seconds', countdownLabel(3) === 3 && countdownLabel(2.5) === 3 && countdownLabel(2) === 2 && countdownLabel(1.01) === 2 && countdownLabel(1) === 1 && countdownLabel(0.01) === 1)
ok('nothing once the start has passed', countdownLabel(0) === null && countdownLabel(-1) === null)
ok('a schedule with 5 s of lead is fine', scheduleVerdict(5, true).ok)
ok('a blocked audio context is a clear sync error', !scheduleVerdict(5, false).ok && /blocked/.test(scheduleVerdict(5, false).reason!))
ok('too little lead is a sync error that says how much', !scheduleVerdict(0.05, true).ok && /50 ms/.test(scheduleVerdict(0.05, true).reason!))
ok('NaN lead (no buffer or no timing) is an error', !scheduleVerdict(NaN, true).ok)
ok('a late joiner starts at the timeline position plus the lead (and at 0 if the start is still ahead)', near(lateJoinPosition(1_000_010_000, 1_000_000_000, 0.1), 10.1, 1e-9) && lateJoinPosition(1000, 5000) === 0)

// ---------------------------------------------------------------------------------------------- the real AudioEngine against a fake audio clock
console.log('\nAudioEngine.scheduleAtPerf (real engine code, fake AudioContext)')
class FakeCtx {
  state = 'running'; outputLatency = 0.03; baseLatency = 0.01; destination = {}
  ctxOffset = 100            // context time is NOT zero at page start
  skew = 0                   // seconds the reported output timestamp runs ahead of the true one (e.g. Bluetooth latency the browser does not know about)
  started: { when: number; offset: number } | null = null
  get currentTime() { return this.ctxOffset + performance.now() / 1000 }
  getOutputTimestamp() { const now = performance.now(); return { contextTime: this.ctxOffset + now / 1000 - this.outputLatency - this.skew, performanceTime: now - this.outputLatency * 1000 } }   // one clock read: both values describe the same instant
  resume() { return Promise.resolve() }
  createGain() { return { gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() { return this } } }
  createBufferSource() { const self = this; return { buffer: null as unknown, connect() {}, disconnect() {}, stop() {}, onended: null as unknown, start(when: number, offset: number) { self.started = { when, offset } } } }
}
;(globalThis as unknown as { window: unknown }).window = { AudioContext: FakeCtx, setInterval, clearInterval }
function engineWith(ctx?: Partial<FakeCtx>) {
  const e = new AudioEngine()
  e.ensure(); Object.assign(e.ctx as unknown as FakeCtx, ctx ?? {})
  e.buffer = { duration: 30 } as AudioBuffer; e.duration = 30
  return e
}
{
  const e = engineWith(), fc = e.ctx as unknown as FakeCtx
  const zero = performance.now() + 5000
  const r = e.scheduleAtPerf(zero)
  ok('a start 5 s ahead is scheduled, with about 5 s of lead', r.started && near(r.leadSec, 5, 0.1) && fc.started !== null, r)
  // heard position must equal (perf - zero)/1000 at any moment: the property that keeps both players on one timeline
  let worst = 0
  for (const dt of [-1000, -10, 0, 7.3, 1000, 12345.6]) worst = Math.max(worst, Math.abs(e.heardAt(zero + dt) - Math.max(0, dt / 1000)))
  ok('heardAt(perf) == (perf - start)/1000 across the song (error < 0.01 ms)', worst < 1e-5, worst)
  ok('the audio source was queued so that sample 0 is rendered at the right context time', near(fc.started!.when - fc.ctxOffset, (zero) / 1000 - 0, 0.2) && fc.started!.offset === 0, fc.started)
}
{
  const a = engineWith({ outputLatency: 0.005 }), b = engineWith({ outputLatency: 0.18 })     // a wired and a Bluetooth-like device
  const zero = performance.now() + 4000
  a.scheduleAtPerf(zero); b.scheduleAtPerf(zero)
  const ctxA = a.ctx as unknown as FakeCtx, ctxB = b.ctx as unknown as FakeCtx
  ok('devices with different reported output latency still hear position 0 at the same instant', near(a.heardAt(zero + 2000), b.heardAt(zero + 2000), 1e-6) && near(a.heardAt(zero + 2000), 2, 1e-5))
  ok('...by rendering the high-latency device\'s audio EARLIER', ctxB.started!.when < ctxA.started!.when - 0.15, { a: ctxA.started!.when, b: ctxB.started!.when })
}
{
  const e = engineWith(); const fc = e.ctx as unknown as FakeCtx
  const r = e.scheduleAtPerf(performance.now() + 5)                    // 5 ms away: too late to queue
  ok('a start that is too close is refused (not silently started late)', !r.started && fc.started === null && r.leadSec < 0.02, r)
  const r2 = e.scheduleAtPerf(performance.now() - 8000, true)           // joined 8 s late (reload mid-match)
  ok('a late joiner is started at the timeline position', r2.started && near(fc.started!.offset, 8.06, 0.05) && near(e.heardAt(performance.now()), 8, 0.1), { offset: fc.started?.offset, heard: e.heardAt(performance.now()) })
  const e2 = engineWith(); ;(e2.ctx as unknown as FakeCtx).state = 'suspended'
  const r3 = e2.scheduleAtPerf(performance.now() + 5000)
  ok('a blocked (suspended) audio context is reported, nothing starts', !r3.started && !r3.ctxRunning)
  const e3 = engineWith(); e3.buffer = null
  ok('no loaded song: refuses', !e3.scheduleAtPerf(performance.now() + 5000).started)
  const e4 = engineWith(); ;(e4.ctx as unknown as FakeCtx).ctxOffset = 100
  const r4 = e4.scheduleAtPerf(performance.now() - 29990, true)
  ok('joining after the song has ended refuses', !r4.started)
}
{
  // the unknown: output latency the browser does not report. The engine cannot know it; physically the sound is then late by a constant amount.
  const e = engineWith({ skew: 0.12 }); const zero = performance.now() + 4000
  e.scheduleAtPerf(zero)
  ok('(a limit, stated) the game follows whatever output timing the browser reports: device latency the browser does not report is invisible to software, and is a constant shift the player removes with the calibration in Settings', near(e.heardAt(zero + 1000), 1, 1e-5))
}

// ---- V5.1: the start is never scheduled on a missing or poor clock estimate ----
const TRUE = 1_794_671_872_498.7
{
  const good = new ClockSync(); simulate(TRUE, () => 20, () => 20, 8, good)
  const v = syncVerdict(good)
  ok('sync verdict: enough good samples -> ok', v.ok && v.samples >= 3 && v.reason === undefined, v)
  const none = new ClockSync()
  const v0 = syncVerdict(none)
  ok('sync verdict: no samples -> insufficient, with a readable message', !v0.ok && v0.reason === 'insufficient' && /did not finish/.test(v0.message ?? ''), v0)
  const two = new ClockSync(); two.add(0, 20, TRUE + 10); two.add(100, 120, TRUE + 110)
  ok('sync verdict: two samples are not enough (the minimum is 3)', syncVerdict(two).reason === 'insufficient')
  const slow = new ClockSync(); simulate(TRUE, () => 600, () => 600, 8, slow)
  const vs = syncVerdict(slow)
  ok('sync verdict: a 1.2 s round trip is rejected as a slow link', !vs.ok && vs.reason === 'slow_link' && /too slow/.test(vs.message ?? ''), vs)
  const wobbly = new ClockSync(); let i = 0
  for (let k = 0; k < 8; k++) { const t0 = k * 500; wobbly.add(t0, t0 + 100, TRUE + t0 + 50 + (k % 2 ? 300 : -300)) }
  const vw = syncVerdict(wobbly)
  ok('sync verdict: samples that disagree by far more than the limit are rejected as unstable', !vw.ok && vw.reason === 'unstable', vw)
  ok('sync limits are the documented ones', SYNC_LIMITS.minSamples === 3 && SYNC_LIMITS.maxRttMs === 800 && SYNC_LIMITS.timeoutMs === 3000)
}
{
  // awaitSync with a fake clock: no real waiting
  let t = 0; const sleep = async (ms: number) => { t += ms }; const now = () => t
  const empty = new ClockSync()
  awaitSync(empty, SYNC_LIMITS, sleep, now).then(v => {
    ok('awaitSync: no replies ever -> gives up exactly at the timeout, not ok', !v.ok && v.reason === 'insufficient' && t >= SYNC_LIMITS.timeoutMs && t <= SYNC_LIMITS.timeoutMs + SYNC_LIMITS.pollMs, { t, v })
  })
  let t2 = 0; const s2 = new ClockSync()
  const sleep2 = async (ms: number) => { t2 += ms; if (t2 === 300) simulate(TRUE, () => 20, () => 20, 4, s2) }   // replies arrive after 300 ms
  awaitSync(s2, SYNC_LIMITS, sleep2, () => t2).then(v => {
    ok('awaitSync: samples arriving late -> ok as soon as they are enough (no needless waiting)', v.ok && t2 === 300, { t2, v })
  })
  let t3 = 0; const s3 = new ClockSync(); simulate(TRUE, () => 700, () => 700, 6, s3)
  const sleep3 = async (ms: number) => { t3 += ms }
  awaitSync(s3, SYNC_LIMITS, sleep3, () => t3).then(v => {
    ok('awaitSync: replies arrive but the link stays too slow -> times out with the slow-link reason, never ok', !v.ok && v.reason === 'slow_link' && t3 >= SYNC_LIMITS.timeoutMs, { t3, v })
  })
  let t4 = 0; const s4b = new ClockSync(); simulate(TRUE, () => 700, () => 700, 6, s4b)
  const sleep4 = async (ms: number) => { t4 += ms; if (t4 === 500) { s4b.reset(); simulate(TRUE, () => 25, () => 25, 6, s4b) } }   // the link recovers
  awaitSync(s4b, SYNC_LIMITS, sleep4, () => t4).then(v => {
    ok('awaitSync: a link that recovers inside the timeout passes', v.ok && t4 === 500, { t4, v })
  })
}

setTimeout(() => {
console.log(`\n${fail === 0 ? 'all' : pass + ' of ' + (pass + fail)} ${fail === 0 ? pass + ' ' : ''}checks passed${fail ? `, ${fail} FAILED` : ''}`)
process.exit(fail ? 1 : 0)
}, 50)   // the awaitSync checks above settle on the next ticks
