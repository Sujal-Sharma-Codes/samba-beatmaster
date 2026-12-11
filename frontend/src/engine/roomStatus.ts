/** The lobby's room status: the server computes `room.status` and both players read it; this fallback only covers an older server. Pure (no React). */
import type { PublicRoom, RoomStatus } from './battleNet'

export function statusOf(room: PublicRoom): RoomStatus {
  if (room.status) return room.status
  if (room.state === 'finished') return 'completed'
  if (room.state === 'playing') return 'in_progress'
  if (room.state !== 'lobby') return 'starting'
  if (room.players.length < 2) return 'waiting_opponent'
  if (room.players.some(p => !p.connected)) return 'player_disconnected'
  const n = room.players.filter(p => p.ready).length
  return n === 2 ? 'both_ready' : n === 0 ? 'both_connected' : 'one_not_ready'
}
