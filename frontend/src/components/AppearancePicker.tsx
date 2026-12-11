import { Check } from 'lucide-react'
import { APPEARANCES, APPEARANCE_ORDER } from '../engine/appearance'
import type { AppearanceId } from '../engine/appearance'

/**
 * Small static miniature of the interface in each appearance: sidebar with one active item, a card with a metric, a primary button and a
 * few chart bars. Plain SVG drawn from the appearance's own preview colours, so it needs no image and works offline.
 */
function Mini({ id }: { id: AppearanceId }) {
  const a = APPEARANCES[id], p = a.preview
  return (
    <svg viewBox="0 0 160 92" className="appearance-mini" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={`ap-btn-${id}`} x1="0" y1="0" x2="1" y2="0">
          {id === 'ember'
            ? <><stop offset="0" stopColor="#d84300" /><stop offset=".5" stopColor="#ff7a18" /><stop offset="1" stopColor="#ffb02e" /></>
            : <><stop offset="0" stopColor={p.a} /><stop offset="1" stopColor={p.b} /></>}
        </linearGradient>
        <linearGradient id={`ap-act-${id}`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor={p.a} stopOpacity=".55" /><stop offset="1" stopColor={p.a} stopOpacity=".05" /></linearGradient>
      </defs>
      <rect width="160" height="92" fill={p.bg} />
      <rect width="38" height="92" fill={id === 'ember' ? '#0b0907' : '#0a0824'} />
      <line x1="38" y1="0" x2="38" y2="92" stroke={p.line} strokeOpacity=".7" />
      <rect x="6" y="7" width="9" height="9" rx="3" fill={`url(#ap-btn-${id})`} />
      <rect x="18" y="9" width="16" height="2.4" rx="1.2" fill={p.text} opacity=".8" /><rect x="18" y="13" width="12" height="2" rx="1" fill={p.text} opacity=".35" />
      <rect x="4" y="26" width="30" height="9" rx="4" fill={`url(#ap-act-${id})`} stroke={p.a} strokeOpacity=".8" />
      {[40, 52, 64].map(y => <rect key={y} x="8" y={y} width="20" height="3" rx="1.5" fill={p.text} opacity=".28" />)}
      <rect x="46" y="8" width="52" height="5" rx="2.5" fill={p.text} opacity=".85" />
      <rect x="46" y="20" width="108" height="34" rx="6" fill={p.panel} stroke={p.line} />
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => <rect key={i} x={52 + i * 9} y={48 - (8 + ((i * 7) % 5) * 5)} width="5" height={8 + ((i * 7) % 5) * 5} rx="1.5" fill={i % 3 === 0 ? p.b : p.a} opacity=".9" />)}
      <rect x="46" y="62" width="50" height="22" rx="6" fill={p.panel} stroke={p.line} />
      <rect x="52" y="68" width="22" height="5" rx="2" fill={p.text} opacity=".8" /><rect x="52" y="76" width="34" height="2.4" rx="1.2" fill={p.text} opacity=".3" />
      <rect x="104" y="66" width="50" height="14" rx="7" fill={`url(#ap-btn-${id})`} />
    </svg>
  )
}

/** Application appearance cards (Settings). Separate from the gameplay environment picker. */
export function AppearancePicker({ value, onChange }: { value: AppearanceId; onChange: (a: AppearanceId) => void }) {
  return (
    <div className="appearance-picker" role="radiogroup" aria-label="Application appearance">
      {APPEARANCE_ORDER.map(id => {
        const a = APPEARANCES[id], on = value === id
        return (
          <button key={id} role="radio" aria-checked={on} className={`appearance-card ap-${id}${on ? ' on' : ''}`} style={{ ['--accent' as string]: a.preview.a }} onClick={() => onChange(id)}>
            <Mini id={id} />
            <span className="theme-name">{a.name}{on && <Check size={14} aria-label="selected" />}</span>
            <small className="muted">{a.description}</small>
          </button>
        )
      })}
    </div>
  )
}
