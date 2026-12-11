/**
 * Online Battle: menu (create / join), lobby, and the match and results screens around the normal game page.
 * Loaded on demand (React.lazy in App.tsx), so single-player never loads this file, the Socket.IO client or the connection code.
 *
 * Everything on the lobby and results screens is drawn from the server's room state / result, so both players read the same thing:
 * the host card is always on the left and the guest card on the right on BOTH devices (the slots follow the room roles, not the viewer).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Award, Check, Crown, LogOut, Music, Pencil, Radio, RotateCcw, Swords, Trophy, Wifi, WifiOff, Home } from 'lucide-react'
import { useStore } from '../store'
import { PlayPage } from './Play'
import { battle } from '../engine/battleNet'
import type { BattleState, PublicPlayer, PublicRoom, ResultRow } from '../engine/battleNet'
import type { BattleBridge } from '../engine/battle'
import { engine } from '../engine/audio'
import * as api from '../api'
import type { ChartMode, Difficulty, LibraryMeta, Track } from '../types'
import { GRADE_COLOR } from '../engine/game'
import { fmtTime } from '../engine/analysis'
import { MP_URL } from '../api'
import { ui } from '../engine/uiAudio'
import { sceneForBattle } from '../engine/audioScenes'
import { NAME_MAX, validName } from '../engine/profile'
import { profileStore, useProfile } from '../engine/profileStore'
import { TIERS, TIER_LABEL, explainResult, outcomeFor } from '../engine/battleResults'
import { DuelBars, JudgmentBars, ScoreLine, SIDE_COLOR } from '../components/BattleCharts'
import { ConnectionPanel, GuideCard, NoticeBanner, RoomCodeCard, TakeawayCard } from '../components/LobbyPanels'
import { lobbyGuide } from '../engine/lobbyGuide'
import { statusOf } from '../engine/roomStatus'
import { browserSlot, clearInvite, peekInvite } from '../engine/pendingInvite'
import { matchTakeaway } from '../engine/takeaway'
import type { SongState } from '../engine/connectionCheck'
import { currentComboTier } from '../engine/comboEffects'
import { progressionStore, useProgress } from '../engine/progressionStore'
import { BATTLE_REACTIONS, describeSongVibe } from '../engine/vibe'

const useBattle = () => useSyncExternalStore(battle.subscribe, battle.getSnapshot)
const n0 = (x: number) => x.toLocaleString('en-US')
const reducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }

const MODE_LABEL: Record<ChartMode, string> = { half: '0.5× half time', normal: '1.0× as detected', double: '2.0× double time' }

function ConnChip({ st }: { st: BattleState }) {
  const rtt = st.clock.count >= 1 ? Math.round(st.clock.rttMs) : null            // the lobby-published copy of the one ClockSync (re-renders when it changes)
  const text = st.conn === 'online' ? `Server online${rtt != null ? ` · ${rtt} ms` : ''}` : st.conn === 'connecting' ? 'Connecting…' : st.conn === 'reconnecting' ? 'Reconnecting…' : 'Server offline'
  return <span className={`conn-chip ${st.conn}`} role="status">{st.conn === 'online' ? <Wifi size={14} /> : <WifiOff size={14} />}{text}</span>
}

function Notice({ st }: { st: BattleState }) { return <NoticeBanner st={st} /> }

const initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase()

function ReactionBar({ st }: { st: BattleState }) {
  const r = st.lastReaction
  const meta = r ? BATTLE_REACTIONS.find(x => x.id === r.reaction) : null
  return (
    <div className="reaction-bar" aria-label="Send a vibe">
      <div className="reaction-row">
        <span className="muted small">Room vibe:</span>
        <div className="reaction-btns">
          {BATTLE_REACTIONS.map(x => (
            <button key={x.id} type="button" className="btn ghost reaction-btn" title={x.phrase} onClick={() => void battle.sendReaction(x.id)}>
              <span aria-hidden="true">{x.emoji}</span><span>{x.label}</span>
            </button>
          ))}
        </div>
      </div>
      {r && meta && (
        <div key={r.seq} className="reaction-pill" role="status">
          <span aria-hidden="true">{meta.emoji}</span>
          <b>{r.player_id === st.me ? 'You' : r.name}</b>
          <span className="muted">· {meta.phrase}</span>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- menu
function Menu({ st, library, hostSongId, onSelectSong, loadingSongId }: {
  st: BattleState
  library: LibraryMeta[]
  hostSongId: string
  onSelectSong: (id: string) => void
  loadingSongId: string | null
}) {
  const { profile } = useProfile()
  // an invitation (QR / link) prefills the code once; it never joins by itself
  const [invite, setInvite] = useState(() => peekInvite(browserSlot))
  const [code, setCode] = useState(() => { const i = peekInvite(browserSlot); return i && 'code' in i ? i.code : '' })
  useEffect(() => { clearInvite(browserSlot) }, [])               // consumed: a refresh or a later visit starts clean
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const name = profile?.name ?? ''
  const disabled = st.busy || !profile
  const commit = () => { if (validName(draft) && profileStore.rename(draft)) setEditing(false) }
  return (
    <div className="battle-menu">
      <div className="page-head">
        <div><h1><Swords size={20} /> Online Battle</h1><p className="muted">Two players, one song, identical charts, live scores. Only the host picks the song; the guest plays it automatically.</p></div>
        <ConnChip st={st} />
      </div>
      <Notice st={st} />
      {invite && (
        <div className={`nbanner ${'code' in invite ? 'info' : 'warning'}`} role="status" data-testid="invite-banner">
          <span>{'code' in invite ? <>You were invited to room <b className="mono">{invite.code}</b>. Check the code below, then press <b>Join</b>.</> : 'That invitation link did not contain a valid room code. Please enter the code by hand.'}</span>
          <button onClick={() => setInvite(null)} aria-label="Dismiss invitation message">×</button>
        </div>
      )}
      <section className="card me-card">
        <div className="avatar" aria-hidden="true">{initial(name)}</div>
        <div className="me-main">
          <small className="muted">PLAYING AS</small>
          {editing
            ? <form className="row" onSubmit={e => { e.preventDefault(); commit() }}>
                <input className="text-in" autoFocus value={draft} maxLength={NAME_MAX} onChange={e => setDraft(e.target.value)} aria-label="Player name" />
                <button className="btn primary" type="submit" disabled={!validName(draft)}>Save</button>
                <button className="btn ghost" type="button" onClick={() => setEditing(false)}>Cancel</button>
              </form>
            : <div className="me-name"><b>{name || 'Player'}</b><button className="btn ghost" onClick={() => { setDraft(name); setEditing(true) }} aria-label="Change player name"><Pencil size={14} /> Change name</button></div>}
        </div>
        <p className="muted small me-note">Only this name and a random device ID are sent to the battle server. It is a label for this device, not a secure login.</p>
      </section>
      <div className="battle-grid two">
        <section className="card">
          <h2>Create a room</h2>
          <p className="muted small">You become the host and choose the battle song, difficulty, and chart mode. Share the 5-character code.</p>
          <label className="field-lbl" htmlFor="battle-host-song">Host battle song</label>
          <select id="battle-host-song" className="text-in song-select" value={hostSongId} onChange={e => onSelectSong(e.target.value)} disabled={st.busy}>
            {library.map(m => (
              <option key={m.id} value={m.id}>
                {m.name}{m.builtin ? ' (Demo)' : ''} · {fmtTime(m.duration)}{m.bpm != null ? ` · ${Math.round(m.bpm)} BPM` : ''}
              </option>
            ))}
            {library.length === 0 && <option value={hostSongId}>Loading library…</option>}
          </select>
          <button className="btn primary big" disabled={disabled || loadingSongId === hostSongId} onClick={() => void battle.createRoom(name, undefined, hostSongId)}>
            <Radio size={18} /> {loadingSongId === hostSongId ? 'Loading song…' : 'Create Room'}
          </button>
        </section>
        <section className={`card ${invite && 'code' in invite ? 'invited' : ''}`}>
          <h2>Join a room</h2>
          <form className="row" onSubmit={e => { e.preventDefault(); void battle.joinRoom(code, name) }}>
            <input className="text-in code-in" value={code} maxLength={9} placeholder="ABCDE" autoCapitalize="characters" spellCheck={false}
              onChange={e => setCode(e.target.value.toUpperCase())} aria-label="Room code" />
            <button className="btn primary" type="submit" disabled={disabled || code.trim().length < 5}>Join</button>
          </form>
          <p className="muted small">Codes use letters and digits, without 0, O, 1 or I. You automatically sync and play whatever song the host picks.</p>
        </section>
      </div>
      {st.conn === 'offline' && <button className="btn" onClick={() => void battle.connect()}>Retry connection to {MP_URL}</button>}
    </div>
  )
}

// ---------------------------------------------------------------- lobby
const dot = (on: boolean) => <i className={`dot ${on ? 'on' : ''}`} />

function useTick(ms = 500) { const [, t] = useState(0); useEffect(() => { const id = window.setInterval(() => t(n => n + 1), ms); return () => clearInterval(id) }, [ms]) }

function PlayerCard({ p, me, role, shownAs }: { p: PublicPlayer | undefined; me: string | null; role: 'host' | 'guest'; shownAs?: string }) {
  useTick()
  const title = role === 'host' ? 'PLAYER 1 · HOST' : 'PLAYER 2 · GUEST'
  if (!p) return (
    <div className={`pcard slot-${role} empty-slot`} data-role={role} data-testid={`slot-${role}`}>
      <small className="role-tag">{title}</small>
      <div className="avatar ghost" aria-hidden="true">?</div>
      <b>Waiting for opponent…</b><small className="muted">Share the room code</small>
    </div>
  )
  const left = p.reconnect_deadline_ms ? Math.max(0, Math.ceil((p.reconnect_deadline_ms - battle.clock.serverNow(performance.now())) / 1000)) : null
  return (
    <div className={`pcard slot-${role} ${p.ready ? 'is-ready' : ''} ${p.connected ? '' : 'is-away'}`} data-role={role} data-testid={`slot-${role}`}>
      <small className="role-tag">{role === 'host' && <Crown size={12} />}{title}</small>
      <div className="avatar" aria-hidden="true">{initial(p.name)}</div>
      <div className="pname"><b data-testid="pname">{p.name}</b>{p.id === me && <small className="you-tag">YOU</small>}</div>
      <div className="pstatus">
        <span className={`badge ${p.connected ? 'ok' : 'warn'}`} data-testid="conn">{dot(p.connected)}{p.connected ? 'Connected' : `Disconnected${left != null ? ` · ${left}s` : ''}`}</span>
        <span className={`badge ${p.ready ? 'ok' : 'idle'}`} data-testid="ready">{p.ready ? <><Check size={12} /> READY</> : 'NOT READY'}</span>
      </div>
      {shownAs && <small className="muted">Name shown as “{p.name}” because another player in this room already uses “{shownAs}”.</small>}
    </div>
  )
}

export function Lobby({ st, song, library, songTrack, songErr }: {
  st: BattleState
  song: SongState
  library?: LibraryMeta[]
  songTrack?: Track | null
  songErr?: string | null
}) {
  const { profile } = useProfile()
  const room = st.room!
  const host = room.players.find(p => p.role === 'host')
  const guest = room.players.find(p => p.role === 'guest')
  const me = room.players.find(p => p.id === st.me)
  const isHost = st.me === room.host_id
  const status = statusOf(room)
  const lobbyOpen = room.state === 'lobby'
  const bothHere = room.players.length === 2 && room.players.every(p => p.connected)
  const cfg = room.config
  const songReady = song.analysisLoaded && song.audioLoaded && song.loadedSongId === cfg.song_id
  const canStart = isHost && lobbyOpen && bothHere && room.players.every(p => p.ready) && songReady       // a convenience for the button: the SERVER still checks everything at Start
  const hostName = host?.name ?? 'the host'
  const whyNot = !isHost ? '' : !lobbyOpen ? '' : !songReady ? 'Waiting for the shared song to finish loading.' : room.players.length < 2 ? 'Waiting for an opponent to join.' : !bothHere ? 'A player is disconnected.' : !room.players.every(p => p.ready) ? 'Both players must press Ready.' : ''
  const guide = lobbyGuide(room, st.me, st.conn)              // what THIS player should do next, from the server's room state and their own role
  const shownAs = (p?: PublicPlayer) => (p && p.id === st.me && profile && p.name !== profile.name ? profile.name : undefined)
  const vibe = songTrack && songTrack.meta.id === cfg.song_id ? describeSongVibe(songTrack.analysis) : null
  return (
    <div className="battle-lobby cosmic-lobby">
      <div className="lobby-stars" aria-hidden="true">{Array.from({ length: 16 }, (_, i) => <i key={i} style={{ left: `${(i * 41 + 9) % 100}%`, top: `${(i * 29 + 13) % 100}%`, animationDelay: `${(i % 8) * 0.8}s` }} />)}</div>
      <div className="page-head">
        <div><h1><Swords size={20} /> Battle lobby</h1><p className="muted">Host selects the track; both players share the same chart and music.</p></div>
        <ConnChip st={st} />
      </div>
      <Notice st={st} />
      <RoomCodeCard room={room} status={status} />
      <GuideCard guide={guide} />
      <div className="duel">
        <PlayerCard p={host} me={st.me} role="host" shownAs={shownAs(host)} />
        <div className="vs" aria-hidden="true">VS</div>
        <PlayerCard p={guest} me={st.me} role="guest" shownAs={shownAs(guest)} />
      </div>
      <ReactionBar st={st} />
      <div className="row battle-actions">
        <button className={`btn ${me?.ready ? '' : 'primary'} big`} data-testid="ready-btn" disabled={!lobbyOpen || (!me?.ready && !songReady)} aria-pressed={!!me?.ready} onClick={() => void battle.setReady(!me?.ready)}>
          {!me?.ready && !songReady ? 'Loading song…' : me?.ready ? 'Not ready' : 'Ready'}
        </button>
        {isHost
          ? <button className="btn start-battle big" data-testid="start-btn" disabled={!canStart} onClick={() => void battle.startBattle()} title={canStart ? '' : whyNot}><Swords size={18} /> START BATTLE</button>
          : <span className="muted small wait-host" data-testid="wait-host">{lobbyOpen ? `Only the host can start. Waiting for ${hostName}…` : ''}</span>}
        <button className="btn danger" onClick={() => void battle.leave()}><LogOut size={16} /> Leave room</button>
      </div>
      <ConnectionPanel st={st} room={room} song={song} />
      <section className="card battle-config">
        <h2>Battle settings</h2>
        <div className="cfg-row"><span className="muted">Song</span>
          {isHost && library && library.length > 0 ? (
            <div className="host-song-pick">
              <select className="text-in song-select" aria-label="Host battle song" disabled={!lobbyOpen}
                value={library.some(m => m.id === cfg.song_id) ? cfg.song_id : ''}
                onChange={e => { if (e.target.value) void battle.setConfig({ song_id: e.target.value }) }}>
                {!library.some(m => m.id === cfg.song_id) && <option value={cfg.song_id}>{cfg.song_name}</option>}
                {library.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.name}{m.builtin ? ' (Demo)' : ''} · {fmtTime(m.duration)}{m.bpm != null ? ` · ${Math.round(m.bpm)} BPM` : ''}
                  </option>
                ))}
              </select>
              <span className="badge ok">Host picks</span>
            </div>
          ) : (
            <div className="guest-song-readout">
              <b>{cfg.song_name}</b>
              <span className="muted mono">{cfg.clip_start != null ? `${fmtTime(CLIP_LEN)} part` : fmtTime(cfg.duration)} · chosen by {hostName} · {songReady ? 'synced & ready' : 'syncing audio…'}</span>
            </div>
          )}
        </div>
        {vibe && songTrack && (
          <div className="cfg-vibe-hint">
            <Music size={14} /> <span>{vibe.headline}</span>
            <span className="muted small">· {vibe.tags.join(' · ')}</span>
          </div>
        )}
        {songErr && <p className="warn small" role="alert">Could not load song audio/analysis: {songErr}</p>}
        <ClipPicker cfg={cfg} isHost={isHost} lobbyOpen={lobbyOpen} songReady={songReady} energy={songTrack && songTrack.meta.id === cfg.song_id ? songTrack.analysis.timeline : null} />
        <div className="cfg-row"><span className="muted">Difficulty</span>
          <div className="seg" role="group" aria-label="Difficulty">
            {(['easy', 'normal', 'hard'] as Difficulty[]).map(d => <button key={d} className={cfg.difficulty === d ? 'on' : ''} disabled={!isHost || !lobbyOpen} onClick={() => void battle.setConfig({ difficulty: d })}>{d}</button>)}
          </div></div>
        <div className="cfg-row"><span className="muted">Chart mode</span>
          <div className="chips" role="group" aria-label="Chart tempo mode">
            {(['half', 'normal', 'double'] as ChartMode[]).map(m => <button key={m} className={cfg.mode === m ? 'on' : ''} disabled={!isHost || !lobbyOpen} onClick={() => void battle.setConfig({ mode: m })} title={MODE_LABEL[m]}>{m === 'half' ? '0.5×' : m === 'normal' ? '1.0×' : '2.0×'}</button>)}
          </div></div>
        <p className="muted small">{isHost ? 'Changing a setting or song asks both players to confirm Ready again.' : 'Only the host can change the song, difficulty, or mode. The guest automatically plays the host’s selected track.'}</p>
      </section>
      <p className="muted small">Leaving this page also leaves the room.</p>
    </div>
  )
}

// ---------------------------------------------------------------- custom part of the song
const CLIP_LEN = 90   // seconds; must equal CLIP_LEN in backend/multiplayer/protocol.py
type EnergyRow = { timestamp: number; energy: number }
/** Host: play the whole song, or ANY 90 s part of it. Click or drag on the song map (or use the slider / nudge buttons) to place the window,
 *  preview it, then press "Use this part" to lock it in for both players. Guest: sees the locked-in part. */
function ClipPicker({ cfg, isHost, lobbyOpen, songReady, energy }: { cfg: PublicRoom['config']; isHost: boolean; lobbyOpen: boolean; songReady: boolean; energy: EnergyRow[] | null }) {
  const D = cfg.duration
  const maxStart = Math.floor(D) - CLIP_LEN - 1
  const applied = cfg.clip_start ?? null
  // per-second loudness: used for the map and to suggest the loudest 90 s as the starting choice (not just 0:00)
  const { bars, loudest } = useMemo(() => {
    const secs = Math.max(1, Math.ceil(D)), per = new Array(secs).fill(0)
    for (const r of energy ?? []) { const k = Math.min(secs - 1, Math.max(0, Math.floor(r.timestamp))); per[k] = Math.max(per[k], r.energy) }
    const nb = 120, bars = new Array(nb).fill(0)
    per.forEach((v, i) => { const k = Math.min(nb - 1, Math.floor((i / secs) * nb)); bars[k] = Math.max(bars[k], v) })
    let best = 0, bestSum = -1, sum = 0
    for (let i = 0; i < secs; i++) { sum += per[i]; if (i >= CLIP_LEN) sum -= per[i - CLIP_LEN]; if (i >= CLIP_LEN - 1) { const st = i - CLIP_LEN + 1; if (sum > bestSum && st <= maxStart) { bestSum = sum; best = st } } }
    return { bars, loudest: Math.max(0, Math.min(best, maxStart)) }
  }, [energy, D, maxStart])
  const [picking, setPicking] = useState(applied != null)
  const [val, setVal] = useState(applied ?? loudest)
  const [previewing, setPreviewing] = useState(false)
  const previewRef = useRef(false)
  const timerRef = useRef(0)
  const dragRef = useRef(false)
  useEffect(() => { if (applied != null) { setVal(applied); setPicking(true) } }, [applied])
  useEffect(() => { if (applied == null && !picking) setVal(loudest) }, [loudest, applied, picking])
  const stopPreview = useCallback(() => {
    window.clearTimeout(timerRef.current)
    if (previewRef.current) { previewRef.current = false; engine.stop() }
    setPreviewing(false)
  }, [])
  useEffect(() => () => { window.clearTimeout(timerRef.current); if (previewRef.current) { previewRef.current = false; engine.stop() } }, [])
  useEffect(() => { if (!lobbyOpen) stopPreview() }, [lobbyOpen, stopPreview])
  const v = Math.max(0, Math.min(val, maxStart))
  const preview = () => {
    if (previewRef.current) { stopPreview(); return }
    engine.ensure(); engine.play(v)
    previewRef.current = true; setPreviewing(true)
    timerRef.current = window.setTimeout(stopPreview, 10000)
  }
  if (!isHost) {
    return applied != null ? (
      <div className="cfg-row" data-testid="clip-readout"><span className="muted">Part</span>
        <span className="mono"><b>{fmtTime(applied)}–{fmtTime(cfg.clip_end ?? applied + CLIP_LEN)}</b> <span className="muted">· chosen by the host ({CLIP_LEN} s)</span></span>
      </div>
    ) : null
  }
  if (maxStart < 0) return <div className="cfg-row"><span className="muted">Part</span><span className="muted small">This song is too short for a custom {CLIP_LEN} s part: the full song is played.</span></div>
  const place = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect()
    const frac = Math.min(1, Math.max(0, (clientX - r.left) / Math.max(1, r.width)))
    setVal(Math.min(maxStart, Math.max(0, Math.round(frac * D - CLIP_LEN / 2))))     // the window is centred on the pointer
  }
  const dirty = applied == null || applied !== v
  const mx = Math.max(1e-9, ...bars)
  return (
    <div className="cfg-row clip-picker" data-testid="clip-picker"><span className="muted">Part</span>
      <div className="clip-ctl">
        <div className="seg" role="group" aria-label="Which part of the song to play">
          <button className={applied == null && !picking ? 'on' : ''} disabled={!lobbyOpen} onClick={() => { stopPreview(); setPicking(false); if (applied != null) void battle.setConfig({ clip_full: true }) }}>Full song</button>
          <button className={picking ? 'on' : ''} disabled={!lobbyOpen} data-testid="clip-on" onClick={() => { setPicking(true); if (applied == null) setVal(loudest) }}>Pick a {CLIP_LEN} s part</button>
        </div>
        {picking && (
          <>
            <svg className="clip-map" viewBox="0 0 240 36" preserveAspectRatio="none" role="img" aria-label="Song map: click or drag to place the 90 second part" data-testid="clip-map"
              onPointerDown={e => { if (!lobbyOpen) return; dragRef.current = true; (e.currentTarget as Element).setPointerCapture?.(e.pointerId); place(e.clientX, e.currentTarget) }}
              onPointerMove={e => { if (dragRef.current) place(e.clientX, e.currentTarget) }}
              onPointerUp={() => { dragRef.current = false }} onPointerCancel={() => { dragRef.current = false }}>
              {bars.map((b, i) => <rect key={i} x={i * 2} width="1.6" y={34 - (b / mx) * 32} height={(b / mx) * 32 + 0.5} className="cr-bar" />)}
              {applied != null && <rect x={(applied / D) * 240} width={(CLIP_LEN / D) * 240} y="0" height="36" className="cr-applied" />}
              <rect x={(v / D) * 240} width={(CLIP_LEN / D) * 240} y="0" height="36" className="cr-win" />
            </svg>
            <div className="clip-slider">
              <button className="btn ghost" disabled={!lobbyOpen || v <= 0} onClick={() => setVal(Math.max(0, v - 5))} aria-label="Move the part 5 seconds earlier">−5 s</button>
              <input type="range" min={0} max={maxStart} step={1} value={v} disabled={!lobbyOpen} aria-label="Where the part starts" data-testid="clip-range" onChange={e => setVal(Number(e.target.value))} />
              <button className="btn ghost" disabled={!lobbyOpen || v >= maxStart} onClick={() => setVal(Math.min(maxStart, v + 5))} aria-label="Move the part 5 seconds later">+5 s</button>
            </div>
            <div className="clip-slider">
              <span className="mono"><b>{fmtTime(v)}–{fmtTime(v + CLIP_LEN)}</b> <span className="muted">of {fmtTime(D)}</span></span>
              <button className="btn ghost" disabled={!lobbyOpen || !songReady} onClick={preview}>{previewing ? 'Stop preview' : '▶ Preview 10 s'}</button>
              <button className="btn primary" data-testid="clip-apply" disabled={!lobbyOpen || !dirty} onClick={() => { stopPreview(); void battle.setConfig({ clip_start: v }) }}>{dirty ? `Use ${fmtTime(v)}–${fmtTime(v + CLIP_LEN)}` : '✓ In use'}</button>
            </div>
            <small className="muted">{applied == null ? 'Not locked in yet: press the button to use this part (otherwise the full song is played).' : dirty ? `Both players currently play ${fmtTime(applied)}–${fmtTime(applied + CLIP_LEN)}. Press the button to switch to the new part.` : `Locked in for both players: ${fmtTime(applied)}–${fmtTime(applied + CLIP_LEN)}.`}</small>
          </>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- in-match HUD pieces
function OpponentPanel() {
  const st = useBattle()
  const [, tick] = useState(0)
  useEffect(() => { const id = window.setInterval(() => tick(n => n + 1), 500); return () => clearInterval(id) }, [])
  const opp = st.room?.players.find(p => p.id !== st.me)
  const b = opp ? st.boards[opp.id] : undefined
  const prevComboRef = useRef(0)
  const [oppMilestone, setOppMilestone] = useState<{ combo: number; title: string; color: string } | null>(null)
  useEffect(() => {
    const combo = b?.combo ?? 0
    const prevTier = currentComboTier(prevComboRef.current)
    const curTier = currentComboTier(combo)
    prevComboRef.current = combo
    if (curTier && (!prevTier || curTier.combo > prevTier.combo)) {
      setOppMilestone({ combo: curTier.combo, title: curTier.title, color: curTier.color })
      const t = window.setTimeout(() => setOppMilestone(cur => (cur?.combo === curTier.combo ? null : cur)), 2400)
      return () => clearTimeout(t)
    }
  }, [b?.combo])
  const left = opp?.reconnect_deadline_ms ? Math.max(0, Math.ceil((opp.reconnect_deadline_ms - battle.clock.serverNow(performance.now())) / 1000)) : null
  const pct = b && b.total ? Math.round((100 * b.judged) / b.total) : 0
  return (
    <div className="opp-panel" aria-label="Opponent">
      <div className="opp-head"><b>{opp?.name ?? 'Opponent'}</b>
        <span className={`badge ${opp?.connected ? 'ok' : 'warn'}`}>{dot(!!opp?.connected)}{opp?.connected ? 'Connected' : `Away${left != null ? ` · ${left}s` : ''}`}</span></div>
      <div className="opp-score"><small>SCORE</small><b>{(b?.score ?? 0).toLocaleString()}</b></div>
      <dl className="opp-stats">
        <div><dt>ACCURACY</dt><dd>{(b?.accuracy ?? 0).toFixed(1)}%</dd></div>
        <div><dt>COMBO</dt><dd>{b?.combo ?? 0}</dd></div>
      </dl>
      {oppMilestone && <div className="opp-milestone" style={{ ['--mc' as string]: oppMilestone.color }}>{oppMilestone.title}</div>}
      <div className="opp-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
      <small className="muted">{b?.finished ? 'Finished' : `${pct}% through the chart`}</small>
    </div>
  )
}

function MatchOverlay() {
  const st = useBattle()
  const opp = st.room?.players.find(p => p.id !== st.me)
  const b = opp ? st.boards[opp.id] : undefined
  const pct = b && b.total ? Math.round((100 * b.judged) / b.total) : 0
  return (
    <>
      {st.conn !== 'online' && <div className="stage-banner warn" role="alert">Connection lost. Reconnecting… your play is kept and will be sent when you are back.</div>}
      {st.conn === 'online' && opp && !opp.connected && st.phase === 'playing' && <div className="stage-banner warn" role="status">{opp.name} lost their connection. Waiting for them to come back…</div>}
      {st.localFinished && st.phase === 'playing' && (
        <div className="stage-card compact"><h2>You finished</h2><p className="muted">Waiting for {opp?.name ?? 'your opponent'}{b && !b.finished ? ` (${pct}% through)` : ''}…</p></div>
      )}
    </>
  )
}

function Match({ st, track }: { st: BattleState; track: Track }) {
  const m = st.match!
  const bridge = useMemo<BattleBridge>(() => ({
    analysis: track.analysis, trackId: track.meta.id,
    config: { difficulty: m.difficulty, mode: m.mode, seed: m.seed },
    clip: m.clip_start != null && m.clip_end != null ? { start: m.clip_start, end: m.clip_end } : null,
    startPerf: st.startPerf ?? performance.now() + 1e6,
    restore: st.restore,
    report: ev => battle.report(ev),
    finish: () => void battle.finishLocal(),
    panel: <OpponentPanel />,
    overlay: <MatchOverlay />,
  // the bridge must be stable for the whole match; it is rebuilt only for a new match or a new start time
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [m.match_id, st.startPerf, track])
  return <PlayPage key={m.match_id} battle={bridge} />
}

// ---------------------------------------------------------------- results
/** Counts up to `target` once (instantly when the viewer prefers reduced motion). The final number is also written to data-* attributes. */
function useCountUp(target: number, ms = 1500, delay = 450) {
  const [v, setV] = useState(() => (reducedMotion() ? target : 0))
  useEffect(() => {
    if (reducedMotion()) { setV(target); return }
    let raf = 0, t0 = 0
    const to = window.setTimeout(() => {
      const step = (t: number) => {
        if (!t0) t0 = t
        const k = Math.min(1, (t - t0) / ms)
        setV(Math.round(target * (1 - Math.pow(1 - k, 3))))
        if (k < 1) raf = requestAnimationFrame(step)
      }
      raf = requestAnimationFrame(step)
    }, delay)
    return () => { clearTimeout(to); cancelAnimationFrame(raf) }
  }, [target, ms, delay])
  return v
}

function ScoreBox({ name, score, side, you, win, role }: { name: string; score: number; side: 0 | 1; you: boolean; win: boolean; role: string }) {
  const v = useCountUp(score)
  return (
    <div className={`score-box ${win ? 'lead' : ''}`} data-testid={`score-${role}`} data-score={score} style={{ ['--c' as string]: SIDE_COLOR[side] }}>
      <small className="role-tag">{role === 'host' ? 'HOST' : 'GUEST'}{you ? ' · YOU' : ''}</small>
      <b className="score-name">{win && <Trophy size={16} />} {name}</b>
      <span className="score-num" aria-label={`${n0(score)} points`}>{n0(v)}</span>
    </div>
  )
}

type TRow = { label: string; text: (r: ResultRow) => string; num?: (r: ResultRow) => number; better?: 'high' | 'low'; sub?: boolean; color?: string; need?: (r: ResultRow) => boolean }

export function Results({ st }: { st: BattleState }) {
  const { setPage } = useStore()
  const progress = useProgress()
  const r = st.result!
  const me = st.me!
  const room = st.room
  const ids = Object.keys(r.players)
  const hostId = room && ids.includes(room.host_id) ? room.host_id : [...ids].sort()[0]          // host on the left on both devices
  const guestId = ids.find(i => i !== hostId)!
  const oppId = ids.find(i => i !== me) ?? guestId
  const nm = (id: string) => r.names?.[id] ?? room?.players.find(p => p.id === id)?.name ?? 'Player'
  const rows: [ResultRow, ResultRow] = [r.players[hostId], r.players[guestId]]
  const names: [string, string] = [nm(hostId), nm(guestId)]
  const outcome = outcomeFor(r, me)
  const ex = explainResult(r, nm)
  const takeaway = useMemo(() => matchTakeaway(r, me), [r, me])         // from the server's result only; null when nothing honest can be said
  useEffect(() => { ui.play(outcome === 'win' ? 'victory' : outcome === 'loss' ? 'gameOver' : 'navComplete') }, [outcome])   // one cue per finished match
  const recordedMatchRef = useRef<string | null>(null)
  useEffect(() => {
    const mineRow = r.players[me]
    if (!mineRow || recordedMatchRef.current === r.match_id) return
    recordedMatchRef.current = r.match_id
    progressionStore.onBattleRun({
      trackId: r.config.song_id,
      songName: room?.config.song_id === r.config.song_id ? room.config.song_name : r.config.song_id,
      score: mineRow.score,
      accuracy: mineRow.accuracy,
      maxCombo: mineRow.max_combo,
      won: r.winner === me,
      completed: mineRow.finished,
    })
  }, [r, me, room?.config.song_id, room?.config.song_name])
  const lvl = progress.level
  const mine = r.players[me]
  const margin = ex.margin
  const forfeitText = r.forfeiter === me ? 'You were disconnected for longer than 15 seconds, so the match was forfeited.'
    : `${nm(oppId)} ${r.reason === 'left' ? 'left the match' : 'lost their connection and did not return within 15 seconds'}, so you win by forfeit.`
  const oppRow = room?.players.find(p => p.id !== me)
  const meRow = room?.players.find(p => p.id === me)
  const oppPresent = !!oppRow?.connected
  const iVoted = !!meRow?.rematch, theyVoted = !!oppRow?.rematch

  const all: TRow[] = [
    { label: 'Score', text: x => n0(x.score), num: x => x.score, better: 'high' },
    { label: 'Accuracy', text: x => `${x.accuracy.toFixed(1)}%`, num: x => x.accuracy, better: 'high' },
    { label: 'Grade', text: x => x.grade },
    { label: 'Max combo', text: x => String(x.max_combo), num: x => x.max_combo, better: 'high' },
    { label: 'Notes hit', text: x => `${x.hits} / ${x.total}`, num: x => x.hits, better: 'high' },
    { label: 'Notes played', text: x => `${x.judged} / ${x.total}`, num: x => x.judged },
    { label: 'Misses', text: x => String(x.misses), num: x => x.misses, better: 'low' },
    ...TIERS.filter(t => t !== 'MISS').map<TRow>(t => ({ label: TIER_LABEL[t], text: x => String(x.counts[t] ?? 0), num: x => x.counts[t] ?? 0, better: 'high', sub: true, color: GRADE_COLOR[t] })),
    { label: 'Points from judgments', text: x => n0(x.base_points ?? 0), num: x => x.base_points ?? 0, better: 'high', need: x => typeof x.base_points === 'number' },
    { label: 'Combo bonus', text: x => n0(x.combo_bonus ?? 0), num: x => x.combo_bonus ?? 0, better: 'high', need: x => typeof x.combo_bonus === 'number' },
    { label: 'Stray presses', text: x => `${x.strays ?? 0}${x.stray_penalty ? ` (−${n0(x.stray_penalty)})` : ''}`, num: x => x.stray_penalty ?? 0, better: 'low', need: x => typeof x.stray_penalty === 'number' },
    { label: 'Completion time', text: x => (x.completion_time == null ? 'did not finish' : fmtTime(x.completion_time)) },
  ]
  const T = all.filter(t => !t.need || (t.need(rows[0]) && t.need(rows[1])))
  const lead = (t: TRow, i: 0 | 1) => {
    if (!t.num || !t.better) return false
    const a = t.num(rows[0]), b = t.num(rows[1])
    return a !== b && (t.better === 'high' ? (i === 0 ? a > b : b > a) : (i === 0 ? a < b : b < a))
  }

  const why = ex.kind === 'draw' ? 'WHY IT WAS A DRAW' : ex.kind === 'forfeit' ? 'HOW THE MATCH ENDED' : `WHY ${nm(ex.winnerId!).toUpperCase()} WON`
  const maxF = Math.max(1, ...ex.factors.map(f => Math.abs(f.points)))
  const cmpIds = ex.winnerId ? [ex.winnerId, ex.loserId!] : ids
  const duel = [
    { label: 'Accuracy', a: rows[0].accuracy, b: rows[1].accuracy, fmt: (x: number) => `${x.toFixed(1)}%`, better: 'high' as const },
    { label: 'Best combo', a: rows[0].max_combo, b: rows[1].max_combo, better: 'high' as const },
    { label: 'Misses', a: rows[0].misses, b: rows[1].misses, better: 'low' as const },
  ]

  return (
    <div className="battle-results">
      <section className={`result-hero ${outcome}`} data-testid="result-hero" data-outcome={outcome}>
        <div className="hero-glow" aria-hidden="true" />
        <small className="kicker">{ex.kind === 'forfeit' ? 'WON BY FORFEIT' : 'FINAL RESULT'}</small>
        <h1 data-testid="outcome">{outcome === 'win' ? 'VICTORY' : outcome === 'loss' ? 'DEFEAT' : 'DRAW'}</h1>
        <p className="hero-winner" data-testid="winner-line">{outcome === 'draw' ? `Both players finished on ${n0(mine.score)} points` : `${nm(r.winner!)} wins`}</p>
        {ex.kind === 'completed' && <div className="hero-margin" data-testid="margin" data-margin={margin}>{outcome === 'win' ? '+' : '−'}{n0(Math.abs(margin))} POINTS</div>}
        {ex.kind === 'forfeit' && <p className="hero-sub">{forfeitText}</p>}
        <p className="hero-against">Against: <b data-testid="against">{nm(oppId)}</b></p>
      </section>
      <Notice st={st} />
      <div className="score-duel">
        <ScoreBox name={names[0]} score={rows[0].score} side={0} you={hostId === me} win={r.winner === hostId} role="host" />
        <div className="vs" aria-hidden="true">VS</div>
        <ScoreBox name={names[1]} score={rows[1].score} side={1} you={guestId === me} win={r.winner === guestId} role="guest" />
      </div>
      <ReactionBar st={st} />
      <div className="battle-level-strip">
        <Award size={15} />
        <span>Level: <b style={{ color: lvl.color }}>{lvl.name}</b></span>
        <span className="muted small">· {progress.completedCount} tasks completed across your songs</span>
      </div>

      <section className="card result-table" data-testid="compare">
        <h2>Side by side</h2>
        <div className="table-wrap">
          <table>
            <thead><tr><th /><th style={{ color: SIDE_COLOR[0] }}>{names[0]}{hostId === me ? ' (you)' : ''}</th><th style={{ color: SIDE_COLOR[1] }}>{names[1]}{guestId === me ? ' (you)' : ''}</th></tr></thead>
            <tbody>
              {T.map(t => (
                <tr key={t.label} className={t.sub ? 'sub' : ''}>
                  <th style={t.color ? { color: t.color } : undefined}>{t.label}</th>
                  {[0, 1].map(i => <td key={i} className={lead(t, i as 0 | 1) ? 'lead' : ''}>{t.text(rows[i])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">Scores are computed by the server from the events each player reported, not taken from either browser. The brighter number in each row is the better one.
          {mine.rejected_events > 0 && ` ${mine.rejected_events} of your events were rejected as impossible for this chart.`}</p>
      </section>

      <section className="card why" data-testid="why">
        <h2>{why}</h2>
        <p className="why-summary" data-testid="why-summary">{ex.summary}</p>
        {ex.factors.length > 0 && (
          <>
            <h3>{ex.kind === 'forfeit' ? 'Score gap at that moment' : `Where the ${n0(Math.abs(margin))}-point gap came from`}</h3>
            <ul className="factors">
              {ex.factors.map(f => {
                const forWinner = f.points >= 0
                const who = forWinner ? nm(ex.winnerId!) : nm(ex.loserId!)
                return (
                  <li key={f.key} data-factor={f.key} data-points={f.points}>
                    <div className="f-head"><b>{f.title}</b><span className={`f-pts ${f.points === 0 ? 'zero' : forWinner ? 'for-win' : 'for-lose'}`}>{f.points === 0 ? 'even' : `+${n0(Math.abs(f.points))} for ${who}`}</span></div>
                    <div className="f-bar"><i className={forWinner ? 'w' : 'l'} style={{ width: `${(100 * Math.abs(f.points)) / maxF}%` }} /></div>
                    <p className="muted small">{f.text}</p>
                  </li>
                )
              })}
            </ul>
            {ex.breakdownExact && <p className="muted small">These four parts add up to exactly {n0(margin)} points: the score is points from judgments + combo bonus − 5 per stray press, and the server records each part.</p>}
          </>
        )}
        <h3>Performance comparison</h3>
        <ul className="compared">
          {ex.compared.map(c => (
            <li key={c.label}><span>{c.label}</span><b>{nm(cmpIds[0])} {c.winner}</b><b>{nm(cmpIds[1])} {c.loser}</b>{c.note && <small className="muted">{c.note}</small>}</li>
          ))}
        </ul>
        <p className="muted small">Accuracy, best combo and misses describe how each player played. They are not extra points on top of the score; they act through it, because a miss earns nothing and ends the combo.</p>
      </section>

      <TakeawayCard t={takeaway} />

      <section className="card charts" data-testid="charts">
        <h2>Performance charts</h2>
        <h3>Accuracy, best combo and misses</h3>
        <DuelBars rows={duel} names={names} />
        <h3>How the notes were judged</h3>
        <JudgmentBars rows={rows} names={names} />
        <h3>Score over the song</h3>
        <ScoreLine rows={rows} names={names} duration={r.duration ?? 0} />
      </section>

      {st.measure && <p className="muted small mono">Start sync: clock offset estimated from {st.measure.samples} samples, round trip {st.measure.rttMs.toFixed(0)} ms, uncertainty ±{st.measure.uncertaintyMs.toFixed(0)} ms, audio queued {st.measure.leadMs.toFixed(0)} ms ahead, output latency reported {st.measure.outputLatencyMs.toFixed(0)} ms.</p>}

      <div className="row battle-actions results-actions">
        {iVoted
          ? <button className="btn big" data-testid="rematch-btn" onClick={() => void battle.rematch(false)}><RotateCcw size={18} /> Waiting for {nm(oppId)}… (cancel)</button>
          : <button className="btn primary big" data-testid="rematch-btn" disabled={!oppPresent} onClick={() => void battle.rematch(true)} title={oppPresent ? '' : 'Your opponent is not in the room'}><Swords size={18} /> {theyVoted ? 'ACCEPT REMATCH' : 'REMATCH'}</button>}
        <button className="btn" data-testid="return-btn" disabled={!oppPresent} onClick={() => void battle.returnToLobby()} title={oppPresent ? '' : 'Your opponent is not in the room'}>RETURN TO LOBBY</button>
        <button className="btn danger" data-testid="exit-btn" onClick={() => { void battle.leave(); setPage('home') }}><Home size={16} /> EXIT TO HOME</button>
      </div>
      <p className="muted small" role="status" data-testid="rematch-note">
        {theyVoted && !iVoted ? `${nm(oppId)} wants a rematch. Press Accept and you both go back to the lobby, then Ready and Start Battle as usual.`
          : iVoted ? `Rematch requested. It starts only when ${nm(oppId)} agrees; you then both return to the lobby and press Ready again.`
          : 'A rematch needs both players to agree, and always goes back through Ready and Start Battle. Return to Lobby takes both players back without asking for a vote.'}
      </p>
    </div>
  )
}

// ---------------------------------------------------------------- page
export default function BattlePage() {
  const { track, library, refreshLibrary, setBattleActive } = useStore()
  const st = useBattle()
  const preferredSong = useCallback((lib: LibraryMeta[]) => {
    if (track?.meta.id) return track.meta.id
    return lib.find(m => !m.builtin)?.id ?? lib[0]?.id ?? 'demo'
  }, [track])
  const [hostSongId, setHostSongId] = useState<string>(() => preferredSong(library))
  const userPickedSongRef = useRef(false)
  useEffect(() => {
    if (!st.room && !userPickedSongRef.current) setHostSongId(preferredSong(library))
  }, [library, preferredSong, st.room])

  const [loadedTrack, setLoadedTrack] = useState<Track | null>(track ?? null)
  const [loadingSongId, setLoadingSongId] = useState<string | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const loadedTrackRef = useRef<Track | null>(loadedTrack); loadedTrackRef.current = loadedTrack
  const trackCacheRef = useRef<Map<string, Track>>(new Map())
  if (track) trackCacheRef.current.set(track.meta.id, track)
  const inflightRef = useRef<Map<string, Promise<Track | null>>>(new Map())
  const prevTrack = useRef<string | null>(track?.meta.id ?? null)     // the song the rest of the app had loaded: put its audio back on leaving

  const loadSong = useCallback((songId: string): Promise<Track | null> => {
    if (!songId) return Promise.resolve(null)
    const cached = trackCacheRef.current.get(songId)
    if (cached && engine.buffer && engine.loadedId === songId) {
      if (loadedTrackRef.current?.meta.id !== songId) setLoadedTrack(cached)
      setLoadErr(null)
      return Promise.resolve(cached)
    }
    const existing = inflightRef.current.get(songId)
    if (existing) return existing

    const p = (async (): Promise<Track | null> => {
      setLoadingSongId(songId)
      setLoadErr(null)
      try {
        engine.ensure()
        const t = cached ?? await api.getTrack(songId)
        trackCacheRef.current.set(songId, t)
        await engine.load(songId, api.audioUrl(songId))
        setLoadedTrack(t)
        return t
      } catch (e) {
        const msg = (e as Error).message === 'Failed to fetch' ? 'The song server is not running (port 8000). Start it with run_web.bat / run_web.sh.' : (e as Error).message
        setLoadErr(msg)
        return null
      } finally {
        inflightRef.current.delete(songId)
        setLoadingSongId(cur => (cur === songId ? null : cur))
      }
    })()
    inflightRef.current.set(songId, p)
    return p
  }, [])

  useEffect(() => {
    battle.getAnalysis = () => loadedTrackRef.current?.analysis ?? null
    battle.loadedSongId = () => (loadedTrackRef.current && engine.buffer && engine.loadedId === loadedTrackRef.current.meta.id ? loadedTrackRef.current.meta.id : null)
    battle.ensureSong = async (songId: string) => (await loadSong(songId))?.analysis ?? null
    return () => {
      battle.getAnalysis = () => null
      battle.loadedSongId = () => null
      battle.ensureSong = null
    }
  }, [loadSong])

  useEffect(() => {
    void refreshLibrary()
    if (battle.hasSession && !battle.inRoom) void battle.rejoin()
    else if (!battle.inRoom) void battle.connect()
    const prev = prevTrack.current
    return () => {
      // leaving the page leaves a lobby or a finished room (a live match cannot be left this way: the sidebar is locked)
      if (battle.inRoom && (battle.state.phase === 'lobby' || battle.state.phase === 'finished')) void battle.leave(true)
      battle.disposeNotices()                       // no notification timer outlives the page
      if (prev && engine.loadedId !== prev) void engine.load(prev, api.audioUrl(prev)).catch(() => undefined)
    }
  }, [refreshLibrary])

  const targetSongId = st.room?.config.song_id ?? st.match?.song_id ?? hostSongId
  useEffect(() => {
    if (targetSongId) void loadSong(targetSongId)
  }, [targetSongId, loadSong])

  const live = st.phase === 'preparing' || st.phase === 'countdown' || st.phase === 'playing'
  useEffect(() => { setBattleActive(live); return () => setBattleActive(false) }, [live, setBattleActive])
  useEffect(() => { ui.setScene(sceneForBattle(st.phase), live ? 0.3 : 0.7) }, [st.phase, live])   // quiet music in the lobby, silent from the moment a match is being prepared

  const activeSongTrack = loadedTrack && loadedTrack.meta.id === targetSongId
    ? loadedTrack
    : trackCacheRef.current.get(targetSongId) ?? null

  if ((st.phase === 'countdown' || st.phase === 'playing') && st.match && st.startPerf != null) {
    const matchTrack = activeSongTrack?.meta.id === st.match.song_id ? activeSongTrack : trackCacheRef.current.get(st.match.song_id) ?? null
    if (!matchTrack) return <div className="empty"><h1>Online Battle</h1><p className="muted">Syncing battle song…</p></div>
    return <Match st={st} track={matchTrack} />
  }
  if (st.phase === 'finished' && st.result) return <Results st={st} />
  if (st.phase === 'closed') {
    return (
      <div className="battle-menu">
        <div className="page-head"><div><h1><Swords size={20} /> Online Battle</h1></div></div>
        <Notice st={st} />
        <button className="btn primary" onClick={() => battle.reset()}>Back to Online Battle</button>
      </div>
    )
  }
  // the lobby only reports the song as ready when the analysis AND the audio of the room's song are really in memory
  const song: SongState = {
    analysisLoaded: !!activeSongTrack?.analysis && activeSongTrack.meta.id === targetSongId,
    audioLoaded: !!engine.buffer && engine.loadedId === targetSongId,
    loadedSongId: engine.loadedId === targetSongId && activeSongTrack?.meta.id === targetSongId ? targetSongId : null,
  }
  if (st.room && (st.phase === 'lobby' || st.phase === 'preparing' || st.phase === 'countdown')) {
    return <Lobby st={st} song={song} library={library} songTrack={activeSongTrack} songErr={loadErr} />
  }
  if (st.room) return (
    <div className="empty">
      <h1>Online Battle</h1>
      <p className="muted">Restoring your battle…</p>
      <Notice st={st} />
      {st.notice?.kind === 'error' && <button className="btn primary" onClick={() => void battle.rejoin()}>Try again</button>}
    </div>
  )
  return (
    <Menu
      st={st}
      library={library}
      hostSongId={hostSongId}
      loadingSongId={loadingSongId}
      onSelectSong={id => { userPickedSongRef.current = true; setHostSongId(id) }}
    />
  )
}
