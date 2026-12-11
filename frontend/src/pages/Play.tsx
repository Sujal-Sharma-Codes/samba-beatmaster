import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play as PlayIcon, Volume2 } from 'lucide-react'
import { Highway } from '../components/Highway'
import type { ComboBurst, Flash, Frame, Pop } from '../components/Highway'
import { IntensityBar, INTENSITY_COLORS } from '../components/Charts'
import { ThemePicker } from '../components/ThemePicker'
import { GlStatusChip } from '../components/GlStatusChip'
import { useStore } from '../store'
import { engine } from '../engine/audio'
import { comboRingProgress, currentComboTier, getComboMilestone, nextComboMilestone } from '../engine/comboEffects'
import type { ComboMilestoneInfo } from '../engine/comboEffects'
import { progressionStore } from '../engine/progressionStore'
import { bestPattern } from '../engine/rewards'
import { densityBins, gradeFor, newSeed, planChart, GRADE_WEIGHT, GOOD_MS, LANES, LANE_KEYS, POINTS, summarise, GRADES, GRADE_COLOR, GRADE_RANK, emptyCounts } from '../engine/game'
import { botOffsets } from '../engine/botPerformance'
import { lanesFor } from '../engine/themes'
import { CHART } from '../engine/appearance'
import { CUSTOM_LEN, MIN_CUSTOM_LEN, MAX_CUSTOM_LEN, customSectionRange, findHighlight, planHighlightChart, sliceAnalysis } from '../engine/highlight'
import type { HighlightRange } from '../engine/highlight'
import { newProfileId } from '../engine/profile'
import { leaderboardSubmit } from '../engine/leaderboardStore'
import { voice } from '../engine/voice'
import type { Line } from '../engine/voice'
import { Cadence } from '../engine/voiceRules'
import { decideEnd, songEnded, transition } from '../engine/session'
import type { EndReason, SessionState } from '../engine/session'
import { chartBeats, fmt, fmtTime, intensityAt, modeBpm, percentile, rowIndex, tempoAmbiguity, usesOnsetGrid } from '../engine/analysis'
import * as api from '../api'
import type { ChartMode, Difficulty, Grade, Judgement } from '../types'
import { countdownLabel } from '../engine/battle'
import { ui } from '../engine/uiAudio'
import type { BattleBridge } from '../engine/battle'


function LiveCanvas({ draw, className }: { draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const dr = useRef(draw)
  dr.current = draw
  useEffect(() => {
    const c = ref.current!
    let raf = 0, n = 0
    const loop = () => {
      if (n++ % 2 === 0) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const w = c.clientWidth, h = c.clientHeight
        if (w && h) {
          if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr) }
          const ctx = c.getContext('2d')!
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h)
          dr.current(ctx, w, h)
        }
      }
      raf = requestAnimationFrame(loop)
    }
    loop()
    return () => cancelAnimationFrame(raf)
  }, [])
  return <canvas ref={ref} className={className} />
}

/** `battle` is given only by the Online Battle screen: the chart, start time and reporting then come from it, and pause is off. */
export function PlayPage({ battle }: { battle?: BattleBridge } = {}) {
  const { track, mode: spMode, setMode, difficulty: spDifficulty, setDifficulty, calibrationMs, setResult, setPage, updateMeta, variety, replaySeed, voiceOn, theme, setTheme, playRange, setPlayRange } = useStore()
  voice.enabled = voiceOn
  const bt = useRef(battle); bt.current = battle
  const mode = battle ? battle.config.mode : spMode
  const difficulty = battle ? battle.config.difficulty : spDifficulty
  const [rolled, setRolled] = useState(newSeed)   // a new pattern every time this page opens
  const [forced, setForced] = useState<number | null>(null)   // 'Play my best pattern'
  const seed = battle ? battle.config.seed : forced != null ? forced : variety === 'fixed' ? null : variety === 'replay' ? replaySeed : rolled
  const fullA = battle ? battle.analysis : track!.analysis   // a battle brings its own song: the store's current song is left alone
  const hl = useMemo(() => (battle ? null : findHighlight(fullA)), [battle, fullA])
  // Highlight Mode: play one section. Everything drawn/judged here runs on section time (0 = the section's start); the audio is the same
  // song buffer started at `off`, so a note at section time t is the note at song time off + t.
  const range: HighlightRange | null = battle ? (battle.clip && battle.clip.end > battle.clip.start && battle.clip.end <= fullA.song.duration + 0.01 ? battle.clip : null)
    : playRange && playRange.end > playRange.start && playRange.end <= fullA.song.duration + 0.01 ? playRange : null
  const customOk = !battle && fullA.song.duration >= MIN_CUSTOM_LEN + 1
  const isAuto = !!range && !range.custom && !!hl?.ok && range.start === hl.start && range.end === hl.end
  const isCustom = !!range && !!range.custom
  const [customStart, setCustomStart] = useState<number | null>(null)       // user-defined section edges, snapped to whole seconds
  const [customEnd, setCustomEnd] = useState<number | null>(null)
  const off = range ? range.start : 0
  const offRef = useRef(off); offRef.current = off
  const heard = useCallback((perfNow?: number) => engine.heardAt(perfNow) - offRef.current, [])
  const a = useMemo(() => (range ? sliceAnalysis(fullA, range) : fullA), [fullA, range])
  const dur = a.song.duration
  const [phase, setPhase] = useState<SessionState>(battle ? 'COUNTDOWN' : 'NOT_STARTED')
  const [count, setCount] = useState<number | string>(3)
  const [auto, setAuto] = useState(false)
  const [tones, setTones] = useState(engine.keyTones)
  const [hud, setHud] = useState({ combo: 0, score: 0, counts: emptyCounts() })
  const [burst, setBurst] = useState<{ n: number; k: number; tier: ComboMilestoneInfo } | null>(null)      // combo milestone celebration (10, 20, 30, 40, 50, 75, 100)
  const [level, setLevel] = useState<string | null>(null)
  const [density, setDensity] = useState<{ label: string; rate: number }>({ label: '—', rate: 0 })
  const [trackLoading, setTrackLoading] = useState(false)
  const [trackErr, setTrackErr] = useState<string | null>(null)

  useEffect(() => {
    if (battle || !track) return
    if (engine.buffer && engine.loadedId === track.meta.id) {
      setTrackLoading(false)
      setTrackErr(null)
      return
    }
    let dead = false
    setTrackLoading(true)
    setTrackErr(null)
    engine.load(track.meta.id, api.audioUrl(track.meta.id))
      .then(() => { if (!dead) setTrackLoading(false) })
      .catch(e => { if (!dead) { setTrackLoading(false); setTrackErr((e as Error).message) } })
    return () => { dead = true }
  }, [battle, track])

  const best = useMemo(() => (track && !range ? bestPattern(track.meta.id, difficulty, mode) : null), [track, difficulty, mode, range])
  const plan = useMemo(() => (range ? planHighlightChart(fullA, range, difficulty, mode, seed) : planChart(a, difficulty, mode, seed)), [a, fullA, range, difficulty, mode, seed])
  const notes = plan.notes
  const onsetBased = usesOnsetGrid(a)
  const grid = useMemo(() => chartBeats(a, 'normal'), [a])
  const ambiguity = !onsetBased && mode === 'normal' ? tempoAmbiguity(a.tempo.bpm) : null
  const bins = useMemo(() => densityBins(notes, dur, 2), [notes, dur])
  const laneShare = useMemo(() => [0, 1, 2, 3].map(l => notes.filter(n => n.lane === l).length / Math.max(1, notes.length)), [notes])
  const good = GOOD_MS[difficulty] / 1000
  const norm = useMemo(() => ({ energy: percentile(a.timeline.map(r => r.energy), 95), bass: percentile(a.timeline.map(r => r.low_energy), 95) }), [a])

  // ---- mutable game state (kept out of React so the 60 fps loop never re-renders) ----
  const g = useRef({
    status: new Uint8Array(0), cursor: 0, js: [] as Judgement[], score: 0, combo: 0, maxCombo: 0,
    pressed: [false, false, false, false], flashes: [] as Flash[], pops: [] as Pop[], comboBurst: null as ComboBurst | null,
    bot: [] as (number | null)[], t: 0,
    counts: emptyCounts(), finished: false, perfRun: 0, topRun: 0, anomalies: 0, silentSince: -1, silenceSaid: false, cad: new Cadence(),
  })
  // The session state is owned by this ref (updated synchronously by `go`), so a late timer or a second click can never see a stale phase.
  const phaseRef = useRef<SessionState>(battle ? 'COUNTDOWN' : 'NOT_STARTED')
  const go = useCallback((to: SessionState): boolean => {
    const next = transition(phaseRef.current, to)
    if (next !== to) return false
    phaseRef.current = to; setPhase(to)
    return true
  }, [])
  const timers = useRef<number[]>([])                           // countdown intervals: cleared when the page closes, so nothing starts after you left
  const clearTimers = useCallback(() => { timers.current.forEach(id => clearInterval(id)); timers.current = [] }, [])
  const autoRef = useRef(auto); autoRef.current = auto
  const notesRef = useRef(notes); notesRef.current = notes
  const seedRef = useRef(seed); seedRef.current = seed
  const lanes = lanesFor(theme)                                 // the lane colours of the chosen gameplay environment (hue only: lanes, keys and timing never change)
  const lanesRef = useRef(lanes); lanesRef.current = lanes
  const difficultyRef = useRef(difficulty); difficultyRef.current = difficulty

  const reset = useCallback(() => {
    const s = g.current
    s.status = new Uint8Array(notesRef.current.length); s.cursor = 0; s.js = []; s.score = 0; s.combo = 0; s.maxCombo = 0
    s.flashes = []; s.pops = []; s.comboBurst = null; s.counts = emptyCounts(); s.finished = false; s.perfRun = 0; s.topRun = 0; s.anomalies = 0; s.silentSince = -1; s.silenceSaid = false; s.cad.reset()
    // Auto-play demo only: a deterministic performance with a small, spread-out budget of Exceptional / Anomaly hits (engine/botPerformance.ts).
    // Genuine key presses never use this; they are graded by gradeFor() exactly as before.
    s.bot = botOffsets(notesRef.current, seedRef.current, difficultyRef.current)
    setHud({ combo: 0, score: 0, counts: emptyCounts() }); setBurst(null)
  }, [])
  useEffect(() => { reset() }, [notes, reset])

  const emitHud = () => { const s = g.current; setHud({ combo: s.combo, score: s.score, counts: { ...s.counts } }) }

  const judge = useCallback((i: number, offsetMs: number | null, grade: Grade) => {
    const s = g.current, n = notesRef.current[i]
    s.status[i] = grade === 'MISS' ? 2 : 1
    s.js.push({ id: n.id, lane: n.lane, noteTime: n.time, offsetMs, grade })
    const now = performance.now()
    if (grade === 'MISS') {
      s.combo = 0; s.comboBurst = null; s.counts.MISS++; s.perfRun = 0; s.topRun = 0
      setBurst(null)
      s.pops.push({ text: 'MISS', color: GRADE_COLOR.MISS, at: now, grade: 'MISS', lane: n.lane })
      if (!autoRef.current) engine.missSound()
    } else {
      s.combo++; s.maxCombo = Math.max(s.maxCombo, s.combo)
      s.score += POINTS[grade] + Math.min(30, Math.floor(s.combo / 2))
      s.counts[grade]++
      s.flashes.push({ lane: n.lane, at: now, color: lanesRef.current[n.lane], grade })
      s.pops.push({ text: grade, color: GRADE_COLOR[grade], at: now, grade, lane: n.lane })
      engine.hitSound(grade); engine.keyTone(n.lane, s.combo)
      const ms = getComboMilestone(s.combo)
      if (ms) {
        s.comboBurst = { combo: s.combo, at: now }
        engine.comboMilestoneSound(s.combo)
        setBurst({ n: s.combo, k: now, tier: ms })
      }
      // voice: a milestone line replaces the grade word when one is earned
      const r = GRADE_RANK[grade]
      s.perfRun = r >= 3 ? s.perfRun + 1 : 0
      s.topRun = r >= 4 ? s.topRun + 1 : 0
      if (grade === 'ANOMALY') s.anomalies++
      let line: Line | undefined
      if (s.topRun >= 4) { line = 'precision'; s.topRun = 0 }
      else if (s.anomalies >= 3) { line = 'extraordinary'; s.anomalies = 0 }
      else if (s.perfRun >= 10) { line = 'flawless'; s.perfRun = 0 }
      else if (s.combo === 30) line = 'unstoppable'
      else if (s.combo === 60) line = 'dominance'
      else if (s.combo === 100) line = 'something_else'
      const word = s.cad.next(grade)                       // always ticks the counters; speaks only when a word is due
      const spoken = line ?? word
      if (spoken) voice.play(spoken)
    }
    if (s.pops.length > 6) s.pops.shift()
    if (s.flashes.length > 12) s.flashes.shift()
    if (bt.current) bt.current.report(grade === 'MISS' ? { k: 'm', n: n.id } : { k: 'h', n: n.id, l: n.lane, o: offsetMs ?? 0 })
    emitHud()
  }, [])

  /**
   * The one place a run ends (engine/session.ts holds the rules).
   *  'song-end': the song really finished -> COMPLETED: unjudged notes become misses, a result is made, saved and spoken about.
   *  'manual'  : the player chose End run -> ABANDONED: no result, no saved score, no voice line, back to the song's page.
   * Online Battle keeps its own contract: the server decides the result, so its finish() always reports to the battle.
   */
  const finish = useCallback((reason: EndReason = 'song-end') => {
    const s = g.current
    if (s.finished) return                                  // one finish per run (the frame loop and a button can race)
    const d = decideEnd({ state: phaseRef.current, reason, notes: notesRef.current, status: s.status, judgements: s.js, auto: autoRef.current, battle: !!bt.current,
      voiceForBot: import.meta.env.DEV && !!(globalThis as unknown as { __sambaVoiceBot?: boolean }).__sambaVoiceBot })   // voiceForBot: tests only
    if (!d || !go(d.state)) return                          // not a live run (never started, already over): nothing to finish
    s.finished = true
    clearTimers()
    engine.pause()
    if (!d.showResults) { setResult(null); setPage('analyse'); return }                 // abandoned: no result, no score, no voice
    s.js = d.judgements; s.counts = d.counts; notesRef.current.forEach((_, i) => { if (s.status[i] === 0) s.status[i] = 2 })   // the record, the counters and the results agree
    const r = summarise({
      trackId: battle ? battle.trackId : track!.meta.id, name: range ? `${a.song.name} (Highlight)` : a.song.name, difficulty, mode, auto: autoRef.current, seed,
      judgements: s.js, duration: dur, segments: a.intensity.reliable ? a.intensity.segments : [], ...(range ? { highlight: { start: range.start, end: range.end } } : {}),
    }, s.score)
    r.runId = newProfileId()                                // identifies this one completed run for the leaderboard (a repeat is ignored)
    if (!bt.current) {
      setResult(r)
      if (!r.auto) progressionStore.onPlayRun(r)
    }
    if (d.line) voice.play(d.line)                          // only a genuinely completed run speaks an end line
    if (bt.current) { bt.current.finish(); return }          // a battle: the server decides the result; the single-player results page is not used
    if (d.saveScore && !range) void api.saveScore(track!.meta.id, r.score, r.accuracy, r.grade).then(updateMeta).catch(() => undefined)
    if (d.saveScore) void leaderboardSubmit.submit(r)         // completed, real (not Auto-play, not a battle) runs only; abandoned runs returned above
    setPage('results')
  }, [a, dur, range, difficulty, mode, seed, setPage, setResult, track, updateMeta, go, clearTimers])

  // ---- hit handling ----
  const press = useCallback((lane: number, perfTs: number) => {
    const s = g.current
    if (phaseRef.current !== 'PLAYING' || autoRef.current) return
    s.pressed[lane] = true
    const tj = heard(perfTs) - calibrationMs / 1000
    let best = -1, bestD = 9
    const ns = notesRef.current
    for (let i = s.cursor; i < ns.length && ns[i].time <= tj + good; i++) {
      if (s.status[i] !== 0 || ns[i].lane !== lane) continue
      const d = Math.abs(ns[i].time - tj)
      if (d <= good && d < bestD) { best = i; bestD = d }
    }
    if (best < 0) { s.score = Math.max(0, s.score - 5); bt.current?.report({ k: 's', l: lane, t: tj }); emitHud(); return }
    const offMs = (tj - ns[best].time) * 1000
    judge(best, offMs, gradeFor(Math.abs(offMs), difficulty))
  }, [calibrationMs, difficulty, good, judge, heard])

  /** A 3-2-1 count that ends in PLAYING. Only a run still in COUNTDOWN can start: leaving the page or ending the run cancels it. */
  const countdown = useCallback((ms: number, begin: () => void) => {
    clearTimers()
    setCount(3); ui.countdown(3)
    let c = 3
    const id = window.setInterval(() => {
      c--
      if (c > 0) { setCount(c); ui.countdown(c); return }
      clearInterval(id); timers.current = timers.current.filter(x => x !== id)
      if (go('PLAYING')) begin()
    }, ms)
    timers.current.push(id)
  }, [go, clearTimers])

  const start = useCallback(async () => {
    if (phaseRef.current !== 'NOT_STARTED') return
    engine.ensure()
    if (!bt.current && track && (!engine.buffer || engine.loadedId !== track.meta.id)) {
      setTrackLoading(true)
      setTrackErr(null)
      try {
        await engine.load(track.meta.id, api.audioUrl(track.meta.id))
      } catch (e) {
        setTrackErr((e as Error).message)
        return
      } finally {
        setTrackLoading(false)
      }
      if (phaseRef.current !== 'NOT_STARTED') return
    }
    reset()
    engine.pause(); engine.seek(offRef.current)
    go('COUNTDOWN')
    countdown(800, () => { engine.play(offRef.current); ui.play('gameStart') })
  }, [reset, go, countdown, track])

  const pause = useCallback(() => { if (bt.current) return; if (phaseRef.current === 'PLAYING') { engine.pause(); go('PAUSED') } }, [go])
  const resume = useCallback(() => {
    if (!go('COUNTDOWN')) return
    countdown(700, () => engine.play())
  }, [go, countdown])

  // ---- Online Battle: follow the shared timeline instead of starting on a click ----
  useEffect(() => {
    const b = bt.current
    if (!b) return
    const s = g.current
    if (b.restore) {                                  // reloaded mid-match: continue from what the server already counted
      const r = b.restore
      s.status = Uint8Array.from(r.status.split('').map(Number))
      while (s.cursor < s.status.length && s.status[s.cursor] !== 0) s.cursor++
      s.score = r.score; s.combo = r.combo; s.maxCombo = r.maxCombo
      s.counts = { ...emptyCounts(), ...r.counts } as typeof s.counts
      setHud({ combo: s.combo, score: s.score, counts: { ...s.counts } })
    }
    let raf = 0, last: string | number | null = '', sawCountdown = false
    const tick = () => {
      const rem = (b.startPerf - performance.now()) / 1000
      if (rem > 0) {
        const label = countdownLabel(rem)
        if (label !== last) { last = label; setCount(label ?? 3); if (typeof label === 'number') ui.countdown(label) }   // cues only; played on the UI channel, never the game's
        sawCountdown = true
        raf = requestAnimationFrame(tick)
      } else { if (sawCountdown) ui.play('gameStart'); go('PLAYING') }
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [go])

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.repeat) return
      const lane = LANE_KEYS.indexOf(e.code)
      if (lane >= 0) { e.preventDefault(); press(lane, e.timeStamp); return }
      if (e.code === 'Escape' || e.code === 'KeyP') { phaseRef.current === 'PLAYING' ? pause() : phaseRef.current === 'PAUSED' && resume() }
      if (e.code === 'Space' && phaseRef.current === 'NOT_STARTED' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); start() }
    }
    const ku = (e: KeyboardEvent) => { const l = LANE_KEYS.indexOf(e.code); if (l >= 0) g.current.pressed[l] = false }
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku)
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku) }
  }, [press, pause, resume, start])

  useEffect(() => { void voice.load() }, [])
  // no interface sounds while a run is live (only its own countdown/start cues): clicks and hovers must never sit next to note timing
  useEffect(() => { ui.setGameplay(phase === 'COUNTDOWN' || phase === 'PLAYING') }, [phase])
  // Narrow screens stack the page, so the playfield can start below the fold. When a run (or battle) begins, bring the whole playfield into view.
  const stageEl = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (phase !== 'COUNTDOWN' || typeof matchMedia !== 'function' || !matchMedia('(max-width:780px)').matches) return
    stageEl.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }, [phase])
  useEffect(() => () => ui.setGameplay(false), [])
  // (a battle's audio is stopped by the battle code when the match ends; pausing here would also kill the audio React's StrictMode
  //  development double-mount hits right after the shared start was scheduled)
  useEffect(() => () => { clearTimers(); if (!bt.current) engine.pause() }, [clearTimers])
  useEffect(() => { const onBlur = () => pause(); window.addEventListener('blur', onBlur); return () => window.removeEventListener('blur', onBlur) }, [pause])

  // ---- the frame: runs for drawing, misses, bot, end detection ----
  const getFrame = useCallback((): Frame => {
    const s = g.current
    const playing = phaseRef.current === 'PLAYING'
    const t = heard()
    s.t = t
    if (playing) {
      const tj = t - calibrationMs / 1000
      const ns = notesRef.current
      for (let i = s.cursor; i < ns.length; i++) {
        if (s.status[i] !== 0) { if (i === s.cursor) s.cursor++; continue }
        const botOff = s.bot[i]
        if (autoRef.current && botOff != null && t >= ns[i].time + botOff / 1000) { judge(i, botOff, gradeFor(Math.abs(botOff), difficulty)); continue }
        if (ns[i].time + good < tj) { judge(i, null, 'MISS'); continue }
        if (ns[i].time > tj + 0.3) break
      }
      // Only a genuine end of the song completes the run (engine/session.ts). A battle keeps its original rule: the shared timeline owns its end.
      const ended = songEnded({ t, duration: dur, engineStopped: !engine.playing, cursor: s.cursor, total: ns.length, lastNoteTime: ns.length ? ns[ns.length - 1].time : 0 })
      if (ended || (bt.current && !engine.playing && t > 0.5)) finish('song-end')
    }
    const row = a.timeline[rowIndex(a.timeline, t)]
    const e01 = row ? Math.min(1, row.energy / norm.energy) : 0
    if (playing) {                                   // a real quiet stretch in the song: say so, once per stretch
      if (e01 < 0.05) { if (s.silentSince < 0) s.silentSince = t; else if (!s.silenceSaid && t - s.silentSince > 1.2) { s.silenceSaid = true; voice.play('silence') } }
      else { s.silentSince = -1; s.silenceSaid = false }
    }
    return {
      t, notes: notesRef.current, status: s.status, beats: grid, energy01: e01, bass01: row ? Math.min(1, Math.sqrt(row.low_energy / norm.bass)) : 0,
      level01: a.intensity.reliable ? lvlRef.current : Math.min(1, e01 * 1.1), combo: s.combo, comboBurst: s.comboBurst,
      pressed: s.pressed, flashes: s.flashes, pops: s.pops, perfNow: performance.now(), paused: phaseRef.current === 'PAUSED',
    }
  }, [a, grid, calibrationMs, difficulty, dur, finish, good, judge, heard, norm.energy, norm.bass])

  // live intensity chip (5 Hz)
  useEffect(() => {
    const id = window.setInterval(() => {
      const t = heard()
      setLevel(a.intensity.reliable ? intensityAt(a, t) : null)
      const ns = notesRef.current
      let c = 0
      for (let i = 0; i < ns.length; i++) { if (ns[i].time >= t && ns[i].time < t + 4) c++; else if (ns[i].time >= t + 4) break }
      const rate = c / 4
      setDensity({ rate, label: rate === 0 ? 'Rest' : rate < 1.2 ? 'Sparse' : rate < 2.6 ? 'Steady' : 'Dense' })
    }, 250)
    return () => clearInterval(id)
  }, [a, heard])

  const lvlRef = useRef(0.4)
  useEffect(() => { const L = level?.toUpperCase(); lvlRef.current = L === 'HIGH' ? 1 : L === 'MEDIUM' ? 0.55 : L === 'LOW' ? 0.2 : 0.5 }, [level])

  const progress = useRef<HTMLDivElement>(null)
  const clock = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const t = Math.max(0, Math.min(dur, heard()))
      if (progress.current) progress.current.style.width = `${(t / dur) * 100}%`
      if (clock.current) clock.current.textContent = `${fmtTime(t)} / ${fmtTime(dur)}`
      raf = requestAnimationFrame(tick)
    }
    tick(); return () => cancelAnimationFrame(raf)
  }, [dur, heard])

  const onPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const w = r.width, h = r.height, half = Math.min(w * 0.42, h * 0.78)
    const lane = Math.floor(((e.clientX - r.left - w / 2) / half) * 2 + 2)
    if (lane >= 0 && lane < 4) { g.current.pressed[lane] = true; press(lane, e.timeStamp); setTimeout(() => { g.current.pressed[lane] = false }, 90) }
  }

  const drawMap = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    const mx = Math.max(0.5, ...bins), bw = w / bins.length
    bins.forEach((v, i) => {
      const lab = a.intensity.reliable ? intensityAt(a, i * 2 + 1) : null
      ctx.fillStyle = lab ? INTENSITY_COLORS[lab] : CHART.barFallback
      const bh = (v / mx) * (h - 6)
      ctx.globalAlpha = 0.85
      ctx.fillRect(i * bw, h - bh, Math.max(1, bw - 0.5), bh)
    })
    ctx.globalAlpha = 1
    const x = (g.current.t / dur) * w
    ctx.fillStyle = '#fff'; ctx.shadowColor = '#fff'; ctx.shadowBlur = 6; ctx.fillRect(x - 1, 0, 2, h); ctx.shadowBlur = 0
  }
  const chips: [ChartMode, string][] = [['half', '0.5×'], ['normal', '1.0×'], ['double', '2.0×']]
  const view = onsetBased ? null : modeBpm(a.tempo.bpm, mode)
  const modeLabel = onsetBased ? 'Onset-based chart' : mode === 'half' ? 'Half time' : mode === 'double' ? 'Double time' : 'Detected'
  const comboTier = currentComboTier(hud.combo)
  const nextMilestone = nextComboMilestone(hud.combo)
  const ringFill = comboRingProgress(hud.combo)

  return (
    <div className="play">
      <header className="play-head">
        <div><h1>{battle ? 'Online Battle' : 'Playing'}: {a.song.name}</h1><p className="muted">{range ? `${isCustom || battle ? 'Custom section' : 'Highlight'} ${fmtTime(range.start)}–${fmtTime(range.end)} · ` : ''}{difficulty[0].toUpperCase() + difficulty.slice(1)} · {notes.length} notes · {seed == null ? 'fixed pattern' : `pattern #${seed}`}</p></div>
        <div className="bpm-chip"><b>{fmt(view, 2)} BPM</b><small>{modeLabel}</small></div>
        <div className="chips" role="group" aria-label="Chart tempo mode">
          {chips.map(([m, l]) => <button key={m} data-sfx="select" className={mode === m ? 'on' : ''} disabled={phase !== 'NOT_STARTED' || onsetBased} onClick={() => setMode(m)}>{l}</button>)}
        </div>
        {auto && <span className="badge warn">Auto-play demo</span>}
      </header>

      <div className="play-grid">
        <aside className="play-left">
          <div
            className={`combo-ring${hud.combo >= 50 ? ' hot' : hud.combo >= 20 ? ' warm' : ''}${comboTier ? ` tier-${comboTier.tier}` : ''}`}
            style={{ ['--combo-col' as string]: comboTier?.color ?? 'var(--mag)', ['--combo-glow' as string]: comboTier?.glow ?? 'var(--mag)' }}
          >
            <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" className="track" /><circle cx="60" cy="60" r="52" className="fill" style={{ strokeDasharray: 327, strokeDashoffset: 327 * (1 - ringFill) }} /></svg>
            <div>
              <small>{comboTier ? comboTier.title.replace(/^\d+×\s*/, '') : 'COMBO'}</small>
              <b key={hud.combo} className={hud.combo > 0 ? 'combo-tick' : undefined}>{hud.combo}</b>
              <span className="combo-next">{nextMilestone ? `NEXT ${nextMilestone}×` : 'APEX 100+'}</span>
            </div>
          </div>
          <ul className="grade-list">
            {GRADES.map(gr => <li key={gr} style={{ color: GRADE_COLOR[gr] }}><span>{gr}</span><b>{hud.counts[gr]}</b></li>)}
          </ul>
          <div className="score-line"><small>SCORE</small><b>{hud.score.toLocaleString()}</b></div>
          {battle && (() => {
            const c = hud.counts, judged = GRADES.reduce((n, gr) => n + c[gr], 0)
            const acc = judged ? (100 * GRADES.reduce((w, gr) => w + GRADE_WEIGHT[gr] * c[gr], 0)) / judged : 0
            const hits = judged - c.MISS
            return (
              <dl className="battle-own" aria-label="Your stats">
                <div><dt>ACCURACY</dt><dd>{acc.toFixed(1)}%</dd></div>
                <div><dt>MAX COMBO</dt><dd>{g.current.maxCombo}</dd></div>
                <div><dt>HITS</dt><dd>{hits}</dd></div>
                <div><dt>MISSES</dt><dd>{c.MISS}</dd></div>
                <div><dt>PROGRESS</dt><dd>{notes.length ? Math.round((100 * judged) / notes.length) : 0}%</dd></div>
              </dl>
            )
          })()}
        </aside>

        <div
          className={`stage${comboTier ? ` combo-tier-${comboTier.tier}` : ''}`}
          style={{ ['--combo-col' as string]: comboTier?.color ?? 'var(--line)', ['--combo-glow' as string]: comboTier?.glow ?? 'transparent' }}
          ref={stageEl}
          onPointerDown={onPointer}
        >
          <Highway getFrame={getFrame} theme={theme} />
          <GlStatusChip theme={theme} />
          {phase === 'NOT_STARTED' && (
            <div className="stage-card">
              <h2>Ready?</h2>
              {!battle && (hl?.ok || customOk) && (
                <div className="seg" role="group" aria-label="Play">
                  <button className={!range ? 'on' : ''} data-sfx="select" onClick={() => setPlayRange(null)}>Full song {fmtTime(fullA.song.duration)}</button>
                  {hl?.ok && <button className={isAuto ? 'on' : ''} data-sfx="select" onClick={() => setPlayRange({ start: hl.start, end: hl.end })}>Highlight {fmtTime(hl.start)}–{fmtTime(hl.end)}</button>}
                  {customOk && <button className={isCustom ? 'on' : ''} data-sfx="select" onClick={() => {
                    const start = customStart ?? (isCustom ? range!.start : hl?.ok ? hl.start : 0)
                    const end = customEnd ?? (isCustom ? range!.end : Math.min(Math.floor(fullA.song.duration), start + CUSTOM_LEN))
                    const r = customSectionRange(start, end, fullA.song.duration)
                    if (r) { setCustomStart(r.start); setCustomEnd(r.end); setPlayRange({ ...r, custom: true }) }
                  }}>Custom section</button>}
                </div>
              )}
              {isCustom && customOk && (() => {
                const D = fullA.song.duration, songEnd = Math.floor(D), cs = range!.start, ce = range!.end
                const maxStart = Math.max(0, songEnd - (ce - cs))
                const tl = fullA.timeline, bins = 120, e = new Array(bins).fill(0)
                tl.forEach(r => { const k = Math.min(bins - 1, Math.floor((r.timestamp / D) * bins)); if (k >= 0) e[k] = Math.max(e[k], r.energy) })
                const mx = Math.max(1e-9, ...e)
                return (
                  <div className="custom-range">
                    <svg viewBox="0 0 240 36" preserveAspectRatio="none" role="img" aria-label="Song loudness with your chosen section marked">
                      {e.map((v, i) => <rect key={i} x={i * 2} width="1.6" y={34 - (v / mx) * 32} height={(v / mx) * 32 + 0.5} className="cr-bar" />)}
                      <rect x={(cs / D) * 240} width={((ce - cs) / D) * 240} y="0" height="36" className="cr-win" />
                    </svg>
                    <label className="slider">Section start
                      <input type="range" min={0} max={maxStart} step={1} value={cs} aria-label="Start of your custom section"
                        onChange={ev => {
                          const nextStart = Math.min(maxStart, Math.max(0, Number(ev.target.value)))
                          const length = ce - cs
                          const nextEnd = Math.min(songEnd, nextStart + Math.max(MIN_CUSTOM_LEN, length))
                          const r = customSectionRange(nextStart, nextEnd, D)
                          if (r) { setCustomStart(r.start); setCustomEnd(r.end); setPlayRange({ ...r, custom: true }) }
                        }} />
                      <b className="mono">{fmtTime(cs)}</b>
                    </label>
                    <label className="slider">Section end
                      <input type="range" min={Math.min(songEnd, cs + MIN_CUSTOM_LEN)} max={Math.min(songEnd, cs + MAX_CUSTOM_LEN)} step={1} value={ce} aria-label="End of your custom section"
                        onChange={ev => {
                          const r = customSectionRange(cs, Number(ev.target.value), D)
                          if (r) { setCustomStart(r.start); setCustomEnd(r.end); setPlayRange({ ...r, custom: true }) }
                        }} />
                      <b className="mono">{fmtTime(ce)}</b>
                    </label>
                    <small className="muted">Choose any part of the song, from {fmtTime(MIN_CUSTOM_LEN)} up to {fmtTime(MAX_CUSTOM_LEN)}. Only this section is charted and played. The exact same start and end make the same leaderboard board.{notes.length < 10 ? ' This part has too few notes to be ranked: choose a busier section.' : ''}</small>
                  </div>
                )
              })()}
              <p className="muted">The chart is built from the analysis: loud sections get more notes, quiet sections fewer, and silence gets none. Lane = brightness of the sound at that moment (A darkest, F brightest).</p>
              <div className="seed-row"><span className="mono">{seed == null ? 'Fixed pattern' : `Pattern #${seed}`}</span>
                {variety === 'fresh' && <button className="btn ghost" data-sfx="shuffle" onClick={() => { setForced(null); setRolled(newSeed()) }}>New pattern</button>}
                {!battle && best && forced !== best.seed && <button className="btn ghost" data-sfx="select" onClick={() => setForced(best.seed)}>★ Play my best pattern (#{best.seed} · {best.acc.toFixed(1)}%)</button>}
                {forced != null && <small className="muted">Replaying your best pattern.</small>}
                <small className="muted">{variety === 'fresh' ? 'A new pattern each time you play (ranked on its own pattern board).' : variety === 'replay' ? 'Replaying the seed from Settings (ranked on its own pattern board).' : 'Same chart every time: ranked on the shared fixed-pattern board.'}</small></div>
              {onsetBased && <p className="notice">This song has no steady beat (pulse strength {fmt(a.tempo.pulse_strength, 2)}), so notes follow its strongest onsets instead of beats.</p>}
              {ambiguity && <p className="notice">Tempo check: {fmt(a.tempo.bpm, 1)} BPM could really be {fmt(ambiguity.alt, 1)} ({ambiguity.kind}-time). Use the 0.5× / 2.0× chips, or tap along on the Analyse page.</p>}
              {a.song.truncated && <p className="notice">Only the first {fmtTime(dur)} of this song was analysed, so the game ends there.</p>}
              {trackErr && <p className="notice warn">{trackErr}</p>}
              <button className="btn ghost" onClick={() => setPage('analyse')}>View full analysis of this song</button>
              <ThemePicker value={theme} onChange={setTheme} compact />
              <div className="seg" role="group" aria-label="Difficulty">
                {(['easy', 'normal', 'hard'] as Difficulty[]).map(d => <button key={d} className={difficulty === d ? 'on' : ''} data-sfx="select2" onClick={() => setDifficulty(d)}>{d}</button>)}
              </div>
              {plan.silentBeats > 0 && <small className="muted">{plan.silentBeats} beats fall in silence and get no note.</small>}
              <div className="lane-share">{LANES.map((l, i) => <span key={l} style={{ borderColor: lanes[i] }}>{l} {(laneShare[i] * 100).toFixed(0)}%</span>)}</div>
              <label className="toggle"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /><span>Auto-play demo (simulated player, not saved as a score)</span></label>
              <label className="toggle"><input type="checkbox" checked={tones} onChange={e => { setTones(e.target.checked); engine.setKeyTones(e.target.checked) }} /><span>Key tones (a soft note on every hit)</span></label>
              <button className="btn primary big" disabled={trackLoading} onClick={() => void start()}><PlayIcon size={18} /> {trackLoading ? 'Loading song audio…' : 'Start'}</button>
              <small className="muted">Keys A S D F, or tap the lanes. Timing offset: {calibrationMs} ms.{calibrationMs === 0 ? ' Calibrate in Settings if hits feel early or late.' : ''}</small>
            </div>
          )}
          {phase === 'COUNTDOWN' && <div className={`countdown${typeof count === 'string' ? ' word' : ''}`} key={count}>{count}</div>}
          {burst && phase === 'PLAYING' && (
            <div
              className={`combo-burst${burst.n >= 100 ? ' big' : burst.n >= 50 ? ' mid' : ''} tier-${burst.tier.tier}`}
              key={burst.k}
              aria-hidden="true"
              style={{ ['--combo-col' as string]: burst.tier.color, ['--combo-glow' as string]: burst.tier.glow }}
              onAnimationEnd={() => setBurst(null)}
            >
              <b>{burst.tier.combo}×</b>
              <span>{burst.tier.title.replace(/^\d+×\s*/, '')}</span>
              <small>{burst.tier.subtitle}</small>
            </div>
          )}
          {battle?.overlay}
          {phase === 'PAUSED' && (
            <div className="stage-card compact"><h2>Paused</h2><div className="row"><button className="btn primary" onClick={resume}>Resume</button><button className="btn" onClick={() => finish('manual')}>End run</button></div></div>
          )}
        </div>

        <aside className={`play-right${battle?.panel ? ' has-opp' : ''}`}>
          {battle?.panel}
          <div className="intensity-chip" style={{ borderColor: level ? INTENSITY_COLORS[level] : undefined }}><small>INTENSITY</small><b style={{ color: level ? INTENSITY_COLORS[level] : undefined }}>{level ?? '—'}</b></div>
          <div className="intensity-chip density"><small>NOTES NOW</small><b>{density.label}</b><span className="mono">{density.rate.toFixed(1)} / s</span></div>
          <div className="mini"><h4>Chart map</h4><LiveCanvas draw={drawMap} className="mini-canvas" />
            <p className="muted small">Bar height = notes per second. Colour = song intensity.</p></div>
        </aside>
      </div>

      <footer className="play-foot">
        <button className="icon-btn big" onClick={() => (phase === 'PLAYING' ? pause() : phase === 'PAUSED' ? resume() : undefined)} aria-label={phase === 'PAUSED' ? 'Resume' : 'Pause'} disabled={!!battle || phase === 'NOT_STARTED' || phase === 'COUNTDOWN'}>
          {phase === 'PAUSED' ? <PlayIcon size={20} /> : <Pause size={20} />}
        </button>
        <span ref={clock} className="mono" />
        <div className="progress"><div ref={progress} className="progress-fill" />{a.intensity.reliable && <IntensityBar segments={a.intensity.segments} duration={dur} height={4} />}</div>
        <Volume2 size={16} className="muted" />
      </footer>
    </div>
  )
}
