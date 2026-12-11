// V5.1 polish pack: the REAL BattleController's notification wiring, run in Node with a fake room (no sockets, no browser).
// Run: npm run check:notices
;(globalThis as any).window = globalThis
import { battle } from '../src/engine/battleNet'
import type { PublicRoom, BattleState } from '../src/engine/battleNet'

let pass = 0, fail = 0
const ok = (name: string, cond: boolean, detail?: unknown) => { if (cond) { pass++; console.log('  ok  ', name) } else { fail++; console.log('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }
const b = battle as any
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

const room = (o: { hostReady?: boolean; guestReady?: boolean; guestConnected?: boolean; deadline?: number | null; state?: PublicRoom['state']; rev?: number } = {}): PublicRoom => ({
  code: 'XYURM', state: o.state ?? 'lobby', host_id: 'H', match_id: null, rev: o.rev ?? 1,
  status: undefined,
  config: { song_id: 'demo', song_name: 'Demo', duration: 60, difficulty: 'normal', mode: 'normal', analysis_id: 'x' },
  players: [
    { id: 'H', name: 'Asha', role: 'host', ready: !!o.hostReady, connected: true, reconnect_deadline_ms: null },
    { id: 'G', name: 'Ben', role: 'guest', ready: !!o.guestReady, connected: o.guestConnected !== false, reconnect_deadline_ms: o.deadline ?? null },
  ],
})

// record EVERY state the screens would ever be given
const frames: BattleState[] = []
battle.subscribe(() => frames.push(battle.state))
const reset = () => { b.state = { ...b.state, notice: null }; b.notices.dispose(); frames.length = 0 }

async function main() {
  console.log('\nBattleController notifications')
  b.set({ me: 'H', room: room(), phase: 'lobby', conn: 'online' })

  // readiness warning, then both become ready
  reset()
  b.failed({ ok: false, error: 'not_ready', message: 'Both players must be ready, and both connected.' })
  ok('a refused start shows a WARNING with the stable code not_ready', battle.state.notice?.code === 'not_ready' && battle.state.notice.kind === 'warning', battle.state.notice)
  b.onRoom({ ...room({ hostReady: true }), rev: 2 })
  ok('still shown while the guest is not ready', battle.state.notice?.code === 'not_ready')
  frames.length = 0
  b.onRoom({ ...room({ hostReady: true, guestReady: true }), rev: 3 })
  ok('cleared when both are ready', battle.state.notice === null)
  ok('…and no frame ever showed both-ready together with the stale warning', frames.every(f => !(f.notice?.code === 'not_ready' && f.room?.players.every(p => p.ready))), frames.map(f => f.notice?.code))
  ok('one room update produced exactly one render', frames.length === 1, frames.length)

  // NOT_READY regression through the real controller: every room transition, and never a frame with a stale warning
  const refuse = () => { b.failed({ ok: false, error: 'not_ready', message: 'Both players must be ready before starting.' }) }
  const stale = (fr: BattleState[]) => fr.some(f => f.notice?.code === 'not_ready' && f.room && (f.room.players.length < 2 || f.room.players.some(p => !p.connected) || f.room.players.every(p => p.ready) || f.room.state !== 'lobby'))
  reset(); b.set({ room: room(), me: 'H', phase: 'lobby', conn: 'online' }); refuse(); frames.length = 0
  b.onRoom({ ...room({ hostReady: true }), rev: 20 }); b.onRoom({ ...room(), rev: 21 })
  ok('not_ready is kept while both are connected and someone is not ready (ready / un-ready)', battle.state.notice?.code === 'not_ready' && frames.length === 2)
  const waiting: PublicRoom = { ...room(), rev: 22, players: [room().players[0]] }
  b.onRoom(waiting)
  ok('room → waiting_opponent: the warning is cleared', battle.state.notice === null && battle.state.room?.players.length === 1)
  reset(); b.set({ room: room({ hostReady: true }), me: 'H', phase: 'lobby', conn: 'online' }); refuse(); frames.length = 0
  b.onRoom({ ...room({ hostReady: true, guestConnected: false, deadline: Date.now() + 15000 }), rev: 23 })
  ok('opponent disconnects: the warning is cleared so the connection guidance takes priority', battle.state.notice === null && !stale(frames), frames.map(f => f.notice?.code))
  b.onRoom({ ...room({ hostReady: true }), rev: 24 })
  ok('opponent returns (still not ready): the old warning does not come back (only the brief "is back" notice)', battle.state.notice?.code !== 'not_ready' && (battle.state.notice === null || battle.state.notice.code === 'opponent_back'), battle.state.notice)
  reset(); b.set({ room: room({ hostReady: true }), me: 'H', phase: 'lobby', conn: 'online' }); refuse(); frames.length = 0
  b.onRoom({ ...room({ hostReady: true, guestReady: true }), rev: 25 })
  ok('both ready: cleared in the same render', battle.state.notice === null && !stale(frames) && frames.length === 1)
  b.set({ room: room(), phase: 'lobby' }); b.notices.dispose()

  // a different server error is not treated as the readiness warning
  reset(); b.failed({ ok: false, error: 'not_host', message: 'Only the host can do that.' })
  ok('another server error is an error, shown until dismissed', battle.state.notice?.code === 'action_failed' && battle.state.notice.kind === 'error')
  b.onRoom({ ...room({ hostReady: true, guestReady: true }), rev: 4 })
  ok('an unrelated room change does not clear it', battle.state.notice?.code === 'action_failed')
  b.succeeded()
  ok('a successful retry of an action clears it', battle.state.notice === null)

  // connection lost / restored
  reset(); b.set({ conn: 'reconnecting' }); b.notify('connection_lost', 'Connection lost. Reconnecting…')
  b.onRoom({ ...room({ hostReady: true, guestReady: true }), rev: 5 })
  ok('connection warning survives room updates while offline', battle.state.notice?.code === 'connection_lost')
  frames.length = 0; b.set({ conn: 'online' })
  ok('connection warning clears the moment we are online again (same render)', battle.state.notice === null && frames.length === 1 && frames[0].notice === null)

  // opponent away then back
  reset(); b.set({ room: room({ state: 'playing' }), phase: 'playing' })
  b.onRoom({ ...room({ state: 'playing', guestConnected: false, deadline: Date.now() + 15000 }), rev: 6 })
  ok('opponent lost connection → warning during a match', battle.state.notice?.code === 'opponent_away')
  frames.length = 0
  b.onRoom({ ...room({ state: 'playing' }), rev: 7 })
  ok('opponent back → the warning is replaced by a brief "is back"', battle.state.notice?.code === 'opponent_back' && battle.state.notice.kind === 'success', battle.state.notice)
  ok('no frame showed both at once', frames.every(f => !(f.notice?.code === 'opponent_away')))
  b.set({ room: room(), phase: 'lobby' }); b.notices.dispose()

  // invitation copied: success, ~2 s
  reset(); battle.notifyInvitationCopied()
  ok('invitation copied → green success notice', battle.state.notice?.code === 'invitation_copied' && battle.state.notice.kind === 'success' && battle.state.notice.text === 'Invitation copied!')
  const n = frames.length; battle.notifyInvitationCopied()
  ok('copying again while it is shown does not re-notify (no flicker)', frames.length === n)
  await sleep(1700); ok('still there at 1.7 s', battle.state.notice?.code === 'invitation_copied')
  await sleep(500); ok('gone after ~2 s', battle.state.notice === null)

  // critical errors never time out
  reset(); b.entered({ ok: false, message: 'No room with that code. Check the code, or the room has expired.' })
  ok('failed join → red error with code join_failed', battle.state.notice?.code === 'join_failed' && battle.state.notice.kind === 'error')
  b.set({ conn: 'online' }); b.onRoom({ ...room(), rev: 9 }); await sleep(2300)
  ok('a failed join stays through 2.3 s and unrelated updates', battle.state.notice?.code === 'join_failed')
  battle.dismissNotice(); ok('…until the player dismisses it', battle.state.notice === null)
  b.entered({ ok: false, message: 'Room full' })
  b.entered({ ok: true, room: room(), player_id: 'H', token: 't' })
  ok('a successful retry clears it', battle.state.notice === null)

  // an old timer must not remove a newer notice
  reset(); battle.notifyInvitationCopied(); await sleep(1500); b.notify('join_failed', 'Newer critical error'); await sleep(900)
  ok('an old invitation timer cannot dismiss a newer error', battle.state.notice?.code === 'join_failed')
  battle.dismissNotice()

  // leave / dispose
  reset(); b.reset('You left the room.')
  ok('leaving shows an info note that fades by itself', battle.state.notice?.code === 'left_room' && battle.state.notice.kind === 'info')
  battle.disposeNotices(); ok('the page unmounting cancels it', battle.state.notice === null)
  await sleep(50)

  // clock view (one ping loop; the lobby reads a copy)
  console.log('\nClock view published from the existing ClockSync')
  b.set({ phase: 'lobby', room: room(), me: 'H', conn: 'online' }); frames.length = 0
  b.sync.reset(); b.publishClock()
  ok('no samples → count 0', battle.state.clock.count === 0)
  for (let i = 0; i < 3; i++) { b.sync.add(1000 + i * 100, 1040 + i * 100, 6020 + i * 100); b.publishClock() }
  ok('three samples → count 3, rtt 40 ms, spread 0', battle.state.clock.count === 3 && battle.state.clock.rttMs === 40 && battle.state.clock.spreadMs === 0, battle.state.clock)
  const f = frames.length; b.publishClock(); b.publishClock()
  ok('unchanged numbers cause no re-render', frames.length === f)
  b.set({ phase: 'playing' }); const g = frames.length; b.sync.add(2000, 2300, 7200); b.publishClock()
  ok('during a live match nothing is published (no extra work in play)', frames.length === g && battle.state.clock.rttMs === 40)

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
void main()
