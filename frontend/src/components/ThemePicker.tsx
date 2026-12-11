import { Check } from 'lucide-react'
import { THEMES, THEME_ORDER } from '../engine/themes'
import type { ThemeId } from '../engine/themes'

const OVERDRIVE_FX: Record<ThemeId, string> = {
  aurora: 'Aurora Corona · Prismatic Ice',
  cosmic: 'Pulsar Beacon · Living Mycelium',
  ember: 'Ash Lightning · Magma Forge',
}

/** Rich inline preview of each 3D world: plain SVG, zero network requests. */
function Thumb({ id }: { id: ThemeId }) {
  const t = THEMES[id]
  return (
    <svg viewBox="0 0 120 70" className="theme-thumb" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={`sky-${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={t.preview.sky[0]} /><stop offset=".6" stopColor={t.preview.sky[1]} /><stop offset="1" stopColor={t.preview.sky[2]} /></linearGradient>
        <linearGradient id={`au-${id}`} x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#7dffc4" stopOpacity=".95" /><stop offset=".5" stopColor="#2fe8a8" stopOpacity=".45" /><stop offset="1" stopColor="#9b6bff" stopOpacity="0" /></linearGradient>
        <linearGradient id={`road-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={id === 'ember' ? '#1c0a04' : id === 'cosmic' ? '#120842' : '#0b223c'} />
          <stop offset="1" stopColor={id === 'cosmic' ? '#090424' : id === 'ember' ? '#0a0503' : '#061022'} />
        </linearGradient>
      </defs>
      <rect width="120" height="70" fill={t.preview.ground} />
      <rect width="120" height="27" fill={`url(#sky-${id})`} />
      {id === 'ember' ? (
        <>
          <ellipse cx="60" cy="26" rx="48" ry="10" fill="#ff7a18" opacity=".36" />
          <path d="M18 26L25 8l7 18zM90 26l6-21 8 21z" fill="#100604" />
          <path d="M25 8l2 8M96 5l-2 10" stroke="#ffb03a" strokeWidth=".9" opacity=".8" />
          <path d="M35 2L31 11l4 2-3 9M82 1l4 8-3 2 4 8" fill="none" stroke="#ffd89e" strokeWidth=".8" opacity=".72" />
          <path d="M0 26l8-14 6 14zM18 26l7-20 6 20zM96 26l7-18 7 18zM112 26l6-12 4 12z" fill="#050302" stroke="#ff6e14" strokeOpacity=".55" strokeWidth=".6" />
          <path d="M40 26L6 70h10zM80 26l34 44h-10z" fill="#ff5210" opacity=".28" />
          <circle cx="40" cy="14" r=".9" fill="#ffc65c" /><circle cx="78" cy="9" r=".9" fill="#ff9f28" /><circle cx="92" cy="17" r="1.0" fill="#ffe6a3" /><circle cx="14" cy="48" r=".9" fill="#ffb84d" /><circle cx="106" cy="52" r=".9" fill="#ff8428" />
        </>
      ) : id === 'cosmic' ? (
        <>
          <line x1="26" y1="0" x2="26" y2="30" stroke="#37e6ff" strokeWidth="1.2" opacity=".35" />
          <circle cx="26" cy="15" r="11" fill="#4a2cb0" /><circle cx="22" cy="12" r="8" fill="#7f5cf0" opacity=".7" />
          <path d="M21 5c3-1 7-1 10 0" stroke="#37e6ff" strokeWidth="1" opacity=".85" fill="none" />
          <ellipse cx="26" cy="16" rx="19" ry="4.2" fill="none" stroke="#b79aff" strokeWidth="1.4" opacity=".85" transform="rotate(-17 26 16)" />
          <ellipse cx="86" cy="12" rx="26" ry="8" fill="#ff5ad0" opacity=".20" /><ellipse cx="100" cy="17" rx="22" ry="6" fill="#37e6ff" opacity=".18" />
          <path d="M0 26l12-6 10 3 14-5 12 6 14-4 12 5 14-6 12 5 20-3v5z" fill="#140a44" />
          <path d="M6 68C16 54 22 46 38 38M114 68C104 54 98 46 82 38" stroke="#2ef5d8" strokeWidth=".7" opacity=".4" fill="none" />
          <g stroke="#05020f" strokeWidth="2.2" fill="none" strokeLinecap="round">
            <path d="M12 70C14 56 8 46 10 36" /><path d="M108 70C106 54 112 46 110 38" />
          </g>
          <ellipse cx="10" cy="35" rx="11" ry="4" fill="#0a0426" stroke="#a468ff" strokeWidth="1" /><ellipse cx="110" cy="37" rx="10" ry="3.6" fill="#041a2a" stroke="#32e6ff" strokeWidth="1" />
          <path d="M26 66c0-6 8-6 8 0z" fill="#ff52c6" opacity=".95" /><path d="M92 66c0-6 8-6 8 0z" fill="#30f0c6" opacity=".95" /><circle cx="16" cy="58" r="1.4" fill="#d2fcff" /><circle cx="103" cy="50" r="1.4" fill="#ecd8ff" />
        </>
      ) : (
        <>
          <path d="M14 26c4-20 12-22 22-26 0 12-2 18-4 26zM44 26c2-18 10-24 20-26 -2 12 0 20 2 26zM78 26c6-16 14-22 24-24-2 14-4 18-6 24z" fill={`url(#au-${id})`} />
          <path d="M28 0L52 26M60 0L60 26M92 0L68 26" stroke="#68ffda" strokeWidth=".7" opacity=".45" />
          <circle cx="94" cy="10" r="3.6" fill="#dcebff" opacity=".9" /><circle cx="94" cy="10" r="7" fill="none" stroke="#62dfff" strokeOpacity=".4" strokeWidth=".6" />
          <path d="M0 26l10-8 8 4 12-9 10 11 14-8 12 9 10-7 14 8 12-6 18 10v2z" fill="#16324f" />
          <path d="M4 66l20-22m72 22L76 44" stroke="#5fffe0" strokeOpacity=".42" strokeWidth=".8" />
          <g fill="#0a1c2e" stroke="#6fe8c0" strokeOpacity=".50" strokeWidth=".6">
            <path d="M10 70v-5M10 65H1l9-14 9 14zM10 53H3l7-12 7 12zM10 42H5l5-10 5 10z" />
            <path d="M110 70v-5M110 65h-9l9-14 9 14zM110 53h-7l7-12 7 12zM110 42h-5l5-10 5 10z" />
            <path d="M26 70v-3M26 67h-6l6-10 6 10zM26 59h-4l4-8 4 8z" opacity=".8" />
          </g>
        </>
      )}
      <path d="M60 26L18 70h84z" fill={`url(#road-${id})`} />
      <path d="M60 26L46 70M60 26L60 70M60 26L74 70" stroke={id === 'ember' ? '#ff9f28' : id === 'cosmic' ? '#37e6ff' : '#9fe8ff'} strokeOpacity=".24" strokeWidth=".6" />
      <path d="M60 26L18 70M60 26l42 44" stroke={id === 'cosmic' ? '#37e6ff' : id === 'ember' ? '#ff7a18' : '#68f7cf'} strokeWidth="1.4" />
      <ellipse cx="60" cy="63" rx="33" ry="2.2" fill="none" stroke={t.preview.accent} strokeOpacity=".45" strokeWidth=".9" />
    </svg>
  )
}

/** Environment cards: preview, name, overdrive highlights, and clear selected state. Used on the Play screen and in Settings. */
export function ThemePicker({ value, onChange, compact = false, disabled = false }: { value: ThemeId; onChange: (t: ThemeId) => void; compact?: boolean; disabled?: boolean }) {
  return (
    <div className={`theme-picker${compact ? ' compact' : ''}`} role="radiogroup" aria-label="Gameplay environment">
      {THEME_ORDER.map(id => {
        const t = THEMES[id], on = value === id
        return (
          <button key={id} role="radio" aria-checked={on} disabled={disabled} className={`theme-card${on ? ' on' : ''}`} style={{ ['--accent' as string]: t.preview.accent }} onClick={() => onChange(id)}>
            <Thumb id={id} />
            <span className="theme-name">{compact ? t.short : t.name}{on && <Check size={14} aria-label="selected" />}</span>
            {!compact && <small className="muted">{t.description}</small>}
            {!compact && <span className="theme-overdrive-pill">{OVERDRIVE_FX[id]}</span>}
          </button>
        )
      })}
    </div>
  )
}
