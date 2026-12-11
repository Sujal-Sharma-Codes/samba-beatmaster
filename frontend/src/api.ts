import type { Analysis, LibraryMeta, Track } from './types'
import { decodeToWavFile } from './engine/browserDecode'

// Opened from another device on the network (two-device battle), the servers are on that host, not on this device's 127.0.0.1.
const HOST = typeof location !== 'undefined' ? location.hostname : ''
const LOCAL = HOST === '' || HOST === 'localhost' || HOST === '127.0.0.1'
// Desktop app build (VITE_SAMBA_DESKTOP=1): the page, the API and the battle server are ONE server, so everything is on the page's own origin.
const DESKTOP = (import.meta.env.VITE_SAMBA_DESKTOP as string | undefined) === '1' && typeof location !== 'undefined'
// In LAN mode the launcher tells the page this computer's Wi-Fi address. Both devices then talk to the SAME servers (<ip>:8000/8001),
// even if this page itself was opened as localhost. (A stale server left on 127.0.0.1 can otherwise split the two devices into separate worlds.)
const LAN_IP = typeof __SAMBA_LAN_IP__ !== 'undefined' ? __SAMBA_LAN_IP__ : ''
const LAN_HOST = LOCAL && LAN_IP && !((import.meta.env.VITE_SAMBA_DESKTOP as string | undefined) === '1') ? LAN_IP : ''
export const API = (import.meta.env.VITE_API as string | undefined) ?? (DESKTOP ? location.origin : LAN_HOST ? `http://${LAN_HOST}:8000` : LOCAL ? 'http://127.0.0.1:8000' : `http://${HOST}:8000`)
/** The Online Battle server (Socket.IO). A separate process on port 8001 by default; see README. */
const MP_OVERRIDE = (() => { try { return localStorage.getItem('sb.mpUrl') || undefined } catch { return undefined } })()   // to point one browser at another server or a test proxy
export const MP_URL = MP_OVERRIDE ?? (import.meta.env.VITE_MP_URL as string | undefined) ?? (DESKTOP ? location.origin : LAN_HOST ? `http://${LAN_HOST}:8001` : LOCAL ? 'http://127.0.0.1:8001' : `http://${HOST}:8001`)

async function check(r: Response) {
  if (!r.ok) {
    let detail = `Request failed (${r.status})`
    try {
      const j = await r.json()
      if (j?.detail) detail = String(j.detail)
    } catch { /* not json */ }
    throw new Error(detail)
  }
  return r
}

export async function health(): Promise<boolean> {
  try {
    const r = await fetch(`${API}/health`)
    return r.ok
  } catch {
    return false
  }
}

export async function listLibrary(): Promise<{ items: LibraryMeta[]; size_bytes: number }> {
  return (await check(await fetch(`${API}/api/library`))).json()
}

export async function getTrack(id: string): Promise<Track> {
  return (await check(await fetch(`${API}/api/library/${id}`))).json()
}

export const audioUrl = (id: string) => `${API}/api/library/${id}/audio`

async function postUpload(file: File): Promise<Analysis> {
  const body = new FormData()
  body.append('file', file)
  return (await check(await fetch(`${API}/api/analyze/upload`, { method: 'POST', body }))).json()
}

/** Upload for analysis. If the server cannot read the file (damaged MP3, a blocked decoder program ...), decode it in the browser and send WAV instead. */
export async function uploadSong(file: File, onFallback?: () => void): Promise<Analysis> {
  try {
    return await postUpload(file)
  } catch (e) {
    const msg = (e as Error).message
    if (!/Could not analyze this file/i.test(msg)) throw e
    onFallback?.()
    let wav: File
    try { wav = await decodeToWavFile(file) } catch (e2) { throw new Error(`${msg} (${(e2 as Error).message})`) }
    return postUpload(wav)
  }
}

export async function saveScore(id: string, score: number, accuracy: number, grade: string): Promise<LibraryMeta> {
  const r = await fetch(`${API}/api/library/${id}/score`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ score, accuracy, grade }),
  })
  return (await check(r)).json()
}

export async function saveTap(id: string, tap_bpm: number | null): Promise<LibraryMeta> {
  const r = await fetch(`${API}/api/library/${id}/tap`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tap_bpm }),
  })
  return (await check(r)).json()
}

export async function deleteTrack(id: string) {
  await check(await fetch(`${API}/api/library/${id}`, { method: 'DELETE' }))
}

export async function clearLibrary() {
  await check(await fetch(`${API}/api/library`, { method: 'DELETE' }))
}

// ---- Global leaderboard (backend/leaderboard). Rankings live on the server's database, never in this browser. ----
export type LbEntry = { rank: number; name: string; score: number; accuracy: number; max_combo: number; song_name: string; difficulty: string; grade: string; rating: number | null; boards: number; is_me: boolean }
export type LbBoard = { scope: Record<string, string | null>; total_players: number; entries: LbEntry[]; me: LbEntry | null }
export type LbPersonalRecord = { song_id: string; song_name: string; difficulty: string; mode: string; section_type: string; section: string; pattern: string; chart_version: string; score: number; accuracy: number; max_combo: number; grade: string; rank: number; total: number }
export type LbPersonal = { records: LbPersonalRecord[]; best: LbPersonalRecord | null }
export type LbOption = { song_id: string; song_name: string; difficulty: string; mode: string; section_type: string; section: string; pattern: string; chart_version: string; players: number }

/** Scores are shared only between players who use the SAME server. On this computer's own server that is just this computer. */
export const LEADERBOARD_SHARED = !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(API) && !DESKTOP

export async function submitScore(body: import('./engine/leaderboard').Submission): Promise<import('./engine/leaderboard').SubmitResponse> {
  const r = await fetch(`${API}/api/leaderboard/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return (await check(r)).json()
}
export async function getBoard(q: Record<string, string | number | null | undefined>): Promise<LbBoard> {
  const u = new URLSearchParams(); Object.entries(q).forEach(([k, v]) => { if (v != null && v !== '') u.set(k, String(v)) })
  return (await check(await fetch(`${API}/api/leaderboard?${u}`))).json()
}
export async function getPersonal(playerId: string): Promise<LbPersonal> {
  return (await check(await fetch(`${API}/api/leaderboard/personal?player_id=${encodeURIComponent(playerId)}`))).json()
}
export async function getBoardOptions(): Promise<{ boards: LbOption[] }> {
  return (await check(await fetch(`${API}/api/leaderboard/options`))).json()
}
