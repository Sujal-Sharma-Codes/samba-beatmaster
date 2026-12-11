/**
 * The first-launch identity screen and the "welcome back" screen, and the Settings card to change the name or reset the profile.
 * No account: a display name plus a random id this browser keeps (see engine/profile.ts for exactly what is and is not claimed).
 */
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { AudioLines, UserRound } from 'lucide-react'
import { NAME_MAX, cleanName, validName } from '../engine/profile'
import { profileStore, useProfile } from '../engine/profileStore'

const lastBattleName = () => { try { return localStorage.getItem('sb.battleName') ?? '' } catch { return '' } }

function Stars() {
  // a few slow, dim points of light: decoration only (hidden from assistive tech, still under prefers-reduced-motion)
  return <div className="identity-stars" aria-hidden="true">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ left: `${(i * 37 + 11) % 100}%`, top: `${(i * 53 + 7) % 100}%`, animationDelay: `${(i % 7) * 0.9}s` }} />)}</div>
}

export function IdentityGate() {
  const { profile, welcomed } = useProfile()
  const [name, setName] = useState(lastBattleName)          // an older version kept the Online Battle name here: offer it as the first guess
  const [remember, setRemember] = useState(true)
  const input = useRef<HTMLInputElement>(null)
  const go = useRef<HTMLButtonElement>(null)
  const open = !profile || !welcomed
  useEffect(() => { if (!open) return; (profile ? go.current : input.current)?.focus() }, [open, profile])
  if (!open) return null

  if (!profile) {
    const submit = (e: FormEvent) => { e.preventDefault(); if (validName(name)) profileStore.create(name, remember) }
    return (
      <div className="identity-screen" role="dialog" aria-modal="true" aria-labelledby="idt">
        <Stars />
        <form className="identity-card" onSubmit={submit}>
          <div className="brand-mark big" aria-hidden="true"><AudioLines size={30} /></div>
          <small className="kicker">SAMBA BEATMASTER</small>
          <h1 id="idt">WELCOME TO <b>SAMBA BEATMASTER</b></h1>
          <label className="idt-field"><span>What should we call you?</span>
            <input ref={input} className="text-in big" value={name} maxLength={NAME_MAX} placeholder="Enter player name" autoComplete="off" spellCheck={false}
              onChange={e => setName(e.target.value)} aria-describedby="idt-help" />
          </label>
          <label className="check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember this device</label>
          <button className="btn primary big" type="submit" disabled={!validName(name)}>CONTINUE</button>
          <p id="idt-help" className="muted small">No account, e-mail or password. Your name is shown to your opponent in Online Battle. A random ID is kept on this device so it knows you next time; it is not a secure login.
            {!remember && ' This device will forget you when this browser tab session ends.'}</p>
        </form>
      </div>
    )
  }
  return (
    <div className="identity-screen" role="dialog" aria-modal="true" aria-labelledby="idt">
      <Stars />
      <div className="identity-card">
        <div className="brand-mark big" aria-hidden="true"><UserRound size={30} /></div>
        <small className="kicker">SAMBA BEATMASTER</small>
        <h1 id="idt">WELCOME BACK, <b>{profile.name.toUpperCase()}</b></h1>
        <p className="muted">Your player identity has been restored.</p>
        <button ref={go} className="btn primary big" onClick={() => profileStore.welcome()}>CONTINUE</button>
        <button className="linklike" onClick={() => profileStore.reset()}>Not {profile.name}? Use a different name</button>
      </div>
    </div>
  )
}

/** Settings card: see, change or reset this device's player profile. */
export function PlayerSettings() {
  const { profile } = useProfile()
  const [name, setName] = useState(profile?.name ?? '')
  const [saved, setSaved] = useState(false)
  useEffect(() => { setName(profile?.name ?? '') }, [profile?.name])
  if (!profile) return null
  const dirty = cleanName(name) !== profile.name
  return (
    <section className="card">
      <h2>Player</h2>
      <form className="row" onSubmit={e => { e.preventDefault(); if (validName(name) && profileStore.rename(name)) { setSaved(true); setTimeout(() => setSaved(false), 1500) } }}>
        <input className="text-in" value={name} maxLength={NAME_MAX} onChange={e => setName(e.target.value)} aria-label="Display name" autoComplete="off" />
        <button className="btn" type="submit" disabled={!dirty || !validName(name)}>{saved ? 'Saved' : 'Change name'}</button>
      </form>
      <p className="muted small">This device is remembered as <b>{profile.name}</b>{profile.remember ? '' : ' for this tab session only'}. Profile ID <code>{profile.id.slice(0, 8)}…</code> (random, made on this device).
        It is a label for a LAN / exhibition, not a secure login: it does not stop anyone from choosing a name or ID on purpose.</p>
      <button className="btn danger" onClick={() => { if (confirm('Forget this player on this device? You will be asked for a name again and get a new ID.')) profileStore.reset() }}>Reset player profile</button>
    </section>
  )
}
