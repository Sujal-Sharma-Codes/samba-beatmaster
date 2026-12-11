/**
 * Online Battle invitations: the text, the join link, and getting the text out of the page.
 * Pure of React; the browser APIs are injected so every path (clipboard works / is missing / is refused, share works / is
 * missing / is cancelled) can be tested in Node.
 *
 * Nothing here ever reports success it did not get: `copyText` returns ok only when the Clipboard API resolved or
 * `document.execCommand('copy')` returned true, and it hands back the errors it met instead of swallowing them.
 */

/** The query parameter an invitation link carries. Handled in App.tsx (after the identity screen). */
export const INVITE_PARAM = 'battleRoom'

// ---------------------------------------------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------------------------------------------

/** Hosts that only mean "this very computer": another phone cannot open a link that uses one. */
export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (h === '') return true
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  if (h === '::1' || h === '::' || h === '0:0:0:0:0:0:0:1') return true
  if (/^0\.0\.0\.0$/.test(h)) return true
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true
  return false
}

export type InviteLink = { ok: true; url: string } | { ok: false; reason: 'loopback' | 'unusable'; message: string }

/** Where the invitation link may point: the address this page was opened from, but only when another device on the network can use it. */
export function inviteLink(loc: { protocol: string; hostname: string; port: string }, code: string): InviteLink {
  if (!/^https?:$/.test(loc.protocol)) return { ok: false, reason: 'unusable', message: 'This page was not opened from a web address, so a join link cannot be made.' }
  if (isLoopbackHost(loc.hostname)) {
    return { ok: false, reason: 'loopback', message: 'This page was opened as localhost, which other devices cannot reach. To get a join link, open Samba Beatmaster with this computer’s Wi-Fi (LAN) address first, for example http://192.168.1.20:5173.' }
  }
  const host = loc.hostname.includes(':') && !loc.hostname.startsWith('[') ? `[${loc.hostname}]` : loc.hostname      // a bare IPv6 address needs brackets
  const u = new URL(`${loc.protocol}//${host}${loc.port ? `:${loc.port}` : ''}/`)
  u.searchParams.set(INVITE_PARAM, code)
  return { ok: true, url: u.toString() }
}

// ---------------------------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------------------------
export const GAME_TITLE = 'SAMBA BEATMASTER — ONLINE BATTLE'

/** The complete invitation. Includes the direct link only when a usable one exists. */
export function invitationText(code: string, url?: string): string {
  const lines = [
    GAME_TITLE,
    '',
    "You've been invited to a 1v1 rhythm battle!",
    '',
    `Room Code: ${code}`,
    '',
    'Join the same Wi-Fi network, open Samba Beatmaster and enter the room code.',
  ]
  if (url) lines.push('', `Or open this link to join directly: ${url}`)
  return lines.join('\n')
}

/** Room codes avoid 0, O, 1 and I; this spells a code out so the remaining look-alikes (5/S, 8/B, 2/Z, 6/G, U/V) can be read aloud. */
export const spellCode = (code: string) => code.split('').join(' ')

const WORDS: Record<string, string> = {
  A: 'Alpha', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel', I: 'India', J: 'Juliet', K: 'Kilo', L: 'Lima', M: 'Mike',
  N: 'November', O: 'Oscar', P: 'Papa', Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu',
  '0': 'Zero', '1': 'One', '2': 'Two', '3': 'Three', '4': 'Four', '5': 'Five', '6': 'Six', '7': 'Seven', '8': 'Eight', '9': 'Nine',
}
/** One word per character (Sierra, Five, ...), for reading a code aloud across a noisy room, and for screen readers. */
export const phonetic = (code: string): string[] => code.toUpperCase().split('').map(c => WORDS[c] ?? c)

// ---------------------------------------------------------------------------------------------------------------
// Copying
// ---------------------------------------------------------------------------------------------------------------
export type CopyDeps = {
  /** navigator.clipboard.writeText, or undefined where the browser does not offer it (plain http on a LAN address, old browsers) */
  clipboardWrite?: (text: string) => Promise<void>
  /** a text-selection copy (document.execCommand('copy')); must return true only if the browser said the copy happened */
  execCopy?: (text: string) => boolean
}
export type CopyResult =
  | { ok: true; method: 'clipboard' | 'selection' }
  | { ok: false; errors: string[] }             // why each attempt failed: shown to the player and logged, never swallowed

const describe = (e: unknown) => (e instanceof Error ? (e.name && e.name !== 'Error' ? `${e.name}: ${e.message}` : e.message) : String(e)) || 'unknown error'

export async function copyText(text: string, deps: CopyDeps): Promise<CopyResult> {
  const errors: string[] = []
  if (deps.clipboardWrite) {
    try { await deps.clipboardWrite(text); return { ok: true, method: 'clipboard' } } catch (e) { errors.push(`Clipboard API: ${describe(e)}`) }
  } else errors.push('Clipboard API: not available in this browser or on this (non-secure) address')
  if (deps.execCopy) {
    try { if (deps.execCopy(text)) return { ok: true, method: 'selection' }; errors.push('Selection copy: the browser refused') } catch (e) { errors.push(`Selection copy: ${describe(e)}`) }
  } else errors.push('Selection copy: not available')
  return { ok: false, errors }
}

/** The real browser's two ways to copy. Works with the Clipboard API where it exists, and falls back to a hidden-textarea selection copy. */
export function browserCopyDeps(): CopyDeps {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  const doc = typeof document !== 'undefined' ? document : undefined
  return {
    clipboardWrite: nav?.clipboard && typeof nav.clipboard.writeText === 'function' ? (t: string) => nav.clipboard.writeText(t) : undefined,
    execCopy: doc && typeof doc.execCommand === 'function' ? (t: string) => selectionCopy(doc, t) : undefined,
  }
}

function selectionCopy(doc: Document, text: string): boolean {
  const ta = doc.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.setAttribute('aria-hidden', 'true')
  ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none'
  const before = doc.activeElement as HTMLElement | null
  doc.body.appendChild(ta)
  try {
    ta.focus({ preventScroll: true })
    ta.select()
    ta.setSelectionRange(0, text.length)                  // iOS needs the explicit range
    return doc.execCommand('copy')
  } finally {
    doc.body.removeChild(ta)
    try { before?.focus({ preventScroll: true }) } catch { /* the previous element is gone */ }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Sharing
// ---------------------------------------------------------------------------------------------------------------
export type ShareDeps = { share?: (data: { title: string; text: string }) => Promise<void> }
export type ShareResult = 'shared' | 'cancelled' | 'unsupported' | 'failed'

export const canShareInvite = (deps: ShareDeps) => typeof deps.share === 'function'

/** Open the platform share sheet. Closing the sheet is not an error; a missing API leaves Copy Invitation as the way to invite. */
export async function shareInvite(text: string, deps: ShareDeps, title = 'Samba Beatmaster battle'): Promise<ShareResult> {
  if (typeof deps.share !== 'function') return 'unsupported'
  try { await deps.share({ title, text }); return 'shared' } catch (e) {
    const name = (e as { name?: string } | null)?.name
    return name === 'AbortError' ? 'cancelled' : 'failed'
  }
}

export function browserShareDeps(): ShareDeps {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  return { share: nav && typeof nav.share === 'function' ? (d: { title: string; text: string }) => nav.share(d) : undefined }
}
