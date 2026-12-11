import { useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import type { Analysis, Note, Segment } from '../types'
import { engine } from '../engine/audio'
import { fmtTime } from '../engine/analysis'
import { useCanvas } from './useCanvas'
import { CHART } from '../engine/appearance'

/** Intensity colours of the current appearance (the same object is updated in place when the appearance changes). */
export const INTENSITY_COLORS: Record<string, string> = CHART.intensity

/** Moving playhead + click-to-seek, drawn as a DOM line so charts are not repainted every frame. */
function Playhead({ duration, seekable = true }: { duration: number; seekable?: boolean }) {
  const line = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      if (line.current && duration > 0) line.current.style.left = `${(engine.heardAt() / duration) * 100}%`
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [duration])
  const onClick = (e: React.MouseEvent) => {
    if (!seekable || !box.current) return
    const r = box.current.getBoundingClientRect()
    engine.seek(((e.clientX - r.left) / r.width) * duration)
  }
  return <div ref={box} className="playhead-hit" onClick={onClick}><div ref={line} className="playhead" /></div>
}

export function Plot({ title, hint, height, gutter, duration, children }: {
  title: string; hint?: ReactNode; height: number; gutter?: ReactNode; duration: number; children: ReactNode
}) {
  return (
    <section className="plot-card">
      <header><h3>{title}</h3>{hint && <span className="plot-hint">{hint}</span>}</header>
      <div className="plot-body" style={{ height }}>
        <div className="plot-gutter">{gutter}</div>
        <div className="plot-area">{children}<Playhead duration={duration} /></div>
      </div>
    </section>
  )
}

export function TimeAxis({ duration }: { duration: number }) {
  const step = duration > 240 ? 60 : duration > 90 ? 30 : duration > 40 ? 10 : 5
  const ticks: number[] = []
  for (let t = 0; t <= duration + 0.01; t += step) ticks.push(t)
  return (
    <div className="time-axis">
      <div className="plot-gutter" />
      <div className="axis-area">{ticks.map(t => <span key={t} style={{ left: `${(t / duration) * 100}%` }}>{fmtTime(t)}</span>)}</div>
    </div>
  )
}

export function Waveform({ a }: { a: Analysis }) {
  const peaks = a.visuals?.waveform.peaks
  const dur = a.song.duration
  const ref = useCanvas((ctx, w, h) => {
    const mid = h / 2
    // beat markers first, so the waveform sits on top of them
    ctx.strokeStyle = 'rgba(255,255,255,0.16)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (const b of a.beats) { const x = Math.round((b / dur) * w) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, h) }
    ctx.stroke()
    const ticks = () => {
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1; ctx.beginPath()
      for (const b of a.beats) { const x = Math.round((b / dur) * w) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, 9); ctx.moveTo(x, h - 9); ctx.lineTo(x, h) }
      ctx.stroke()
    }
    if (!peaks?.length) { ticks(); return }
    const grad = ctx.createLinearGradient(0, 0, w, 0)
    grad.addColorStop(0, CHART.wave[0]); grad.addColorStop(0.5, CHART.wave[1]); grad.addColorStop(1, CHART.wave[2])
    ctx.fillStyle = grad
    ctx.shadowColor = CHART.waveGlow; ctx.shadowBlur = 8
    const n = peaks.length
    for (let x = 0; x < w; x++) {
      const p = peaks[Math.min(n - 1, Math.floor((x / w) * n))]
      const amp = Math.max(1, p * (mid - 3))
      ctx.fillRect(x, mid - amp, 1, amp * 2)
    }
    ctx.shadowBlur = 0
    ticks()
  }, [a, peaks, dur])
  return <canvas ref={ref} className="fill" />
}

// heat map: dark -> bright (Cosmic: purple, magenta, orange, pale yellow; Ember Flow: black, brown, orange, pale gold)
function colour(v: number): [number, number, number] {
  const STOPS = CHART.spectro
  const x = v / 255
  for (let i = 1; i < STOPS.length; i++) {
    if (x <= STOPS[i][0]) {
      const [a0, c0] = STOPS[i - 1], [a1, c1] = STOPS[i]
      const k = (x - a0) / (a1 - a0)
      return [c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k]
    }
  }
  return STOPS[STOPS.length - 1][1]
}

export const HZ_LABELS = [
  { hz: 0, label: '0' }, { hz: 512, label: '512' }, { hz: 1024, label: '1k' },
  { hz: 2048, label: '2k' }, { hz: 4096, label: '4k' }, { hz: 8192, label: '8k' },
]

export function SpectrogramGutter({ a }: { a: Analysis }) {
  const s = a.visuals?.spectrogram
  if (!s) return null
  const mel = (hz: number) => 2595 * Math.log10(1 + hz / 700)
  const top = mel(s.fmax)
  return (
    <>
      {HZ_LABELS.map(({ hz, label }) => (
        <span key={hz} className="hz" style={{ bottom: `${(mel(hz) / top) * 100}%` }}>{label}</span>
      ))}
    </>
  )
}

export function Spectrogram({ a }: { a: Analysis }) {
  const s = a.visuals?.spectrogram
  const off = useMemo(() => {
    if (!s) return null
    const bin = atob(s.data)
    const c = document.createElement('canvas')
    c.width = s.columns; c.height = s.n_mels
    const g = c.getContext('2d')!
    const img = g.createImageData(s.columns, s.n_mels)
    for (let col = 0; col < s.columns; col++) {
      for (let m = 0; m < s.n_mels; m++) {
        const v = bin.charCodeAt(col * s.n_mels + m)
        const [r, gg, b] = colour(v)
        const y = s.n_mels - 1 - m // low frequencies at the bottom
        const i = (y * s.columns + col) * 4
        img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = 255
      }
    }
    g.putImageData(img, 0, 0)
    return c
  }, [s])
  const dur = a.song.duration
  const ref = useCanvas((ctx, w, h) => {
    if (!off || !s) return
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    // Spectrogram columns cover [0, columns*seconds_per_column]; stretch that span onto the song width.
    const covered = Math.min(1, (s.columns * s.seconds_per_column) / dur)
    ctx.drawImage(off, 0, 0, w * covered, h)
  }, [off, dur])
  return <canvas ref={ref} className="fill" />
}

export function OnsetCurve({ a }: { a: Analysis }) {
  const tl = a.timeline
  const dur = a.song.duration
  const ref = useCanvas((ctx, w, h) => {
    if (!tl.length) return
    const vals = tl.map(r => r.onset_strength)
    const sorted = [...vals].sort((x, y) => x - y)
    const max = sorted[Math.floor(sorted.length * 0.995)] || 1
    // beats (dashed) behind
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.setLineDash([2, 4]); ctx.lineWidth = 1
    ctx.beginPath()
    for (const b of a.beats) { const x = Math.round((b / dur) * w) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, h) }
    ctx.stroke(); ctx.setLineDash([])
    // curve
    const px = (t: number) => (t / dur) * w
    ctx.beginPath()
    ctx.moveTo(px(tl[0].timestamp), h)
    for (const r of tl) ctx.lineTo(px(r.timestamp), h - 2 - Math.min(1, r.onset_strength / max) * (h - 6))
    ctx.lineTo(px(tl[tl.length - 1].timestamp), h)
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, CHART.onsetFillTop); g.addColorStop(1, CHART.onsetFillBottom)
    ctx.fillStyle = g; ctx.fill()
    ctx.strokeStyle = CHART.onsetLine; ctx.lineWidth = 1
    ctx.shadowColor = CHART.onsetLine; ctx.shadowBlur = 5
    ctx.stroke(); ctx.shadowBlur = 0
    // detected onsets as small ticks along the top
    ctx.fillStyle = CHART.onsetTick
    for (const t of a.onsets.times) ctx.fillRect(Math.round(px(t)), 0, 1, 5)
  }, [a, tl, dur])
  return <canvas ref={ref} className="fill" />
}

export function IntensityBar({ segments, duration, height = 26 }: { segments: Segment[]; duration: number; height?: number }) {
  return (
    <div className="intensity-bar" style={{ height }}>
      {segments.map((s, i) => (
        <div key={i} title={`${s.label}  ${fmtTime(s.start)}–${fmtTime(s.end)}`}
          style={{ left: `${(s.start / duration) * 100}%`, width: `${((s.end - s.start) / duration) * 100}%`, background: INTENSITY_COLORS[s.label] ?? '#888' }} />
      ))}
    </div>
  )
}

export function Legend({ items }: { items: [string, string][] }) {
  return <span className="legend">{items.map(([c, l]) => <i key={l}><b style={{ background: c }} />{l}</i>)}</span>
}

/** Notes per second the game places, bar colour = K-Means intensity of that moment. */
export function DensityStrip({ a, notes }: { a: Analysis; notes: Note[] }) {
  const dur = a.song.duration
  const BIN = 2
  const ref = useCanvas((ctx, w, h) => {
    const n = Math.ceil(dur / BIN)
    const dens = new Array(n).fill(0)
    for (const nt of notes) dens[Math.min(n - 1, Math.floor(nt.time / BIN))] += 1 / BIN
    const mx = Math.max(1, ...dens)
    const bw = w / n
    dens.forEach((v, i) => {
      const lab = a.intensity.reliable ? a.intensity.segments.find(s => i * BIN + 1 >= s.start && i * BIN + 1 < s.end)?.label : undefined
      ctx.fillStyle = (lab && INTENSITY_COLORS[lab]) || CHART.barFallback
      const bh = (v / mx) * (h - 4)
      ctx.globalAlpha = 0.9
      ctx.fillRect(i * bw, h - bh, Math.max(1, bw - 1), bh)
      if (v === 0 && i * BIN > 1.5) { ctx.globalAlpha = 1; ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.fillRect(i * bw, h - 2, Math.max(1, bw - 1), 2) }
    })
    ctx.globalAlpha = 1
  }, [a, notes, dur])
  return <canvas ref={ref} className="fill" />
}
