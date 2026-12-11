/** Online Battle results charts. Plain SVG/CSS (no chart library); every figure drawn here is also written out as text next to it. */
import { GRADE_COLOR } from '../engine/grades'
import { CHART } from '../engine/appearance'
import { TIERS, TIER_LABEL, scoreSeries } from '../engine/battleResults'
import type { ResultRow } from '../engine/battleNet'

export const SIDE_COLOR: string[] = CHART.side        // left (host) / right (guest): the same on both devices

export type Duel = { label: string; a: number; b: number; fmt?: (x: number) => string; better: 'high' | 'low' }

/** Pairs of bars per metric. The player who did better on that metric is drawn at full strength. */
export function DuelBars({ rows, names }: { rows: Duel[]; names: [string, string] }) {
  return (
    <div className="duel-bars">
      <div className="duel-legend"><span style={{ ['--c' as string]: SIDE_COLOR[0] }}><i />{names[0]}</span><span style={{ ['--c' as string]: SIDE_COLOR[1] }}><i />{names[1]}</span></div>
      {rows.map(r => {
        const max = Math.max(r.a, r.b, 1e-9)
        const f = r.fmt ?? ((x: number) => String(x))
        const lead = r.a === r.b ? -1 : (r.better === 'high' ? r.a > r.b : r.a < r.b) ? 0 : 1
        return (
          <div key={r.label} className="duel-row">
            <div className="duel-label">{r.label}</div>
            {[r.a, r.b].map((v, i) => (
              <div key={i} className={`duel-line${lead === i ? ' lead' : ''}`}>
                <div className="duel-track"><i style={{ width: `${Math.max(v > 0 ? 2 : 0, (100 * v) / max)}%`, background: SIDE_COLOR[i] }} /></div>
                <b>{f(v)}</b>
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}

/** How each player's notes were judged, as one stacked bar per player (segments are counts out of all notes). */
export function JudgmentBars({ rows, names }: { rows: [ResultRow, ResultRow]; names: [string, string] }) {
  return (
    <div className="judge-bars">
      {rows.map((r, i) => {
        const total = Math.max(1, r.total)
        const unplayed = Math.max(0, r.total - r.judged)
        return (
          <div key={i} className="judge-row">
            <div className="judge-name" style={{ color: SIDE_COLOR[i] }}>{names[i]}</div>
            <div className="judge-stack" role="img" aria-label={`${names[i]}: ${TIERS.map(t => `${r.counts[t] ?? 0} ${TIER_LABEL[t]}`).join(', ')}${unplayed ? `, ${unplayed} not played` : ''}`}>
              {TIERS.map(t => (r.counts[t] ?? 0) > 0 && <i key={t} title={`${TIER_LABEL[t]}: ${r.counts[t]}`} style={{ width: `${(100 * (r.counts[t] ?? 0)) / total}%`, background: GRADE_COLOR[t] }} />)}
              {unplayed > 0 && <i className="unplayed" title={`Not played: ${unplayed}`} style={{ width: `${(100 * unplayed) / total}%` }} />}
            </div>
          </div>
        )
      })}
      <ul className="judge-legend">{TIERS.map(t => <li key={t}><i style={{ background: GRADE_COLOR[t] }} />{TIER_LABEL[t]} <b>{rows[0].counts[t] ?? 0}</b> / <b>{rows[1].counts[t] ?? 0}</b></li>)}</ul>
    </div>
  )
}

/** Score over the song, from the points the server recorded each time a score changed (a step line: the score holds until the next hit). */
export function ScoreLine({ rows, names, duration }: { rows: [ResultRow, ResultRow]; names: [string, string]; duration: number }) {
  const series = rows.map(scoreSeries)
  if (!series[0] || !series[1]) return null
  const W = 640, H = 230, L = 52, R = 14, T = 12, B = 30
  const end = Math.max(duration, ...series.map(s => s![s!.length - 1][0]), 1)
  const top = Math.max(100, ...series.map(s => Math.max(...s!.map(p => p[1]))))
  const nice = Math.pow(10, Math.floor(Math.log10(top))), maxY = Math.ceil(top / nice) * nice
  const x = (t: number) => L + ((W - L - R) * Math.min(t, end)) / end
  const y = (v: number) => T + (H - T - B) * (1 - v / maxY)
  const path = (s: [number, number][]) => {
    let d = `M${x(s[0][0]).toFixed(1)},${y(s[0][1]).toFixed(1)}`
    for (let i = 1; i < s.length; i++) d += ` H${x(s[i][0]).toFixed(1)} V${y(s[i][1]).toFixed(1)}`
    return d + ` H${x(end).toFixed(1)}`
  }
  const yt = [0, 0.25, 0.5, 0.75, 1].map(f => f * maxY)
  const xt = [0, 0.25, 0.5, 0.75, 1].map(f => f * end)
  const finals = series.map(s => s![s!.length - 1][1])
  return (
    <figure className="score-line">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Score over the song. ${names[0]} ends on ${finals[0].toLocaleString()}, ${names[1]} on ${finals[1].toLocaleString()}.`}>
        {yt.map(v => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{Math.round(v).toLocaleString()}</text></g>)}
        {xt.map(t => <text key={t} x={x(t)} y={H - 8} textAnchor="middle">{`${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`}</text>)}
        {series.map((s, i) => <path key={i} d={path(s!)} fill="none" stroke={SIDE_COLOR[i]} strokeWidth={2.4} strokeLinejoin="round" />)}
      </svg>
      <figcaption className="duel-legend"><span style={{ ['--c' as string]: SIDE_COLOR[0] }}><i />{names[0]} · {finals[0].toLocaleString()}</span><span style={{ ['--c' as string]: SIDE_COLOR[1] }}><i />{names[1]} · {finals[1].toLocaleString()}</span></figcaption>
    </figure>
  )
}
