/**
 * Gameplay environments (themes). A theme is purely cosmetic: it changes the backdrop and the colour of the road light,
 * never the chart, the lanes, the note positions, the timing or the scoring.
 *
 * V7.1: the Sunset Synthwave environment was discontinued. Three worlds remain (Aurora, Cosmos, Ember). A player who still has
 * `sunset` saved is moved to Cosmos (Cosmic Violet identity) by `resolveStoredTheme`, which the store runs at start-up.
 */

import { LANE_COLORS } from './game'

export type ThemeId = 'aurora' | 'cosmic' | 'ember'

/** Colours (as "r,g,b" strings so they can be used inside rgba()) of the road, lane edges and road light. */
export type RoadPalette = {
  roadTop: string; roadBottom: string          // full css colours (road surface gradient)
  underlight: string; underlightK: number      // soft light along the road, strength multiplier
  band: string                                 // travelling light bands
  cross: string                                // scrolling cross-lines
  divider: string                              // the three inner lane dividers (full css colour)
  edgeL: string; edgeR: string                 // the two neon outer edges
  pulseL: string; pulseR: string               // light pulses travelling down the edges
  bassTop: string; bass: string                // slow glow rising from the hit line
  dim: string                                  // "calm" darkening and the pause overlay
  calm: number                                 // strength of the calm darkening when the song is Low (0.22 = original)
  lanes: string[]                              // the four lane colours (A S D F), #rrggbb. Same lane order and keys in every environment; only the hue is themed
}

export type Theme = {
  id: ThemeId
  name: string
  short: string                                // one word, for the compact picker
  tagline: string
  description: string
  /** Colours for the small preview thumbnail (ThemePicker); no images are loaded, so it works offline. */
  preview: { sky: [string, string, string]; ground: string; accent: string }
  palette: RoadPalette
}

export const DEFAULT_THEME: ThemeId = 'cosmic'
export const THEME_STORAGE_KEY = 'sb.theme'
export const THEME_ORDER: ThemeId[] = ['cosmic', 'aurora', 'ember']

/** Environments that no longer exist, and the one each is replaced by when it is found in storage. */
export const RETIRED_THEMES: Record<string, ThemeId> = { sunset: 'cosmic' }

export const THEMES: Record<ThemeId, Theme> = {
  aurora: {
    id: 'aurora', name: 'Aurora Highway', short: 'Aurora', tagline: 'Winter night',
    description: 'Northern lights over snowy mountains and pines, on a dark icy road.',
    preview: { sky: ['#020615', '#0a2a4a', '#2fe8a8'], ground: '#0a1a33', accent: '#58f0c0' },
    palette: {
      roadTop: 'rgba(8,17,38,.95)', roadBottom: 'rgba(4,8,24,.98)',
      underlight: '70,255,170', underlightK: 1.0,
      band: '140,255,225', cross: '110,170,255', divider: 'rgba(160,200,255,.26)',
      edgeL: '53,232,255', edgeR: '176,128,255', pulseL: '150,245,255', pulseR: '210,180,255',
      bassTop: '90,160,255', bass: '90,255,200', dim: '2,6,18', calm: 0.08, lanes: LANE_COLORS,
    },
  },
  cosmic: {
    id: 'cosmic', name: 'Cosmic Bioluminescence', short: 'Cosmic', tagline: 'Alien night',
    description: 'A ringed planet and a nebula over glowing alien plants, mushrooms and drifting spores.',
    preview: { sky: ['#05021a', '#2a1070', '#9a50ff'], ground: '#080422', accent: '#9a7bff' },
    palette: {
      roadTop: 'rgba(14,8,42,.95)', roadBottom: 'rgba(6,3,26,.98)',
      underlight: '150,100,255', underlightK: 1.0,
      band: '170,130,255', cross: '90,110,255', divider: 'rgba(170,140,255,.28)',
      edgeL: '165,95,255', edgeR: '60,235,225', pulseL: '200,160,255', pulseR: '150,250,240',
      bassTop: '120,90,255', bass: '255,90,205', dim: '4,2,16', calm: 0.10, lanes: LANE_COLORS,
    },
  },
  ember: {
    id: 'ember', name: 'Ember Highway', short: 'Ember', tagline: 'Molten night',
    description: 'A dark obsidian road with glowing orange edges, amber light bands, drifting embers and a molten glow at the hit line.',
    preview: { sky: ['#050302', '#2a0f05', '#ff7a18'], ground: '#0a0604', accent: '#ff7a18' },
    palette: {
      roadTop: 'rgba(16,9,6,.96)', roadBottom: 'rgba(7,4,3,.98)',
      underlight: '255,90,0', underlightK: 0.7,
      band: '255,159,40', cross: '255,110,20', divider: 'rgba(255,170,100,.26)',
      edgeL: '255,90,0', edgeR: '255,176,60', pulseL: '255,160,90', pulseR: '255,214,130',
      bassTop: '255,90,0', bass: '255,122,24', dim: '6,3,2', calm: 0.14,
      // Four hues that stay apart on an orange-black road: ice cyan, amber gold, hot rose, periwinkle (A S D F).
      lanes: ['#4de1ff', '#ffc65c', '#ff4f8b', '#9a94ff'],
    },
  },
}

export const isThemeId = (x: unknown): x is ThemeId => typeof x === 'string' && Object.prototype.hasOwnProperty.call(THEMES, x)

/**
 * Anything read from storage is validated. A retired theme (Sunset) is migrated to its replacement (Cosmos / Cosmic Violet);
 * an unknown or damaged value falls back to the default. `migrated` tells the caller to write the corrected value back,
 * so the old value is never read again.
 */
export function resolveStoredTheme(x: unknown): { id: ThemeId; migrated: boolean } {
  if (isThemeId(x)) return { id: x, migrated: false }
  const key = typeof x === 'string' ? x.trim().toLowerCase() : ''
  if (Object.prototype.hasOwnProperty.call(RETIRED_THEMES, key)) return { id: RETIRED_THEMES[key], migrated: true }
  return { id: DEFAULT_THEME, migrated: x != null }
}
export const themeFromStorage = (x: unknown): ThemeId => resolveStoredTheme(x).id

/** The lane colours (A S D F) of an environment. Aurora and Cosmos use the colours the game always had. */
export const lanesFor = (id: ThemeId): string[] => THEMES[id].palette.lanes
