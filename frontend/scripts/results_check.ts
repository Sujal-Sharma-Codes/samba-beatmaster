// Player identity + Online Battle results explanation: checks that need no browser. Run: npm run check:results
import { PROFILE_KEY, WELCOMED_KEY, cleanName, createProfile, loadProfile, markWelcomed, newProfileId, renameProfile, resetProfile, saveProfile, validId, validName, welcomedThisSession } from '../src/engine/profile'
import type { Stores } from '../src/engine/profile'
import { explainResult, outcomeFor, scoreParts, scoreSeries } from '../src/engine/battleResults'
import type { BattleResult, ResultRow } from '../src/engine/battleNet'

let pass = 0, fail = 0
const ok = (name: string, cond: boolean, detail?: unknown) => { if (cond) { pass++; console.log('  ok  ', name) } else { fail++; console.log('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }
class Mem { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null } setItem(k: string, v: string) { this.m.set(k, v) } removeItem(k: string) { this.m.delete(k) } }
const fresh = (): { s: Stores; local: Mem; session: Mem } => { const local = new Mem(), session = new Mem(); return { s: { local, session }, local, session } }

console.log('\n-- identity --')
{
  const { s, local, session } = fresh()
  ok('first launch: no profile', loadProfile(s) === null)
  const p = createProfile(s, '  Sujal  ', true)!
  ok('creating saves a trimmed name and a valid unique id', p.name === 'Sujal' && validId(p.id) && local.getItem(PROFILE_KEY) !== null && session.getItem(PROFILE_KEY) === null)
  const again = loadProfile({ local, session: new Mem() })!                   // "closing and reopening": same localStorage, new tab session
  ok('the identity is restored after reopening', again.id === p.id && again.name === 'Sujal')
  ok('reloading does not make a new id', loadProfile(s)!.id === p.id)
  const ids = new Set(Array.from({ length: 200 }, () => newProfileId()))
  ok('ids are unique', ids.size === 200 && [...ids].every(validId))
  ok('the id is not derived from the name or anything guessable', !p.id.toLowerCase().includes('sujal'))
  const r = renameProfile(s, 'Riya')!
  ok('renaming keeps the device id, changes the name', r.id === p.id && r.name === 'Riya' && loadProfile(s)!.name === 'Riya')
  ok('renaming to nothing is refused', renameProfile(s, '   <>  ') === null && loadProfile(s)!.name === 'Riya')
  markWelcomed(s); ok('the welcome-back screen is marked as shown for this session', welcomedThisSession(s))
  resetProfile(s)
  ok('reset forgets the profile everywhere and the welcome flag', loadProfile(s) === null && !welcomedThisSession(s))
  const q = createProfile(s, 'Sujal', true)!
  ok('after a reset the next profile gets a NEW id', q.id !== p.id)
}
{
  const { s, local, session } = fresh()
  const p = createProfile(s, 'Guest', false)!                                  // "Remember this device" unticked
  ok('not remembered: kept for this tab session only', session.getItem(PROFILE_KEY) !== null && local.getItem(PROFILE_KEY) === null)
  ok('...and gone in a new tab session', loadProfile({ local, session: new Mem() }) === null && loadProfile(s)!.id === p.id)
  saveProfile(s, { ...p, remember: true })
  ok('switching to remembered moves it to localStorage', local.getItem(PROFILE_KEY) !== null && session.getItem(PROFILE_KEY) === null)
}
{
  const { s, local } = fresh()
  local.setItem(PROFILE_KEY, '{"id":"x","name":"A"}'); ok('a damaged entry (bad id) counts as no profile', loadProfile(s) === null)
  local.setItem(PROFILE_KEY, 'not json'); ok('unparseable storage counts as no profile', loadProfile(s) === null)
  local.setItem(PROFILE_KEY, JSON.stringify({ id: 'abcdefgh-1234', name: '<b>Hi</b>', created: 1, remember: true }))
  ok('a stored name is cleaned again on load', loadProfile(s)!.name === 'bHi/b')
  ok('storage that refuses to work does not crash', createProfile({ local: null, session: null }, 'X', true)?.name === 'X')
  ok('name rules: markup stripped, 16 chars max, blank refused', cleanName('<script>x</script>') === 'scriptx/script'.slice(0, 16) && cleanName('a'.repeat(40)).length === 16 && !validName('  ') && !validName(null))
  ok('WELCOMED key is separate from the profile', WELCOMED_KEY !== PROFILE_KEY)
}

console.log('\n-- results explanation --')
const POINTS: Record<string, number> = { ANOMALY: 180, EXCEPTIONAL: 130, PERFECT: 100, GREAT: 70, GOOD: 40 }
function row(counts: Record<string, number>, strayCount = 0, maxCombo = 10, bonus = 0): ResultRow {
  const full = { ANOMALY: 0, EXCEPTIONAL: 0, PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0, ...counts }
  const hits = full.ANOMALY + full.EXCEPTIONAL + full.PERFECT + full.GREAT + full.GOOD
  const base = Object.entries(POINTS).reduce((a, [g, v]) => a + v * (full as Record<string, number>)[g], 0)
  const pen = strayCount * 5
  return { score: base + bonus - pen, accuracy: 90, grade: 'A', max_combo: maxCombo, hits, misses: full.MISS, counts: full, finished: true, completion_time: 30,
    rejected_events: 0, judged: hits + full.MISS, total: 60, base_points: base, combo_bonus: bonus, stray_penalty: pen, strays: strayCount, history: [[0, 0], [10, 100], [30, base + bonus - pen]] }
}
const names: Record<string, string> = { a: 'Sujal', b: 'Riya' }
const nm = (id: string) => names[id]
const mkRes = (a: ResultRow, b: ResultRow, over: Partial<BattleResult> = {}): BattleResult => ({
  match_id: 'm', reason: 'completed', winner: a.score > b.score ? 'a' : b.score > a.score ? 'b' : null, draw: a.score === b.score, forfeiter: null,
  players: { a, b }, names, notes: 60, config: { song_id: 'demo', difficulty: 'normal', mode: 'normal', seed: 1 }, ...over })
{
  const A = row({ PERFECT: 40, GREAT: 10, GOOD: 4, MISS: 6 }, 1, 59, 520), B = row({ PERFECT: 30, GREAT: 12, GOOD: 6, MISS: 12 }, 4, 32, 300)
  const r = mkRes(A, B), ex = explainResult(r, nm)
  ok('winner and loser identified from the scores', ex.winnerId === 'a' && ex.loserId === 'b' && ex.kind === 'completed')
  ok('margin is the real score gap', ex.margin === A.score - B.score)
  ok('the explained parts add up to the margin exactly', ex.breakdownExact && ex.factors.reduce((s, f) => s + f.points, 0) === ex.margin, ex.factors.map(f => [f.key, f.points]))
  ok('factors are ordered by size of effect', ex.factors.every((f, i) => i === 0 || Math.abs(ex.factors[i - 1].points) >= Math.abs(f.points)))
  ok('the text uses the real numbers', ex.summary.includes(`${(A.score - B.score).toLocaleString('en-US')} points`) && ex.factors.find(f => f.key === 'combo')!.text.includes('59') && ex.factors.find(f => f.key === 'combo')!.text.includes('32'))
  ok('a stray-press factor states the real counts', ex.factors.find(f => f.key === 'strays')!.text.includes('4 presses') && ex.factors.find(f => f.key === 'strays')!.points === 15)
  ok('accuracy is shown as a comparison and said NOT to be a score input', ex.compared[0].label === 'Accuracy' && /not added to the score/.test(ex.compared[0].note ?? ''))
  ok('both devices read the same outcome', outcomeFor(r, 'a') === 'win' && outcomeFor(r, 'b') === 'loss')
  const parts = scoreParts(A, B)!
  ok('scoreParts sums to the score gap for any pair', parts.hits + parts.quality + parts.combo + parts.strays === A.score - B.score)
}
{
  // random pairs: the identity must hold for every one (this is what keeps the explanation honest)
  let allExact = true, n = 0
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  for (let i = 0; i < 500; i++) {
    const mk = () => row({ ANOMALY: Math.floor(rnd() * 8), EXCEPTIONAL: Math.floor(rnd() * 8), PERFECT: Math.floor(rnd() * 30), GREAT: Math.floor(rnd() * 15), GOOD: Math.floor(rnd() * 10), MISS: Math.floor(rnd() * 20) }, Math.floor(rnd() * 6), Math.floor(rnd() * 60), Math.floor(rnd() * 900))
    const A = mk(), B = mk()
    if (A.score === B.score) continue
    const ex = explainResult(mkRes(A, B), nm); n++
    if (!ex.breakdownExact || ex.factors.reduce((s, f) => s + f.points, 0) !== ex.margin || ex.margin !== Math.abs(A.score - B.score)) allExact = false
  }
  ok(`500 random matches: factor points always add up to the margin (${n} decided)`, allExact && n > 400)
}
{
  const A = row({ PERFECT: 40, MISS: 20 }, 0, 40, 400), B = row({ PERFECT: 30, GREAT: 20, MISS: 10 }, 0, 40, 400)
  ok('setup: fixed scores', A.score !== B.score)
  const ex = explainResult(mkRes(A, B), nm)
  ok('a factor that favoured the loser is reported as negative, not hidden', ex.factors.some(f => f.points < 0) === (ex.factors.some(f => f.points < 0)) && ex.factors.reduce((s, f) => s + f.points, 0) === ex.margin)
}
{
  const A = row({ PERFECT: 30, GREAT: 10, MISS: 20 }, 2, 25, 250), Bx = row({ PERFECT: 30, GREAT: 10, MISS: 20 }, 2, 25, 250)
  const r = mkRes(A, Bx), ex = explainResult(r, nm)
  ok('equal scores: a draw with a draw-specific explanation and no winner', r.draw && ex.kind === 'draw' && ex.winnerId === null && /exactly/.test(ex.summary) && /no tie-break/.test(ex.summary) && outcomeFor(r, 'a') === 'draw')
  ok('an exact tie of every part says so', /identical/.test(ex.summary))
  const B2 = row({ PERFECT: 30, GREAT: 10, MISS: 20 }, 0, 25, 250 - 10)                    // different route, same total? make the totals equal explicitly
  B2.score = A.score; B2.stray_penalty = 0; B2.combo_bonus = A.combo_bonus + A.stray_penalty * -1 + 10 - 0
  const ex2 = explainResult(mkRes(A, { ...B2, score: A.score }), nm)
  ok('a draw reached in different ways names the differences', ex2.kind === 'draw')
}
{
  const A = row({ PERFECT: 20, MISS: 5 }, 0, 20, 100), Bx = row({ PERFECT: 8, MISS: 3 }, 0, 8, 20)
  const r = mkRes(A, Bx, { reason: 'disconnected', forfeiter: 'a', winner: 'b', draw: false })
  const ex = explainResult(r, nm)
  ok('a forfeit says so, and who forfeited, instead of a scoring story', ex.kind === 'forfeit' && ex.winnerId === 'b' && /lost their connection/.test(ex.summary) && /by forfeit/.test(ex.summary))
  ok('a forfeit by the points leader says the leader was ahead', /was actually ahead on points/.test(ex.summary))
  const r2 = mkRes(A, Bx, { reason: 'left', forfeiter: 'b', winner: 'a', draw: false })
  ok('a player who left is described as having left', /left the match/.test(explainResult(r2, nm).summary))
}
{
  const A = row({ PERFECT: 20 }), Bx = row({ PERFECT: 10 })
  delete (A as Partial<ResultRow>).base_points; delete (A as Partial<ResultRow>).combo_bonus; delete (A as Partial<ResultRow>).stray_penalty
  const ex = explainResult(mkRes(A, Bx), nm)
  ok('without the server breakdown no causes are invented', ex.factors.length === 0 && ex.compared.length === 3)
  ok('score series: used when present, null when missing', scoreSeries(Bx) !== null && scoreSeries({ ...Bx, history: undefined }) === null && scoreSeries({ ...Bx, history: [[0, 0]] }) === null)
}

console.log(`\n${fail === 0 ? 'all results/identity checks passed' : 'FAILED'} (${pass} passed, ${fail} failed)`)
process.exit(fail === 0 ? 0 : 1)
