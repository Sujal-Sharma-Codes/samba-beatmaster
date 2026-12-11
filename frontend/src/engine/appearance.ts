/**
 * Application appearance: the look of the WHOLE interface (sidebar, pages, cards, buttons, charts ...).
 *
 *   cosmic  the original dark violet / magenta / cyan look (default, and what existing players keep)
 *   ember   "Ember Flow": obsidian black, charcoal, molten orange, amber and warm gold
 *
 * This is separate from the GAMEPLAY ENVIRONMENT (engine/themes.ts: Cosmos, Aurora, Ember Highway), which only
 * changes the road scene. Either can be combined with the other; neither changes the chart, lanes, timing or scoring.
 *
 * How it is applied: `data-appearance` on <html>. The stylesheet (ember.css) redefines the colour tokens and a few
 * components under `:root[data-appearance="ember"]`; the original styles.css is not edited for colour, so the Cosmic look
 * stays exactly as it was. Canvas charts cannot read CSS, so their colours live in CHART below (changed in place).
 */

export type AppearanceId = 'cosmic' | 'ember'

export const APPEARANCE_STORAGE_KEY = 'sb.appearance'
export const DEFAULT_APPEARANCE: AppearanceId = 'cosmic'
export const APPEARANCE_ORDER: AppearanceId[] = ['cosmic', 'ember']

export type AppearanceInfo = {
  id: AppearanceId
  name: string
  tagline: string
  description: string
  themeColor: string                                                    // browser UI colour (<meta name="theme-color">)
  /** Colours for the small static preview in Settings (no images, so it works offline). */
  preview: { bg: string; panel: string; line: string; a: string; b: string; text: string }
}

export const APPEARANCES: Record<AppearanceId, AppearanceInfo> = {
  cosmic: {
    id: 'cosmic', name: 'Cosmic Violet', tagline: 'The original',
    description: 'Deep violet, magenta and cyan.',
    themeColor: '#060815',
    preview: { bg: '#05061a', panel: '#110d30', line: '#5a43b5', a: '#6d3dff', b: '#c13bd9', text: '#e9ebff' },
  },
  ember: {
    id: 'ember', name: 'Ember Flow', tagline: 'Molten energy moving through darkness',
    description: 'Obsidian black with molten orange, amber and warm gold.',
    themeColor: '#080808',
    preview: { bg: '#080808', panel: '#1c140e', line: '#7a3a12', a: '#ff5a00', b: '#ffc65c', text: '#fff0d9' },
  },
}

export const isAppearanceId = (x: unknown): x is AppearanceId => typeof x === 'string' && Object.prototype.hasOwnProperty.call(APPEARANCES, x)

/** Anything read from storage is validated: an unknown or damaged value falls back to the original appearance. */
export const appearanceFromStorage = (x: unknown): AppearanceId => (isAppearanceId(x) ? x : DEFAULT_APPEARANCE)

// ---- canvas chart colours ----------------------------------------------------------------------------------------------------

export type ChartPalette = {
  intensity: { LOW: string; MEDIUM: string; HIGH: string }                // K-Means intensity levels (a cold -> hot scale)
  side: [string, string]                                                  // Online Battle: left (host) / right (guest)
  wave: [string, string, string]; waveGlow: string                        // waveform gradient and its glow
  spectro: [number, [number, number, number]][]                           // spectrogram heat map, dark -> bright (luminance rises with the value)
  onsetLine: string; onsetFillTop: string; onsetFillBottom: string; onsetTick: string
  barFallback: string                                                     // density bars when the song has no reliable intensity
}

export const CHART_PALETTES: Record<AppearanceId, ChartPalette> = {
  cosmic: {
    intensity: { LOW: '#35e8ff', MEDIUM: '#ffb347', HIGH: '#ff4fc8' },
    side: ['#35e8ff', '#ff4fc8'],
    wave: ['#7c4dff', '#c24dff', '#ff4fc8'], waveGlow: 'rgba(168,85,247,.6)',
    spectro: [[0, [6, 4, 26]], [0.25, [58, 18, 110]], [0.5, [176, 38, 150]], [0.75, [255, 120, 60]], [1, [255, 236, 170]]],
    onsetLine: '#35e8ff', onsetFillTop: 'rgba(53,232,255,.55)', onsetFillBottom: 'rgba(53,232,255,.04)', onsetTick: '#ffd166',
    barFallback: '#a66cff',
  },
  ember: {
    // Low stays a cool slate-teal so the three levels read as cold -> warm -> hot and never turn into three oranges.
    intensity: { LOW: '#5fc3d6', MEDIUM: '#ffb347', HIGH: '#ff4a1c' },
    // Host / guest: amber against ice, so the two sides stay apart for every kind of colour vision.
    side: ['#ffb347', '#5fc3d6'],
    wave: ['#c23a00', '#ff7a18', '#ffc65c'], waveGlow: 'rgba(255,122,24,.55)',
    spectro: [[0, [8, 5, 4]], [0.25, [58, 21, 8]], [0.5, [160, 54, 8]], [0.75, [255, 140, 40]], [1, [255, 240, 205]]],
    onsetLine: '#ff9f28', onsetFillTop: 'rgba(255,159,40,.55)', onsetFillBottom: 'rgba(255,159,40,.04)', onsetTick: '#fff0d9',
    barFallback: '#ff7a18',
  },
}

/**
 * The colours the canvas charts draw with right now. One shared object, changed IN PLACE by applyAppearance, so modules that
 * hold a reference to `CHART.intensity` or `CHART.side` (the exports in Charts.tsx and BattleCharts.tsx) see the change.
 */
export const CHART: ChartPalette = {
  intensity: { ...CHART_PALETTES.cosmic.intensity },
  side: [...CHART_PALETTES.cosmic.side] as [string, string],
  wave: [...CHART_PALETTES.cosmic.wave] as [string, string, string], waveGlow: CHART_PALETTES.cosmic.waveGlow,
  spectro: CHART_PALETTES.cosmic.spectro.map(s => [s[0], [...s[1]] as [number, number, number]] as [number, [number, number, number]]),
  onsetLine: '', onsetFillTop: '', onsetFillBottom: '', onsetTick: '', barFallback: '',
}

function setChartPalette(id: AppearanceId) {
  const p = CHART_PALETTES[id]
  Object.assign(CHART.intensity, p.intensity)
  CHART.side[0] = p.side[0]; CHART.side[1] = p.side[1]
  for (let i = 0; i < 3; i++) CHART.wave[i] = p.wave[i]
  CHART.waveGlow = p.waveGlow
  CHART.spectro.length = 0
  p.spectro.forEach(s => CHART.spectro.push([s[0], [...s[1]] as [number, number, number]]))
  CHART.onsetLine = p.onsetLine; CHART.onsetFillTop = p.onsetFillTop; CHART.onsetFillBottom = p.onsetFillBottom; CHART.onsetTick = p.onsetTick
  CHART.barFallback = p.barFallback
}
setChartPalette(DEFAULT_APPEARANCE)

let current: AppearanceId = DEFAULT_APPEARANCE
export const currentAppearance = () => current

/** Switch the whole interface. Safe to call outside a browser (tests): it then only updates the chart colours. */
export function applyAppearance(id: AppearanceId) {
  current = id
  setChartPalette(id)
  if (typeof document === 'undefined') return
  document.documentElement.setAttribute('data-appearance', id)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', APPEARANCES[id].themeColor)
}

/** The saved choice (same JSON-in-localStorage format as the other settings); the default when nothing valid is saved. */
export function readStoredAppearance(): AppearanceId {
  try {
    const v = localStorage.getItem(APPEARANCE_STORAGE_KEY)
    return appearanceFromStorage(v ? JSON.parse(v) : null)
  } catch { return DEFAULT_APPEARANCE }
}
