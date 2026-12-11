/**
 * The V5.1 convenience pieces of the Online Battle screens. All the decisions live in pure modules under engine/ (lobbyGuide,
 * connectionCheck, invite, notices, takeaway); these components only draw what those return, so what is shown can be tested without a browser.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AlertTriangle, BarChart3, Check, ChevronDown, Copy, DoorOpen, Hourglass, Info, QrCode, RefreshCw, Share2, Target, Trophy, UserCheck, UserX, WifiOff, X } from 'lucide-react'
import type { BattleState, PublicRoom, RoomStatus } from '../engine/battleNet'
import { battle } from '../engine/battleNet'
import type { Guide, GuideIcon } from '../engine/lobbyGuide'
import { connectionReport } from '../engine/connectionCheck'
import type { Level, SongState } from '../engine/connectionCheck'
import { browserCopyDeps, browserShareDeps, canShareInvite, copyText, inviteLink, invitationText, phonetic, shareInvite } from '../engine/invite'
import type { Takeaway } from '../engine/takeaway'
import { OwnedTimer } from '../engine/ownedTimer'
import { encodeQr, qrSvgPath } from '../engine/qr'

// ------------------------------------------------------------------------------------------------ notifications
const NOTE_ICON = { info: Info, success: Check, warning: AlertTriangle, error: AlertTriangle } as const

/** The current notification (if any). Its lifecycle (timer, resolution, dismissal) is owned by the controller; this only draws it. */
export function NoticeBanner({ st }: { st: BattleState }) {
  const n = st.notice
  if (!n) return null
  const Icon = NOTE_ICON[n.kind]
  return (
    <div key={n.id} className={`nbanner ${n.kind}`} role={n.kind === 'error' || n.kind === 'warning' ? 'alert' : 'status'} data-testid="notice" data-code={n.code} data-kind={n.kind}>
      <Icon size={16} aria-hidden="true" /><span>{n.text}</span>
      <button onClick={() => battle.dismissNotice()} aria-label="Dismiss notification"><X size={15} /></button>
    </div>
  )
}

// ------------------------------------------------------------------------------------------------ smart lobby guide
const GUIDE_ICON: Record<GuideIcon, typeof Info> = { room: DoorOpen, 'user-check': UserCheck, hourglass: Hourglass, check: Check, sync: RefreshCw, 'wifi-off': WifiOff, 'user-x': UserX }

export function GuideCard({ guide }: { guide: Guide | null }) {
  if (!guide) return null
  const Icon = GUIDE_ICON[guide.icon]
  return (
    <section className={`guide-card tone-${guide.tone}`} role="status" data-testid="lobby-guide" data-guide={guide.key}>
      <span className="guide-icon" aria-hidden="true"><Icon size={20} /></span>
      {/* the key restarts the small enter transition each time the message changes */}
      <div className="guide-text" key={guide.key}><b data-testid="guide-title">{guide.title}</b><p data-testid="guide-body">{guide.body}</p></div>
    </section>
  )
}

// ------------------------------------------------------------------------------------------------ connection readiness
const LEVEL_WORD: Record<Level, string> = { good: 'Good', attention: 'Needs attention', bad: 'Not ready' }
const LEVEL_ICON = { good: Check, attention: AlertTriangle, bad: X } as const
const narrow = () => { try { return window.matchMedia('(max-width: 780px)').matches } catch { return false } }

export function ConnectionPanel({ st, room, song }: { st: BattleState; room: PublicRoom; song: SongState }) {
  const rep = connectionReport({ conn: st.conn, room, me: st.me, clock: st.clock, song })
  const [open, setOpen] = useState(() => !narrow())          // a phone starts with just the one-line summary
  return (
    <section className={`conn-panel lvl-${rep.overall.level}`} data-testid="conn-panel" data-overall={rep.overall.level}>
      <button className="conn-head" aria-expanded={open} aria-controls="conn-list" onClick={() => setOpen(o => !o)}>
        <span className="conn-title">CONNECTION CHECK</span>
        <span className={`conn-overall lvl-${rep.overall.level}`} data-testid="conn-overall">{rep.overall.label}</span>
        {rep.ping != null && <span className="conn-ping mono" data-testid="conn-ping">Ping: {rep.ping} ms</span>}
        <ChevronDown size={16} className="conn-chev" aria-hidden="true" />
      </button>
      {open && (
        <ul id="conn-list" className="conn-list">
          {rep.checks.map(c => {
            const Icon = LEVEL_ICON[c.level]
            return (
              <li key={c.key} className={`lvl-${c.level}`} data-testid={`check-${c.key}`} data-level={c.level}>
                <span className="conn-mark" aria-hidden="true"><Icon size={13} strokeWidth={3} /></span>
                <span className="conn-text"><span>{c.label}<span className="sr-only"> — {LEVEL_WORD[c.level]}</span></span>{c.detail && <small className="muted mono">{c.detail}</small>}</span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

// ------------------------------------------------------------------------------------------------ room code + invitation
const STATUS_LABEL: Record<RoomStatus, string> = {
  waiting_opponent: 'WAITING FOR OPPONENT', both_connected: 'BOTH PLAYERS CONNECTED', one_not_ready: 'WAITING FOR READY', both_ready: 'BOTH READY',
  starting: 'STARTING…', in_progress: 'BATTLE IN PROGRESS', completed: 'BATTLE COMPLETE', player_disconnected: 'PLAYER DISCONNECTED',
}

/** A QR code of the join link, drawn from the local encoder (nothing leaves the device). Only ever given a usable LAN link. */
function QrPanel({ url }: { url: string }) {
  const qr = useMemo(() => { try { return qrSvgPath(encodeQr(url)) } catch { return null } }, [url])
  if (!qr) return <p className="small warn" role="status">The join link is too long for a QR code. Use Copy invitation instead.</p>
  return (
    <div className="qr-panel" data-testid="qr-panel" data-url={url}>
      <div className="qr-box"><svg viewBox={`0 0 ${qr.view} ${qr.view}`} role="img" aria-label={`QR code that opens ${url}`} shapeRendering="crispEdges"><rect width={qr.view} height={qr.view} fill="#fff" /><path d={qr.d} fill="#000" /></svg></div>
      <p className="small muted">Scan with the phone camera. Samba Beatmaster opens with the room code filled in, and the guest presses Join. Both devices must be on the same Wi-Fi.</p>
    </div>
  )
}

type Manual = { text: string; what: string; why: string[] }

/** Room code, Copy code, COPY INVITATION, Share, the join link (or why there is none), and the manual-copy fallback. */
export function RoomCodeCard({ room, status }: { room: PublicRoom; status: RoomStatus }) {
  const [codeCopied, setCodeCopied] = useState(false)
  const [manual, setManual] = useState<Manual | null>(null)
  const [shareMsg, setShareMsg] = useState<string | null>(null)
  const [showQr, setShowQr] = useState(false)
  const [codeTimer] = useState(() => new OwnedTimer())          // each confirmation owns its own timer: repeating an action restarts only that one
  const [shareTimer] = useState(() => new OwnedTimer())
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => () => { codeTimer.cancel(); shareTimer.cancel() }, [codeTimer, shareTimer])        // no timer outlives the card

  const link = inviteLink(location, room.code)
  const text = invitationText(room.code, link.ok ? link.url : undefined)
  const shareDeps = browserShareDeps()
  const words = phonetic(room.code)

  useEffect(() => { if (manual) { area.current?.focus(); area.current?.select() } }, [manual])

  const attempt = async (what: string, payload: string): Promise<boolean> => {
    const res = await copyText(payload, browserCopyDeps())
    if (res.ok) { setManual(null); return true }
    console.warn(`[battle] could not copy the ${what} automatically:`, res.errors)       // never swallowed: logged here, shown below
    setManual({ text: payload, what, why: res.errors })
    return false
  }
  const copyInvitation = async () => { if (await attempt('invitation', text)) battle.notifyInvitationCopied() }
  const copyCode = async () => {
    if (await attempt('room code', room.code)) { setCodeCopied(true); codeTimer.start(() => setCodeCopied(false), 1500) }
    else { codeTimer.cancel(); setCodeCopied(false) }                  // a failed copy must not leave an older "Copied" on screen
  }
  const share = async () => {
    const r = await shareInvite(text, shareDeps)
    if (r === 'failed') { setShareMsg('Sharing did not work on this device. Use Copy invitation instead.'); shareTimer.start(() => setShareMsg(null), 4000) }
    else { shareTimer.cancel(); setShareMsg(null) }                      // shared or cancelled (cancelling is not an error): an older failure message goes away
  }

  return (
    <div className="room-code-card card" data-testid="room-code-card">
      <div className="rc-main">
        <div className="rc-top">
          <small className="muted">ROOM CODE</small>
          <div className={`room-status s-${status}`} data-testid="room-status" role="status">{STATUS_LABEL[status]}</div>
        </div>
        <div className="room-code" data-testid="room-code" aria-label={`Room code ${words.join(', ')}`}>
          {room.code.split('').map((ch, i) => <span key={i} className={/\d/.test(ch) ? 'rc-ch digit' : 'rc-ch'} aria-hidden="true">{ch}</span>)}
          <span className="sr-only">{room.code}</span>
        </div>
        <small className="rc-say muted" aria-hidden="true">{words.join(' · ')}</small>
      </div>
      <div className="code-actions">
        <button className="btn primary invite-btn" data-testid="copy-invite" onClick={() => void copyInvitation()}><Copy size={16} /> COPY INVITATION</button>
        <button className="btn ghost" data-testid="copy-code" onClick={() => void copyCode()}>{codeCopied ? <Check size={15} /> : <Copy size={15} />} {codeCopied ? 'Copied' : 'Copy code'}</button>
        {link.ok && <button className="btn ghost" data-testid="toggle-qr" aria-expanded={showQr} onClick={() => setShowQr(v => !v)}><QrCode size={15} /> {showQr ? 'Hide QR' : 'QR code'}</button>}
        {canShareInvite(shareDeps) && <button className="btn ghost" data-testid="share-invite" onClick={() => void share()}><Share2 size={15} /> Share</button>}
      </div>
      {link.ok
        ? <p className="invite-link small ok" data-testid="invite-link"><span className="muted">Join link </span><code>{link.url}</code></p>
        : (
          <details className="invite-link invite-warn small" data-testid="invite-link">
            <summary><AlertTriangle size={13} aria-hidden="true" /> {link.reason === 'loopback' ? 'No join link: opened as localhost' : 'No join link available'}<span className="muted"> · why?</span></summary>
            <p>{link.message}</p>
          </details>
        )}
      {link.ok && showQr && <QrPanel url={link.url} />}
      {shareMsg && <p className="small warn" role="status">{shareMsg}</p>}
      {manual && (
        <div className="manual-copy" data-testid="manual-copy" role="group" aria-label={`Copy the ${manual.what} manually`}>
          <p><b>Could not copy automatically.</b> Browsers often block copying on a plain http address. Tap the text below, choose Select all, then Copy, and paste it into your message.</p>
          <textarea ref={area} readOnly rows={manual.text.split('\n').length > 2 ? 8 : 2} value={manual.text} onFocus={e => e.currentTarget.select()} aria-label={`The ${manual.what}, ready to copy`} />
          <details className="small muted"><summary>What went wrong</summary><ul>{manual.why.map((w, i) => <li key={i}>{w}</li>)}</ul></details>
          <button className="btn ghost" onClick={() => setManual(null)}>Done</button>
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------------------------------------ results: personal takeaway
export function TakeawayCard({ t }: { t: Takeaway | null }): ReactNode {
  if (!t) return null
  const Icon = t.icon === 'trophy' ? Trophy : t.icon === 'target' ? Target : BarChart3
  return (
    <section className={`card takeaway tk-${t.kind}`} data-testid="takeaway" data-kind={t.kind} data-basis={t.basis} aria-labelledby="tk-h">
      <div className="tk-head"><span className="tk-icon" aria-hidden="true"><Icon size={16} /></span><h2 id="tk-h">YOUR MATCH TAKEAWAY</h2></div>
      <p className="tk-lead" data-testid="takeaway-lead">{t.lead}</p>
      {t.detail && <p className="tk-detail" data-testid="takeaway-detail">{t.detail}</p>}
      {t.focus && <p className="tk-focus" data-testid="takeaway-focus"><b>Suggested practice focus:</b> {t.focus}</p>}
    </section>
  )
}

