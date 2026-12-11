// Verification checks for combo milestones (10-20-30-40-50-75-100), progression tasks/levels, and vibe helpers.
import { COMBO_MILESTONES, comboRingProgress, currentComboTier, getComboMilestone, nextComboMilestone } from '../src/engine/comboEffects'
import {
  LEVELS,
  TASKS,
  levelForCount,
  loadProgress,
  nextLevelForCount,
  recordBattleRun,
  recordPlayRun,
  recordSongAnalysed,
  recordTapTempo,
  saveSongNote,
} from '../src/engine/progression'
import type { KV } from '../src/engine/progression'
import { BATTLE_REACTIONS, describeRunMoment, describeSongVibe } from '../src/engine/vibe'
import { themeOverdrive } from '../src/components/Gl3d'
import type { Analysis, RunResult } from '../src/types'

let pass = 0, fail = 0
const ok = (name: string, cond: boolean, detail?: unknown) => {
  if (cond) { pass++; console.log('  ok  ', name) }
  else { fail++; console.log('  FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) }
}

const memKV = (): KV => {
  const m = new Map<string, string>()
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v) } }
}

const runFixture = (o: Partial<RunResult> = {}): RunResult => ({
  trackId: 'song_a',
  name: 'Sunset Samba',
  difficulty: 'normal',
  mode: 'normal',
  seed: 42,
  score: 12000,
  accuracy: 85,
  grade: 'B',
  maxCombo: 25,
  judgements: [{ id: 1, lane: 0, noteTime: 1, offsetMs: 5, grade: 'EXCEPTIONAL' }],
  segments: [{ start: 0, end: 20, label: 'HIGH' }],
  duration: 60,
  auto: false,
  ...o,
})

console.log('\n1. Combo milestones (10-20-30-40-50-75-100)')
ok('exact milestone list is [10,20,30,40,50,75,100]', JSON.stringify([...COMBO_MILESTONES]) === '[10,20,30,40,50,75,100]')
ok('every milestone returns distinct tier & title', COMBO_MILESTONES.every((m, i) => getComboMilestone(m)?.tier === i + 1))
ok('non-milestone counts return null', getComboMilestone(9) === null && getComboMilestone(15) === null && getComboMilestone(60) === null)
ok('currentComboTier tracks highest crossed threshold', currentComboTier(9) === null && currentComboTier(24)?.combo === 20 && currentComboTier(120)?.combo === 100)
ok('nextComboMilestone advances cleanly to null after 100', nextComboMilestone(0) === 10 && nextComboMilestone(50) === 75 && nextComboMilestone(100) === null)
ok('comboRingProgress spans 0..1 across segments', comboRingProgress(0) === 0 && comboRingProgress(5) === 0.5 && comboRingProgress(100) === 1)

console.log('\n2. Tasks & Progression Levels (Rookie -> Experienced -> Advanced -> Mastery)')
ok('level order matches Rookie, Experienced, Advanced, Mastery', LEVELS.map(l => l.id).join(',') === 'rookie,experienced,advanced,mastery')
ok('level thresholds work', levelForCount(0).id === 'rookie' && levelForCount(3).id === 'experienced' && levelForCount(7).id === 'advanced' && levelForCount(12).id === 'mastery')
ok('nextLevelForCount stops at null on Mastery', nextLevelForCount(0)?.id === 'experienced' && nextLevelForCount(12) === null)

const kv = memKV()
const pid = 'user1'
const autoOutcome = recordPlayRun(pid, runFixture({ auto: true, maxCombo: 100, accuracy: 100 }), kv)
ok('auto-play demo grants 0 tasks and 0 runs', autoOutcome.newlyCompleted.length === 0 && autoOutcome.progress.runsCompleted === 0)

recordSongAnalysed(pid, 'custom1', 'Custom Song 1', false, kv)
recordTapTempo(pid, 'Custom Song 1', kv)
const exp = recordPlayRun(pid, runFixture({ trackId: 'custom1', name: 'Custom Song 1', maxCombo: 22, accuracy: 82 }), kv)
ok('completing any song advances tasks & reaches Experienced (3+ tasks)', Object.keys(exp.progress.completed).length >= 5 && exp.newLevel.id === 'experienced')

const adv = recordPlayRun(pid, runFixture({ trackId: 'custom2', name: 'Custom Song 2', difficulty: 'normal', maxCombo: 40, accuracy: 86 }), kv)
ok('playing a 2nd custom song with 86% and 40 combo unlocks Advanced (7-11 tasks)', Object.keys(adv.progress.completed).length >= 7 && Object.keys(adv.progress.completed).length < 12 && adv.newLevel.id === 'advanced')

const mast = recordBattleRun(pid, { trackId: 'custom2', songName: 'Custom Song 2', score: 25000, accuracy: 95, maxCombo: 102, won: true, completed: true }, kv)
recordPlayRun(pid, runFixture({ trackId: 'custom2', name: 'Custom Song 2', difficulty: 'hard', maxCombo: 80, accuracy: 92 }), kv)
const finalProg = loadProgress(pid, kv)
ok('finishing battle + Hard 92% + 100 combo unlocks all Mastery tasks (15/15)', Object.keys(finalProg.completed).length === TASKS.length && mast.newLevel.id === 'mastery')

saveSongNote(pid, 'custom1', '  Late night jam with friends  ', kv)
ok('personal song note persists cleanly', loadProgress(pid, kv).songNotes.custom1 === 'Late night jam with friends')
saveSongNote(pid, 'custom1', '   ', kv)
ok('blank personal note removes entry cleanly', !('custom1' in loadProgress(pid, kv).songNotes))

console.log('\n3. Musical Vibe & Battle Reactions')
const sampleAnalysis: Analysis = {
  contract_version: '0.5.0-ds',
  metadata: { sr: 22050, hop_length: 512, analysis_time_sec: 1.5 },
  song: { name: 'Vibe Track', duration: 90 },
  tempo: { bpm: 138, confidence: 0.9, reliable: true, method: 'librosa', pulse_strength: 0.6 },
  beats: [0.5, 1.0],
  onsets: { times: [0.5, 1.0], reliable: true, method: 'peak' },
  features: {},
  intensity: { reliable: true, method: 'kmeans', silhouette: 0.6, segments: [{ start: 0, end: 90, label: 'HIGH' }], cluster_summary: { HIGH: { share_of_song: 0.5, mean_energy: 0.5, mean_centroid_hz: 1800 } } },
  timeline: [{ timestamp: 1, energy: 0.5, low_energy: 0.2, low_mid_energy: 0.1, high_mid_energy: 0.1, high_energy: 0.1, spectral_centroid: 1800, spectral_flux: 0.2, onset_strength: 0.5, is_beat: true }],
}
const vibe = describeSongVibe(sampleAnalysis)
const moment = describeRunMoment(runFixture({ maxCombo: 80, accuracy: 96, judgements: [{ id: 1, lane: 0, noteTime: 1, offsetMs: 4, grade: 'ANOMALY' }] }))
ok('describeSongVibe returns headline, description, tags', Boolean(vibe.headline && vibe.description && vibe.tags.length >= 2))
ok('describeRunMoment celebrates zero-miss high accuracy', moment.headline === 'Pure Flow State')
ok('BATTLE_REACTIONS has 6 positive reactions', BATTLE_REACTIONS.length === 6)

console.log('\n4. 3D Theme Overdrive (combo / milestone shader scaling)')
{
  const od0 = themeOverdrive(0, 0, 0, false)
  const od50 = themeOverdrive(50, 5, 0.7, false)
  const od120 = themeOverdrive(120, 7, 1.5, false)
  const odRed = themeOverdrive(100, 7, 1, true)
  ok('themeOverdrive clamps cleanly 0..1 and caps at 100 combo', od0.combo01 === 0 && od50.combo01 === 0.5 && od50.burst === 0.7 && od120.combo01 === 1 && od120.burst === 1)
  ok('themeOverdrive zeros out cleanly under reduced motion', odRed.combo01 === 0 && odRed.tier01 === 0 && odRed.burst === 0)
}

console.log(`\nupgrade_check: ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
