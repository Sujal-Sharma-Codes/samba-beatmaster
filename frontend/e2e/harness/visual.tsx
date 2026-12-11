/**
 * Visual test harness: mounts the real <Highway> with a synthetic, deterministic chart (no audio, no backend), so the three.js
 * environments can be looked at and measured in a browser. Dev tool only; it is not part of the shipped app.
 *   ?theme=aurora|cosmic|ember   ?L=0.2|0.55|1   ?dense=1 (about 9 notes/s)   ?speed=1   ?t=20 (fixed song time)
 * Build + shoot: node e2e/visual_shots.cjs
 */
import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import { Highway } from '../../src/components/Highway'
import type { Frame } from '../../src/components/Highway'
import type { Note } from '../../src/types'
import type { ThemeId } from '../../src/engine/themes'
import { lanesFor } from '../../src/engine/themes'

const q = new URLSearchParams(location.search)
const L = Number(q.get('L') ?? 1), dense = q.get('dense') === '1', fixedT = q.get('t') != null ? Number(q.get('t')) : null

const notes: Note[] = []
{
  let s = 99; const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296
  const gap = dense ? 0.11 : 0.4
  for (let t = 2, i = 0; t < 240; t += gap * (0.8 + 0.4 * r()), i++) notes.push({ id: i, time: t, lane: Math.floor(r() * 4), kind: 'beat' })
}
const beats = Array.from({ length: 480 }, (_, i) => i * 0.5)
const status = new Uint8Array(notes.length)

function Harness() {
  const [theme, setTheme] = useState<ThemeId>((q.get('theme') as ThemeId) ?? 'aurora')
  const t0 = useRef(performance.now())
  useEffect(() => { (window as unknown as { __setTheme: (t: ThemeId) => void }).__setTheme = setTheme }, [])
  const flashes = useRef<Frame['flashes']>([]); const pops = useRef<Frame['pops']>([])
  const lc = lanesFor(theme)
  const getFrame = (): Frame => {
    const t = fixedT ?? (performance.now() - t0.current) / 1000 * Number(q.get('speed') ?? 1)
    for (let i = 0; i < notes.length && notes[i].time < t - 0.05; i++) if (status[i] === 0) { status[i] = 1; flashes.current.push({ lane: notes[i].lane, at: performance.now(), color: lc[notes[i].lane], grade: 'PERFECT' }); if (flashes.current.length > 8) flashes.current.shift() }
    return {
      t, notes, status, beats, energy01: 0.6 * L + 0.2, bass01: 0.5 * L, level01: L, combo: 30, pressed: [false, false, false, false],
      flashes: flashes.current, pops: pops.current, perfNow: performance.now(), paused: false,
    }
  }
  return <div style={{ width: 1280, height: 720, position: 'relative', background: '#000' }}><Highway getFrame={getFrame} theme={theme} /></div>
}
createRoot(document.getElementById('root')!).render(<Harness />)
