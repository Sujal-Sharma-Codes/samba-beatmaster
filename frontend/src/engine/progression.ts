/**
 * Player Progression: Tasks & Mastery Levels (Rookie -> Experienced -> Advanced -> Mastery).
 *
 * Every task is designed to work on ANY song the player picks/analyses/battles on — nothing is tied to a hardcoded track.
 * Pure logic with injectable storage so it can be unit-tested in Node without a browser.
 */
import type { RunResult } from '../types'

export type PlayerLevelId = 'rookie' | 'experienced' | 'advanced' | 'mastery'

export type LevelDef = {
  id: PlayerLevelId
  name: string
  minTasks: number
  tagline: string
  color: string
  glow: string
}

export const LEVELS: readonly LevelDef[] = [
  { id: 'rookie',      name: 'Rookie',      minTasks: 0,  tagline: 'Stepping onto the floor',   color: '#7fd3e0', glow: 'rgba(127, 211, 224, 0.35)' },
  { id: 'experienced', name: 'Experienced', minTasks: 3,  tagline: 'Locked into the groove',    color: '#35e8ff', glow: 'rgba(53, 232, 255, 0.4)' },
  { id: 'advanced',    name: 'Advanced',    minTasks: 7,  tagline: 'Commanding the highway',    color: '#b47aff', glow: 'rgba(180, 122, 255, 0.45)' },
  { id: 'mastery',     name: 'Mastery',     minTasks: 12, tagline: 'True Samba Beatmaster',     color: '#ffd23f', glow: 'rgba(255, 210, 63, 0.5)' },
] as const

export type TaskDef = {
  id: string
  title: string
  description: string
  category: 'explore' | 'combo' | 'precision' | 'social'
  tierHint: string
}

export const TASKS: readonly TaskDef[] = [
  { id: 'analyse_custom', title: 'Song Seeker',          description: 'Upload and analyse any real song in the Analysis section.',              category: 'explore',   tierHint: 'Rookie' },
  { id: 'tap_tempo',      title: 'Tempo Detective',      description: 'Use "Check the tempo" on Analyse (3+ taps) on any song.',                 category: 'explore',   tierHint: 'Rookie' },
  { id: 'first_clear',    title: 'First Beat Cleared',   description: 'Complete a real run in Play with at least 60% accuracy.',                category: 'precision', tierHint: 'Rookie' },
  { id: 'combo_10',       title: '10× Ignition',         description: 'Hit a 10× combo streak on any song you pick.',                           category: 'combo',     tierHint: 'Experienced' },
  { id: 'combo_20',       title: '20× Groove Locked',    description: 'Hit a 20× combo streak on any song.',                                    category: 'combo',     tierHint: 'Experienced' },
  { id: 'two_songs',      title: 'Playlist Explorer',    description: 'Complete real runs on 2 different songs.',                               category: 'explore',   tierHint: 'Experienced' },
  { id: 'accuracy_80',    title: 'Sharp Ear',            description: 'Finish any song with 80%+ accuracy (Grade B or better).',                category: 'precision', tierHint: 'Experienced' },
  { id: 'combo_30',       title: '30× Unstoppable',      description: 'Reach the 30× combo arrival on any song.',                               category: 'combo',     tierHint: 'Advanced' },
  { id: 'combo_40',       title: '40× Hyperdrive',       description: 'Reach the 40× combo arrival on any song.',                               category: 'combo',     tierHint: 'Advanced' },
  { id: 'accuracy_90',    title: 'Clean Precision',      description: 'Finish any song with 90%+ accuracy (Grade A or S).',                     category: 'precision', tierHint: 'Advanced' },
  { id: 'combo_50',       title: '50× Overload',         description: 'Reach the 50× combo arrival on any song.',                               category: 'combo',     tierHint: 'Advanced' },
  { id: 'hard_clear',     title: 'Hard Mode Challenger', description: 'Complete any song on Hard difficulty with 75%+ accuracy.',               category: 'precision', tierHint: 'Advanced' },
  { id: 'battle_play',    title: 'Rhythm Duelist',       description: 'Finish an Online Battle match with another player.',                     category: 'social',    tierHint: 'Mastery' },
  { id: 'combo_75',       title: '75× Transcendent',     description: 'Reach the 75× combo arrival on any song.',                               category: 'combo',     tierHint: 'Mastery' },
  { id: 'combo_100',      title: '100× Legend',          description: 'Reach the 100× combo arrival on any song.',                              category: 'combo',     tierHint: 'Mastery' },
] as const

export type BeatMoment = {
  id: string
  songName: string
  kind: 'play' | 'battle' | 'analyse'
  score?: number
  accuracy?: number
  maxCombo?: number
  won?: boolean
  at: number
}

export type PlayerProgress = {
  completed: Record<string, { at: number; songName?: string }>
  songsPlayed: string[]
  songsAnalysed: string[]
  runsCompleted: number
  battlesCompleted: number
  battlesWon: number
  bestComboEver: number
  bestAccuracyEver: number
  songNotes: Record<string, string>
  moments: BeatMoment[]
}

export type ProgressEventOutcome = {
  progress: PlayerProgress
  newlyCompleted: TaskDef[]
  prevLevel: LevelDef
  newLevel: LevelDef
  leveledUp: boolean
}

export type KV = { getItem(k: string): string | null; setItem(k: string, v: string): void }

export const PROGRESS_KEY = 'sb.progression.v1'

export function emptyProgress(): PlayerProgress {
  return {
    completed: {},
    songsPlayed: [],
    songsAnalysed: [],
    runsCompleted: 0,
    battlesCompleted: 0,
    battlesWon: 0,
    bestComboEver: 0,
    bestAccuracyEver: 0,
    songNotes: {},
    moments: [],
  }
}

export function levelForCount(completedCount: number): LevelDef {
  let cur = LEVELS[0]
  for (const lv of LEVELS) {
    if (completedCount >= lv.minTasks) cur = lv
  }
  return cur
}

export function nextLevelForCount(completedCount: number): LevelDef | null {
  for (const lv of LEVELS) {
    if (completedCount < lv.minTasks) return lv
  }
  return null
}

function defaultKV(): KV | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

function readAll(kv: KV | null): Record<string, PlayerProgress> {
  if (!kv) return {}
  try {
    const raw = kv.getItem(PROGRESS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function sanitizeProgress(p: Partial<PlayerProgress> | undefined): PlayerProgress {
  const base = emptyProgress()
  if (!p || typeof p !== 'object') return base
  return {
    completed: p.completed && typeof p.completed === 'object' ? p.completed : {},
    songsPlayed: Array.isArray(p.songsPlayed) ? p.songsPlayed.filter(x => typeof x === 'string') : [],
    songsAnalysed: Array.isArray(p.songsAnalysed) ? p.songsAnalysed.filter(x => typeof x === 'string') : [],
    runsCompleted: typeof p.runsCompleted === 'number' ? p.runsCompleted : 0,
    battlesCompleted: typeof p.battlesCompleted === 'number' ? p.battlesCompleted : 0,
    battlesWon: typeof p.battlesWon === 'number' ? p.battlesWon : 0,
    bestComboEver: typeof p.bestComboEver === 'number' ? p.bestComboEver : 0,
    bestAccuracyEver: typeof p.bestAccuracyEver === 'number' ? p.bestAccuracyEver : 0,
    songNotes: p.songNotes && typeof p.songNotes === 'object' ? p.songNotes : {},
    moments: Array.isArray(p.moments) ? p.moments.slice(0, 12) : [],
  }
}

export function loadProgress(profileId = 'default', kv: KV | null = defaultKV()): PlayerProgress {
  const all = readAll(kv)
  return sanitizeProgress(all[profileId])
}

function writeProgress(profileId: string, progress: PlayerProgress, kv: KV | null = defaultKV()): void {
  if (!kv) return
  try {
    const all = readAll(kv)
    all[profileId] = progress
    kv.setItem(PROGRESS_KEY, JSON.stringify(all))
  } catch {
    /* ignore storage quota errors */
  }
}

function unlock(p: PlayerProgress, ids: string[], songName: string | undefined, now: number): TaskDef[] {
  const unlocked: TaskDef[] = []
  for (const id of ids) {
    if (p.completed[id]) continue
    const def = TASKS.find(t => t.id === id)
    if (!def) continue
    p.completed[id] = { at: now, songName }
    unlocked.push(def)
  }
  return unlocked
}

function pushMoment(p: PlayerProgress, m: Omit<BeatMoment, 'id'>) {
  p.moments = [{ ...m, id: `${m.at}-${Math.random().toString(36).slice(2, 6)}` }, ...p.moments].slice(0, 10)
}

function finishMutation(profileId: string, prevCount: number, next: PlayerProgress, newlyCompleted: TaskDef[], kv: KV | null): ProgressEventOutcome {
  writeProgress(profileId, next, kv)
  const newCount = Object.keys(next.completed).length
  const prevLevel = levelForCount(prevCount)
  const newLevel = levelForCount(newCount)
  return {
    progress: next,
    newlyCompleted,
    prevLevel,
    newLevel,
    leveledUp: newLevel.id !== prevLevel.id,
  }
}

export function recordSongAnalysed(profileId: string, trackId: string, songName: string, isBuiltin: boolean, kv: KV | null = defaultKV(), now = Date.now()): ProgressEventOutcome {
  const p = loadProgress(profileId, kv)
  const prevCount = Object.keys(p.completed).length
  const toUnlock: string[] = []
  if (!isBuiltin) {
    if (!p.songsAnalysed.includes(trackId)) p.songsAnalysed = [...p.songsAnalysed, trackId]
    toUnlock.push('analyse_custom')
    pushMoment(p, { songName, kind: 'analyse', at: now })
  }
  const newly = unlock(p, toUnlock, songName, now)
  return finishMutation(profileId, prevCount, p, newly, kv)
}

export function recordTapTempo(profileId: string, songName: string, kv: KV | null = defaultKV(), now = Date.now()): ProgressEventOutcome {
  const p = loadProgress(profileId, kv)
  const prevCount = Object.keys(p.completed).length
  const newly = unlock(p, ['tap_tempo'], songName, now)
  return finishMutation(profileId, prevCount, p, newly, kv)
}

export function recordPlayRun(profileId: string, run: RunResult, kv: KV | null = defaultKV(), now = Date.now()): ProgressEventOutcome {
  const p = loadProgress(profileId, kv)
  const prevCount = Object.keys(p.completed).length
  if (run.auto) {
    const lv = levelForCount(prevCount)
    return { progress: p, newlyCompleted: [], prevLevel: lv, newLevel: lv, leveledUp: false }
  }
  p.runsCompleted += 1
  if (!p.songsPlayed.includes(run.trackId)) p.songsPlayed = [...p.songsPlayed, run.trackId]
  p.bestComboEver = Math.max(p.bestComboEver, run.maxCombo)
  p.bestAccuracyEver = Math.max(p.bestAccuracyEver, run.accuracy)
  pushMoment(p, { songName: run.name, kind: 'play', score: run.score, accuracy: run.accuracy, maxCombo: run.maxCombo, at: now })

  const toUnlock: string[] = []
  if (run.accuracy >= 60) toUnlock.push('first_clear')
  if (run.accuracy >= 80) toUnlock.push('accuracy_80')
  if (run.accuracy >= 90) toUnlock.push('accuracy_90')
  if (run.difficulty === 'hard' && run.accuracy >= 75) toUnlock.push('hard_clear')
  if (p.songsPlayed.length >= 2) toUnlock.push('two_songs')
  if (run.maxCombo >= 10) toUnlock.push('combo_10')
  if (run.maxCombo >= 20) toUnlock.push('combo_20')
  if (run.maxCombo >= 30) toUnlock.push('combo_30')
  if (run.maxCombo >= 40) toUnlock.push('combo_40')
  if (run.maxCombo >= 50) toUnlock.push('combo_50')
  if (run.maxCombo >= 75) toUnlock.push('combo_75')
  if (run.maxCombo >= 100) toUnlock.push('combo_100')

  const newly = unlock(p, toUnlock, run.name, now)
  return finishMutation(profileId, prevCount, p, newly, kv)
}

export function recordBattleRun(
  profileId: string,
  info: { trackId: string; songName: string; score: number; accuracy: number; maxCombo: number; won: boolean; completed: boolean },
  kv: KV | null = defaultKV(),
  now = Date.now(),
): ProgressEventOutcome {
  const p = loadProgress(profileId, kv)
  const prevCount = Object.keys(p.completed).length
  p.battlesCompleted += 1
  if (info.won) p.battlesWon += 1
  if (!p.songsPlayed.includes(info.trackId)) p.songsPlayed = [...p.songsPlayed, info.trackId]
  p.bestComboEver = Math.max(p.bestComboEver, info.maxCombo)
  p.bestAccuracyEver = Math.max(p.bestAccuracyEver, info.accuracy)
  pushMoment(p, { songName: info.songName, kind: 'battle', score: info.score, accuracy: info.accuracy, maxCombo: info.maxCombo, won: info.won, at: now })

  const toUnlock: string[] = []
  if (info.completed) toUnlock.push('battle_play')
  if (info.accuracy >= 60) toUnlock.push('first_clear')
  if (info.accuracy >= 80) toUnlock.push('accuracy_80')
  if (info.accuracy >= 90) toUnlock.push('accuracy_90')
  if (p.songsPlayed.length >= 2) toUnlock.push('two_songs')
  if (info.maxCombo >= 10) toUnlock.push('combo_10')
  if (info.maxCombo >= 20) toUnlock.push('combo_20')
  if (info.maxCombo >= 30) toUnlock.push('combo_30')
  if (info.maxCombo >= 40) toUnlock.push('combo_40')
  if (info.maxCombo >= 50) toUnlock.push('combo_50')
  if (info.maxCombo >= 75) toUnlock.push('combo_75')
  if (info.maxCombo >= 100) toUnlock.push('combo_100')

  const newly = unlock(p, toUnlock, info.songName, now)
  return finishMutation(profileId, prevCount, p, newly, kv)
}

export function saveSongNote(profileId: string, trackId: string, note: string, kv: KV | null = defaultKV()): PlayerProgress {
  const p = loadProgress(profileId, kv)
  const cleaned = note.trim().slice(0, 120)
  if (cleaned) p.songNotes = { ...p.songNotes, [trackId]: cleaned }
  else {
    const copy = { ...p.songNotes }
    delete copy[trackId]
    p.songNotes = copy
  }
  writeProgress(profileId, p, kv)
  return p
}
