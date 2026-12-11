import { MENU_FAIL_TEXT, MENU_FX_LABELS, MENU_FX_ORDER, readMenuFx, retryMenu, setMenuFx } from '../engine/menuEnv'
import type { MenuFxPref } from '../engine/menuEnv'
import { useEffect, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useStore } from '../store'
import { engine } from '../engine/audio'
import { voice, LINE_TEXT } from '../engine/voice'
import type { Line } from '../engine/voice'
import { median } from '../engine/analysis'
import { ThemePicker } from '../components/ThemePicker'
import { AppearancePicker } from '../components/AppearancePicker'
import { useMenuStatus } from '../components/menu/MenuStatusChip'
import { GFX_LABELS, readGfxPref, setGfxPref } from '../components/gfxQuality'
import type { GfxPref } from '../components/gfxQuality'
import { SoundSettings } from '../components/AudioControls'
import { PlayerSettings } from '../components/IdentityGate'
import type { Difficulty, Variety } from '../types'

const N_CLICKS = 10, GAP = 0.6

function Calibration() {
  const { calibrationMs, setCalibrationMs } = useStore()
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle')
  const [errs, setErrs] = useState<number[]>([])
  const clicks = useRef<number[]>([])
  const running = useRef(false)

  const begin = () => {
    const ctx = engine.ensure()
    const t0 = ctx.currentTime + 1.2
    clicks.current = Array.from({ length: N_CLICKS }, (_, i) => t0 + i * GAP)
    clicks.current.forEach((t, i) => engine.clickAtCtx(t, i === 0))
    setErrs([]); setState('running'); running.current = true
    window.setTimeout(() => { running.current = false; setState('done') }, (1.2 + N_CLICKS * GAP + 0.5) * 1000)
  }
  const tap = (ts: number) => {
    if (!running.current) return
    const out = engine.eventOutputTime(ts)
    let best = Infinity
    for (const c of clicks.current) if (Math.abs(out - c) < Math.abs(best)) best = out - c
    if (Math.abs(best) < 0.3) setErrs(e => [...e, best * 1000])
  }
  useEffect(() => {
    const kd = (e: KeyboardEvent) => { if (e.code === 'Space' && running.current) { e.preventDefault(); tap(e.timeStamp) } }
    window.addEventListener('keydown', kd); return () => window.removeEventListener('keydown', kd)
  }, [])

  const usable = errs.length >= 6
  const suggestion = usable ? Math.round(median(errs)) : null
  return (
    <section className="card">
      <h2>Timing calibration</h2>
      <p className="muted">Speakers, Bluetooth and browsers delay sound by different amounts. Press start, then tap <kbd>Space</kbd> (or the button) exactly with each click. The median error becomes your timing offset.</p>
      <div className="row">
        <button className="btn primary" onClick={begin} disabled={state === 'running'}>{state === 'running' ? `Listening… ${errs.length} taps` : 'Start calibration'}</button>
        <button className="btn" onPointerDown={e => tap(e.timeStamp)} disabled={state !== 'running'}>Tap</button>
      </div>
      {state === 'done' && (
        <p className="verdict">{usable
          ? <>Your taps landed a median of <b>{Math.abs(suggestion!)} ms {suggestion! > 0 ? 'late' : 'early'}</b> across {errs.length} taps.{' '}
            <button className="btn" onClick={() => setCalibrationMs(suggestion!)}>Use {suggestion} ms</button></>
          : 'Not enough taps registered. Try again and tap on every click.'}</p>
      )}
      <label className="slider">Timing offset: <b>{calibrationMs} ms</b>
        <input type="range" min={-150} max={150} step={1} value={calibrationMs} onChange={e => setCalibrationMs(Number(e.target.value))} />
      </label>
      <p className="muted small">Positive means you usually hit late, so judging is shifted to match. Bluetooth headphones often need 100 ms or more; wired is usually under 30 ms.</p>
    </section>
  )
}

function MenuEffectsSettings() {
  const [pref, setPref] = useState<MenuFxPref>(readMenuFx)
  const st = useMenuStatus()
  return (
    <section className="card">
      <h2>Menu effects</h2>
      <div className="seg">{MENU_FX_ORDER.map(p => <button key={p} className={pref === p ? 'on' : ''} onClick={() => { setPref(p); setMenuFx(p) }}>{MENU_FX_LABELS[p].name}</button>)}</div>
      <p className="muted small">{MENU_FX_LABELS[pref].note} This is the animated 3D scene behind the menus (it follows your environment). It is switched off automatically while a song is played, and it never touches the audio, the chart or the scoring. It is separate from the 3D graphics quality above. Saved on this computer.</p>
      <p className="menu-status small" role="status" data-state={st.state}>
        {pref === 'off' ? <>3D menu: <b>off</b> (your choice).</>
          : st.state === 'on' ? <>3D menu: <b>running</b>{st.level ? ` at ${st.level}` : ''}.</>
          : st.state === 'restoring' ? <>3D menu: <b>restoring graphics…</b></>
          : st.state === 'failed' && st.code ? <>3D menu: <b>paused</b>, {MENU_FAIL_TEXT[st.code]}. <button type="button" className="link" onClick={() => retryMenu()}>Retry 3D</button></>
          : st.state === 'loading' ? <>3D menu: <b>starting…</b></>
          : <>3D menu: <b>idle</b> (it is switched off while a song is played).</>}
      </p>
    </section>
  )
}

function GraphicsSettings() {
  const [pref, setPref] = useState<GfxPref>(readGfxPref)
  return (
    <section className="card">
      <h2>3D graphics quality</h2>
      <div className="seg">{(['auto', 'ultra', 'high', 'medium', 'low'] as GfxPref[]).map(p => <button key={p} className={pref === p ? 'on' : ''} onClick={() => { setPref(p); setGfxPref(p) }}>{GFX_LABELS[p].name}</button>)}</div>
      <p className="muted small">{GFX_LABELS[pref].note} This only changes how sharp the 3D environments are drawn. It never changes the chart, timing or scoring. If the game still stutters on Performance, it switches to the flat highway by itself. Saved on this computer.</p>
    </section>
  )
}

export function SettingsPage() {
  const { difficulty, setDifficulty, library, libraryBytes, wipeLibrary, variety, setVariety, replaySeed, setReplaySeed, voiceOn, setVoiceOn, theme, setTheme, appearance, setAppearance } = useStore()
  const custom = library.filter(l => !l.builtin).length
  return (
    <div className="settings">
      <header className="page-head"><div><h1>Settings</h1></div></header>
      <Calibration />
      <PlayerSettings />
      <section className="card">
        <h2>Default difficulty</h2>
        <div className="seg">{(['easy', 'normal', 'hard'] as Difficulty[]).map(d => <button key={d} className={difficulty === d ? 'on' : ''} data-sfx="select2" onClick={() => setDifficulty(d)}>{d}</button>)}</div>
        <p className="muted small">Easy: every second beat, 180 ms outer window. Normal: every beat, 150 ms. Hard: beats plus strong onsets in between, 120 ms.</p>
      </section>
      <section className="card">
        <h2>Pattern variety</h2>
        <div className="seg">{([['fresh', 'New each play'], ['replay', 'Replay a seed'], ['fixed', 'Fixed']] as [Variety, string][]).map(([v, l]) => <button key={v} className={variety === v ? 'on' : ''} onClick={() => setVariety(v)}>{l}</button>)}</div>
        {variety === 'replay' && <label className="slider">Seed number <input type="number" min={0} max={999999} value={replaySeed} onChange={e => setReplaySeed(Number(e.target.value))} style={{ width: 120, marginLeft: 8 }} /></label>}
        <p className="muted small">Notes always sit on the song's beats and follow its intensity. A seed only changes the free choices: which lane a note uses, which beats are skipped in quiet and medium parts, and a few extra off-beat notes. The same seed always gives the same pattern, so a pattern you liked (or found unfair) can be replayed.</p>
      </section>
      <section className="card">
        <h2>Appearance</h2>
        <AppearancePicker value={appearance} onChange={setAppearance} />
        {appearance === 'ember' && theme !== 'ember' && (
          <p className="pair-hint small"><span className="muted">Ember Flow pairs well with the Ember Highway environment.</span>{' '}
            <button className="btn ghost" onClick={() => setTheme('ember')}>Use Ember Highway</button></p>
        )}
        <p className="muted small">Appearance changes the look of the whole app. Both appearances keep the animated 3D menu: the scene follows your gameplay environment below, and the appearance sets the accent colour, the glass and the light cast on it. It never changes the chart, lanes, timing or scoring. Your choice is saved on this computer.</p>
      </section>
      <section className="card">
        <h2>Gameplay environment</h2>
        <ThemePicker value={theme} onChange={setTheme} />
        <p className="muted small">Environments are cosmetic: they never change the chart, the lanes, the timing or the scoring. Your choice is saved on this computer.</p>
      </section>
      <GraphicsSettings />
      <MenuEffectsSettings />
      <SoundSettings />
      <section className="card">
        <h2>Voice callouts</h2>
        <div className="seg">{([[true, 'On'], [false, 'Off']] as [boolean, string][]).map(([v, l]) => <button key={l} className={voiceOn === v ? 'on' : ''} onClick={() => setVoiceOn(v)}>{l}</button>)}</div>
        <div className="row" style={{ marginTop: 10 }}>
          {(['great', 'perfect', 'exceptional', 'anomaly'] as Line[]).map(l => <button key={l} className="btn ghost" onClick={() => { engine.ensure(); void voice.load().then(() => { engine.hitSound(l.toUpperCase() as 'GREAT'); voice.play(l, true) }) }}>{LINE_TEXT[l]}</button>)}
        </div>
        <details style={{ marginTop: 10 }}><summary className="muted small">Milestone lines (played in the game when you earn them)</summary>
          <div className="row" style={{ marginTop: 8 }}>
            {(['extraordinary', 'precision', 'flawless', 'unstoppable', 'dominance', 'something_else', 'legendary', 'silence', 'flawless_victory', 'dominated', 'nice_try'] as Line[]).map(l => <button key={l} className="btn ghost" onClick={() => { engine.ensure(); void voice.load().then(() => voice.play(l, true)) }}>{LINE_TEXT[l]}</button>)}
          </div>
        </details>
        <p className="muted small">Recorded voice clips, played through the game's own audio so there is no delay. Grade words are limited so they never pile up: Great and Perfect about one per 1.2 s, Exceptional one per 1.6 s, Anomaly one per 0.8 s. Milestone lines replace the grade word: 4 Exceptional-or-better in a row, 3 Anomalies, 10 Perfect-or-better in a row, combos of 30, 60 and 100, a quiet stretch in the song, and the end of a run (S grade, or no misses). At most one milestone line every 6 s.</p>
      </section>
      <section className="card">
        <h2>Privacy and storage</h2>
        <p>Songs are analysed on this computer only. No analysis data leaves this computer. When you finish a song, your display name, the random ID of this device's profile and the score are sent to the game server you are connected to, for its leaderboard. In Online Battle, only your display name and the random ID of this device's profile are sent to the battle server you connect to (on your own network). To let you replay a song without uploading it again, the app keeps a copy of the audio and its analysis in <code>backend/data/library</code> ({(libraryBytes / 1048576).toFixed(1)} MB now). Delete a track from the Library, or remove everything below.</p>
        <button className="btn danger" disabled={custom === 0} onClick={() => { if (confirm(`Delete ${custom} saved track(s) and their audio?`)) void wipeLibrary() }}><Trash2 size={15} /> Delete all saved songs ({custom})</button>
      </section>
      <section className="card">
        <h2>Keys</h2>
        <p><kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> <kbd>F</kbd> hit notes · <kbd>Esc</kbd> pause · <kbd>Space</kbd> play/pause on Analyse · <kbd>T</kbd> tap tempo on Analyse</p>
      </section>
    </div>
  )
}
