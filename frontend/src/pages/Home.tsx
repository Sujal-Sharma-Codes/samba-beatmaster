import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, AudioLines, Award, BarChart3, Check, CheckCircle2, Circle, FileAudio, Gamepad2, Heart, Play, Swords, Upload, Waves } from 'lucide-react'
import { ArtTile } from '../components/Art'
import { TasksModal } from '../components/TasksModal'
import { useStore } from '../store'
import { fmt, fmtTime } from '../engine/analysis'
import { ENV_NAMES } from '../engine/menuEnv'
import { ACCEPT_ATTR, FORMAT_CHIPS, isAcceptedFile } from '../engine/audioFormats'
import { LEVELS, TASKS } from '../engine/progression'
import { useProgress } from '../engine/progressionStore'

// The limits are the ones the analysis service enforces (see the note under the drop zone); they are checked here only to answer immediately.
const MAX_BYTES = 100 * 1024 * 1024
const FORMATS = FORMAT_CHIPS
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)

type Picked = { name: string; bytes: number; duration: number | null }

/** The length of an audio file as the browser reports it: read from the file's own header through an <audio> element, never estimated. */
function readDuration(f: File): Promise<number | null> {
  return new Promise(res => {
    const url = URL.createObjectURL(f), a = new Audio()
    const done = (v: number | null) => { URL.revokeObjectURL(url); a.src = ''; res(v) }
    const t = window.setTimeout(() => done(null), 4000)
    a.preload = 'metadata'
    a.onloadedmetadata = () => { window.clearTimeout(t); done(Number.isFinite(a.duration) ? a.duration : null) }
    a.onerror = () => { window.clearTimeout(t); done(null) }
    a.src = url
  })
}

const ago = (iso: string) => {
  const t = Date.parse(iso); if (!Number.isFinite(t)) return ''
  const m = Math.max(0, Math.round((Date.now() - t) / 60000))
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24); return d < 30 ? `${d} d ago` : new Date(t).toLocaleDateString()
}

function Logo() {
  return (
    <div className="logo" aria-label="Samba Beatmaster">
      <div className="logo-mark" aria-hidden="true">
        <i className="r r1" /><i className="r r2" /><i className="r r3" />
        <AudioLines size={34} strokeWidth={1.6} />
      </div>
      <h1 className="logo-word"><span className="lw1">SAMBA</span><span className="lw2">BEATMASTER</span></h1>
      <p className="logo-tag">Music intelligence &amp; rhythm engine</p>
    </div>
  )
}

export function HomePage() {
  const { analyseFile, library, openTrack, track, result, backendUp, setPage, busy, error, theme } = useStore()
  const { progress, completedCount, level, nextLevel } = useProgress()
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [tasksOpen, setTasksOpen] = useState(false)
  const nextTasks = TASKS.filter(t => !progress.completed[t.id]).slice(0, 3)
  const pct = Math.min(100, Math.round((completedCount / TASKS.length) * 100))
  const [picked, setPicked] = useState<Picked | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { if (!busy) return; const t = window.setInterval(() => setNow(Date.now()), 500); return () => window.clearInterval(t) }, [busy])

  const pick = (f?: File | null) => {
    if (!f) return
    setProblem(null)
    if (!isAcceptedFile(f.name, f.type)) { setPicked(null); setProblem(`${f.name} is not a supported audio file. Use ${FORMATS.join(', ')}.`); return }
    if (f.size > MAX_BYTES) { setPicked({ name: f.name, bytes: f.size, duration: null }); setProblem(`${f.name} is ${size(f.size)}; the limit is 100 MB.`); return }
    setPicked({ name: f.name, bytes: f.size, duration: null })
    void readDuration(f).then(d => setPicked(p => (p && p.name === f.name ? { ...p, duration: d } : p)))
    void analyseFile(f)
  }

  const analysing = busy?.kind === 'analysing'
  const elapsed = busy ? Math.max(0, Math.round((now - busy.since) / 1000)) : 0
  const steps = [
    { icon: Upload, title: 'Load song', sub: track ? track.meta.name : 'MP3 · MPEG · WAV · FLAC', done: !!track, go: () => input.current?.click() },
    { icon: Waves, title: 'Analyse', sub: track ? `${fmt(track.meta.bpm, 1)} BPM · ${track.meta.beats} beats` : 'Beats and energy', done: !!track, go: () => setPage('analyse') },
    { icon: Gamepad2, title: 'Play', sub: result ? `Last run ${result.score.toLocaleString()}` : 'Four lanes', done: !!result, go: () => setPage('play') },
    { icon: BarChart3, title: 'Results', sub: result ? `Grade ${result.grade} · ${fmt(result.accuracy, 1)}%` : 'Your performance', done: !!result, go: () => setPage('results') },
  ]
  const shownProblem = problem ?? (!busy ? error : null)

  return (
    <div className="home2">
      <section className="home-hero">
        <Logo />
        <span className="env-pill"><i />{ENV_NAMES[theme]}</span>
      </section>

      <ol className="flow" aria-label="Workflow">
        {steps.map((s, i) => (
          <li key={s.title} className={s.done ? 'done' : ''} style={{ ['--i' as string]: i }}>
            <button onClick={s.go}>
              <span className="flow-node"><s.icon size={22} />{s.done && <em><Check size={11} strokeWidth={3} /></em>}</span>
              <span className="flow-text"><b><span className="flow-n">0{i + 1}</span>{s.title}</b><small>{s.sub}</small></span>
            </button>
          </li>
        ))}
      </ol>

      <div className="home-cols">
        <section className={`station glass ${over ? 'over' : ''} ${busy ? 'working' : ''} ${shownProblem ? 'bad' : ''}`}
          onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={e => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]) }}>
          <header><span className="eyebrow">Import station</span><span className="formats">{FORMATS.map(f => <i key={f}>{f}</i>)}</span></header>
          <div className="station-body">
            <div className="station-icon" aria-hidden="true">{busy ? <Waves size={38} strokeWidth={1.4} /> : <Upload size={38} strokeWidth={1.4} />}<i /></div>
            <div className="station-copy">
              {busy ? (
                <>
                  <h2>{analysing ? 'Analysing' : 'Opening'} <span className="nowrap">{busy.name}</span></h2>
                  <div className="bar" role="progressbar" aria-label={analysing ? 'Analysing' : 'Opening'}><i /></div>
                  <p className="muted small">{analysing ? 'Decoding audio, tracking beats, measuring energy. A 3-minute song usually takes 10–40 seconds.' : 'Loading the saved analysis and audio.'} · {elapsed}s</p>
                </>
              ) : shownProblem ? (
                <>
                  <h2 className="bad-t"><AlertTriangle size={20} /> Could not load that file</h2>
                  <p className="small" role="alert">{shownProblem}</p>
                </>
              ) : (
                <>
                  <h2>Drop a song to begin</h2>
                  <p className="muted small">Drag an audio file onto this panel, or browse for one.</p>
                </>
              )}
              {picked && (
                <div className="file-chip"><FileAudio size={16} /><b>{picked.name}</b><span>{size(picked.bytes)}</span><span>{picked.duration != null ? fmtTime(picked.duration) : busy || !problem ? 'reading length…' : ''}</span></div>
              )}
              {!busy && !shownProblem && track && (
                <div className="ok-chip"><Check size={15} strokeWidth={3} /> Loaded: <b>{track.meta.name}</b> · {track.meta.builtin ? 'built-in demo' : fmtTime(track.meta.duration)}</div>
              )}
              <div className="row">
                <button className="btn primary" disabled={!!busy} onClick={() => input.current?.click()}>Browse files</button>
                {track && <button className="btn" onClick={() => setPage('analyse')}>Open analysis</button>}
              </div>
              <input ref={input} type="file" accept={ACCEPT_ATTR} hidden onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }} />
            </div>
          </div>
          <footer>Analysed on this computer. Files up to 100 MB and 30 minutes are accepted; the first 10 minutes are analysed and played. The file is kept in your local library until you delete it.</footer>
          {backendUp === false && <p className="warn small station-warn">Analysis engine is offline. Start it with run_web.sh (or run_web.bat), then reload.</p>}
        </section>

        <section className="recent2 glass">
          <header><span className="eyebrow">Recent analysis</span>{library.length > 0 && <button className="link" onClick={() => setPage('library')}>Library ({library.length})</button>}</header>
          {library.length === 0 && <p className="muted">Nothing analysed yet.</p>}
          <ul>
            {library.slice(0, 5).map(m => (
              <li key={m.id}>
                <button className="recent-main" onClick={() => void openTrack(m.id, 'analyse')}>
                  <ArtTile seed={m.id} />
                  <span>
                    <b>{m.name}</b>
                    <small>{fmt(m.bpm, 1)} BPM · {m.builtin ? 'built-in demo' : fmtTime(m.duration)} · {m.beats} beats</small>
                    <small className="st"><i className="ok" />Analysed{m.builtin ? '' : ` ${ago(m.analysed_at)}`}{m.best_grade ? ` · best ${m.best_grade}${m.best_score != null ? ` ${m.best_score.toLocaleString()}` : ''}` : ''}</small>
                  </span>
                </button>
                <button className="icon-btn" aria-label={`Play ${m.name}`} title="Play song" onClick={() => void openTrack(m.id, 'play')}><Play size={16} /></button>
                <button className="icon-btn" aria-label={`Battle ${m.name}`} title="Battle with this song" onClick={() => void openTrack(m.id, 'battle')}><Swords size={16} /></button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="home-journey">
        <section className="card journey-card">
          <div className="journey-head">
            <div>
              <small className="eyebrow">Your Rhythm Journey</small>
              <div className="journey-lvl">
                <Award size={20} style={{ color: level.color }} />
                <b style={{ color: level.color }}>{level.name}</b>
                <span className="muted small">· {level.tagline}</span>
              </div>
            </div>
            <button className="btn ghost" onClick={() => setTasksOpen(true)}>All tasks ({completedCount}/{TASKS.length})</button>
          </div>
          <div className="journey-tiers">
            {LEVELS.map(lv => (
              <span key={lv.id} className={`tier-chip ${completedCount >= lv.minTasks ? 'on' : ''}`} style={{ ['--tc' as string]: lv.color }}>
                {lv.name}
              </span>
            ))}
          </div>
          <div className="tm-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${pct}%`, background: `linear-gradient(90deg, #35e8ff, ${level.color})` }} />
          </div>
          <p className="muted small">
            {nextLevel
              ? `Complete ${nextLevel.minTasks - completedCount} more task${nextLevel.minTasks - completedCount === 1 ? '' : 's'} on any song you pick to reach ${nextLevel.name}.`
              : 'Mastery unlocked — every song is yours to command!'}
          </p>
          <ul className="journey-tasks">
            {(nextTasks.length ? nextTasks : TASKS.slice(-3)).map(t => {
              const done = !!progress.completed[t.id]
              return (
                <li key={t.id} className={done ? 'done' : ''}>
                  {done ? <CheckCircle2 size={15} /> : <Circle size={15} />}
                  <div><b>{t.title}</b><span className="muted small"> · {t.description}</span></div>
                </li>
              )
            })}
          </ul>
        </section>

        <section className="card memories-card">
          <div className="journey-head">
            <div>
              <small className="eyebrow">Musical Story</small>
              <h2><Heart size={16} /> Beat Memories</h2>
            </div>
            <button className="btn ghost" onClick={() => setPage('battle')}><Swords size={15} /> Play together</button>
          </div>
          {progress.moments.length === 0 ? (
            <p className="muted small">
              Upload any song you love, leave a personal note on its analysis page, or challenge a friend in Online Battle. Your rhythm memories gather here.
            </p>
          ) : (
            <ul className="moments-list">
              {progress.moments.slice(0, 4).map(m => (
                <li key={m.id} className="moment-item">
                  <span className="moment-ico" aria-hidden="true">
                    {m.kind === 'battle' ? <Swords size={14} /> : m.kind === 'play' ? <Play size={14} /> : <Waves size={14} />}
                  </span>
                  <div className="moment-copy">
                    <b>{m.songName}</b>
                    <span className="muted small">
                      {m.kind === 'analyse'
                        ? 'Analysed song ready for Play & Battle'
                        : `${m.kind === 'battle' ? (m.won ? 'Won Battle' : 'Online Battle') : 'Solo Play'} · ${(m.accuracy ?? 0).toFixed(1)}% · ${m.maxCombo ?? 0}× combo`}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <TasksModal open={tasksOpen} onClose={() => setTasksOpen(false)} />
    </div>
  )
}
