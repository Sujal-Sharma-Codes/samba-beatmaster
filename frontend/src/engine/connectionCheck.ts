/**
 * Connection readiness: the checklist the lobby shows before a battle. A DIAGNOSTIC and GUIDANCE feature only: the server's
 * Start Battle checks and the clock check at the start are unchanged and remain the real gate.
 *
 * Honesty rules built in:
 *  - the clock row judges only THIS device, with the very same `syncVerdict()` and `SYNC_LIMITS` the real start uses, so the
 *    panel and the actual synchronization cannot disagree. No new thresholds exist in this file.
 *  - nothing here says anything about the opponent's clock: a browser only knows its own measurements.
 *  - the song row is reported ready only when the analysis AND the audio of the room's song are actually in memory. It does NOT claim a seeded
 *    multiplayer chart exists: the server picks the seed at Start, and chart generation and the checksum compatibility check stay in the existing preparation phase.
 */
import type { ClockView, Conn, PublicRoom } from './battleNet'
import { SYNC_LIMITS, syncVerdict } from './battle'
import type { SyncLimits } from './battle'

export type Level = 'good' | 'attention' | 'bad'       // green / yellow / red
export type CheckKey = 'server' | 'opponent' | 'song' | 'clock' | 'ready'
export type Check = { key: CheckKey; level: Level; label: string; detail?: string }
export type Overall = { level: Level; label: string }
export type SongState = { analysisLoaded: boolean; audioLoaded: boolean; /** the song id the loaded data belongs to, compared with the room's */ loadedSongId: string | null }

const worst = (a: Level, b: Level): Level => (a === 'bad' || b === 'bad' ? 'bad' : a === 'attention' || b === 'attention' ? 'attention' : 'good')

export function serverCheck(conn: Conn): Check {
  switch (conn) {
    case 'online': return { key: 'server', level: 'good', label: 'Battle server connected' }
    case 'connecting': return { key: 'server', level: 'attention', label: 'Connecting to the battle server…' }
    case 'reconnecting': return { key: 'server', level: 'attention', label: 'Reconnecting to the battle server…' }
    default: return { key: 'server', level: 'bad', label: 'Battle server offline' }
  }
}

export function opponentCheck(room: PublicRoom, me: string | null, conn: Conn): Check {
  // while this device has no link, what it last heard about the opponent is not current: say so instead of repeating it
  if (conn !== 'online') return { key: 'opponent', level: 'attention', label: 'Opponent status unavailable', detail: 'This device is not connected to the server.' }
  const opp = room.players.find(p => p.id !== me)
  if (!opp) return { key: 'opponent', level: 'attention', label: 'Waiting for opponent' }
  if (opp.connected) return { key: 'opponent', level: 'good', label: 'Opponent connected' }
  // the server only sets a reconnect deadline while the player's place is being held for them
  return opp.reconnect_deadline_ms != null
    ? { key: 'opponent', level: 'attention', label: 'Opponent reconnecting…' }
    : { key: 'opponent', level: 'bad', label: 'Opponent disconnected' }
}

export function songCheck(room: PublicRoom, song: SongState): Check {
  const need = room.config.song_id
  if (!song.analysisLoaded || !song.audioLoaded || song.loadedSongId !== need) {
    return { key: 'song', level: 'attention', label: 'Loading song audio and analysis…', detail: !song.analysisLoaded ? 'The song analysis is not loaded yet.' : !song.audioLoaded ? 'The song audio is not loaded yet.' : 'This device holds a different song.' }
  }
  return { key: 'song', level: 'good', label: 'Song audio and analysis loaded' }
}

/** This device's clock synchronization, judged by the real `syncVerdict`. `rtt` is the best recent round trip of the ONE existing ping loop. */
export function clockCheck(conn: Conn, clock: ClockView, limits: SyncLimits = SYNC_LIMITS): Check {
  if (conn !== 'online') return { key: 'clock', level: 'attention', label: 'Clock check paused', detail: 'Waiting for the server connection.' }
  const v = syncVerdict(clock, limits)
  const ping = clock.count > 0 ? `Ping: ${Math.round(clock.rttMs)} ms` : undefined
  if (v.ok) return { key: 'clock', level: 'good', label: 'Your clock synchronization ready', detail: ping }
  if (v.reason === 'insufficient') return { key: 'clock', level: 'attention', label: 'Collecting clock samples…', detail: `${clock.count} of ${limits.minSamples} replies${ping ? ` · ${ping}` : ''}` }
  if (v.reason === 'slow_link') return { key: 'clock', level: 'bad', label: 'Connection too slow', detail: `${ping} · limit ${limits.maxRttMs} ms` }
  return { key: 'clock', level: 'attention', label: 'Synchronization unstable', detail: `Clock readings vary by ${Math.round(clock.spreadMs)} ms · limit ${limits.maxSpreadMs} ms` }
}

export function readyCheck(room: PublicRoom): Check {
  const [h, g] = ['host', 'guest'].map(role => room.players.find(p => p.role === role))
  if (!h || !g) return { key: 'ready', level: 'attention', label: 'Waiting for both players', detail: h?.ready ? 'Host ready' : 'Host not ready' }
  const detail = `Host ${h.ready ? 'ready' : 'not ready'} · Guest ${g.ready ? 'ready' : 'not ready'}`
  return h.ready && g.ready ? { key: 'ready', level: 'good', label: 'Both players ready', detail } : { key: 'ready', level: 'attention', label: 'Waiting for both players to be ready', detail }
}

export type ConnectionReport = { checks: Check[]; overall: Overall; ping: number | null }

export function connectionReport(input: { conn: Conn; room: PublicRoom; me: string | null; clock: ClockView; song: SongState; limits?: SyncLimits }): ConnectionReport {
  const { conn, room, me, clock, song } = input
  const checks = [serverCheck(conn), opponentCheck(room, me, conn), songCheck(room, song), clockCheck(conn, clock, input.limits), readyCheck(room)]
  const level = checks.reduce<Level>((l, c) => worst(l, c.level), 'good')
  const overall: Overall = level === 'good' ? { level, label: 'READY TO BATTLE' } : level === 'bad' ? { level, label: 'NOT READY' } : { level, label: 'NEEDS ATTENTION' }
  return { checks, overall, ping: conn === 'online' && clock.count > 0 ? Math.round(clock.rttMs) : null }
}
