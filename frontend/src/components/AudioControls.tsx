import { Music, Music2, Volume2, VolumeX } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { ui } from '../engine/uiAudio'
import type { SfxId } from '../engine/sfx'

export function useUiAudio() { return useSyncExternalStore(ui.subscribe, ui.getSnapshot) }

/** Sidebar: master mute, music on/off, and the "Enable Music" prompt when the browser is waiting for a first click. */
export function AudioControls() {
  const s = useUiAudio()
  const { muted, musicOn } = s.prefs
  return (
    <div className="audio-ctl">
      <button className={`icon-btn${muted ? ' off' : ''}`} data-sfx="none" aria-pressed={muted} aria-label={muted ? 'Unmute all sound' : 'Mute all sound'} title={muted ? 'Unmute all sound' : 'Mute all sound'}
        onClick={() => { ui.setMuted(!muted); if (muted) window.setTimeout(() => ui.play('toggleOn'), 90) }}>
        {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>
      <button className={`icon-btn${musicOn ? '' : ' off'}`} data-sfx="none" aria-pressed={musicOn} aria-label={musicOn ? 'Turn menu music off' : 'Turn menu music on'} title={musicOn ? 'Turn menu music off' : 'Turn menu music on'}
        onClick={() => { ui.setMusicOn(!musicOn); window.setTimeout(() => ui.play(musicOn ? 'toggleOff' : 'toggleOn'), 90) }}>
        {musicOn ? <Music size={16} /> : <Music2 size={16} />}
      </button>
      {s.blocked && <button className="enable-music" data-sfx="none" onClick={() => void ui.unlock()}><Music size={14} /> Enable Music</button>}
    </div>
  )
}

const PREVIEWS: [SfxId, string][] = [['click', 'Click'], ['select', 'Select'], ['back', 'Back'], ['shuffle', 'New pattern'], ['analysisDone', 'Analysis done'], ['count1', 'Countdown'], ['gameStart', 'Start'], ['victory', 'Victory'], ['gameOver', 'Game over']]

/** Settings card: independent music and effects volume, music on/off, master mute. Every control takes effect immediately and is saved. */
export function SoundSettings() {
  const s = useUiAudio()
  const p = s.prefs
  return (
    <section className="card" data-testid="sound-settings">
      <h2>Sound</h2>
      <div className="sound-grid">
        <label className="toggle"><input type="checkbox" checked={p.muted} onChange={e => ui.setMuted(e.target.checked)} /><span>Master mute (everything in the interface; the song you play is not affected by the music or effects sliders)</span></label>
        <label className="toggle"><input type="checkbox" checked={p.musicOn} onChange={e => ui.setMusicOn(e.target.checked)} /><span>Play the menu music, “Gravity Parade”</span></label>
        <label className="slider">Background music volume
          <input type="range" min={0} max={100} step={1} value={Math.round(p.musicVolume * 100)} aria-label="Background music volume" onChange={e => ui.setMusicVolume(Number(e.target.value) / 100)} />
          <output>{Math.round(p.musicVolume * 100)}%</output></label>
        <label className="slider">Sound effects volume
          <input type="range" min={0} max={100} step={1} value={Math.round(p.sfxVolume * 100)} aria-label="Sound effects volume" onChange={e => ui.setSfxVolume(Number(e.target.value) / 100)} />
          <output>{Math.round(p.sfxVolume * 100)}%</output></label>
      </div>
      {s.blocked && <p className="muted small">Your browser is waiting for a click or key press before it allows sound. <button className="btn ghost" data-sfx="none" onClick={() => void ui.unlock()}>Enable Music</button></p>}
      {s.musicError && <p className="muted small" role="alert">{s.musicError} The rest of the game is unaffected.</p>}
      <div className="row" style={{ marginTop: 10 }}>
        {PREVIEWS.map(([id, l]) => <button key={id} className="btn ghost" data-sfx="none" onClick={() => { ui.play(id) }}>{l}</button>)}
      </div>
      <p className="muted small">COSMIC GROOVE: the interface sounds are original and generated in the app (no sample files, nothing downloaded). They play on their own audio channel and are switched off while a run is live, so they never touch note timing or the shared battle start. Menu music, effects volume and mute are remembered on this computer. Browsers may block sound until your first click; the app asks for it with “Enable Music” rather than trying to get around that.</p>
    </section>
  )
}
