import { BarChart3, Heart, Play, Swords, Trash2 } from 'lucide-react'
import { ArtTile } from '../components/Art'
import { useStore } from '../store'
import { fmt, fmtTime } from '../engine/analysis'
import { bestStars } from '../engine/rewards'
import { useProgress } from '../engine/progressionStore'

export function LibraryPage() {
  const { library, libraryBytes, openTrack, removeTrack, backendUp } = useStore()
  const { progress } = useProgress()
  return (
    <div className="library">
      <header className="page-head"><div><h1>Library</h1><p className="muted">{library.length} track{library.length === 1 ? '' : 's'} · {(libraryBytes / 1048576).toFixed(1)} MB stored on this computer</p></div></header>
      {backendUp === false && <p className="warn">The analysis engine is offline, so the library cannot be listed.</p>}
      <div className="lib-grid">
        {library.map(m => {
          const note = progress.songNotes[m.id]
          return (
            <article key={m.id} className="lib-card">
              <ArtTile seed={m.id} size={64} />
              <div className="lib-info">
                <h3>{m.name}{bestStars(m.id) > 0 && <span className="lib-stars" aria-label={`${bestStars(m.id)} stars`}> {'★'.repeat(bestStars(m.id))}<i>{'★'.repeat(3 - bestStars(m.id))}</i></span>}</h3>
                <p className="muted small">{m.builtin ? 'Built-in synthetic demo (known tempo)' : `${fmtTime(m.duration)} · analysed ${m.analysed_at}`}</p>
                <p className="lib-stats"><span>{fmt(m.bpm, 1)} BPM</span><span>{m.beats} beats</span>{m.tap_bpm && <span>you tapped {fmt(m.tap_bpm, 1)}</span>}</p>
                {m.best_score != null && <p className="best">Best: {m.best_score.toLocaleString()} · {m.best_grade} · {fmt(m.best_accuracy, 1)}%</p>}
                {note && <p className="lib-note"><Heart size={12} /> <span>“{note}”</span></p>}
              </div>
              <div className="lib-actions">
                <button className="btn primary" onClick={() => void openTrack(m.id, 'play')}><Play size={15} /> Play</button>
                <button className="btn" onClick={() => void openTrack(m.id, 'battle')}><Swords size={15} /> Battle</button>
                <button className="btn" onClick={() => void openTrack(m.id, 'analyse')}><BarChart3 size={15} /> Analyse</button>
                {!m.builtin && <button className="icon-btn danger" aria-label={`Delete ${m.name}`} onClick={() => { if (confirm(`Delete "${m.name}" and its saved audio from this computer?`)) void removeTrack(m.id) }}><Trash2 size={15} /></button>}
              </div>
            </article>
          )
        })}
      </div>
    </div>
  )
}
