import type { Grade } from '../types'

/** Accuracy weight per grade. The two top grades count as 1.0 (accuracy never exceeds 100%); they only add score. */
export const GRADE_WEIGHT: Record<Grade, number> = { ANOMALY: 1, EXCEPTIONAL: 1, PERFECT: 1, GREAT: 0.7, GOOD: 0.4, MISS: 0 }
export const GRADES: Grade[] = ['ANOMALY', 'EXCEPTIONAL', 'PERFECT', 'GREAT', 'GOOD', 'MISS']
export const emptyCounts = (): Record<Grade, number> => ({ ANOMALY: 0, EXCEPTIONAL: 0, PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 })
export const GRADE_COLOR: Record<Grade, string> = { ANOMALY: '#ff3df2', EXCEPTIONAL: '#ffe14d', PERFECT: '#35e8ff', GREAT: '#7cff9b', GOOD: '#b7a6ff', MISS: '#ff5577' }
/** 0 = miss .. 5 = anomaly, used to scale effects. */
export const GRADE_RANK: Record<Grade, number> = { MISS: 0, GOOD: 1, GREAT: 2, PERFECT: 3, EXCEPTIONAL: 4, ANOMALY: 5 }
