/**
 * The local player profile: a display name and a random device-profile id, remembered by this browser.
 *
 * This is NOT an account. There is no password, e-mail or phone number, nothing leaves the device except the name and the random id
 * a player presents when joining a room, and the id is not a secret: anyone who can edit their own browser's storage can claim any
 * name or id. It exists so each device remembers who plays on it and so the server can tell two seats apart. It is for a LAN /
 * exhibition, not for public authentication. The id is never derived from an IP address.
 *
 * Pure functions over an injected storage pair, so they are tested without a browser (scripts/profile_check.ts).
 */
export const NAME_MAX = 16
export const PROFILE_KEY = 'sb.profile'
export const WELCOMED_KEY = 'sb.welcomed'          // sessionStorage: the "welcome back" screen is shown once per browser tab session

export type Profile = { id: string; name: string; created: number; remember: boolean }
export type KV = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export type Stores = { local: KV | null; session: KV | null }

/** The same rule the server applies (rooms.clean_name): printable characters only, no markup characters, at most 16. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f<>&"'`]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
}
export const validName = (raw: unknown) => cleanName(raw).length >= 1

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/
export const validId = (id: unknown): id is string => typeof id === 'string' && ID_RE.test(id)

/** A fresh random id (a UUID when the browser has one, otherwise 128 random bits as hex). */
export function newProfileId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (c?.randomUUID) return c.randomUUID()
  const b = new Uint8Array(16)
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256)
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
}

function read(kv: KV | null): Profile | null {
  if (!kv) return null
  try {
    const raw = kv.getItem(PROFILE_KEY)
    if (!raw) return null
    const p = JSON.parse(raw) as Partial<Profile>
    const name = cleanName(p.name)
    if (!validId(p.id) || !name) return null          // a damaged or hand-edited entry is treated as "no profile", never half-used
    return { id: p.id, name, created: typeof p.created === 'number' ? p.created : 0, remember: p.remember !== false }
  } catch { return null }
}

export function loadProfile(s: Stores): Profile | null { return read(s.local) ?? read(s.session) }

/** "Remember this device" ticked: kept in localStorage (survives closing the browser). Unticked: kept for this tab session only. */
export function saveProfile(s: Stores, p: Profile): void {
  const json = JSON.stringify(p)
  const keep = p.remember ? s.local : s.session
  const drop = p.remember ? s.session : s.local
  try { keep?.setItem(PROFILE_KEY, json) } catch { /* storage full or blocked: the profile then lives only in memory for this page */ }
  try { drop?.removeItem(PROFILE_KEY) } catch { /* ignore */ }
}

export function createProfile(s: Stores, name: string, remember: boolean, makeId: () => string = newProfileId, now: () => number = Date.now): Profile | null {
  const n = cleanName(name)
  if (!n) return null
  const p: Profile = { id: makeId(), name: n, created: now(), remember }
  saveProfile(s, p)
  return p
}

/** Change the display name; the device-profile id stays, so the device is still the same player. */
export function renameProfile(s: Stores, name: string): Profile | null {
  const cur = loadProfile(s)
  const n = cleanName(name)
  if (!cur || !n) return null
  const p = { ...cur, name: n }
  saveProfile(s, p)
  return p
}

/** Forget this device's profile completely (the next launch shows the first-time screen and makes a new id). */
export function resetProfile(s: Stores): void {
  for (const kv of [s.local, s.session]) { try { kv?.removeItem(PROFILE_KEY) } catch { /* ignore */ } }
  try { s.session?.removeItem(WELCOMED_KEY) } catch { /* ignore */ }
}

export const welcomedThisSession = (s: Stores) => { try { return s.session?.getItem(WELCOMED_KEY) === '1' } catch { return false } }
export const markWelcomed = (s: Stores) => { try { s.session?.setItem(WELCOMED_KEY, '1') } catch { /* ignore */ } }
