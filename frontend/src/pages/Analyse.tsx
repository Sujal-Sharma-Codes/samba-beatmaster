import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, AudioWaveform, BarChart3, Clock, Gamepad2, Hash, Heart, Layers, Pause, Play, Sparkles, Swords, Target, Volume2, Waves } from 'lucide-react'
import { useStore } from '../store'
import { engine } from '../engine/audio'
import { chartBeats, compareTempo, fmt, fmtTime, modeBpm, modeFromTap, tapBpm, tempoAmbiguity, usesOnsetGrid } from '../engine/analysis'
import { DensityStrip, IntensityBar, INTENSITY_COLORS, Legend, OnsetCurve, Plot, Spectrogram, SpectrogramGutter, TimeAxis, Waveform } from '../components/Charts'
import * as api from '../api'
import { buildChart } from '../engine/game'
import { CHART } from '../engine/appearance'
import { progressionStore, useProgress } from '../engine/progressionStore'
import { describeSongVibe } from '../engine/vibe'
import { findHighlight } from '../engine/highlight'
import type { ChartMode } from '../types'

const SECTIONS = [
  ['overview', 'Overview', Layers], ['waveform', 'Waveform', AudioWaveform], ['spectrogram', 'Spectrogram', Waves],
  ['onsets', 'Onsets & beats', Activity], ['intensity', 'Intensity', BarChart3], ['verify', 'Check the tempo', Target],
] as const

function useTransport() {
  const [, force] = useState(0)
  useEffect(() => engine.onChange(() => force(n => n + 1)), [])
  const [pos, setPos] = useState(0)
  useEffect(() => {
    let raf = 0
    let last = -1
    const tick = () => { const p = Math.floor(engine.heardAt() * 4); if (p !== last) { last = p; setPos(engine.heardAt()) } raf = requestAnimationFrame(tick) }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [])
  return { playing: engine.playing, pos }
}

export function AnalysePage() {
  const { track, mode, setMode, setPage, updateMeta, difficulty, setPlayRange } = useStore()
  const { playing, pos } = useTransport()
  const [clicks, setClicks] = useState(false)
  const [active, setActive] = useState('overview')
  const [taps, setTaps] = useState<number[]>([])
  const root = useRef<HTMLDivElement>(null)

  const a = track!.analysis
  const trackId = track!.meta.id
  const dur = a.song.duration
  const beats = useMemo(() => chartBeats(a, mode), [a, mode])
  const vibe = useMemo(() => describeSongVibe(a), [a])
  const hl = useMemo(() => findHighlight(a), [a])      // cached per analysis: no second pass over the song
  useProgress()
  const [noteDraft, setNoteDraft] = useState(() => progressionStore.get().progress.songNotes[trackId] ?? '')
  const [noteSaved, setNoteSaved] = useState(false)
  useEffect(() => {
    setNoteDraft(progressionStore.get().progress.songNotes[trackId] ?? '')
    setNoteSaved(false)
  }, [trackId])
  const tapTimesRef = useRef<number[]>([])

  useEffect(() => { engine.setClickBeats(clicks ? beats : null) }, [clicks, beats])
  useEffect(() => () => { engine.setClickBeats(null); engine.pause() }, [])

  const tapNow = () => {
    const t = performance.now() / 1000
    const prev = tapTimesRef.current
    const next = prev.length && t - prev[prev.length - 1] > 2.5 ? [t] : [...prev, t]
    tapTimesRef.current = next
    setTaps(next)
    if (next.length >= 3) progressionStore.onTapTempo(a.song.name)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyT' && !e.repeat && !(e.target instanceof HTMLInputElement)) tapNow()
      if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLSelectElement)) { e.preventDefault(); engine.toggle() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const tapped = tapBpm(taps)
  const verdict = compareTempo(a.tempo.bpm, tapped)
  const onsetBased = usesOnsetGrid(a)
  const ambiguity = !onsetBased && mode === 'normal' ? tempoAmbiguity(a.tempo.bpm) : null
  const shown = modeBpm(a.tempo.bpm, mode)
  const chart = useMemo(() => buildChart(a, difficulty, mode), [a, difficulty, mode])
  const aBeats = useMemo(() => ({ ...a, beats }), [a, beats])

  const share = a.intensity.cluster_summary
  const dominant = share ? Object.entries(share).sort((x, y) => y[1].share_of_song - x[1].share_of_song)[0] : null
  const go = (id: string) => { setActive(id); const el = root.current?.querySelector(`#sec-${id}`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }) }

  return (
    <div className="analyse" ref={root}>
      <header className="page-head">
        <div><h1>Analysis: {a.song.name}</h1><p className="muted">{fmtTime(dur)} · analysed in {fmt(a.metadata.analysis_time_sec, 1)} s{a.metadata.cache_hit ? ' (loaded from your library)' : ''}</p></div>
        <div className="head-actions">
          <label className="select-label">BPM mode
            <select value={mode} disabled={onsetBased} onChange={e => setMode(e.target.value as ChartMode)}>
              <option value="normal">Detected ({fmt(a.tempo.bpm)})</option>
              <option value="half">Half-time ({fmt(modeBpm(a.tempo.bpm, 'half'))})</option>
              <option value="double">Double-time ({fmt(modeBpm(a.tempo.bpm, 'double'))})</option>
            </select>
          </label>
          <button className="btn primary" onClick={() => { setPlayRange(null); setPage('play') }}><Gamepad2 size={16} /> Play this song</button>
          <button className="btn" onClick={() => setPage('battle')}><Swords size={16} /> Battle this song</button>
        </div>
      </header>

      {a.song.truncated && <p className="banner note">Only the first {fmtTime(dur)} of this {fmtTime(a.song.full_duration ?? dur)} song was analysed. The game ends at {fmtTime(dur)}.</p>}
      {onsetBased && <p className="banner note">This song has no steady pulse (pulse strength {fmt(a.tempo.pulse_strength, 2)}; steady songs measure about 0.3 or more), so the beat grid is not trusted. The game and the beat markers use its strongest onsets instead, and the BPM mode is switched off.</p>}
      {ambiguity && <p className="banner note"><span>Tempo check recommended: {fmt(a.tempo.bpm, 1)} BPM could really be {fmt(ambiguity.alt, 1)} ({ambiguity.kind}-time), because trackers often lock onto half or double the felt tempo. Tap along in the box below, or try the BPM mode.</span>
        <button className="btn" onClick={() => setMode(ambiguity.kind)}>Try {ambiguity.kind}-time</button></p>}
      <div className="metrics">
        <Metric icon={<Activity />} value={fmt(shown, 1)} label={mode === 'normal' ? 'BPM (detected)' : `BPM (${mode}-time view)`} />
        <Metric icon={<Target />} value={beats.length.toLocaleString()} label={onsetBased ? 'Chart points (onsets)' : 'Beats'} />
        <Metric icon={<Hash />} value={a.onsets.times.length.toLocaleString()} label="Onsets" />
        <Metric icon={<Clock />} value={fmt(a.tempo.pulse_strength ?? a.tempo.confidence, 2)} label={a.tempo.pulse_strength != null ? 'Pulse strength' : 'Beat regularity'} tip="How strongly the song's onsets repeat at the beat period (0 to 1). About 0.3 or more means a steady pulse; below 0.15 the game charts by onsets instead. It is not a probability of the BPM being correct." />
        <Metric icon={<BarChart3 />} value={dominant ? dominant[0] : '—'} label={dominant ? `${(dominant[1].share_of_song * 100).toFixed(0)}% of the song` : 'Intensity'} color={dominant ? INTENSITY_COLORS[dominant[0]] : undefined} />
      </div>

      <section className="plot-card highlight-card" id="sec-highlight" aria-label="Highlight Mode">
        <header><h3><Sparkles size={16} style={{ color: 'var(--mag)' }} /> Highlight Mode</h3>
          {hl.ok && <span className="badge">{fmtTime(hl.duration)} of {fmtTime(dur)}</span>}</header>
        {hl.ok ? (
          <>
            <p className="muted small">The most engaging, playable stretch of <b>{a.song.name}</b>, picked from its loudness, note activity, variation and steady beat.</p>
            <div className="metrics">
              <Metric icon={<Clock />} value={fmtTime(hl.duration)} label="Highlight length" />
              <Metric icon={<Layers />} value={fmtTime(dur)} label="Original song" />
              <Metric icon={<Target />} value={`${fmtTime(hl.start)} – ${fmtTime(hl.end)}`} label="Start – end" />
            </div>
            <div className="progress" aria-hidden="true" style={{ margin: '8px 0' }}><div className="progress-fill" style={{ marginLeft: `${(hl.start / dur) * 100}%`, width: `${(hl.duration / dur) * 100}%` }} /></div>
            <div className="row">
              <button className="btn primary" onClick={() => { setPlayRange({ start: hl.start, end: hl.end }); setPage('play') }}><Sparkles size={16} /> Play highlight</button>
              <button className="btn" onClick={() => { engine.seek(hl.start); engine.play(hl.start) }}><Volume2 size={16} /> Preview</button>
              <button className="btn" onClick={() => { setPlayRange(null); setPage('play') }}><Gamepad2 size={16} /> Play full song</button>
            </div>
          </>
        ) : (
          <>
            <p className="muted small">{hl.message}</p>
            <div className="row"><button className="btn primary" onClick={() => { setPlayRange(null); setPage('play') }}><Gamepad2 size={16} /> Play full song</button></div>
          </>
        )}
      </section>

      <div className="transport">
        <button className="icon-btn big" onClick={() => engine.toggle()} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={20} /> : <Play size={20} />}</button>
        <span className="mono">{fmtTime(pos)} / {fmtTime(dur)}</span>
        <label className="toggle"><input type="checkbox" checked={clicks} onChange={e => setClicks(e.target.checked)} /><span><Volume2 size={14} /> Beat clicks</span></label>
        <span className="muted small">Click a chart to jump. Beat clicks sound on every detected beat, so you can hear whether the analysis lines up with the music.</span>
      </div>

      <div className="analyse-body">
        <nav className="subnav" aria-label="Sections">
          {SECTIONS.map(([id, label, Icon]) => <button key={id} className={active === id ? 'active' : ''} onClick={() => go(id)}><Icon size={15} />{label}</button>)}
        </nav>
        <div className="charts">
          <section className="plot-card vibe-card">
            <div className="vibe-top">
              <div>
                <small className="eyebrow">Musical Feel</small>
                <h3><Heart size={16} style={{ color: 'var(--mag)' }} /> {vibe.headline}</h3>
                <p className="muted small">{vibe.description}</p>
              </div>
              <div className="vibe-tags">
                {vibe.tags.map(tag => <span key={tag} className="badge">{tag}</span>)}
              </div>
            </div>
            <form
              className="row vibe-note-row"
              onSubmit={e => {
                e.preventDefault()
                progressionStore.setSongNote(trackId, noteDraft)
                setNoteSaved(true)
              }}
            >
              <input
                className="text-in"
                value={noteDraft}
                maxLength={120}
                onChange={e => { setNoteDraft(e.target.value); setNoteSaved(false) }}
                placeholder="Add a personal note or memory for this song (e.g., “Road trip anthem with Maya”)…"
                aria-label="Personal note for this song"
              />
              <button className="btn" type="submit">Save note</button>
              {noteSaved && <span className="muted small">Saved</span>}
            </form>
          </section>

          <div id="sec-waveform"><Plot title="Waveform with beat markers" duration={dur} height={120}
            hint={<Legend items={[['rgba(255,255,255,.4)', `${beats.length} ${onsetBased ? 'strong onsets used' : 'detected beats'}`]]} />}>
            <Waveform a={aBeats} />
          </Plot></div>
          <div id="sec-spectrogram"><Plot title="Mel spectrogram" duration={dur} height={170} gutter={<SpectrogramGutter a={a} />}
            hint="Hz, brighter = louder">
            <Spectrogram a={a} />
          </Plot></div>
          <div id="sec-onsets"><Plot title="Onset strength (peaks)" duration={dur} height={110}
            hint={<Legend items={[[CHART.onsetLine, 'Onset strength'], [CHART.onsetTick, 'Detected onset'], ['rgba(255,255,255,.5)', 'Beat']]} />}>
            <OnsetCurve a={aBeats} />
          </Plot></div>
          <div id="sec-density"><Plot title="Game chart density" duration={dur} height={80}
            hint={<Legend items={[[INTENSITY_COLORS.LOW, 'Low'], [INTENSITY_COLORS.MEDIUM, 'Medium'], [INTENSITY_COLORS.HIGH, 'High']]} />}>
            <DensityStrip a={a} notes={chart} />
          </Plot></div>
          <TimeAxis duration={dur} />
          <section id="sec-intensity" className="plot-card">
            <header><h3>Intensity segmentation (K-Means)</h3>
              <Legend items={[[INTENSITY_COLORS.LOW, 'Low'], [INTENSITY_COLORS.MEDIUM, 'Medium'], [INTENSITY_COLORS.HIGH, 'High']]} /></header>
            {a.intensity.reliable
              ? <><IntensityBar segments={a.intensity.segments} duration={dur} /><p className="muted small">The strip above shows what the game does with this: more notes per second in High sections, fewer in Low, and none in silence ({difficulty} difficulty, {chart.length} notes). Groups of seconds with similar loudness, brightness and onset activity, found by K-Means (k = 3). Silhouette score {fmt(a.intensity.silhouette, 2)}; closer to 1 means cleaner groups.</p></>
              : <p className="muted">Intensity levels were not reliable for this track: {a.intensity.reason ?? 'the energy is too flat to separate into groups.'}</p>}
          </section>

          <section id="sec-verify" className="plot-card verify">
            <header><h3>Check the tempo yourself</h3></header>
            <div className="verify-grid">
              <div>
                <p>Play the song, then tap <kbd>T</kbd> (or the button) in time with the beat.</p>
                <div className="row">
                  <button className="btn" onClick={tapNow}>Tap</button>
                  <button className="btn ghost" onClick={() => { tapTimesRef.current = []; setTaps([]) }}>Reset</button>
                </div>
              </div>
              <div className="tap-out">
                <div><b className="big-num">{tapped ? tapped.toFixed(1) : '—'}</b><small>your tempo (BPM)</small></div>
                <div><b className="big-num">{fmt(a.tempo.bpm, 1)}</b><small>detected (BPM)</small></div>
              </div>
            </div>
            <p className={`verdict ${verdict.verdict}`}>{verdict.text}</p>
            {tapped && <div className="row"><button className="btn" onClick={() => void api.saveTap(track!.meta.id, tapped).then(m => { updateMeta(m); setMode(modeFromTap(a.tempo.bpm, tapped)) })}>Save my tempo (the game will remember it)</button>
              {(verdict.verdict === 'double' || verdict.verdict === 'half') && <button className="btn primary" onClick={() => setMode(verdict.verdict as ChartMode)}>Switch to {verdict.verdict}-time</button>}</div>}
          </section>

          <details className="plot-card method">
            <summary>How this analysis works</summary>
            <ul>
              <li>Audio is converted to mono at 22,050 Hz and cut into 2048-sample frames every 512 samples (about 23 ms).</li>
              <li>Each frame gets its loudness (RMS), four band energies, spectral centroid (brightness) and onset strength.</li>
              <li>Beats come from librosa&apos;s beat tracker (tempo from autocorrelation of onset strength, then dynamic programming). BPM = 60 ÷ median beat gap.</li>
              <li>Half-time and double-time views are for songs where the tracker locks onto the wrong octave. Half-time keeps whichever alternate beats carry stronger onsets.</li>
              <li>The game chart adapts to the song: High-intensity sections get every beat plus strong onsets, Medium every beat, Low every second beat, and silence (energy under 5% of the song&apos;s loud level) gets no notes. Difficulty shifts this by one step.</li>
              <li>Game lanes are chosen from the spectral centroid at each note: the darkest quarter of notes go to A, the brightest quarter to F.</li>
            </ul>
          </details>
        </div>
      </div>
    </div>
  )
}

function Metric({ icon, value, label, tip, color }: { icon: React.ReactNode; value: string; label: string; tip?: string; color?: string }) {
  return <div className="metric" title={tip}><span className="metric-icon">{icon}</span><div><b style={color ? { color } : undefined}>{value}</b><small>{label}</small></div></div>
}
