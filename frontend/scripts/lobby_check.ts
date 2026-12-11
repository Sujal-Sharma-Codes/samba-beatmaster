// V5.1 Convenience Polish Pack: checks for the pure logic behind the smart lobby, the connection panel, invitations,
// notifications and the match takeaway. No browser, no sockets. Run: npm run check:lobby
import { lobbyGuide } from '../src/engine/lobbyGuide'
import { connectionReport, clockCheck, opponentCheck, serverCheck, songCheck } from '../src/engine/connectionCheck'
import { SYNC_LIMITS, syncVerdict, ClockSync } from '../src/engine/battle'
import { INVITE_PARAM, phonetic, browserShareDeps, canShareInvite, copyText, inviteLink, invitationText, isLoopbackHost, shareInvite, spellCode } from '../src/engine/invite'
import { NOTICE_POLICY, NoticeCenter, codeForServerError } from '../src/engine/notices'
import type { Notice, NoticeContext, Timers } from '../src/engine/notices'
import { matchTakeaway } from '../src/engine/takeaway'
import { statusOf } from '../src/engine/roomStatus'
import { ROOM_CODE_RE, captureInvite, clearInvite, normalizeRoomCode, peekInvite } from '../src/engine/pendingInvite'
import type { Slot } from '../src/engine/pendingInvite'
import { QR_MAX_BYTES, encodeQr, qrSvgPath } from '../src/engine/qr'
import { OwnedTimer } from '../src/engine/ownedTimer'
import type { BattleResult, ClockView, Conn, PublicPlayer, PublicRoom, ResultRow, RoomStatus } from '../src/engine/battleNet'

let pass = 0, fail = 0
const ok = (name: string, cond: boolean, detail?: unknown) => { if (cond) { pass++; console.log('  ok  ', name) } else { fail++; console.log('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }
const section = (s: string) => console.log(`\n${s}`)

// ---------------------------------------------------------------------------------------------- fixtures
const player = (id: string, role: 'host' | 'guest', o: Partial<PublicPlayer> = {}): PublicPlayer => ({ id, name: role === 'host' ? 'Asha' : 'Ben', role, ready: false, connected: true, reconnect_deadline_ms: null, ...o })
function room(o: { status?: RoomStatus; state?: PublicRoom['state']; host?: Partial<PublicPlayer>; guest?: Partial<PublicPlayer> | null } = {}): PublicRoom {
  const players = [player('H', 'host', o.host)]
  if (o.guest !== null) players.push(player('G', 'guest', o.guest))
  const r: PublicRoom = { code: 'XYURM', state: o.state ?? 'lobby', host_id: 'H', players, match_id: null, rev: 3,
    config: { song_id: 'demo', song_name: 'Demo', duration: 60, difficulty: 'normal', mode: 'normal', analysis_id: 'abc' } }
  r.status = o.status ?? statusOf(r)            // the server decides the status; here it is computed the same way for the fixture
  return r
}

// ---------------------------------------------------------------------------------------------- A. smart lobby
section('Smart lobby instructions (host and guest, from the server room state)')
{
  const g = (r: PublicRoom, me: 'H' | 'G', conn: Conn = 'online') => lobbyGuide(r, me, conn)
  const t = (x: ReturnType<typeof lobbyGuide>) => (x ? `${x.title} | ${x.body}` : 'null')
  const alone = room({ guest: null })
  ok('host, room created: ROOM CREATED + share the code', g(alone, 'H')?.title === 'ROOM CREATED' && /Share your room code and wait for your opponent/.test(g(alone, 'H')!.body), t(g(alone, 'H')))
  const joined = room()
  ok('host, opponent joined: OPPONENT CONNECTED + press READY', g(joined, 'H')?.title === 'OPPONENT CONNECTED' && /press READY/.test(g(joined, 'H')!.body), t(g(joined, 'H')))
  ok('guest, joined: YOU JOINED THE BATTLE + connected with the host', g(joined, 'G')?.title === 'YOU JOINED THE BATTLE' && /connected with the host/.test(g(joined, 'G')!.body), t(g(joined, 'G')))
  const hostReady = room({ host: { ready: true } })
  ok('host ready, guest not: host sees WAITING FOR OPPONENT', g(hostReady, 'H')?.title === 'WAITING FOR OPPONENT' && /You're ready\. Waiting for the other player/.test(g(hostReady, 'H')!.body), t(g(hostReady, 'H')))
  ok('host ready, guest not: guest is told the HOST is ready and to press READY (no contradiction)', g(hostReady, 'G')?.title === 'HOST IS READY' && /Press READY/.test(g(hostReady, 'G')!.body), t(g(hostReady, 'G')))
  const guestReady = room({ guest: { ready: true } })
  ok('guest ready, host not: guest sees WAITING FOR HOST', g(guestReady, 'G')?.title === 'WAITING FOR HOST' && /The host will start the battle/.test(g(guestReady, 'G')!.body), t(g(guestReady, 'G')))
  ok('guest ready, host not: host is told the opponent is ready', g(guestReady, 'H')?.title === 'OPPONENT IS READY', t(g(guestReady, 'H')))
  const both = room({ host: { ready: true }, guest: { ready: true } })
  ok('both ready: host may start', g(both, 'H')?.title === 'BOTH PLAYERS READY' && /You can start the battle/.test(g(both, 'H')!.body) && g(both, 'H')!.tone === 'success', t(g(both, 'H')))
  ok('both ready: guest waits for the host to start', g(both, 'G')?.title === 'BOTH PLAYERS READY' && /The host can now start the battle/.test(g(both, 'G')!.body), t(g(both, 'G')))
  const starting = room({ state: 'preparing', host: { ready: true }, guest: { ready: true } })
  ok('countdown/preparing: PREPARING BATTLE for both roles', g(starting, 'H')?.title === 'PREPARING BATTLE' && g(starting, 'G')?.title === 'PREPARING BATTLE' && /Checking chart compatibility and synchronizing the start/.test(g(starting, 'H')!.body), t(g(starting, 'H')))
  ok('countdown state also reads PREPARING BATTLE', g(room({ state: 'countdown', host: { ready: true }, guest: { ready: true } }), 'G')?.title === 'PREPARING BATTLE')
  // disconnect / reconnect: a CONNECTION message, not a readiness message
  const away = room({ host: { ready: true }, guest: { connected: false, ready: true, reconnect_deadline_ms: Date.now() + 10000 } })
  ok('opponent disconnected: a connection warning for the host (not "waiting for ready")', g(away, 'H')?.title === 'OPPONENT DISCONNECTED' && g(away, 'H')!.tone === 'warning' && !/ready/i.test(g(away, 'H')!.body), t(g(away, 'H')))
  ok('host disconnected: the guest is told it is the HOST who lost connection', g(room({ host: { connected: false } }), 'G')?.title === 'HOST DISCONNECTED')
  ok('this device reconnecting: its own connection problem comes first, whatever the room says', g(both, 'H', 'reconnecting')?.title === 'CONNECTION LOST' && g(both, 'G', 'offline')?.title === 'SERVER OFFLINE' && g(both, 'G', 'connecting')?.title === 'CONNECTING')
  ok('reconnect: the same room is back to the readiness message', g(both, 'H', 'online')?.title === 'BOTH PLAYERS READY')
  ok('a running or finished match has no lobby guidance', g(room({ state: 'playing', host: { ready: true }, guest: { ready: true } }), 'H') === null && g(room({ state: 'finished' }), 'H') === null)
  // no stale/contradictory text across a sequence of server states
  const seq: [PublicRoom, 'H' | 'G'][] = [[alone, 'H'], [joined, 'H'], [hostReady, 'H'], [both, 'H'], [starting, 'H']]
  const keys = seq.map(([r, who]) => g(r, who)!.key)
  ok('every room change produces a different message (no stale instruction survives)', new Set(keys).size === keys.length, keys)
  ok('both clients read the same status for the same room', ['H', 'G'].every(w => !!g(both, w as 'H' | 'G')) && statusOf(both) === 'both_ready')
  const off = room({ host: { ready: true }, guest: { ready: false } })
  ok('un-readying moves the message back (ready → not ready)', g(off, 'H')?.title === 'WAITING FOR OPPONENT' && g(joined, 'H')?.title === 'OPPONENT CONNECTED')
  ok('BOTH READY never carries a "waiting" text', !/waiting/i.test(g(both, 'H')!.title + g(both, 'H')!.body) && !/waiting/i.test(g(both, 'G')!.title + g(both, 'G')!.body))
}

// ---------------------------------------------------------------------------------------------- B. connection readiness
section('Connection readiness (same thresholds as the real synchronization)')
{
  const clock = (count: number, rttMs: number, spreadMs: number): ClockView => ({ count, rttMs, spreadMs })
  const song = { analysisLoaded: true, audioLoaded: true, loadedSongId: 'demo' }
  ok('thresholds are the existing SYNC_LIMITS (3 samples, 800 ms, 150 ms)', SYNC_LIMITS.minSamples === 3 && SYNC_LIMITS.maxRttMs === 800 && SYNC_LIMITS.maxSpreadMs === 150)
  ok('server: online / connecting / reconnecting / offline', serverCheck('online').level === 'good' && serverCheck('connecting').level === 'attention' && serverCheck('reconnecting').level === 'attention' && serverCheck('offline').level === 'bad')
  ok('server labels are distinct and plain', new Set((['online', 'connecting', 'reconnecting', 'offline'] as Conn[]).map(c => serverCheck(c).label)).size === 4)
  ok('clock: no samples yet → collecting (yellow)', clockCheck('online', clock(0, 0, 0)).label === 'Collecting clock samples…' && clockCheck('online', clock(0, 0, 0)).level === 'attention')
  ok('clock: 2 samples is still "fewer than three"', clockCheck('online', clock(2, 40, 5)).level === 'attention' && /2 of 3/.test(clockCheck('online', clock(2, 40, 5)).detail ?? ''))
  ok('clock: 3 good samples → ready, with the ping shown', clockCheck('online', clock(3, 42, 10)).level === 'good' && clockCheck('online', clock(3, 42, 10)).detail === 'Ping: 42 ms')
  ok('clock: RTT exactly at the limit is ready, one ms over is "too slow"', clockCheck('online', clock(8, 800, 10)).level === 'good' && clockCheck('online', clock(8, 801, 10)).level === 'bad' && clockCheck('online', clock(8, 801, 10)).label === 'Connection too slow')
  ok('clock: spread exactly at the limit is ready, over it is unstable', clockCheck('online', clock(8, 40, 150)).level === 'good' && clockCheck('online', clock(8, 40, 151)).label === 'Synchronization unstable')
  // the panel can never disagree with syncVerdict
  let agree = true
  for (const count of [0, 1, 2, 3, 8]) for (const rtt of [0, 40, 799, 800, 801, 2000]) for (const spread of [0, 149, 150, 151, 500]) {
    const v = syncVerdict({ count, rttMs: rtt, spreadMs: spread }), c = clockCheck('online', clock(count, rtt, spread))
    if (v.ok !== (c.level === 'good')) agree = false
  }
  ok('for 150 combinations the clock row is green exactly when syncVerdict().ok', agree)
  // …and it follows a limits object (the UI takes the limits from the same place the start check does)
  ok('a different limits object changes both the same way', clockCheck('online', clock(8, 500, 10), { ...SYNC_LIMITS, maxRttMs: 400 }).level === 'bad' && !syncVerdict({ count: 8, rttMs: 500, spreadMs: 10 }, { ...SYNC_LIMITS, maxRttMs: 400 }).ok)
  const real = new ClockSync(); for (let i = 0; i < 3; i++) real.add(1000 + i * 100, 1040 + i * 100, 6020 + i * 100)      // a steady link: the server clock advances with ours
  ok('works on a real ClockSync’s numbers', clockCheck('online', { count: real.count, rttMs: real.rttMs, spreadMs: real.spreadMs }).level === 'good')
  ok('clock row is paused (not "ready") while the server link is down', clockCheck('reconnecting', clock(8, 40, 5)).level === 'attention' && clockCheck('offline', clock(8, 40, 5)).level === 'attention')
  const r2 = room(), r1 = room({ guest: null }), rAway = room({ guest: { connected: false, reconnect_deadline_ms: 123 } }), rGone = room({ guest: { connected: false } })
  ok('opponent: waiting / connected / reconnecting / disconnected', opponentCheck(r1, 'H', 'online').label === 'Waiting for opponent' && opponentCheck(r2, 'H', 'online').label === 'Opponent connected' && opponentCheck(rAway, 'H', 'online').label === 'Opponent reconnecting…' && opponentCheck(rGone, 'H', 'online').label === 'Opponent disconnected' && opponentCheck(rGone, 'H', 'online').level === 'bad')
  ok('opponent state is not asserted while this device is offline', opponentCheck(r2, 'H', 'reconnecting').label === 'Opponent status unavailable')
  ok('song row wording: audio and analysis, not a generated chart', songCheck(r2, song).label === 'Song audio and analysis loaded' && songCheck(r2, { ...song, audioLoaded: false }).label === 'Loading song audio and analysis…' && !/chart/i.test(songCheck(r2, song).label))
  ok('song: ready only when analysis AND audio of the room song are loaded', songCheck(r2, song).level === 'good' && songCheck(r2, { ...song, analysisLoaded: false }).level === 'attention' && songCheck(r2, { ...song, audioLoaded: false }).level === 'attention' && songCheck(r2, { ...song, loadedSongId: null }).level === 'attention' && songCheck(r2, { ...song, loadedSongId: 'other' }).level === 'attention')
  const allGood = connectionReport({ conn: 'online', room: room({ host: { ready: true }, guest: { ready: true } }), me: 'H', clock: clock(8, 42, 6), song })
  ok('everything good → READY TO BATTLE with five checks and the ping', allGood.overall.label === 'READY TO BATTLE' && allGood.checks.length === 5 && allGood.checks.every(c => c.level === 'good') && allGood.ping === 42, allGood)
  ok('one player not ready → NEEDS ATTENTION', connectionReport({ conn: 'online', room: room({ host: { ready: true } }), me: 'H', clock: clock(8, 42, 6), song }).overall.label === 'NEEDS ATTENTION')
  ok('too-slow link → NOT READY (red wins over yellow)', connectionReport({ conn: 'online', room: room(), me: 'H', clock: clock(8, 900, 6), song }).overall.label === 'NOT READY')
  ok('offline server → NOT READY and no ping claimed', connectionReport({ conn: 'offline', room: room(), me: 'H', clock: clock(8, 42, 6), song }).overall.label === 'NOT READY' && connectionReport({ conn: 'offline', room: room(), me: 'H', clock: clock(8, 42, 6), song }).ping === null)
  ok('the clock row describes THIS device only (never "opponent clock")', !allGood.checks.some(c => /opponent/i.test(c.label) && c.key === 'clock') && /Your clock/.test(allGood.checks.find(c => c.key === 'clock')!.label))
  ok('opponent disconnected / reconnecting are reflected in the overall verdict', connectionReport({ conn: 'online', room: rGone, me: 'H', clock: clock(8, 42, 6), song }).overall.level === 'bad' && connectionReport({ conn: 'online', room: rAway, me: 'H', clock: clock(8, 42, 6), song }).overall.level === 'attention')
  ok('diagnostics pass no limits of their own (default is SYNC_LIMITS)', clockCheck('online', clock(3, 800, 150)).level === 'good')
}

// ---------------------------------------------------------------------------------------------- C. invitations
section('Invitations: text, links, clipboard fallbacks, sharing')
async function invites() {
  const code = 'XYURM'
  const withUrl = inviteLink({ protocol: 'http:', hostname: '192.168.1.20', port: '5173' }, code)
  ok('LAN address → a valid join link with the room code', withUrl.ok && withUrl.url === `http://192.168.1.20:5173/?${INVITE_PARAM}=XYURM`, withUrl)
  ok('an mDNS .local name is usable', inviteLink({ protocol: 'http:', hostname: 'exhibit-pc.local', port: '5173' }, code).ok)
  ok('https without a port', (() => { const l = inviteLink({ protocol: 'https:', hostname: 'battle.example.org', port: '' }, code); return l.ok && l.url === 'https://battle.example.org/?battleRoom=XYURM' })())
  for (const h of ['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]', '127.5.5.5', 'LOCALHOST', '']) {
    const l = inviteLink({ protocol: 'http:', hostname: h, port: '5173' }, code)
    ok(`"${h}" is refused with a helpful message (no misleading link)`, !l.ok && (l.reason === 'loopback') && /192\.168|LAN/.test(l.message), l)
  }
  ok('isLoopbackHost knows the loopback family', ['localhost', '127.0.0.1', '0.0.0.0', '::1'].every(isLoopbackHost) && !['192.168.1.20', '10.0.0.5', 'exhibit-pc.local', '172.16.4.2'].some(isLoopbackHost))
  ok('a file:// page cannot make a link', !inviteLink({ protocol: 'file:', hostname: '', port: '' }, code).ok)
  ok('a link never contains anything but the code', !/token|player|profile/i.test(withUrl.ok ? withUrl.url : ''))
  const text = invitationText(code, withUrl.ok ? withUrl.url : undefined)
  ok('invitation has the game name, the code, the Wi-Fi instruction and the link', /SAMBA BEATMASTER — ONLINE BATTLE/.test(text) && /1v1 rhythm battle/.test(text) && /Room Code: XYURM/.test(text) && /same Wi-Fi network, open Samba Beatmaster and enter the room code/.test(text) && /http:\/\/192\.168\.1\.20:5173\/\?battleRoom=XYURM/.test(text), text)
  ok('without a usable link the invitation still works (no empty "link" line)', !/open this link/.test(invitationText(code)) && /Room Code: XYURM/.test(invitationText(code)))
  ok('spellCode separates the characters', spellCode('XYURM') === 'X Y U R M')
  ok('phonetic spells every character, so 5/S, 8/B, 2/Z, 6/G, U/V cannot be confused', phonetic('S5B8Z2G6UV').join(' ') === 'Sierra Five Bravo Eight Zulu Two Golf Six Uniform Victor' && phonetic('xyurm').join('-') === 'X-ray-Yankee-Uniform-Romeo-Mike')

  // clipboard
  const calls: string[] = []
  let r = await copyText(text, { clipboardWrite: async t => { calls.push(`clip:${t === text}`) } })
  ok('Clipboard API success → ok (method: clipboard), no fallback attempted', r.ok && r.method === 'clipboard' && calls.length === 1, r)
  r = await copyText(text, { execCopy: t => { calls.push(`exec:${t === text}`); return true } })
  ok('Clipboard API unavailable → the selection copy is used', r.ok && r.method === 'selection' && calls.includes('exec:true'), r)
  r = await copyText(text, { clipboardWrite: async () => { throw Object.assign(new Error('Document is not focused'), { name: 'NotAllowedError' }) }, execCopy: () => true })
  ok('Clipboard API rejects → falls back to the selection copy and succeeds', r.ok && r.method === 'selection', r)
  r = await copyText(text, { clipboardWrite: async () => { throw Object.assign(new Error('denied'), { name: 'NotAllowedError' }) }, execCopy: () => false })
  ok('both fail → NOT ok, and the errors are reported (not swallowed)', !r.ok && r.errors.length === 2 && /NotAllowedError/.test(r.errors[0]) && /refused/.test(r.errors[1]), r)
  r = await copyText(text, {})
  ok('no copy method at all → not ok, with reasons', !r.ok && r.errors.length === 2, r)
  r = await copyText(text, { clipboardWrite: async () => { throw new Error('x') }, execCopy: () => { throw new Error('boom') } })
  ok('a throwing selection copy is caught and reported', !r.ok && /boom/.test(r.errors.join(' ')), r)
  let resolved = false
  const slow = copyText(text, { clipboardWrite: () => new Promise<void>(res => setTimeout(() => { resolved = true; res() }, 5)) })
  ok('"copied" is not reported before the clipboard promise has resolved', !resolved); await slow; ok('…and is reported after', resolved)

  // share
  const noShare = browserShareDeps()
  ok('Web Share unsupported (Node has no navigator.share): reported, nothing thrown', !canShareInvite(noShare) && (await shareInvite(text, noShare)) === 'unsupported')
  let shared: { title: string; text: string } | null = null
  ok('Web Share available: the whole invitation is shared', (await shareInvite(text, { share: async d => { shared = d } })) === 'shared' && (shared as { text: string } | null)?.text === text)
  ok('share sheet cancelled (AbortError) is "cancelled", not an error', (await shareInvite(text, { share: async () => { throw Object.assign(new Error('cancel'), { name: 'AbortError' }) } })) === 'cancelled')
  ok('another share failure is reported as failed', (await shareInvite(text, { share: async () => { throw Object.assign(new Error('nope'), { name: 'NotAllowedError' }) } })) === 'failed')
}

// ---------------------------------------------------------------------------------------------- D. notifications
section('Notifications: lifecycle, timers, stale messages')
{
  const fake = () => {
    let now = 0, seq = 0
    const jobs = new Map<number, { at: number; fn: () => void }>()
    const timers: Timers = { set: (fn, ms) => { const id = ++seq; jobs.set(id, { at: now + ms, fn }); return id }, clear: h => { jobs.delete(h as number) } }
    return { timers, tick(ms: number) { now += ms; for (const [id, j] of [...jobs]) if (j.at <= now) { jobs.delete(id); j.fn() } }, pending: () => jobs.size }
  }
  const mk = () => { const f = fake(); const seen: (Notice | null)[] = []; const c = new NoticeCenter(n => seen.push(n), f.timers); return { c, f, seen } }
  const ctx = (o: Partial<NoticeContext> & { room?: PublicRoom | null } = {}): NoticeContext => ({ conn: 'online', phase: 'lobby', room: room(), me: 'H', ...o })
  const READY = room({ host: { ready: true }, guest: { ready: true } })

  { const { c } = mk(); c.post('not_ready', 'Both players must be ready, and both connected.')
    ok('readiness warning: stays while someone is still not ready', !c.reconcile(ctx({ room: room({ host: { ready: true } }) })) && !!c.current)
    ok('readiness warning: an UNRELATED change (connection state, phase) does not clear it', !c.reconcile(ctx({ conn: 'online', phase: 'lobby', room: room({ host: { ready: true } }) })) && !!c.current)
    ok('readiness warning: disappears when both are ready and connected', c.reconcile(ctx({ room: READY })) && c.current === null) }
  { const { c } = mk(); c.post('not_ready', 'x')
    ok('readiness warning: the lobby being left clears it', c.reconcile(ctx({ room: null })) && c.current === null) }
  // ---- NOT_READY regression: one test per room-state transition. The warning belongs to "both connected, someone genuinely not ready" only.
  {
    const base = { host: { ready: true } }
    const cases: { name: string; from: PublicRoom; to: PublicRoom; cleared: boolean }[] = [
      { name: 'both_connected → one_not_ready (host readies, guest not)', from: room(), to: room({ host: { ready: true } }), cleared: false },
      { name: 'one_not_ready → both_connected (a player un-readies)', from: room(base), to: room(), cleared: false },
      { name: 'one_not_ready → both_ready', from: room(base), to: room({ host: { ready: true }, guest: { ready: true } }), cleared: true },
      { name: 'one_not_ready → waiting_opponent (the guest left)', from: room(base), to: room({ host: { ready: true }, guest: null }), cleared: true },
      { name: 'both_connected → waiting_opponent (the guest left)', from: room(), to: room({ guest: null }), cleared: true },
      { name: 'one_not_ready → player_disconnected (the opponent dropped)', from: room(base), to: room({ host: { ready: true }, guest: { connected: false, reconnect_deadline_ms: 9000 } }), cleared: true },
      { name: 'both_connected → player_disconnected (the opponent dropped, nobody ready)', from: room(), to: room({ guest: { connected: false, reconnect_deadline_ms: 9000 } }), cleared: true },
      { name: 'both ready but the opponent dropped (player_disconnected) → connection guidance takes priority', from: room({ host: { ready: true }, guest: { ready: true } }), to: room({ host: { ready: true }, guest: { ready: true, connected: false, reconnect_deadline_ms: 9000 } }), cleared: true },
      { name: 'one_not_ready → starting (match being prepared)', from: room(base), to: room({ state: 'preparing', host: { ready: true }, guest: { ready: true } }), cleared: true },
      { name: 'one_not_ready → in_progress / finished', from: room(base), to: room({ state: 'playing', host: { ready: true }, guest: { ready: true } }), cleared: true },
    ]
    for (const t of cases) {
      const { c } = mk(); c.post('not_ready', 'Both players must be ready before starting.')      // refused start, then the room changes
      const removed = c.reconcile(ctx({ room: t.to }))
      ok(`not_ready, ${t.name}: ${t.cleared ? 'cleared' : 'kept'}`, removed === t.cleared && (c.current === null) === t.cleared, { removed, current: c.current })
    }
    // one warning followed through a whole sequence of room updates
    { const { c } = mk(); c.post('not_ready', 'Both players must be ready before starting.')
      const steps: [string, PublicRoom, boolean][] = [
        ['host readies (guest not)', room({ host: { ready: true } }), true], ['host un-readies', room(), true], ['host readies again', room({ host: { ready: true } }), true],
        ['guest leaves', room({ host: { ready: true }, guest: null }), false] ]
      const got = steps.map(([, r]) => { c.reconcile(ctx({ room: r })); return c.current !== null })
      ok('not_ready through a sequence: kept while both connected and someone not ready, cleared when the guest leaves', got.every((g, i) => g === steps[i][2]), got) }
    { const { c } = mk(); c.post('not_ready', 'Both players must be ready before starting.'); c.reconcile(ctx({ room: room({ host: { ready: true }, guest: { connected: false, reconnect_deadline_ms: 9000 } }) }))
      ok('after it was cleared by a disconnect it does not come back by itself when the opponent returns and is still not ready', c.current === null && !c.reconcile(ctx({ room: room({ host: { ready: true } }) })) && c.current === null) }
    // the server status is authoritative: a stale-looking flag set cannot keep it alive after waiting_opponent / player_disconnected
    { const { c } = mk(); c.post('not_ready', 'x'); const r = room({ host: { ready: true }, guest: { ready: true } }); r.status = 'waiting_opponent'
      ok('not_ready: server status waiting_opponent clears it even if player flags still look "ready"', c.reconcile(ctx({ room: r })) && c.current === null) }
    { const { c } = mk(); c.post('not_ready', 'x'); const r = room({ host: { ready: true } }); r.status = 'player_disconnected'
      ok('not_ready: server status player_disconnected clears it', c.reconcile(ctx({ room: r })) && c.current === null) }
    // unrelated notifications are not touched by these transitions
    { const { c } = mk(); c.post('join_failed', 'No room with that code.')
      ok('a critical join error is NOT cleared by waiting_opponent / player_disconnected transitions', !c.reconcile(ctx({ room: room({ guest: null }) })) && !c.reconcile(ctx({ room: room({ guest: { connected: false } }) })) && !!c.current) }
    { const { c } = mk(); c.post('connection_lost', 'Connection lost. Reconnecting…')
      ok('connection_lost is not cleared by a room transition while still offline', !c.reconcile(ctx({ conn: 'reconnecting', room: room({ guest: null }) })) && !!c.current) }
  }
  { const { c } = mk(); c.post('connection_lost', 'Connection lost. Reconnecting…')
    ok('connection lost: stays while reconnecting', !c.reconcile(ctx({ conn: 'reconnecting' })) && !!c.current)
    ok('connection lost: a readiness change does not clear it', !c.reconcile(ctx({ conn: 'reconnecting', room: READY })) && !!c.current)
    ok('connection lost: cleared when the connection is back', c.reconcile(ctx({ conn: 'online' })) && c.current === null) }
  { const { c, f } = mk(); c.post('invitation_copied', 'Invitation copied!')
    ok('invitation copied: still shown before 2 s', (f.tick(1900), c.current?.text === 'Invitation copied!'))
    ok('invitation copied: gone after ~2 s', (f.tick(200), c.current === null) && f.pending() === 0) }
  { const { c, f } = mk(); c.post('invitation_copied', 'Invitation copied!'); f.tick(1500); c.post('opponent_back', 'Ben is back.')
    ok('an old timer can never dismiss a newer notification', (f.tick(700), c.current?.code === 'opponent_back') && true)
    ok('the newer one has its own timer (3 s)', (f.tick(2400), c.current === null)) }
  { const { c, f } = mk(); c.post('invitation_copied', 'Invitation copied!'); f.tick(1000)
    ok('posting the identical notification again changes nothing (no flicker, timer not restarted)', c.post('invitation_copied', 'Invitation copied!') === false && (f.tick(1100), c.current === null)) }
  { const { c, f, seen } = mk(); c.post('join_failed', 'No room with that code.')
    ok('critical error: never times out', (f.tick(10 * 60 * 1000), c.current?.code === 'join_failed') && f.pending() === 0)
    ok('critical error: unrelated state changes do not clear it', !c.reconcile(ctx({ conn: 'online', room: READY })) && !!c.current)
    c.dismiss(); ok('critical error: dismissed by the player', c.current === null && seen[seen.length - 1] === null) }
  { const { c } = mk(); c.post('action_failed', 'That is not possible right now.'); c.dismissCode('not_ready')
    ok('dismissCode only clears the matching notification', c.current?.code === 'action_failed'); c.dismissCode('action_failed', 'not_ready'); ok('…and clears it when it matches (a successful retry)', c.current === null) }
  { const { c } = mk(); c.post('server_unreachable', 'Cannot reach the battle server.')
    ok('server unreachable: stays until the connection is back', !c.reconcile(ctx({ conn: 'connecting' })) && c.reconcile(ctx({ conn: 'online' }))) }
  { const { c } = mk(); c.post('opponent_away', 'Ben lost their connection.'); const away = room({ state: 'playing', guest: { connected: false } })
    ok('opponent away: kept while they are away in a running match', !c.reconcile(ctx({ room: away })) && !!c.current)
    ok('opponent away: cleared when they are connected again', c.reconcile(ctx({ room: room({ state: 'playing' }) })) && c.current === null) }
  { const { c, f } = mk(); c.post('invitation_copied', 'a'); c.dispose()
    ok('dispose cancels the pending timer (page unmounted)', f.pending() === 0 && c.current === null) }
  { const { c, f, seen } = mk(); c.post('invitation_copied', 'a'); c.post('invitation_copied', 'b')
    ok('replacing a notification cancels the previous timer', f.pending() === 1 && seen.length === 2) }
  ok('severity: neutral info, green success, yellow warning, red error', NOTICE_POLICY.left_room.kind === 'info' && NOTICE_POLICY.invitation_copied.kind === 'success' && NOTICE_POLICY.not_ready.kind === 'warning' && NOTICE_POLICY.join_failed.kind === 'error')
  ok('only temporary information has a timer; no error type does', Object.values(NOTICE_POLICY).filter(p => p.mode === 'auto').every(p => p.kind !== 'error' && !!p.ttlMs) && Object.values(NOTICE_POLICY).filter(p => p.kind === 'error').every(p => p.mode !== 'auto'))
  ok('server errors map by CODE (never by the message text)', codeForServerError('not_ready') === 'not_ready' && codeForServerError('not_host') === 'action_failed' && codeForServerError(undefined) === 'action_failed')
}

// ---------------------------------------------------------------------------------------------- E. takeaway
section('Match takeaway (from the server result only)')
{
  const row = (o: Partial<ResultRow>): ResultRow => ({ score: 0, accuracy: 90, grade: 'A', max_combo: 50, hits: 90, misses: 10, counts: { PERFECT: 40, GREAT: 30, GOOD: 20, MISS: 10 }, finished: true, completion_time: 60, rejected_events: 0, judged: 100, total: 100,
    base_points: 8000, combo_bonus: 1000, stray_penalty: 0, strays: 0, ...o })
  const res = (a: Partial<ResultRow>, b: Partial<ResultRow>, o: Partial<BattleResult> = {}): BattleResult => {
    const A = row(a), B = row(b)
    A.score = (A.base_points ?? 0) + (A.combo_bonus ?? 0) - (A.stray_penalty ?? 0); B.score = (B.base_points ?? 0) + (B.combo_bonus ?? 0) - (B.stray_penalty ?? 0)
    return { match_id: 'm', reason: 'completed', winner: A.score === B.score ? null : A.score > B.score ? 'A' : 'B', draw: A.score === B.score, forfeiter: null, players: { A, B }, notes: 100, config: { song_id: 'demo', difficulty: 'normal', mode: 'normal', seed: 1 }, ...o }
  }
  const full = (s: string | undefined) => s ?? ''
  // loss: A has higher-quality hits (same number of hits, more base points)
  const lossQ = res({ base_points: 9000 }, { base_points: 8600 }, {})        // B is the loser? no: A wins. view from B.
  const tL = matchTakeaway(lossQ, 'B')!
  ok('loss on judgment quality: "biggest scoring gap was judgment quality" with the real gap', tL.kind === 'loss' && tL.basis === 'quality' && /judgment quality/.test(tL.lead) && /400 more points/.test(full(tL.detail)), tL)
  ok('loss: a practice focus is given and it is a suggestion (separate field)', !!tL.focus && /timing/.test(tL.focus) && !/Suggested/.test(tL.lead))
  const tW = matchTakeaway(res({ combo_bonus: 1620 }, { combo_bonus: 1000 }), 'A')!
  ok('win on combo: "biggest advantage was combo scoring" with 620 more combo-bonus points', tW.kind === 'win' && tW.basis === 'combo' && /combo scoring/.test(tW.lead) && /620 more points from the combo bonus/.test(full(tW.detail)), tW)
  ok('win: the numbers equal the server breakdown (no invented points)', /620/.test(full(tW.detail)) && !/\b6[0-9]{2}\b.*\b6[0-9]{2}\b/.test(full(tW.detail).replace('620', '')))
  const trail = matchTakeaway(res({ combo_bonus: 1900, base_points: 7900 }, { combo_bonus: 1000, base_points: 8000 }), 'A')!
  ok('win while trailing in another part: one observation + one focus on the part where the opponent led', trail.kind === 'win' && !!trail.focus && /opponent was ahead on judgment quality by 100 points/.test(full(trail.detail)) && !/ahead/.test(trail.focus), trail)
  const flawless = matchTakeaway(res({ combo_bonus: 1500 }, { combo_bonus: 1000 }), 'A')!
  ok('win with nothing to improve: no invented focus', flawless.focus === undefined, flawless)
  const draw = matchTakeaway(res({ base_points: 8000, combo_bonus: 1000, accuracy: 93.4, max_combo: 40 }, { base_points: 7800, combo_bonus: 1200, accuracy: 91.0, max_combo: 60 }), 'A')!
  ok('draw: same score stated, then the real differences (accuracy higher, opponent stronger max combo)', draw.kind === 'draw' && /same final score/.test(draw.lead) && /accuracy was higher/.test(full(draw.detail)) && /your opponent kept the stronger best combo/.test(full(draw.detail)), draw)
  ok('draw: no practice focus and no claim that accuracy earned points', draw.focus === undefined && !/points? (from|for|through) (your )?accuracy/i.test(full(draw.detail)))
  const identical = matchTakeaway(res({}, {}), 'A')!
  ok('identical draw handled', identical.kind === 'draw' && /identical/.test(full(identical.detail)), identical)
  const forfeit = matchTakeaway(res({}, { judged: 40, finished: false }, { reason: 'disconnected', forfeiter: 'B', winner: 'A' }), 'A')!
  ok('forfeit: no performance comparison, only what was recorded', forfeit.kind === 'forfeit' && /ended early/.test(forfeit.lead) && /100 of 100/.test(full(forfeit.detail)) && forfeit.focus === undefined, forfeit)
  const unfinished = matchTakeaway(res({}, { judged: 40, finished: false }), 'A')!
  ok('unfinished completed-match data is treated as partial', unfinished.kind === 'incomplete' && unfinished.focus === undefined, unfinished)
  const bare = (o: Partial<ResultRow>): ResultRow => { const r = row(o); delete r.base_points; delete r.combo_bonus; delete r.stray_penalty; delete r.strays; return r }     // an older server: no breakdown
  const noBreak = matchTakeaway({ match_id: 'm', reason: 'completed', winner: 'A', draw: false, forfeiter: null, notes: 100, config: { song_id: 'demo', difficulty: 'normal', mode: 'normal', seed: 1 },
    players: { A: bare({ score: 9000, misses: 2 }), B: bare({ score: 8000, misses: 9 }) } }, 'A')
  ok('missing breakdown: falls back to recorded statistics, never to invented points', noBreak !== null && !/\bpoints?\b.*\bmore\b/.test(full(noBreak.detail)) && /server did not send a score breakdown/.test(full(noBreak.detail)), noBreak)
  ok('zero-note data → no card', matchTakeaway(res({ total: 0, judged: 0 }, { total: 0, judged: 0 }), 'A') === null)
  ok('invalid numbers → no card', matchTakeaway(res({ accuracy: NaN }, {}), 'A') === null)
  ok('unknown viewer id → no card', matchTakeaway(res({}, {}), 'Z') === null)
  const strays = matchTakeaway(res({ stray_penalty: 0 }, { stray_penalty: 300, strays: 60 }), 'B')!
  ok('loss on stray presses quotes the recorded stray count', strays.basis === 'strays' && /0 stray presses against 60/.test(full(strays.detail)) && /fewer points/.test(full(strays.detail)), strays)
  const generic = [tL, tW, trail, draw, forfeit].every(t => !/keep practicing/i.test(`${t.lead} ${t.detail ?? ''} ${t.focus ?? ''}`))
  ok('no generic "keep practicing" text', generic)
  ok('at most one observation and one focus per card', [tL, tW, trail, draw].every(t => typeof t.lead === 'string' && (t.detail === undefined || typeof t.detail === 'string') && (t.focus === undefined || typeof t.focus === 'string')))
}

// ---------------------------------------------------------------------------------------------- G. invitation feedback timers
section('Invitation feedback timers (Copy code confirmation, Share failure message)')
{
  const fake = () => {
    let now = 0, seq = 0; const jobs = new Map<number, { at: number; fn: () => void }>()
    const timers: Timers = { set: (fn, ms) => { const id = ++seq; jobs.set(id, { at: now + ms, fn }); return id }, clear: h => { jobs.delete(h as number) } }
    return { timers, tick(ms: number) { now += ms; for (const [id, j] of [...jobs]) if (j.at <= now) { jobs.delete(id); j.fn() } }, pending: () => jobs.size }
  }
  { const f = fake(); const t = new OwnedTimer(f.timers); let copied = true as boolean; const log: string[] = []
    t.start(() => { copied = false; log.push('first') }, 1500); f.tick(1000)
    t.start(() => { copied = false; log.push('second') }, 1500)                  // the player copied again
    f.tick(600)                                                                    // 1.6 s after the first start: the first timeout would have fired
    ok('repeated action: the earlier timeout cannot dismiss the newer confirmation', copied === true && log.length === 0 && f.pending() === 1, log)
    f.tick(1000); ok('…the newer one fires 1.5 s after the LAST action, once', copied === false && log.join() === 'second' && !t.pending && f.pending() === 0, log) }
  { const f = fake(); const code = new OwnedTimer(f.timers), share = new OwnedTimer(f.timers); let codeShown = true as boolean, shareShown = true as boolean
    code.start(() => { codeShown = false }, 1500); share.start(() => { shareShown = false }, 4000)
    f.tick(1500); ok('independent timers: Copy code expiring does not touch the Share message', codeShown === false && shareShown === true)
    code.start(() => { codeShown = false }, 1500); share.start(() => { shareShown = false }, 4000); f.tick(3000)
    ok('independent timers: restarting Share does not restart Copy code (and vice versa)', codeShown === false && shareShown === true && f.pending() === 1)
    f.tick(1000); ok('…and the Share message ends 4 s after its own last restart', shareShown === false && f.pending() === 0) }
  { const f = fake(); const code = new OwnedTimer(f.timers), share = new OwnedTimer(f.timers); let fired = 0
    code.start(() => { fired++ }, 1500); share.start(() => { fired++ }, 4000); code.cancel(); share.cancel()          // the card unmounts
    f.tick(10000); ok('unmount: cancelling leaves no timer pending and nothing fires afterwards', fired === 0 && f.pending() === 0 && !code.pending && !share.pending) }
  { const f = fake(); const t = new OwnedTimer(f.timers); let n = 0; t.start(() => { n++ }, 100); t.start(() => { n++ }, 100); t.start(() => { n++ }, 100); f.tick(500)
    ok('many rapid repeats leave exactly one timeout, which runs once', n === 1 && f.pending() === 0) }
  { const t = new OwnedTimer(); let hit = false as boolean; t.start(() => { hit = true }, 5); t.start(() => { hit = true }, 5); t.cancel()
    ok('real timers: cancelled before firing → never fires', (() => { const x = hit; return x === false })()) }
}

// ---------------------------------------------------------------------------------------------- F. QR quick join
section('QR Quick Join: encoder structure, invitation capture, one-shot prefill')
{
  const url = 'http://192.168.1.20:5173/?battleRoom=XYURM'
  const m = encodeQr(url)
  ok('QR for the join link: version 3, 29x29 modules', m.version === 3 && m.size === 29 && m.modules.length === 29 && m.modules.every(r => r.length === 29), { v: m.version, s: m.size })
  const finder = (r0: number, c0: number) => { for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) { const edge = r === 0 || r === 6 || c === 0 || c === 6, core = r >= 2 && r <= 4 && c >= 2 && c <= 4; if (m.modules[r0 + r][c0 + c] !== (edge || core)) return false } return true }
  ok('three finder patterns are where a scanner looks for them', finder(0, 0) && finder(0, 22) && finder(22, 0))
  ok('timing patterns alternate', [8, 10, 12, 20, 24].every(i => m.modules[6][i] === (i % 2 === 0) && m.modules[i][6] === (i % 2 === 0)))
  ok('the dark module is set', m.modules[29 - 8][8] === true)
  ok('same text → identical code (deterministic)', JSON.stringify(encodeQr(url).modules) === JSON.stringify(m.modules))
  ok('different room code → different code', JSON.stringify(encodeQr(url.replace('XYURM', 'K3M9T')).modules) !== JSON.stringify(m.modules))
  ok('longer text picks a bigger version', encodeQr('x'.repeat(100)).version > m.version)
  ok('QR_MAX_BYTES is the real maximum of encodeQr(): 213', QR_MAX_BYTES === 213, QR_MAX_BYTES)
  ok('exactly 213 bytes is accepted (version 10)', (() => { try { return encodeQr('x'.repeat(213)).version === 10 } catch { return false } })())
  ok('214 bytes is rejected', (() => { try { encodeQr('x'.repeat(214)); return false } catch (e) { return /too long/.test((e as Error).message) } })())
  ok('the limit is in BYTES, not characters: 71 three-byte characters (213 bytes) fit, 72 (216 bytes) do not', (() => { try { encodeQr('€'.repeat(71)) } catch { return false } try { encodeQr('€'.repeat(72)); return false } catch { return true } })())
  ok('every length from 0 to QR_MAX_BYTES encodes, and one more never does', (() => { for (let n = 0; n <= QR_MAX_BYTES; n++) encodeQr('y'.repeat(n)); try { encodeQr('y'.repeat(QR_MAX_BYTES + 1)); return false } catch { return true } })())
  ok('UTF-8 text is encoded by bytes', encodeQr('Samba — ünï').version >= 1)
  const path = qrSvgPath(m)
  ok('SVG path: one square per dark module and a 4-module quiet zone', (path.d.match(/M/g) ?? []).length === m.modules.flat().filter(Boolean).length && path.view === 29 + 8)
  const link = inviteLink({ protocol: 'http:', hostname: '192.168.1.20', port: '5173' }, 'XYURM')
  ok('the QR content is the same link Copy Invitation uses', link.ok && link.url === url)
  ok('no QR is offered for a localhost address (no usable link)', !inviteLink({ protocol: 'http:', hostname: 'localhost', port: '5173' }, 'XYURM').ok)

  const mkSlot = (): Slot & { v: string | null } => { const o = { v: null as string | null, get() { return o.v }, set(x: string) { o.v = x }, remove() { o.v = null } }; return o }
  const run = (search: string, hash = '') => { const slot = mkSlot(); const urls: string[] = []; const hit = captureInvite({ search, hash, pathname: '/', replaceUrl: u => urls.push(u), slot }); return { slot, urls, hit } }
  let t = run('?battleRoom=XYURM')
  ok('a valid invitation is stored and removed from the address bar', t.hit && JSON.stringify(peekInvite(t.slot)) === '{"code":"XYURM"}' && t.urls[0] === '/')
  t = run('?battleRoom=xyurm'); ok('a lowercase code is normalised', JSON.stringify(peekInvite(t.slot)) === '{"code":"XYURM"}')
  t = run('?foo=1&battleRoom=XYURM&bar=2', '#top'); ok('other parameters and the hash are kept', t.urls[0] === '/?foo=1&bar=2#top')
  for (const bad of ['', 'ABC', 'ABCDEF', 'AB0DE', 'ABOIE', 'AB CD', '<script>', 'XYUR!']) { const x = run(`?battleRoom=${encodeURIComponent(bad)}`); ok(`invalid code "${bad}" is flagged, never prefilled`, JSON.stringify(peekInvite(x.slot)) === '{"invalid":true}') }
  t = run('?other=1'); ok('no invitation parameter: nothing captured, address untouched', !t.hit && t.urls.length === 0 && peekInvite(t.slot) === null)
  t = run('?battleRoom=XYURM'); const first = peekInvite(t.slot); clearInvite(t.slot)
  ok('consumed once: after prefill there is nothing pending (a refresh does not repeat it)', first !== null && peekInvite(t.slot) === null)
  const refreshed = run(t.urls[0])           // the page reloads with the CLEANED address
  ok('a refresh uses the cleaned address, so no new invitation appears', !refreshed.hit && peekInvite(refreshed.slot) === null)
  const corrupt = mkSlot(); corrupt.set('{nope'); ok('a corrupt stored value is ignored and dropped', peekInvite(corrupt) === null && corrupt.v === null)
  ok('room-code rule equals the server alphabet (no 0, O, 1, I; 5 characters)', ROOM_CODE_RE.test('XYURM') && !ROOM_CODE_RE.test('XYUR0') && !ROOM_CODE_RE.test('XYURI') && normalizeRoomCode(' k3m9t ') === 'K3M9T' && normalizeRoomCode(null) === null)
}

void invites().then(() => {
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})
