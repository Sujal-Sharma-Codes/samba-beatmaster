/**
 * Smart lobby instructions: what THIS player should do next, in a heading and one short sentence.
 *
 * It is a pure function of (a) the server's room (`room.status`, which the server computes and both players read, plus the
 * players' own `ready` / `connected` flags) and (b) which player the viewer is. It never keeps state of its own, so a message
 * can only be as old as the room it was computed from: when the room changes, the guidance changes with it.
 *
 * Connection problems and readiness are kept apart: a lost link on this device or on the opponent's is a warning about the
 * connection; it is never phrased as "waiting for ready".
 */
import type { Conn, PublicPlayer, PublicRoom, RoomStatus } from './battleNet'
import { statusOf } from './roomStatus'

export type GuideTone = 'info' | 'success' | 'waiting' | 'warning'
export type GuideIcon = 'room' | 'user-check' | 'hourglass' | 'check' | 'sync' | 'wifi-off' | 'user-x'
export type Guide = {
  /** stable id of the message: changes exactly when the message changes (used for the transition and for tests) */
  key: string
  tone: GuideTone
  icon: GuideIcon
  title: string
  body: string
}

const G = (key: string, tone: GuideTone, icon: GuideIcon, title: string, body: string): Guide => ({ key, tone, icon, title, body })

/** The guidance for the viewer `me` in `room`, given this browser's own connection state. null: the lobby has nothing to say (a match is running or over). */
export function lobbyGuide(room: PublicRoom, me: string | null, conn: Conn): Guide | null {
  const status: RoomStatus = statusOf(room)
  if (status === 'in_progress' || status === 'completed') return null
  const isHost = me != null && me === room.host_id
  const mine: PublicPlayer | undefined = room.players.find(p => p.id === me)
  const other: PublicPlayer | undefined = room.players.find(p => p.id !== me)
  const who = other?.name ?? (isHost ? 'Your opponent' : 'The host')

  // 1. This device's own link to the battle server comes first: nothing below can be trusted while it is down.
  if (conn !== 'online') {
    return conn === 'reconnecting'
      ? G('conn-reconnecting', 'warning', 'wifi-off', 'CONNECTION LOST', 'Reconnecting to the battle server. Your place in the room is kept for a short time.')
      : conn === 'connecting'
        ? G('conn-connecting', 'waiting', 'sync', 'CONNECTING', 'Connecting to the battle server…')
        : G('conn-offline', 'warning', 'wifi-off', 'SERVER OFFLINE', 'This device cannot reach the battle server. Check the Wi-Fi connection, then retry.')
  }

  // 2. A match is being set up.
  if (status === 'starting') return G('starting', 'info', 'sync', 'PREPARING BATTLE', 'Checking chart compatibility and synchronizing the start.')

  // 3. The other player's connection (a connection problem, not a readiness problem).
  if (status === 'player_disconnected') {
    if (mine && !mine.connected) return G('me-away', 'warning', 'wifi-off', 'RECONNECTING', 'The server lost this device for a moment. Reconnecting you to the room.')
    return G('opponent-away', 'warning', 'user-x', isHost ? 'OPPONENT DISCONNECTED' : 'HOST DISCONNECTED', `${who} lost their connection. Waiting for them to reconnect.`)
  }

  // 4. Lobby, by the server's status and by who is ready.
  if (status === 'waiting_opponent') {
    return isHost
      ? G('host-created', 'waiting', 'room', 'ROOM CREATED', 'Your room is ready. Share your room code and wait for your opponent.')
      : G('guest-alone', 'waiting', 'hourglass', 'WAITING FOR HOST', 'The host has not rejoined the room yet.')
  }
  if (status === 'both_connected') {
    return isHost
      ? G('host-joined', 'info', 'user-check', 'OPPONENT CONNECTED', "Your opponent has joined the room. Check the battle settings and press READY when you're prepared.")
      : G('guest-joined', 'info', 'user-check', 'YOU JOINED THE BATTLE', "You're connected with the host. Check the settings and press READY when you're prepared.")
  }
  if (status === 'one_not_ready') {
    if (mine?.ready) {
      return isHost
        ? G('host-ready-wait', 'waiting', 'hourglass', 'WAITING FOR OPPONENT', "You're ready. Waiting for the other player.")
        : G('guest-ready-wait', 'waiting', 'hourglass', 'WAITING FOR HOST', "You're ready. The host will start the battle.")
    }
    return G('other-ready', 'info', 'user-check', isHost ? 'OPPONENT IS READY' : 'HOST IS READY', `${who} is ready. Press READY when you're prepared.`)
  }
  // both_ready
  return isHost
    ? G('host-both-ready', 'success', 'check', 'BOTH PLAYERS READY', 'Everything is ready. You can start the battle.')
    : G('guest-both-ready', 'success', 'check', 'BOTH PLAYERS READY', 'The host can now start the battle.')
}
