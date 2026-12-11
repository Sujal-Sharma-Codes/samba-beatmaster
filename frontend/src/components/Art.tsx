import { useMemo } from 'react'

/** SVG stop colour from a CSS variable (the fallback is the original colour), so an appearance can retint the artwork. */
const sc = (v: string, fb: string) => ({ stopColor: `var(${v}, ${fb})` })
const rnd = (i: number, k = 1) => Math.abs(Math.sin(i * 12.9898 * k + k) * 43758.5453) % 1

/** Deterministic skyline: [x, width, height] blocks across a 1000-wide viewBox. */
export function skylineBlocks(seed = 1) {
  const out: [number, number, number][] = []
  let x = 0, i = 0
  while (x < 1000) {
    const w = 22 + rnd(i, seed) * 40
    const h = 30 + rnd(i + 50, seed) * 120 * (0.55 + 0.45 * Math.sin(x / 160))
    out.push([x, w, Math.max(24, h)])
    x += w + 2 + rnd(i + 9, seed) * 8
    i++
  }
  return out
}

function Equalizer({ bars = 64 }: { bars?: number }) {
  const items = useMemo(() => Array.from({ length: bars }, (_, i) => ({
    d: -rnd(i, 3) * 3, t: 0.9 + rnd(i, 5) * 1.3, h: 25 + rnd(i, 7) * 75,
  })), [bars])
  return (
    <div className="eq">
      {items.map((b, i) => <i key={i} style={{ animationDelay: `${b.d}s`, animationDuration: `${b.t}s`, height: `${b.h}%` }} />)}
    </div>
  )
}

/** Stylised listener with headphones. Pure SVG, so no external artwork is needed. */
function Listener() {
  return (
    <svg className="listener" viewBox="0 0 420 420" aria-hidden="true">
      <defs>
        <linearGradient id="hood" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={sc('--art-hood-a', '#1a1440')} /><stop offset="1" style={sc('--art-hood-b', '#07061c')} />
        </linearGradient>
        <linearGradient id="rim" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" style={sc('--art-rim-a', '#35e8ff')} /><stop offset="1" style={sc('--art-rim-b', '#ff4fc8')} />
        </linearGradient>
        <radialGradient id="cup" cx=".5" cy=".5" r=".5">
          <stop offset="0" style={sc('--art-cup-a', '#bdfbff')} /><stop offset=".45" style={sc('--art-rim-a', '#35e8ff')} /><stop offset="1" style={sc('--art-cup-b', '#1456a8')} />
        </radialGradient>
        <filter id="glow"><feGaussianBlur stdDeviation="5" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
      </defs>
      {/* shoulders / hoodie */}
      <path d="M10 420 C 20 330 90 292 150 282 L 270 282 C 330 292 400 330 410 420 Z" fill="url(#hood)" stroke="url(#rim)" strokeWidth="2" opacity=".96" />
      <path d="M150 282 C 160 318 180 336 210 340 C 240 336 260 318 270 282"  stroke="url(#rim)" strokeWidth="1.5" opacity=".9" style={{ fill: 'var(--art-f1, #0b0828)' }} />
      {/* neck + head */}
      <rect x="186" y="238" width="48" height="56" rx="20"  style={{ fill: 'var(--art-f2, #0f0b2e)' }} />
      <ellipse cx="210" cy="176" rx="76" ry="88"  stroke="url(#rim)" strokeWidth="2" style={{ fill: 'var(--art-f3, #120e34)' }} />
      {/* hair */}
      <path d="M134 168 C 130 96 180 70 214 72 C 262 74 290 112 286 170 C 270 130 238 112 210 112 C 176 112 148 132 134 168 Z"  stroke="url(#rim)" strokeWidth="1.5" style={{ fill: 'var(--art-f4, #070520)' }} />
      {/* headphone band + cups */}
      <path d="M124 178 C 118 84 170 52 212 52 C 256 52 304 86 296 178" fill="none" style={{ stroke: 'var(--art-band, #1d1752)' }} strokeWidth="14" strokeLinecap="round" />
      <path d="M124 178 C 118 84 170 52 212 52 C 256 52 304 86 296 178" fill="none" stroke="url(#rim)" strokeWidth="3" strokeLinecap="round" filter="url(#glow)" />
      <rect x="104" y="150" width="34" height="74" rx="16"  style={{ fill: 'var(--art-cup, #171040)', stroke: 'var(--art-rim-a, #35e8ff)' }} strokeWidth="2" />
      <rect x="282" y="150" width="34" height="74" rx="16"  style={{ fill: 'var(--art-cup, #171040)', stroke: 'var(--art-rim-b, #ff4fc8)' }} strokeWidth="2" />
      <circle cx="121" cy="187" r="9" fill="url(#cup)" filter="url(#glow)" />
      <circle cx="299" cy="187" r="9" style={{ fill: 'var(--art-rim-b, #ff4fc8)' }} filter="url(#glow)" />
      {/* eyes closed: calm, listening */}
      <path d="M168 190 q16 10 32 0" fill="none" style={{ stroke: 'var(--art-face, #6b5fd4)' }} strokeWidth="3" strokeLinecap="round" />
      <path d="M222 190 q16 10 32 0" fill="none" style={{ stroke: 'var(--art-face, #6b5fd4)' }} strokeWidth="3" strokeLinecap="round" />
      <path d="M196 226 q14 8 28 0" fill="none" style={{ stroke: 'var(--art-face, #6b5fd4)' }} strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

export function HeroArt() {
  const blocks = useMemo(() => skylineBlocks(2), [])
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="hero-sun" />
      <svg className="hero-skyline" viewBox="0 0 1000 170" preserveAspectRatio="none">
        {blocks.map(([x, w, h], i) => (
          <g key={i}>
            <rect x={x} y={170 - h} width={w} height={h}  style={{ fill: 'var(--art-bldg, #0a0723)', stroke: i % 3 ? 'var(--art-sky-a, #4b2fb8)' : 'var(--art-sky-b, #1b7fa8)' }} strokeWidth="1" />
            {Array.from({ length: Math.floor(h / 16) }, (_, r) => rnd(i * 31 + r, 2) > 0.62 &&
              <rect key={r} x={x + 4 + rnd(r, 4) * (w - 12)} y={170 - h + 6 + r * 14} width="3" height="4" style={{ fill: rnd(i + r, 6) > 0.5 ? 'var(--art-win-a, #ffd166)' : 'var(--art-win-b, #35e8ff)' }} opacity=".8" />)}
          </g>
        ))}
      </svg>
      <div className="hero-grid" />
      <Equalizer />
      <Listener />
    </div>
  )
}

/** Generated cover tile for a track (no real artwork is available, so this is a deterministic pattern). */
export function ArtTile({ seed, size = 44 }: { seed: string; size?: number }) {
  let h = 0
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0
  const hue = h % 360
  const bars = Array.from({ length: 7 }, (_, i) => 20 + rnd(h + i, 2) * 70)
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" className="art-tile" aria-hidden="true">
      <defs>
        <linearGradient id={`t${h}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={`hsl(${hue} 85% 55%)`} /><stop offset="1" stopColor={`hsl(${(hue + 70) % 360} 85% 30%)`} />
        </linearGradient>
      </defs>
      <rect width="44" height="44" rx="8" fill={`url(#t${h})`} />
      {bars.map((b, i) => <rect key={i} x={5 + i * 5.2} y={40 - (b / 100) * 30} width="3" height={(b / 100) * 30} rx="1.5" fill="rgba(255,255,255,.82)" />)}
    </svg>
  )
}
