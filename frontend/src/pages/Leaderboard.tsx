import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Crown, RefreshCw, Trophy } from 'lucide-react'
import { useStore } from '../store'
import * as api from '../api'
import type { LbBoard, LbEntry, LbOption, LbPersonal } from '../api'
import { useProfile } from '../engine/profileStore'
import { CHART_VERSION, DIFF_LABEL, patternKey, sectionKey } from '../engine/leaderboard'
import type { SectionType } from '../engine/leaderboard'
import { fmtTime } from '../engine/analysis'
import type { Difficulty } from '../types'

type Tab = 'global' | 'song' | 'difficulty' | 'personal'
const TABS: [Tab, string][] = [['global', 'Global'], ['song', 'Per Song'], ['difficulty', 'Difficulty'], ['personal', 'Personal Best']]
const DIFFS: Difficulty[] = ['easy', 'normal', 'hard']
const patternLabel = (p: string) => (p === 'fixed' ? 'Fixed pattern' : `Pattern #${p.replace('seed-', '')}`)
const sectionLabel = (s: string) => { const m = /^hl-([\d.]+)-([\d.]+)$/.exec(s); return m ? `Highlight ${fmtTime(+m[1])}–${fmtTime(+m[2])}` : 'Full song' }

function Podium({ top }: { top: LbEntry[] }) {
  const order = [top[1], top[0], top[2]]                         // 2nd, 1st, 3rd: the winner stands in the middle
  return (
    <div className="lb-podium" role="list" aria-label="Top three">
      {order.map((e, i) => e ? (
        <div key={e.rank} role="listitem" className={`lb-pod p${e.rank} ${e.is_me ? 'me' : ''}`} style={{ ['--d' as string]: `${i * 0.08}s` }}>
          {e.rank === 1 && <Crown size={20} className="lb-crown" aria-hidden="true" />}
          <span className="lb-medal">{e.rank}</span>
          <b className="lb-pname" title={e.name}>{e.name}{e.is_me ? ' (you)' : ''}</b>
          <span className="lb-pscore">{e.rating != null ? `${e.rating.toFixed(1)} pts` : e.score.toLocaleString()}</span>
          <small className="muted">{e.accuracy.toFixed(1)}% · combo {e.max_combo}</small>
          <small className="muted lb-psong" title={e.song_name}>{e.song_name}</small>
        </div>
      ) : <div key={i} className="lb-pod empty" aria-hidden="true" />)}
    </div>
  )
}

function Row({ e, rated }: { e: LbEntry; rated: boolean }) {
  return (
    <li className={`lb-row ${e.is_me ? 'me' : ''}`}>
      <span className="lb-rank">#{e.rank}</span>
      <span className="lb-name" title={e.name}>{e.name}{e.is_me && <i className="lb-you">YOU</i>}</span>
      <span className="lb-song" title={e.song_name}>{e.song_name}<small className="muted"> · {DIFF_LABEL[e.difficulty as Difficulty] ?? e.difficulty}</small></span>
      <span className="lb-num"><small>{rated ? 'Best score' : 'Score'}</small>{e.score.toLocaleString()}</span>
      <span className="lb-num"><small>Accuracy</small>{e.accuracy.toFixed(1)}%</span>
      <span className="lb-num"><small>Combo</small>{e.max_combo}</span>
      {rated && <span className="lb-num lb-rating"><small>Rating</small>{e.rating?.toFixed(1)}</span>}
    </li>
  )
}

export function LeaderboardPage() {
  const { result, track, library, difficulty: gameDiff, mode: gameMode } = useStore()
  const { profile } = useProfile()
  const run = result && !result.auto ? result : null                   // open on the board of the run that was just finished
  const [tab, setTab] = useState<Tab>(run ? 'song' : 'global')
  const [sectionType, setSectionType] = useState<SectionType>(run?.highlight ? 'highlight' : 'full')
  const [diff, setDiff] = useState<Difficulty>(run?.difficulty ?? gameDiff)
  const [songId, setSongId] = useState<string>(run?.trackId ?? track?.meta.id ?? '')
  const [pattern, setPattern] = useState<string>(run ? patternKey(run.seed) : 'fixed')
  const [section, setSection] = useState<string>(run ? sectionKey(run.highlight) : '')
  const mode = run?.mode ?? gameMode
  const [options, setOptions] = useState<LbOption[]>([])
  const [board, setBoard] = useState<LbBoard | null>(null)
  const [personal, setPersonal] = useState<LbPersonal | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading')
  const [err, setErr] = useState('')
  const seq = useRef(0)

  const songs = useMemo(() => {
    const m = new Map<string, string>()
    library.forEach(l => m.set(l.id, l.name)); options.forEach(o => { if (!m.has(o.song_id)) m.set(o.song_id, o.song_name) })
    return [...m].map(([id, name]) => ({ id, name }))
  }, [library, options])
  const patterns = useMemo(() => ['fixed', ...new Set([pattern, ...options.map(o => o.pattern)].filter(p => p !== 'fixed'))], [options, pattern])
  const sections = useMemo(() => {
    const s = new Set(options.filter(o => o.song_id === songId && o.section_type === 'highlight').map(o => o.section)); if (section.startsWith('hl-')) s.add(section)
    return [...s]
  }, [options, songId, section])
  useEffect(() => { if (sectionType === 'highlight' && !section.startsWith('hl-') && sections[0]) setSection(sections[0]) }, [sectionType, section, sections])
  useEffect(() => { if (!songId && songs[0]) setSongId(songs[0].id) }, [songId, songs])

  const load = useCallback(async () => {
    const my = ++seq.current
    setState('loading'); setErr('')
    try {
      if (tab === 'personal') {
        if (!profile) throw new Error('Create a player profile first.')
        const [p, o] = await Promise.all([api.getPersonal(profile.id), api.getBoardOptions().catch(() => null)])
        if (my !== seq.current) return
        setPersonal(p); if (o) setOptions(o.boards)
      } else {
        const q = { kind: tab, section_type: sectionType, mode, pattern, chart_version: CHART_VERSION, player_id: profile?.id,
          difficulty: tab === 'global' ? undefined : diff, song_id: tab === 'song' ? songId : undefined, section: tab === 'song' && sectionType === 'highlight' ? section : undefined }
        if (tab === 'song' && (!songId || (sectionType === 'highlight' && !section.startsWith('hl-')))) { setBoard(null); setState('ok'); api.getBoardOptions().then(o => { if (my === seq.current) setOptions(o.boards) }).catch(() => undefined); return }
        const [b, o] = await Promise.all([api.getBoard(q), api.getBoardOptions().catch(() => null)])
        if (my !== seq.current) return
        setBoard(b); if (o) setOptions(o.boards)
      }
      setState('ok')
    } catch (e) {
      if (my !== seq.current) return
      const m = (e as Error).message
      setErr(m === 'Failed to fetch' ? 'The leaderboard server could not be reached. Start the backend (run_web) or check your connection.' : m); setState('error')
    }
  }, [tab, sectionType, mode, pattern, diff, songId, section, profile])
  useEffect(() => { void load() }, [load])

  const rated = tab !== 'song'
  const top = board?.entries.slice(0, 3) ?? []
  const rest = board?.entries.slice(3) ?? []
  const meOutside = board?.me && board.me.rank > (board.entries.length)
  return (
    <div className="lb">
      <header className="page-head">
        <div><h1><Trophy size={22} style={{ verticalAlign: '-3px', color: 'var(--gold)' }} /> Leaderboard</h1>
          <p className="muted">{api.LEADERBOARD_SHARED ? 'Shared server rankings.' : 'This computer’s server only: scores are shared with others only when everyone connects to the same deployed server.'}</p></div>
        <button className="btn" onClick={() => void load()} disabled={state === 'loading'} aria-label="Refresh leaderboard"><RefreshCw size={15} className={state === 'loading' ? 'lb-spin' : ''} /> Refresh</button>
      </header>

      <div className="lb-filters">
        <div className="seg" role="tablist" aria-label="Leaderboard view">{TABS.map(([id, l]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{l}</button>)}</div>
        {tab !== 'personal' && <div className="seg" aria-label="Run type">{(['full', 'highlight'] as SectionType[]).map(t => <button key={t} className={sectionType === t ? 'on' : ''} onClick={() => setSectionType(t)}>{t === 'full' ? 'Full song' : 'Highlight'}</button>)}</div>}
        {(tab === 'difficulty' || tab === 'song') && <div className="seg" aria-label="Difficulty">{DIFFS.map(d => <button key={d} className={diff === d ? 'on' : ''} onClick={() => setDiff(d)}>{DIFF_LABEL[d]}</button>)}</div>}
        {tab === 'song' && <select className="lb-select" value={songId} onChange={e => setSongId(e.target.value)} aria-label="Song">{songs.length === 0 && <option value="">No songs yet</option>}{songs.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        {tab === 'song' && sectionType === 'highlight' && <select className="lb-select" value={section} onChange={e => setSection(e.target.value)} aria-label="Highlight section">{sections.length === 0 && <option value="">No Highlight scores yet</option>}{sections.map(s => <option key={s} value={s}>{sectionLabel(s)}</option>)}</select>}
        {tab !== 'personal' && <select className="lb-select" value={pattern} onChange={e => setPattern(e.target.value)} aria-label="Pattern">{patterns.map(p => <option key={p} value={p}>{patternLabel(p)}</option>)}</select>}
      </div>
      {tab !== 'personal' && <p className="muted small lb-note">
        {tab === 'song' ? 'Only runs of this exact song, difficulty, chart and section are compared.' : 'Global and Difficulty rank by rating: for each song you played, 100 × your score ÷ the best score on that same song, difficulty and section, added up.'}
        {' '}{patternLabel(pattern)}: {pattern === 'fixed' ? 'the same chart for everyone.' : 'only runs of this exact seeded pattern.'} Full-song and Highlight scores are never mixed.</p>}

      {state === 'loading' && <div className="lb-state" role="status"><div className="spinner" /><p className="muted">Loading rankings…</p></div>}
      {state === 'error' && <div className="lb-state" role="alert"><p className="warn">{err}</p><button className="btn primary" onClick={() => void load()}>Try again</button></div>}

      {state === 'ok' && tab === 'personal' && (personal && personal.records.length ? (
        <>
          {personal.best && <section className="card lb-me"><small className="eyebrow">Your highest score</small>
            <div className="lb-me-grid"><b className="lb-big">{personal.best.score.toLocaleString()}</b>
              <span>Rank <b>#{personal.best.rank}</b> of {personal.best.total}</span><span>{personal.best.accuracy.toFixed(1)}% accuracy</span><span>Best combo {personal.best.max_combo}</span>
              <span>{personal.best.song_name} · {DIFF_LABEL[personal.best.difficulty as Difficulty] ?? personal.best.difficulty} · {sectionLabel(personal.best.section)}</span></div></section>}
          <ul className="lb-list" aria-label="Your records">{personal.records.map((r, i) => (
            <li key={i} className="lb-row me-rec"><span className="lb-rank">#{r.rank}<small className="muted"> /{r.total}</small></span>
              <span className="lb-name" title={r.song_name}>{r.song_name}</span>
              <span className="lb-song"><small className="muted">{DIFF_LABEL[r.difficulty as Difficulty] ?? r.difficulty} · {sectionLabel(r.section)} · {patternLabel(r.pattern)}{r.mode !== 'normal' ? ` · ${r.mode}-time` : ''}</small></span>
              <span className="lb-num"><small>Score</small>{r.score.toLocaleString()}</span><span className="lb-num"><small>Accuracy</small>{r.accuracy.toFixed(1)}%</span><span className="lb-num"><small>Combo</small>{r.max_combo}</span></li>))}</ul>
        </>
      ) : <div className="lb-state"><p><b>No saved scores yet.</b></p><p className="muted">Finish a song (not Auto-play) and your best result appears here.</p></div>)}

      {state === 'ok' && tab !== 'personal' && (board && board.entries.length ? (
        <>
          {board.me && <section className="card lb-me" aria-label="Your ranking"><small className="eyebrow">Your ranking</small>
            <div className="lb-me-grid"><b className="lb-big">#{board.me.rank}</b><span>of {board.total_players} player{board.total_players === 1 ? '' : 's'}</span>
              <span>Best {board.me.score.toLocaleString()}</span><span>{board.me.accuracy.toFixed(1)}%</span><span>Combo {board.me.max_combo}</span>{board.me.rating != null && <span>{board.me.rating.toFixed(1)} pts</span>}</div></section>}
          {!board.me && profile && <p className="muted small lb-note">You have no score on this board yet.</p>}
          <Podium top={top} />
          <ol className="lb-list" start={4} aria-label="Ranked players">{rest.map(e => <Row key={e.rank} e={e} rated={rated} />)}
            {meOutside && board.me && <><li className="lb-gap" aria-hidden="true">⋯</li><Row e={board.me} rated={rated} /></>}</ol>
        </>
      ) : <div className="lb-state"><p><b>No scores on this board yet.</b></p><p className="muted">{tab === 'song' && !songId ? 'Pick a song above.' : 'Be the first: finish a run that matches these filters.'}</p></div>)}
    </div>
  )
}
