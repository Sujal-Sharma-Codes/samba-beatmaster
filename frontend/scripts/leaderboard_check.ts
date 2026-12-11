// Leaderboard client rules (no browser, no server): which runs are sent, what is sent, and that a run is sent once. Run: npm run check:leaderboard
import { CHART_VERSION, baseSongName, buildSubmission, createSubmitter, patternKey, rankable, sectionKey } from '../src/engine/leaderboard'
import { customRange, customSectionRange, CUSTOM_LEN, MAX_CUSTOM_LEN } from '../src/engine/highlight'
import type { Submission, SubmitResponse, SubmitState } from '../src/engine/leaderboard'
import type { Judgement, RunResult } from '../src/types'
import type { Profile } from '../src/engine/profile'

let pass = 0, fail = 0
const ok = (name: string, cond: boolean, detail?: unknown) => { if (cond) { pass++; console.log('  ok  ', name) } else { fail++; console.log('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }
const profile: Profile = { id: 'device-profile-0001', name: 'Ana', created: 0, remember: true }
const js = (n: number): Judgement[] => Array.from({ length: n }, (_, i) => ({ id: i, lane: i % 4, noteTime: i, offsetMs: 0, grade: 'PERFECT' as const }))
const run = (o: Partial<RunResult> = {}): RunResult => ({ trackId: 'abc123', name: 'Gravity Parade', difficulty: 'normal', mode: 'normal', auto: false, seed: null, judgements: js(120),
  score: 9000, maxCombo: 100, accuracy: 91.234, grade: 'A', duration: 120, segments: [], runId: 'run-id-000001', ...o })

console.log('\n-- what is ranked --')
ok('a completed real run is rankable', rankable(run(), profile))
ok('Auto-play demo is never rankable', !rankable(run({ auto: true }), profile))
ok('no run id (not a finished run) is not rankable', !rankable(run({ runId: undefined }), profile))
ok('no profile is not rankable', !rankable(run(), null))
ok('no result (abandoned run leaves none) is not rankable', !rankable(null, profile))
ok('a run with fewer than 10 notes is not rankable', !rankable(run({ judgements: js(5) }), profile))

console.log('\n-- the submission --')
const s = buildSubmission(run(), profile)!
ok('full-song run', s.section_type === 'full' && s.highlight_start === undefined && s.song_name === 'Gravity Parade', s)
ok('identity fields', s.song_id === 'abc123' && s.difficulty === 'normal' && s.mode === 'normal' && s.chart_version === CHART_VERSION && s.player_id === profile.id && s.display_name === 'Ana')
ok('numbers', s.score === 9000 && s.accuracy === 91.23 && s.max_combo === 100 && s.notes === 120 && s.completed === true && s.auto === false)
const h = buildSubmission(run({ name: 'Gravity Parade (Highlight)', highlight: { start: 30.04, end: 100 }, runId: 'run-id-000002' }), profile)!
ok('highlight run is its own section and keeps the song name', h.section_type === 'highlight' && h.highlight_start === 30.04 && h.song_name === 'Gravity Parade', h)
ok('baseSongName only strips the Highlight suffix of a Highlight run', baseSongName({ name: 'X (Highlight)' }) === 'X (Highlight)' && baseSongName({ name: 'X (Highlight)', highlight: { start: 0, end: 70 } }) === 'X')
ok('seed is passed through, null means the fixed pattern', buildSubmission(run({ seed: 42, runId: 'run-id-000003' }), profile)!.seed === 42 && s.seed === null)
ok('key formats match the server', patternKey(null) === 'fixed' && patternKey(7) === 'seed-7' && sectionKey() === 'full' && sectionKey({ start: 30.04, end: 100 }) === 'hl-30.0-100.0')

console.log('\n-- custom 1-minute section --')
ok('custom range is exactly 60 s and snaps to whole seconds', JSON.stringify(customRange(30.4, 200)) === '{"start":30,"end":90}' && CUSTOM_LEN === 60)
ok('custom range is clamped inside the song', JSON.stringify(customRange(500, 200)) === '{"start":140,"end":200}' && customRange(-5, 200)!.start === 0)
ok('a song shorter than a minute has no custom section', customRange(0, 59) === null && customRange(0, 60) === null && customRange(0, NaN) === null)
ok('custom sections can choose a distinct start and end', JSON.stringify(customSectionRange(20.4, 105.8, 240)) === '{"start":20,"end":106}')
ok('custom sections clamp to the song and enforce a 15-second minimum', JSON.stringify(customSectionRange(230, 240, 240)) === '{"start":225,"end":240}' && (customSectionRange(10, 11, 240)!.end - customSectionRange(10, 11, 240)!.start) >= 15)
ok('custom sections cannot exceed the server-supported 5-minute window', customSectionRange(10, 500, 600)!.end - customSectionRange(10, 500, 600)!.start === MAX_CUSTOM_LEN)
const cs = buildSubmission(run({ name: 'Gravity Parade (Highlight)', highlight: { start: 30, end: 90 }, runId: 'run-id-000007' }), profile)!
const cs2 = buildSubmission(run({ name: 'Gravity Parade (Highlight)', highlight: { start: 30, end: 90 }, runId: 'run-id-000008' }), profile)!
const cs3 = buildSubmission(run({ name: 'Gravity Parade (Highlight)', highlight: { start: 31, end: 91 }, runId: 'run-id-000009' }), profile)!
ok('same chosen start = same board, different start = different board', sectionKey({ start: cs.highlight_start!, end: cs.highlight_end! }) === sectionKey({ start: cs2.highlight_start!, end: cs2.highlight_end! }) && sectionKey({ start: cs3.highlight_start!, end: cs3.highlight_end! }) !== sectionKey({ start: 30, end: 90 }))

console.log('\n-- one submission per run --')
const calls: Submission[] = [], states: SubmitState[] = []
let fails = 0
const resp: SubmitResponse = { accepted: true, duplicate: false, improved: true, personal_best: { rank: 1, total: 1, score: 9000 } }
const sub = createSubmitter(async x => { calls.push(x); if (fails > 0) { fails--; throw new Error('Failed to fetch') } return resp }, (_id, st) => states.push(st))
void (async () => {
  const r = run()
  await Promise.all([sub.submit(r, profile), sub.submit(r, profile)])           // a double trigger
  await sub.submit(r, profile)                                                  // and a later one
  ok('the same run is sent once', calls.length === 1, calls.length)
  ok('state ends saved with rank', states[states.length - 1].phase === 'saved')
  await sub.submit(run({ auto: true, runId: 'run-id-000009' }), profile)
  ok('Auto-play is not sent', calls.length === 1)
  fails = 1
  const r2 = run({ runId: 'run-id-000004' })
  await sub.submit(r2, profile)
  ok('an offline failure is reported and retryable', (sub.get('run-id-000004') as { phase: string; retryable?: boolean }).phase === 'error' && (sub.get('run-id-000004') as { retryable: boolean }).retryable)
  await sub.submit(r2, profile)
  ok('retry after an error sends again, then stops', calls.length === 3 && sub.get('run-id-000004')!.phase === 'saved')
  await sub.submit(r2, profile)
  ok('and a saved run is not sent again', calls.length === 3)
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})()
