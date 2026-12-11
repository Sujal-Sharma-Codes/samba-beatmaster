/**
 * Musical Vibe & Human Connection helpers:
 * - Translates raw librosa acoustic metrics into human, relatable musical mood descriptions.
 * - Gives warm, personal encouragement after a run (celebrating streak moments and resilience).
 * - Defines positive quick reactions for Online Battle rooms.
 */
import type { Analysis, RunResult } from '../types'
import { mean } from './analysis'

export type SongVibe = {
  headline: string
  description: string
  tags: string[]
}

export type ReactionId = 'fire' | 'music' | 'spark' | 'clap' | 'love' | 'gg'
export const BATTLE_REACTIONS: readonly { id: ReactionId; emoji: string; label: string; phrase: string }[] = [
  { id: 'fire',  emoji: '🔥', label: 'Hype!',        phrase: 'is hyped!' },
  { id: 'music', emoji: '🎵', label: 'Love this!',   phrase: 'loves this song!' },
  { id: 'spark', emoji: '⚡', label: 'Locked in',    phrase: 'is locked in!' },
  { id: 'clap',  emoji: '👏', label: 'Nice!',        phrase: 'cheers you on!' },
  { id: 'love',  emoji: '💜', label: 'Good vibes',   phrase: 'sent good vibes!' },
  { id: 'gg',    emoji: '🏆', label: 'GG!',          phrase: 'says GG!' },
] as const

export function describeSongVibe(a: Analysis): SongVibe {
  const tl = a.timeline
  const bpm = a.tempo.bpm
  const pulse = a.tempo.pulse_strength ?? 0.3
  const avgEnergy = mean(tl.map(r => r.energy)) || 0.01
  const avgLow = mean(tl.map(r => r.low_energy)) || 0
  const avgHigh = mean(tl.map(r => r.high_energy)) || 0
  const avgCentroid = mean(tl.map(r => r.spectral_centroid)) || 1200

  const bassHeavy = avgLow > avgEnergy * 0.48
  const bright = avgCentroid > 2200 || avgHigh > avgEnergy * 0.32
  const steady = a.tempo.reliable && pulse >= 0.25

  const highShare = a.intensity.cluster_summary?.HIGH?.share_of_song ?? 0
  const lowShare = a.intensity.cluster_summary?.LOW?.share_of_song ?? 0

  let headline = 'Living Rhythm Canvas'
  let description = 'Balanced energy and clear dynamics — great for sharing a run side by side.'

  if (bpm != null && bpm >= 132 && highShare >= 0.25) {
    headline = 'Electric High-Energy Rush'
    description = 'Fast, driving pulse with punchy peak sections — built to light up big combos with a friend.'
  } else if (bassHeavy && steady) {
    headline = 'Warm Bass-Driven Groove'
    description = 'Deep low-end warmth with a steady heartbeat — easy to feel in your chest and lock into together.'
  } else if (bright && steady) {
    headline = 'Crisp & Radiant Pulse'
    description = 'Bright, shimmering highs and crisp transients — every beat pops right off the highway.'
  } else if (lowShare >= 0.4 && highShare >= 0.2) {
    headline = 'Storyteller Dynamics'
    description = 'Moves between quiet breathing spaces and full-energy choruses — rewards patience before the drop.'
  } else if (!steady) {
    headline = 'Expressive Free-Time Feel'
    description = 'Organic, shifting timing that breathes like a live performance — follow the strongest accents.'
  }

  const tags: string[] = []
  if (bpm != null) tags.push(`${Math.round(bpm)} BPM`)
  tags.push(bassHeavy ? 'Warm Bass' : bright ? 'Bright Sparkle' : 'Balanced Mix')
  tags.push(highShare >= 0.3 ? 'Big Drops' : steady ? 'Steady Pocket' : 'Expressive Flow')

  return { headline, description, tags }
}

export function describeRunMoment(r: RunResult): { headline: string; message: string } {
  const total = Math.max(1, r.judgements.length)
  const misses = r.judgements.filter(j => j.grade === 'MISS').length
  const topHits = r.judgements.filter(j => j.grade === 'ANOMALY' || j.grade === 'EXCEPTIONAL').length

  if (misses === 0 && r.accuracy >= 95) {
    return {
      headline: 'Pure Flow State',
      message: `Zero misses across all ${total} notes of ${r.name}. That kind of locked-in focus is what rhythm memories are made of.`,
    }
  }
  if (r.maxCombo >= 75) {
    return {
      headline: `${r.maxCombo}× Streak Power`,
      message: `Holding a ${r.maxCombo}-note run shows real musical instinct — you weren't just reacting, you were riding inside the song.`,
    }
  }
  if (r.maxCombo >= 30 && misses > 0) {
    return {
      headline: 'Resilient Groove',
      message: `Even after a slip, you locked back in and strung together ${r.maxCombo} straight hits. Recovering mid-song is a true player's habit.`,
    }
  }
  if (topHits >= 5) {
    return {
      headline: 'Razor-Sharp Timing',
      message: `You nailed ${topHits} Exceptional/Anomaly hits right on the center of the beat — your ear for the pocket is dialed in.`,
    }
  }
  if (r.accuracy >= 75) {
    return {
      headline: 'Finding Your Pocket',
      message: `${r.accuracy.toFixed(1)}% on ${r.name}. Each pass teaches your hands the shape of this track — invite someone for a battle when you're ready!`,
    }
  }
  return {
    headline: 'Every Run Builds Feel',
    message: `You rode through ${r.name} to the end. Try tapping along in Analyse or checking your timing offset in Settings to make the next run click.`,
  }
}
