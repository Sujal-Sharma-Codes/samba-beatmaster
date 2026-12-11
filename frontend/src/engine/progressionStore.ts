/**
 * Reactive progression store for Tasks & Levels (Rookie -> Experienced -> Advanced -> Mastery)
 * and personal song dedications / beat memories.
 */
import { useSyncExternalStore } from 'react'
import type { RunResult } from '../types'
import { profileStore } from './profileStore'
import {
  levelForCount,
  loadProgress,
  nextLevelForCount,
  recordBattleRun,
  recordPlayRun,
  recordSongAnalysed,
  recordTapTempo,
  saveSongNote,
} from './progression'
import type { LevelDef, PlayerProgress, ProgressEventOutcome, TaskDef } from './progression'

export type ProgressToast = {
  id: number
  tasks: TaskDef[]
  leveledUpTo: LevelDef | null
}

export type ProgressSnap = {
  profileId: string
  progress: PlayerProgress
  completedCount: number
  level: LevelDef
  nextLevel: LevelDef | null
  toast: ProgressToast | null
}

let toastSeq = 0
let toastTimer: number | null = null
let activeToast: ProgressToast | null = null

const currentPid = () => profileStore.current()?.id ?? 'default'

function buildSnap(): ProgressSnap {
  const pid = currentPid()
  const progress = loadProgress(pid)
  const completedCount = Object.keys(progress.completed).length
  return {
    profileId: pid,
    progress,
    completedCount,
    level: levelForCount(completedCount),
    nextLevel: nextLevelForCount(completedCount),
    toast: activeToast,
  }
}

let snap: ProgressSnap = buildSnap()
const subs = new Set<() => void>()
const emit = () => {
  snap = buildSnap()
  subs.forEach(f => f())
}

profileStore.subscribe(() => {
  if (currentPid() !== snap.profileId) {
    activeToast = null
    if (toastTimer != null && typeof window !== 'undefined') {
      window.clearTimeout(toastTimer)
      toastTimer = null
    }
    emit()
  }
})

function handleOutcome(o: ProgressEventOutcome): ProgressEventOutcome {
  if (o.newlyCompleted.length > 0 || o.leveledUp) {
    const id = ++toastSeq
    activeToast = {
      id,
      tasks: o.newlyCompleted,
      leveledUpTo: o.leveledUp ? o.newLevel : null,
    }
    if (typeof window !== 'undefined') {
      if (toastTimer != null) window.clearTimeout(toastTimer)
      toastTimer = window.setTimeout(() => {
        if (activeToast?.id === id) {
          activeToast = null
          emit()
        }
      }, 6500)
    }
  }
  emit()
  return o
}

export const progressionStore = {
  subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f) } },
  get: () => snap,
  dismissToast() {
    if (toastTimer != null && typeof window !== 'undefined') {
      window.clearTimeout(toastTimer)
      toastTimer = null
    }
    activeToast = null
    emit()
  },
  onSongAnalysed(trackId: string, songName: string, isBuiltin: boolean) {
    return handleOutcome(recordSongAnalysed(currentPid(), trackId, songName, isBuiltin))
  },
  onTapTempo(songName: string) {
    return handleOutcome(recordTapTempo(currentPid(), songName))
  },
  onPlayRun(run: RunResult) {
    return handleOutcome(recordPlayRun(currentPid(), run))
  },
  onBattleRun(info: { trackId: string; songName: string; score: number; accuracy: number; maxCombo: number; won: boolean; completed: boolean }) {
    return handleOutcome(recordBattleRun(currentPid(), info))
  },
  setSongNote(trackId: string, note: string) {
    saveSongNote(currentPid(), trackId, note)
    emit()
  },
}

export const useProgress = () => useSyncExternalStore(progressionStore.subscribe, progressionStore.get)
