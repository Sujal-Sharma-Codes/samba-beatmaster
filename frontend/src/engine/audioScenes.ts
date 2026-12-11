/** Which music level and which transition sound belong to which screen. Pure, so it is tested without a browser. */
import type { Page } from '../types'
import type { SfxId } from './sfx'
import type { Scene } from './audioPrefs'

/** Menu screens play Gravity Parade; analysis, gameplay and results are silent (their own sounds and the song matter there). Battle sets its own scene. */
export function sceneForPage(p: Page): Scene {
  return p === 'home' || p === 'library' || p === 'settings' ? 'menu' : p === 'battle' ? 'lobby' : 'silent'
}

/** Online Battle: lobby keeps a quiet background; a live match and the results are silent. */
export function sceneForBattle(phase: string | null | undefined): Scene {
  return phase === 'preparing' || phase === 'countdown' || phase === 'playing' || phase === 'finished' ? 'silent' : 'lobby'
}

export function transitionSound(from: Page, to: Page): SfxId {
  if (to === 'battle') return 'navEnergetic'
  if (to === 'play') return 'navSweep'
  if (from === 'play' && to === 'results') return 'navComplete'
  if (to === 'analyse') return 'navCosmic'
  if (to === 'home') return 'navHome'
  return 'navSoft'
}
