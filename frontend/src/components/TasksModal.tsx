import { useEffect } from 'react'
import { Award, CheckCircle2, Circle, Heart, Sparkles, Swords, Trophy, X } from 'lucide-react'
import { LEVELS, TASKS } from '../engine/progression'
import { useProgress } from '../engine/progressionStore'

export function TasksModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { progress, completedCount, level, nextLevel } = useProgress()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const pct = Math.min(100, Math.round((completedCount / TASKS.length) * 100))

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="tasks-modal-title" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="card tasks-modal">
        <header className="tm-head">
          <div className="tm-title">
            <Award size={20} style={{ color: level.color }} />
            <div>
              <h2 id="tasks-modal-title">Player Progression &amp; Tasks</h2>
              <p className="muted small">Tasks work on any song you upload, analyse, play, or battle with.</p>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close progression modal"><X size={18} /></button>
        </header>

        <section className="tm-hero" style={{ ['--lvl-col' as string]: level.color, ['--lvl-glow' as string]: level.glow }}>
          <div className="tm-lvl-row">
            <div>
              <small className="muted">CURRENT LEVEL</small>
              <div className="tm-lvl-name">
                <b style={{ color: level.color }}>{level.name}</b>
                <span className="muted small">· {level.tagline}</span>
              </div>
            </div>
            <div className="tm-count">
              <b>{completedCount}</b>
              <span className="muted"> / {TASKS.length} tasks</span>
            </div>
          </div>
          <div className="tm-ladder" aria-label="Level ladder">
            {LEVELS.map(lv => {
              const reached = completedCount >= lv.minTasks
              const active = lv.id === level.id
              return (
                <div key={lv.id} className={`tm-tier ${reached ? 'reached' : ''} ${active ? 'current' : ''}`} style={{ ['--tc' as string]: lv.color }}>
                  <b>{lv.name}</b>
                  <small>{lv.minTasks}+ tasks</small>
                </div>
              )
            })}
          </div>
          <div className="tm-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${pct}%`, background: `linear-gradient(90deg, #35e8ff, ${level.color})` }} />
          </div>
          <p className="muted small">
            {nextLevel
              ? `${nextLevel.minTasks - completedCount} more task${nextLevel.minTasks - completedCount === 1 ? '' : 's'} to unlock ${nextLevel.name}.`
              : 'Mastery tier unlocked — every song you pick is yours to command!'}
          </p>
        </section>

        <div className="tm-stats">
          <div><small>SONGS ANALYSED</small><b>{progress.songsAnalysed.length}</b></div>
          <div><small>SONGS PLAYED</small><b>{progress.songsPlayed.length}</b></div>
          <div><small>SOLO RUNS</small><b>{progress.runsCompleted}</b></div>
          <div><small>BATTLES (WON)</small><b>{progress.battlesCompleted} ({progress.battlesWon})</b></div>
          <div><small>BEST COMBO</small><b>{progress.bestComboEver}×</b></div>
          <div><small>BEST ACCURACY</small><b>{progress.bestAccuracyEver.toFixed(1)}%</b></div>
        </div>

        <section className="tm-sec">
          <h3>Tasks (any song counts)</h3>
          <ul className="task-list">
            {TASKS.map(t => {
              const done = progress.completed[t.id]
              return (
                <li key={t.id} className={`task-item ${done ? 'done' : ''}`}>
                  <span className="task-ico" aria-hidden="true">
                    {done ? <CheckCircle2 size={18} /> : <Circle size={18} />}
                  </span>
                  <div className="task-body">
                    <div className="task-top">
                      <b>{t.title}</b>
                      <span className="badge">{t.tierHint}</span>
                    </div>
                    <p className="muted small">{t.description}</p>
                    {done?.songName && <small className="task-song">Completed on “{done.songName}”</small>}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>

        {progress.moments.length > 0 && (
          <section className="tm-sec">
            <h3><Heart size={15} /> Beat Memories</h3>
            <ul className="moments-list">
              {progress.moments.slice(0, 5).map(m => (
                <li key={m.id} className="moment-item">
                  <span className="moment-ico" aria-hidden="true">
                    {m.kind === 'battle' ? <Swords size={14} /> : m.kind === 'play' ? <Trophy size={14} /> : <Sparkles size={14} />}
                  </span>
                  <div className="moment-copy">
                    <b>{m.songName}</b>
                    <span className="muted small">
                      {m.kind === 'analyse'
                        ? 'Analysed & added to your music story'
                        : `${m.kind === 'battle' ? (m.won ? 'Battle victory' : 'Online Battle') : 'Solo Play'} · ${(m.accuracy ?? 0).toFixed(1)}% · ${m.maxCombo ?? 0}× max combo`}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}
