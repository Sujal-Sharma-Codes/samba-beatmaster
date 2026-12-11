/**
 * QR / link invitations: `/?battleRoom=XYURM`.
 *
 * The link only carries a room code. At start-up the code is moved out of the address bar into a one-shot "pending invitation"
 * (so refreshing the page can never repeat the join flow), and the Online Battle join screen prefills it AFTER the identity
 * screen. Nothing here joins a room: the guest always presses JOIN themselves.
 *
 * Pure of React and of the real browser objects (everything is injected), so it is tested in Node.
 */
import { INVITE_PARAM } from './invite'

/** Same alphabet and length the server generates and validates (backend/multiplayer/protocol.py): no 0, O, 1, I. */
export const ROOM_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/
export const normalizeRoomCode = (raw: string | null | undefined): string | null => {
  const c = (raw ?? '').trim().toUpperCase()
  return ROOM_CODE_RE.test(c) ? c : null
}

export type Invite = { code: string } | { invalid: true }
export type Slot = { get(): string | null; set(v: string): void; remove(): void }
export type InviteEnv = { search: string; hash: string; pathname: string; replaceUrl(url: string): void; slot: Slot }

/** Read the invitation parameter (if any), remove it from the address, and remember it once. Returns whether a parameter was present. */
export function captureInvite(env: InviteEnv): boolean {
  const params = new URLSearchParams(env.search)
  if (!params.has(INVITE_PARAM)) return false
  const raw = params.get(INVITE_PARAM)
  params.delete(INVITE_PARAM)
  const rest = params.toString()
  try { env.replaceUrl(`${env.pathname}${rest ? `?${rest}` : ''}${env.hash}`) } catch { /* a locked-down browser: the stored invitation is still used once */ }
  const code = normalizeRoomCode(raw)
  env.slot.set(JSON.stringify(code ? { code } : { invalid: true }))
  return true
}

export function peekInvite(slot: Slot): Invite | null {
  const raw = slot.get()
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Invite
    if ('code' in v && normalizeRoomCode(v.code)) return { code: v.code }
    if ('invalid' in v) return { invalid: true }
  } catch { /* corrupt: treated as none */ }
  slot.remove()
  return null
}
export const clearInvite = (slot: Slot) => slot.remove()

// ---- the real browser's slot: memory first, sessionStorage as a backup so a reload during the identity screen keeps it ----
const KEY = 'sb.pendingInvite'
let mem: string | null = null
export const browserSlot: Slot = {
  get() { if (mem !== null) return mem; try { return sessionStorage.getItem(KEY) } catch { return null } },
  set(v) { mem = v; try { sessionStorage.setItem(KEY, v) } catch { /* memory only */ } },
  remove() { mem = null; try { sessionStorage.removeItem(KEY) } catch { /* nothing stored */ } },
}

let captured = false
/** Called once when the app starts (and harmless if called again). */
export function captureInviteFromBrowser(): void {
  if (captured || typeof location === 'undefined') return
  captured = true
  captureInvite({ search: location.search, hash: location.hash, pathname: location.pathname, replaceUrl: u => history.replaceState(history.state, '', u), slot: browserSlot })
}
