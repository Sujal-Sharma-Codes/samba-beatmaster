/**
 * Flashy combo milestone definitions for 10 - 20 - 30 - 40 - 50 - 75 - 100.
 * Pure data + helpers so both the canvas renderer, audio arrival synth, and HUD ring stay in sync.
 */

export const COMBO_MILESTONES = [10, 20, 30, 40, 50, 75, 100] as const
export type ComboMilestoneCount = (typeof COMBO_MILESTONES)[number]

export type ComboMilestoneInfo = {
  combo: ComboMilestoneCount
  tier: number          // 1..7
  title: string
  subtitle: string
  color: string
  glow: string
  accent: string
  sparks: number
}

export const MILESTONE_TABLE: Record<ComboMilestoneCount, ComboMilestoneInfo> = {
  10:  { combo: 10,  tier: 1, title: '10× IGNITION',      subtitle: 'LOCKED IN',         color: '#35e8ff', glow: '#35e8ff', accent: '#ffffff', sparks: 18 },
  20:  { combo: 20,  tier: 2, title: '20× GROOVE',        subtitle: 'RHYTHM FLOWING',    color: '#9a6cff', glow: '#b88cff', accent: '#35e8ff', sparks: 22 },
  30:  { combo: 30,  tier: 3, title: '30× UNSTOPPABLE',   subtitle: 'ELECTRIC SURGE',    color: '#ff4fc8', glow: '#ff4fc8', accent: '#ffd166', sparks: 26 },
  40:  { combo: 40,  tier: 4, title: '40× HYPERDRIVE',    subtitle: 'BLAZING TEMPO',     color: '#ff9f28', glow: '#ff6e14', accent: '#fff0a8', sparks: 30 },
  50:  { combo: 50,  tier: 5, title: '50× OVERLOAD',      subtitle: 'PURE MOMENTUM',     color: '#ffd23f', glow: '#ff9a3c', accent: '#ffffff', sparks: 34 },
  75:  { combo: 75,  tier: 6, title: '75× TRANSCENDENT',  subtitle: 'COSMIC HARMONY',    color: '#5effc8', glow: '#35e8ff', accent: '#ff4fc8', sparks: 40 },
  100: { combo: 100, tier: 7, title: '100× GODLIKE',      subtitle: 'BEATMASTER APEX',   color: '#ff3df2', glow: '#ffd23f', accent: '#35e8ff', sparks: 48 },
}

const MILESTONE_SET = new Set<number>(COMBO_MILESTONES)

/** Returns milestone info if `combo` is exactly one of 10, 20, 30, 40, 50, 75, 100. */
export function getComboMilestone(combo: number): ComboMilestoneInfo | null {
  return MILESTONE_SET.has(combo) ? MILESTONE_TABLE[combo as ComboMilestoneCount] : null
}

/** Returns the highest milestone already reached at or below `combo` (for persistent HUD/stage aura). */
export function currentComboTier(combo: number): ComboMilestoneInfo | null {
  for (let i = COMBO_MILESTONES.length - 1; i >= 0; i--) {
    const m = COMBO_MILESTONES[i]
    if (combo >= m) return MILESTONE_TABLE[m]
  }
  return null
}

/** Next milestone target, or null once 100+ is reached. */
export function nextComboMilestone(combo: number): ComboMilestoneCount | null {
  for (const m of COMBO_MILESTONES) {
    if (combo < m) return m
  }
  return null
}

/** Smooth 0..1 fill between the previous milestone and the next milestone (1.0 at 100+). */
export function comboRingProgress(combo: number): number {
  if (combo <= 0) return 0
  if (combo >= 100) return 1
  let prev = 0
  for (const m of COMBO_MILESTONES) {
    if (combo < m) return (combo - prev) / (m - prev)
    prev = m
  }
  return 1
}
