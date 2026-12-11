/**
 * Run-session rules: the "FLAWLESS VICTORY after End run" bug and its relatives (engine/session.ts).
 * Needs no browser. Run: npm run check:session
 */
import { canTransition, decideEnd, endOfRunLine, isLive, songEnded, tally, transition } from '../src/engine/session'
import type { SessionState } from '../src/engine/session'
import { endLine } from '../src/engine/voiceRules'
import { summarise } from '../src/engine/game'
import type { Grade, Judgement } from '../src/types'

let pass = 0, fail = 0
const ok = (name: string, cond: boolean, detail?: unknown) => { if (cond) { pass++; console.log('  ok  ', name) } else { fail++; console.log('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }

const N = 60                                                 // a chart long enough for end lines (> 20 notes)
const notes = Array.from({ length: N }, (_, i) => ({ id: i, lane: i % 4, time: 2 + i * 0.5 }))
/** A run in progress: the first `k` notes were judged with the given grade (0 = pending, 1 = hit, 2 = miss, exactly as Play.tsx stores it). */
function runWith(k: number, grade: Grade): { status: Uint8Array; js: Judgement[] } {
  const status = new Uint8Array(N), js: Judgement[] = []
  for (let i = 0; i < k; i++) { status[i] = grade === 'MISS' ? 2 : 1; js.push({ id: i, lane: notes[i].lane, noteTime: notes[i].time, offsetMs: grade === 'MISS' ? null : 3, grade }) }
  return { status, js }
}
const end = (state: SessionState, reason: 'song-end' | 'manual' | 'leave', k: number, g: Grade, extra: { auto?: boolean; battle?: boolean } = {}) => {
  const { status, js } = runWith(k, g)
  return decideEnd({ state, reason, notes, status, judgements: js, auto: !!extra.auto, battle: extra.battle })
}

console.log('\n-- state machine --')
{
  ok('NOT_STARTED can go to COUNTDOWN only (or be abandoned)', canTransition('NOT_STARTED', 'COUNTDOWN') && !canTransition('NOT_STARTED', 'PLAYING') && !canTransition('NOT_STARTED', 'COMPLETED'))
  ok('a run cannot be completed straight from the countdown or a pause', !canTransition('COUNTDOWN', 'COMPLETED') && !canTransition('PAUSED', 'COMPLETED'))
  ok('PLAYING <-> PAUSED, and resuming goes through COUNTDOWN', canTransition('PLAYING', 'PAUSED') && canTransition('PAUSED', 'COUNTDOWN') && canTransition('COUNTDOWN', 'PLAYING') && !canTransition('PAUSED', 'PLAYING'))
  ok('COMPLETED and ABANDONED are final', (['COMPLETED', 'ABANDONED'] as SessionState[]).every(s => (['NOT_STARTED', 'COUNTDOWN', 'PLAYING', 'PAUSED', 'COMPLETED', 'ABANDONED'] as SessionState[]).every(t => !canTransition(s, t))))
  ok('an illegal move leaves the state unchanged (a stale timer cannot revive a run)', transition('ABANDONED', 'PLAYING') === 'ABANDONED' && transition('COMPLETED', 'COUNTDOWN') === 'COMPLETED')
  ok('isLive: only COUNTDOWN / PLAYING / PAUSED', isLive('COUNTDOWN') && isLive('PLAYING') && isLive('PAUSED') && !isLive('NOT_STARTED') && !isLive('COMPLETED') && !isLive('ABANDONED'))
}

console.log('\n-- the scenario table --')
{
  // Exit before starting: there is no live run, so there is nothing to end
  ok('Exit before starting -> no result, no victory, no score', end('NOT_STARTED', 'leave', 0, 'MISS') === null && end('NOT_STARTED', 'manual', 0, 'MISS') === null)

  // Start and end immediately (the original bug: nothing played, End run -> "Flawless victory")
  const imm = end('PAUSED', 'manual', 0, 'MISS')!
  ok('Start and end immediately -> ABANDONED', imm.state === 'ABANDONED')
  ok('  ...no results page, no saved score, no voice line', !imm.showResults && !imm.saveScore && imm.line === undefined)
  const immPlaying = end('PLAYING', 'manual', 0, 'MISS')!
  ok('End run while PLAYING is abandoned too', immPlaying.state === 'ABANDONED' && immPlaying.line === undefined && !immPlaying.saveScore)

  // Play partially and end
  const part = end('PAUSED', 'manual', 12, 'PERFECT')!
  ok('Play partially (12 perfect hits) and end -> ABANDONED', part.state === 'ABANDONED' && !part.showResults && !part.saveScore)
  ok('  ...no victory line even though the player had zero misses so far', part.line === undefined)
  ok('  ...an abandoned run is never graded: its record is left as it was (12 judgements, not 60)', part.judgements.length === 12)

  // Complete with misses
  const withMiss = end('PLAYING', 'song-end', 50, 'PERFECT')!   // 50 judged, 10 notes never reached -> settled as misses
  ok('Complete with misses -> COMPLETED, normal result, saved', withMiss.state === 'COMPLETED' && withMiss.showResults && withMiss.saveScore)
  ok('  ...unjudged notes are counted as MISS in the record AND the counter', withMiss.counts.MISS === 10 && withMiss.judgements.filter(j => j.grade === 'MISS').length === 10, withMiss.counts)
  ok('  ...record, counters and results agree (judgements = notes = sum of counts)', withMiss.judgements.length === N && Object.values(withMiss.counts).reduce((a, b) => a + b, 0) === N)
  ok('  ...10 of 60 missed (17%) is not a victory line', withMiss.line === undefined, withMiss.line)

  // Complete with zero misses
  const flawless = end('PLAYING', 'song-end', N, 'GREAT')!
  ok('Complete with zero misses -> Flawless Victory', flawless.state === 'COMPLETED' && flawless.counts.MISS === 0 && flawless.line === 'flawless_victory', flawless.line)
  // Complete with all perfect judgements
  const perfect = end('PLAYING', 'song-end', N, 'PERFECT')!
  ok('Complete with all perfect judgements -> Flawless Victory', perfect.line === 'flawless_victory' && perfect.saveScore, perfect.line)

  // Completed but the whole song was missed (player never pressed anything and let it run)
  const idle = end('PLAYING', 'song-end', 0, 'MISS')!
  ok('Let the whole song run without pressing a key -> COMPLETED with every note a MISS, "Nice try", never Flawless', idle.state === 'COMPLETED' && idle.counts.MISS === N && idle.line === 'nice_try', idle)
}

console.log('\n-- the original bug, step by step --')
{
  // v6: finish() marked unjudged notes MISS in the judgement array but left counts.MISS at 0, and endLine() read the stale counter.
  const staleCounts = { MISS: 0, ANOMALY: 0 }
  ok('(v6 behaviour, for the record) endLine on a stale counter of 0 misses speaks "flawless_victory"', endLine(staleCounts, N, false) === 'flawless_victory')
  const { status, js } = runWith(0, 'MISS')
  const d = decideEnd({ state: 'PAUSED', reason: 'manual', notes, status, judgements: js, auto: false })!
  ok('v7: the same input (nothing played, End run) is ABANDONED and silent', d.state === 'ABANDONED' && d.line === undefined)
  // even if some caller still asks for an end line on an abandoned state, the guard refuses
  ok('endOfRunLine refuses any state other than COMPLETED', (['NOT_STARTED', 'COUNTDOWN', 'PLAYING', 'PAUSED', 'ABANDONED'] as SessionState[]).every(s => endOfRunLine({ state: s, counts: { MISS: 0, ANOMALY: 0 }, judged: N, total: N, rankS: true }) === undefined))
  ok('endOfRunLine refuses a record that does not cover every note', endOfRunLine({ state: 'COMPLETED', counts: { MISS: 0, ANOMALY: 0 }, judged: 20, total: N, rankS: false }) === undefined)
  ok('tally() derives the counts from the record', tally([{ id: 0, lane: 0, noteTime: 1, offsetMs: null, grade: 'MISS' }, { id: 1, lane: 1, noteTime: 2, offsetMs: 3, grade: 'ANOMALY' }]).MISS === 1)
}

console.log('\n-- the results summary agrees --')
{
  const d = end('PLAYING', 'song-end', 40, 'GREAT')!
  const r = summarise({ trackId: 't', name: 'x', difficulty: 'normal', mode: 'normal', auto: false, seed: 1, judgements: d.judgements, duration: 60, segments: [] }, 1234)
  const missesInResult = r.judgements.filter(j => j.grade === 'MISS').length
  ok('misses in the result record == misses in the counter == 20', missesInResult === d.counts.MISS && missesInResult === 20)
  ok('accuracy reflects the 20 settled misses (40 x 0.7 / 60 = 46.7%)', Math.abs(r.accuracy - (40 * 0.7 * 100) / 60) < 1e-9, r.accuracy)
  ok('max combo is not inflated by the settled misses (they sit after the 40 hits)', r.maxCombo === 40, r.maxCombo)
}

console.log('\n-- auto-play demo and Online Battle --')
{
  const auto = end('PLAYING', 'song-end', N, 'PERFECT', { auto: true })!
  ok('auto-play demo: completes, never saved as a score, never speaks the end line', auto.state === 'COMPLETED' && !auto.saveScore && auto.line === undefined)
  const autoBot = decideEnd({ state: 'PLAYING', reason: 'song-end', notes, ...runWith(N, 'PERFECT'), judgements: runWith(N, 'PERFECT').js, auto: true, voiceForBot: true })!
  ok('auto-play demo with the dev test hook speaks (as in v6)', autoBot.line === 'flawless_victory')
  const autoManual = end('PAUSED', 'manual', 30, 'PERFECT', { auto: true })!
  ok('auto-play demo ended manually is abandoned like any other run', autoManual.state === 'ABANDONED' && autoManual.line === undefined && !autoManual.saveScore)
  const battle = end('PLAYING', 'song-end', 55, 'PERFECT', { battle: true })!
  ok('Online Battle: the end is a completion, unjudged notes settle as misses, nothing is saved locally', battle.state === 'COMPLETED' && battle.counts.MISS === 5 && !battle.saveScore)
  const battleFlawless = end('PLAYING', 'song-end', N, 'PERFECT', { battle: true })!
  ok('Online Battle: a flawless run still gets its line (as in v6)', battleFlawless.line === 'flawless_victory')
  const battleEarly = end('PLAYING', 'manual', 10, 'PERFECT', { battle: true })!
  ok('Online Battle: the bridge finish() keeps reporting (the server decides), even if called with another reason', battleEarly.state === 'COMPLETED')
}

console.log('\n-- what counts as the song ending --')
{
  const base = { duration: 180, engineStopped: false, cursor: 10, total: 100, lastNoteTime: 170 }
  ok('clock at the end of the song -> ended', songEnded({ ...base, t: 179.99 }))
  ok('mid-song -> not ended', !songEnded({ ...base, t: 60 }))
  ok('audio engine stopped mid-song (not near the end) is NOT a completion', !songEnded({ ...base, t: 60, engineStopped: true }))
  ok('audio engine stopped within a second of the end -> ended', songEnded({ ...base, t: 179.4, engineStopped: true }))
  ok('every note judged and the last one 1.5 s behind -> ended (outro still playing)', songEnded({ ...base, t: 172, cursor: 100 }))
  ok('...but not before the 1.5 s', !songEnded({ ...base, t: 171, cursor: 100 }))
  ok('an empty chart never ends by "all notes judged"', !songEnded({ ...base, t: 100, cursor: 0, total: 0, lastNoteTime: 0 }))
}

console.log(fail ? `\n${fail} FAILED, ${pass} passed` : `\nall ${pass} checks passed`)
process.exit(fail ? 1 : 0)
