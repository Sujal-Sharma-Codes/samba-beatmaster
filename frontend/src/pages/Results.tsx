import { useEffect, useMemo, useState } from 'react'
import { Award, Download, Heart, RotateCcw, Swords, Trophy, Waves } from 'lucide-react'
import { useStore } from '../store'
import { LANES, weightedAccuracy, GRADES, GRADE_COLOR, emptyCounts } from '../engine/game'
import { fmt, fmtTime, mean, median, sectionAccuracy, std } from '../engine/analysis'
import { INTENSITY_COLORS } from '../components/Charts'
import { lanesFor } from '../engine/themes'
import { rewardFor, BADGES } from '../engine/rewards'
import { TASKS } from '../engine/progression'
import { useProgress } from '../engine/progressionStore'
import { describeRunMoment } from '../engine/vibe'
import { engine } from '../engine/audio'
import { useSubmitState, leaderboardSubmit } from '../engine/leaderboardStore'
import { patternKey } from '../engine/leaderboard'
import { LEADERBOARD_SHARED } from '../api'


/** Counts a number up from 0 (about 1.2 s) so the score "lands". Shows the final value at once with reduced motion. */
function useCountUp(target: number, ms = 1200) {
  const [v, setV] = useState(0)
  useEffect(() => {
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced || target <= 0) { setV(target); return }
    let raf = 0; const t0 = performance.now()
    const tick = (now: number) => { const k = Math.min(1, (now - t0) / ms); setV(Math.round(target * (1 - Math.pow(1 - k, 3)))); if (k < 1) raf = requestAnimationFrame(tick) }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return v
}

/** A short burst of confetti for a strong run. Pure CSS, removed after a few seconds, off with reduced motion. */
function Confetti() {
  const [on, setOn] = useState(true)
  useEffect(() => { const t = setTimeout(() => setOn(false), 4500); return () => clearTimeout(t) }, [])
  const bits = useMemo(() => Array.from({ length: 36 }, (_, i) => ({ x: (i * 97) % 100, d: (i % 9) * 0.07, s: 6 + (i % 4) * 2, c: ['#35e8ff', '#ff4fc8', '#ffe14d', '#7cff9b', '#a66cff'][i % 5], r: (i * 53) % 360 })), [])
  if (!on) return null
  return <div className="confetti" aria-hidden="true">{bits.map((b, i) => <i key={i} style={{ left: `${b.x}%`, width: b.s, height: b.s * 1.6, background: b.c, animationDelay: `${b.d}s`, transform: `rotate(${b.r}deg)` }} />)}</div>
}

function Ring({ pct, grade, score }: { pct: number; grade: string; score: number }) {
  const C = 2 * Math.PI * 84
  const shown = useCountUp(score)
  return (
    <div className="score-ring">
      <svg viewBox="0 0 200 200">
        <defs><linearGradient id="ring" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style={{ stopColor: 'var(--ring-a, #35e8ff)' }} /><stop offset="1" style={{ stopColor: 'var(--ring-b, #ff4fc8)' }} /></linearGradient></defs>
        <circle cx="100" cy="100" r="84" className="track" />
        <circle cx="100" cy="100" r="84" className="fill" stroke="url(#ring)" style={{ strokeDasharray: C, strokeDashoffset: C * (1 - pct / 100) }} />
      </svg>
      <div><small>SCORE</small><b>{shown.toLocaleString()}</b><span className={`grade g-${grade} stamp`}>{grade}</span></div>
    </div>
  )
}

function Rewards({ r }: { r: import('../types').RunResult }) {
  const rw = useMemo(() => rewardFor(r), [r])
  useEffect(() => {
    const ts: number[] = []
    for (let i = 0; i < rw.stars; i++) ts.push(window.setTimeout(() => { try { engine.keyTone(i + 1, 25 + i * 25) } catch { /* audio not ready */ } }, 1300 + i * 260))
    return () => ts.forEach(clearTimeout)
  }, [rw])
  const shownBadges = BADGES.filter(b => rw.earned.includes(b.id))
  return (
    <div className="rewards">
      <div className="stars" role="img" aria-label={`${rw.stars} of 3 stars`}>
        {[0, 1, 2].map(i => <span key={i} className={i < rw.stars ? 'star on' : 'star'} style={{ animationDelay: `${1.2 + i * 0.26}s` }}>★</span>)}
      </div>
      {rw.newBest && <span className="newbest">NEW BEST!</span>}
      {rw.newBest && r.seed != null && <span className="muted small">Pattern #{r.seed} saved: replay it from the Play page.</span>}
      {shownBadges.length > 0 && <div className="badges">{shownBadges.map(b => <span key={b.id} className={rw.newBadges.includes(b.id) ? 'badge-chip new' : 'badge-chip'} title={b.hint}>{b.icon} {b.name}{rw.newBadges.includes(b.id) ? ' · NEW' : ''}</span>)}</div>}
    </div>
  )
}

/** One line about this run's leaderboard submission (saved / improved / error with retry). Only real, completed runs are ever sent. */
function LeaderboardStatus({ r }: { r: import('../types').RunResult }) {
  const st = useSubmitState(r.runId)
  if (r.auto || !st) return null
  if (st.phase === 'sending') return <p className="muted small" role="status">Saving to the leaderboard…</p>
  if (st.phase === 'error') return <p className="warn small" role="status">Not saved to the leaderboard: {st.message} {st.retryable && <button className="btn ghost" onClick={() => void leaderboardSubmit.submit(r)}>Retry</button>}</p>
  const where = r.highlight ? 'Highlight' : 'full-song'
  return <p className="muted small" role="status">{st.duplicate ? 'Already on the leaderboard.' : st.improved ? 'New personal best saved to the leaderboard!' : 'Saved. Your earlier score on this board is higher, so it stays.'}
    {st.rank != null && <> Rank <b>#{st.rank}</b> of {st.total} on this {where} board ({patternKey(r.seed) === 'fixed' ? 'fixed pattern' : `pattern #${r.seed}`}).</>}
    {!LEADERBOARD_SHARED && ' Local server: only players using this computer’s server see these rankings.'}
    {r.seed != null && ' Choose “Fixed” pattern variety in Settings to compete on the shared fixed-pattern board.'}</p>
}

export function ResultsPage() {
  const { result: r, setPage, track, theme } = useStore()
  const { level, completedCount, nextLevel } = useProgress()
  const laneCols = lanesFor(theme)                 // the lane colours of the chosen gameplay environment
  const data = useMemo(() => {
    if (!r) return null
    const js = r.judgements
    const offs = js.map(j => j.offsetMs).filter((x): x is number => x != null)
    const lim = r.difficulty === 'easy' ? 180 : r.difficulty === 'normal' ? 150 : 120
    const bin = 10, nb = Math.ceil((2 * lim) / bin)
    const hist = new Array(nb).fill(0)
    offs.forEach(o => { const k = Math.min(nb - 1, Math.max(0, Math.floor((o + lim) / bin))); hist[k]++ })
    const lanes = [0, 1, 2, 3].map(l => ({ l, acc: weightedAccuracy(js.filter(j => j.lane === l)), n: js.filter(j => j.lane === l).length }))
    const sec = sectionAccuracy(js, r.segments, r.duration)
    return { offs, lim, bin, hist, lanes, sec, mu: mean(offs), sigma: std(offs), med: median(offs) }
  }, [r])

  if (!r || !data) {
    return <div className="empty"><h1>No results yet</h1><p>Finish a run on the Play page and your results appear here.</p><button className="btn primary" onClick={() => setPage('play')}>Go to Play</button></div>
  }
  const c = emptyCounts()
  r.judgements.forEach(j => { c[j.grade]++ })
  const n = r.judgements.length || 1
  const pct = (k: number) => `${k} (${((100 * k) / n).toFixed(1)}%)`

  const exportCsv = () => {
    const rows = ['note_id,lane,note_time_s,offset_ms,grade', ...r.judgements.map(j => `${j.id},${LANES[j.lane]},${j.noteTime.toFixed(3)},${j.offsetMs == null ? '' : j.offsetMs.toFixed(1)},${j.grade}`)]
    const url = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }))
    const a = document.createElement('a'); a.href = url; a.download = `${r.name.replace(/[^\w-]+/g, '_')}_${r.difficulty}${r.seed == null ? '' : `_pattern${r.seed}`}${r.auto ? '_demo-bot' : ''}.csv`; a.click(); URL.revokeObjectURL(url)
  }

  // histogram geometry
  const W = 520, H = 190, pl = 34, pb = 24, mx = Math.max(1, ...data.hist)
  const bw = (W - pl) / data.hist.length
  const gauss = (x: number) => Math.exp(-0.5 * ((x - data.mu) / (data.sigma || 1)) ** 2)
  const curve = data.hist.length && Number.isFinite(data.sigma)
    ? Array.from({ length: 60 }, (_, i) => { const ms = -data.lim + (i / 59) * 2 * data.lim; return `${pl + ((ms + data.lim) / (2 * data.lim)) * (W - pl)},${H - pb - gauss(ms) * (H - pb - 8) * (Math.max(...data.hist) / mx)}` }).join(' ')
    : ''

  // section line chart
  const SW = 640, SH = 190, sl = 38, sb = 24
  const pts = data.sec.bins.filter(b => b.acc != null)
  const sx = (t: number) => sl + (t / r.duration) * (SW - sl - 8)
  const sy = (v: number) => 8 + (1 - v / 100) * (SH - sb - 8)

  return (
    <div className="results">
      {r.accuracy >= 85 && <Confetti />}
      <header className="page-head">
        <div><h1>Results: {r.name}</h1><p className="muted">{r.difficulty[0].toUpperCase() + r.difficulty.slice(1)} · {r.mode === 'normal' ? 'detected tempo' : `${r.mode}-time chart`} · {r.judgements.length} notes · {r.seed == null ? 'fixed pattern' : `pattern #${r.seed}`}</p></div>
        <Rewards r={r} />
        {r.auto && <span className="badge warn">Auto-play demo: simulated player, not a real score</span>}
      </header>

      <div className="results-top">
        <Ring pct={r.accuracy} grade={r.grade} score={r.score} />
        <div className="stat-col">
          <div className="stat"><small>Accuracy</small><b>{r.accuracy.toFixed(2)}%</b></div>
          <div className="stat"><small>Max combo</small><b>{r.maxCombo}</b></div>
          <ul className="grade-list">
            {GRADES.map(gr => <li key={gr} style={{ color: GRADE_COLOR[gr] }}><span>{gr[0] + gr.slice(1).toLowerCase()}</span><b>{pct(c[gr])}</b></li>)}
          </ul>
        </div>
        <section className="card timing">
          <header><h3>Timing deviation (ms)</h3>
            <span className="stat-chip">{data.offs.length ? <>μ = {data.mu.toFixed(1)} ms<br />σ = {fmt(data.sigma, 1)} ms</> : 'No hits'}</span></header>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Histogram of hit timing errors">
            {[0, 0.5, 1].map(k => <line key={k} x1={pl} x2={W} y1={H - pb - k * (H - pb - 8)} y2={H - pb - k * (H - pb - 8)} className="gridline" />)}
            {data.hist.map((v, i) => <rect key={i} x={pl + i * bw + 1} width={bw - 2} y={H - pb - (v / mx) * (H - pb - 8)} height={(v / mx) * (H - pb - 8)} className="bar" />)}
            {curve && <polyline points={curve} className="curve" />}
            <line x1={pl + (W - pl) / 2} x2={pl + (W - pl) / 2} y1="6" y2={H - pb} className="zero" />
            {[-data.lim, -data.lim / 2, 0, data.lim / 2, data.lim].map(v => <text key={v} x={pl + ((v + data.lim) / (2 * data.lim)) * (W - pl)} y={H - 6} textAnchor={v === data.lim ? 'end' : 'middle'}>{Math.round(v)}</text>)}
            <text x="4" y="14">{mx}</text>
          </svg>
          <p className="muted small">Negative = early, positive = late. {data.offs.length >= 30 && !r.auto
            ? `You hit a median of ${Math.abs(data.med).toFixed(0)} ms ${data.med > 0 ? 'late' : 'early'}${Math.abs(data.med) >= 15 ? `; try a timing offset of ${Math.round(data.med)} ms in Settings.` : ', which is well within normal variation.'}`
            : 'The curve is a normal distribution fitted to your hits.'}</p>
        </section>
      </div>

      <div className="results-bottom">
        <section className="card"><header><h3>Lane-wise accuracy</h3></header>
          <ul className="lane-acc">{data.lanes.map(l => (
            <li key={l.l}><span className="keycap" style={{ borderColor: laneCols[l.l], color: laneCols[l.l] }}>{LANES[l.l]}</span>
              <div className="bar-track"><i style={{ width: `${l.acc}%`, background: `linear-gradient(90deg, ${laneCols[l.l]}, #fff3)` }} /></div><b>{l.n ? `${l.acc.toFixed(1)}%` : '—'}</b></li>))}</ul>
        </section>

        <section className="card"><header><h3>Song section performance</h3></header>
          <svg viewBox={`0 0 ${SW} ${SH}`} role="img" aria-label="Accuracy over the length of the song">
            {data.sec.bySeg.map((s, i) => <rect key={i} x={sx(s.start)} width={Math.max(0, sx(s.end) - sx(s.start))} y={8} height={SH - sb - 8} fill={INTENSITY_COLORS[s.label] ?? '#888'} opacity=".13" />)}
            {[0, 25, 50, 75, 100].map(v => <g key={v}><line x1={sl} x2={SW - 8} y1={sy(v)} y2={sy(v)} className="gridline" /><text x={sl - 6} y={sy(v) + 4} textAnchor="end">{v}%</text></g>)}
            {pts.length > 1 && <polyline className="curve line" points={pts.map(b => `${sx((b.start + b.end) / 2)},${sy(b.acc!)}`).join(' ')} />}
            {pts.map((b, i) => <circle key={i} cx={sx((b.start + b.end) / 2)} cy={sy(b.acc!)} r="3.2" className="dot"><title>{fmtTime(b.start)}–{fmtTime(b.end)}: {b.acc!.toFixed(0)}% ({b.n} notes)</title></circle>)}
            {[0, 0.25, 0.5, 0.75, 1].map(k => <text key={k} x={sx(k * r.duration)} y={SH - 6} textAnchor={k === 1 ? 'end' : 'middle'}>{fmtTime(k * r.duration)}</text>)}
          </svg>
          <p className="muted small">Accuracy in 20-second windows. Background colour = the K-Means intensity level of that part of the song.</p>
        </section>
      </div>

      {!r.auto && (() => {
        const moment = describeRunMoment(r)
        return (
          <section className="card reflection-card">
            <div className="ref-row">
              <div className="ref-copy">
                <small className="eyebrow">Session Reflection</small>
                <h3><Heart size={15} style={{ color: 'var(--mag)' }} /> {moment.headline}</h3>
                <p className="muted small">{moment.message}</p>
              </div>
              <div className="ref-lvl" style={{ ['--lvl-col' as string]: level.color }}>
                <Award size={18} style={{ color: level.color }} />
                <div>
                  <b style={{ color: level.color }}>{level.name}</b>
                  <span className="muted small">
                    {completedCount}/{TASKS.length} tasks{nextLevel ? ` · ${nextLevel.minTasks - completedCount} to ${nextLevel.name}` : ' · Mastery'}
                  </span>
                </div>
              </div>
            </div>
          </section>
        )
      })()}

      <div className="results-actions" style={{ flexDirection: 'column', alignItems: 'center' }}><LeaderboardStatus r={r} /></div>
      <div className="results-actions">
        <button className="btn" onClick={() => setPage('play')}><RotateCcw size={16} /> Play again</button>
        <button className="btn" onClick={() => setPage('leaderboard')}><Trophy size={16} /> Leaderboard</button>
        <button className="btn" onClick={() => setPage('battle')}><Swords size={16} /> Battle this song</button>
        <button className="btn" onClick={() => setPage('analyse')}><Waves size={16} /> Analyse {track?.analysis.song.name ?? 'song'}</button>
        <button className="btn" onClick={exportCsv}><Download size={16} /> Export results (CSV)</button>
      </div>
    </div>
  )
}
