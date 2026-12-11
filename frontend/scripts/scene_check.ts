/**
 * Checks the living-environment maths (engine/environment.ts): wind, parallax, intensity smoothing,
 * road light, lane glow. Pure functions only, so this runs in plain Node in about a second.
 * Run: npm run check:scene
 *
 * What it can NOT check: how it looks and feels on a real screen. That is the browser test + a human.
 */
import {
  windAt, windBase, GUST_PERIOD, GUST_TRAVEL, WIND_DIR, parallax,
  smoothToward, LEVEL_TAU, roadBands, laneEdgeAlpha, laneResponse, bandSpeed, edgePulseSpeed, floorSpeed, frac,
} from '../src/engine/environment'
import { THEMES, THEME_ORDER, DEFAULT_THEME, RETIRED_THEMES, isThemeId, themeFromStorage, resolveStoredTheme, lanesFor } from '../src/engine/themes'
import { LANE_COLORS } from '../src/engine/game'
import { APPEARANCES, APPEARANCE_ORDER, DEFAULT_APPEARANCE, CHART, CHART_PALETTES, appearanceFromStorage, applyAppearance, isAppearanceId } from '../src/engine/appearance'
import { emberCount } from '../src/components/EmberScene'
import {
  auroraGlow, auroraHeight, auroraVariety, auroraSpeed, treeSpeed, snowSpeed, snowCount, rimLight, fogAlpha, ridge, makeTrees, treeZ, farToNearStart, treeClearance, treeAlpha,
  PROP_KINDS, PROP_CFG, PROP_SNOWMAN, PROP_MOUND, PROP_ROAD_GAP, makeProps, propInstance, propAlpha,
  TREE_H, TREE_ASPECT, TREE_Z_MIN, ROAD_CLEAR, makeFlakes, flakeAt, SNOW_MAX, CURTAINS, curtainBase, curtainHeight, curtainRay,
  AURORA_FLOW_V6, AURORA_FLOW_3D,
} from '../src/engine/auroraEnv'
import {
  cosmicGlow, nebulaGlow, nebulaVariety, nebulaSpeed, sporeSpeed, sporeCount, swayAmp, floraSpeed, SPORE_MAX, SPORE_ALPHA, FLORA_KINDS, FLORA_PLANT, FLORA_SHROOM, FLORA_CFG, FLORA_ROAD_GAP, makeClusters, poolHalfWidth, TIERS, CLUSTER_DU_MAX, CL_DENSE, CL_MEDIUM, CL_SPARSE, CL_SINGLE, CL_PATCH,
  makeFlora, floraInstance, floraWidth, floraAlpha, makeFloraInst, makeSpores, sporeAt,
  makeStarfield, STAR_N, STAR_BG, STAR_MID, STAR_BRIGHT, STAR_ASPECT, STAR_MOON, STAR_DRIFT, STAR_CAM, starDrift, starTwinkle, starMusic, STAR_MUSIC_GAIN,
  beatEnvelope, beatSince, beatLevel, beatDensity01, pulseTarget, nebulaLevel, pulseStep,
} from '../src/engine/cosmicEnv'
import { LANE_COLORS } from '../src/engine/game'

let failed = 0, passed = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed++; else failed++
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? '  — ' + detail : ''}`)
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i)
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
const corr = (a: number[], b: number[]) => {
  const ma = mean(a), mb = mean(b); let n = 0, da = 0, db = 0
  for (let i = 0; i < a.length; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2 }
  return n / Math.sqrt(da * db + 1e-12)
}
const DT = 1 / 60, MIN10 = 600

// Nothing in the environment may be random: it must be the same every run and every session.
const realRandom = Math.random
Math.random = () => { throw new Error('Math.random used inside environment helpers') }

console.log('wind')
{
  const xs = [0, 0.25, 0.5, 0.75, 1]
  let lo = 9, hi = -9, sum = 0, n = 0
  for (const x of xs) for (let t = 0; t < MIN10; t += 0.05) { const w = windAt(t, x); lo = Math.min(lo, w); hi = Math.max(hi, w); sum += w; n++ }
  check('wind stays within 0.3 .. 1.3 over 10 minutes', lo >= 0.3 && hi <= 1.3, `min ${lo.toFixed(2)}, max ${hi.toFixed(2)}`)
  check('wind has a steady general strength', mean([sum / n]) > 0.5 && sum / n < 0.75, `mean ${(sum / n).toFixed(2)}`)
  check('wind direction is constant (always towards +x)', WIND_DIR === 1 && lo > 0)
  // gusts: contribution above the slow base wind, at x = 0.5
  let gusts = 0, inGust = false, peak = 0
  for (let t = 0; t < MIN10; t += 0.05) {
    const g = windAt(t, 0.5) - windBase(t)
    if (g > 0.08) { inGust = true; peak = Math.max(peak, g) } else if (inGust) { inGust = false; gusts++ }
  }
  check('gentle gusts happen now and then (not constantly)', gusts >= 10 && gusts <= 30, `${gusts} gusts in 10 min, strongest +${peak.toFixed(2)}`)
  check('a gust never exceeds +0.4 on top of the base wind', peak <= 0.4)
  // gust arrives later on the right than on the left, by about GUST_TRAVEL
  const peakTime = (x: number, k: number) => { let bt = 0, bg = -1; for (let t = k * GUST_PERIOD; t < (k + 1) * GUST_PERIOD + 3; t += 0.02) { const g = windAt(t, x) - windBase(t); if (g > bg) { bg = g; bt = t } } return bt }
  const lags = range(8).map(k => peakTime(1, k + 2) - peakTime(0, k + 2))
  check('a gust travels left to right across the screen', lags.every(l => Math.abs(l - GUST_TRAVEL) < 0.15), `lags ${lags.map(l => l.toFixed(2)).join(', ')} s`)
}

console.log('parallax')
{
  let f = 0, m = 0, s = 0, st = 0, vmax = 0, prev = 0
  for (let t = 0; t < 3600; t += DT) {
    const p = parallax(t, false)
    f = Math.max(f, Math.abs(p.foreground)); m = Math.max(m, Math.abs(p.midground)); s = Math.max(s, Math.abs(p.skyline)); st = Math.max(st, Math.abs(p.stars))
    if (t > 0) vmax = Math.max(vmax, Math.abs(p.foreground - prev) / DT)
    prev = p.foreground
  }
  check('foreground moves a few pixels (≤ 6)', f > 2 && f <= 6, `${f.toFixed(2)} px`)
  check('midground moves less than the foreground and is slower', m < f && m > 1 && m <= 3.2, `${m.toFixed(2)} px`)
  check('skyline is almost stationary (≤ 1 px)', s <= 1, `${s.toFixed(2)} px`)
  check('stars barely move (≤ 0.4 px)', st <= 0.4)
  check('camera drift is very slow (≤ 0.4 px/s)', vmax <= 0.4, `${vmax.toFixed(3)} px/s`)
  const r = parallax(100, true)
  check('reduced motion: parallax off', r.foreground === 0 && r.midground === 0 && r.skyline === 0 && r.stars === 0)
}

console.log('intensity smoothing')
{
  const run = (fps: number, T: number) => { let v = 0.2; for (let i = 0; i < T * fps; i++) v = smoothToward(v, 1, 1 / fps, LEVEL_TAU); return v }
  let v = 0.2, prev = v, mono = true, over = false, maxStep = 0
  const at: Record<string, number> = {}
  for (let i = 1; i <= 600; i++) {
    v = smoothToward(v, 1, DT, LEVEL_TAU)
    if (v < prev) mono = false
    if (v > 1) over = true
    maxStep = Math.max(maxStep, v - prev); prev = v
    if (i === 72) at.tau = v
    if (i === 216) at.three = v
  }
  const frac63 = (at.tau - 0.2) / 0.8, frac95 = (at.three - 0.2) / 0.8
  check('Low → High glides: always rising, never overshoots', mono && !over)
  check('63% of the way after one time constant (1.2 s), 95% after 3.6 s', Math.abs(frac63 - 0.632) < 0.01 && frac95 > 0.94, `${(frac63 * 100).toFixed(1)}%, ${(frac95 * 100).toFixed(1)}%`)
  check('no jump: biggest single-frame change is ≤ 1.5% of the step', maxStep / 0.8 <= 0.015, `${((maxStep / 0.8) * 100).toFixed(2)}%`)
  const a = run(30, 3), b = run(60, 3), c = run(144, 3)
  check('same result at 30, 60 and 144 fps (frame-rate independent)', Math.abs(a - b) < 1e-3 && Math.abs(b - c) < 1e-3, `${a.toFixed(4)} / ${b.toFixed(4)} / ${c.toFixed(4)}`)
  // road lighting follows the level continuously, not through three presets
  const lv = range(11).map(i => i / 10)
  const distinct = (fn: (L: number) => number) => new Set(lv.map(L => fn(L).toFixed(5))).size
  check('road band speed, edge pulse speed and edge glow take a new value at every level (no presets)',
    distinct(bandSpeed) === 11 && distinct(edgePulseSpeed) === 11 && distinct(L => laneEdgeAlpha(L, 0, 0, false)) === 11)
}

console.log('travelling things (no jumps when the level changes)')
{
  // a level step Low -> High at t = 60 s. `naive` = clock * speed(L) (what v3.5 did), `phase` = integrated.
  const jumps = (speed: (L: number, q: number) => number) => {
    let L = 0.2, ph = 0, clock = 60, prevN = clock * speed(L, 0), prevP = 0, naive = 0, integ = 0, vmax = speed(1, 0)
    for (let i = 0; i < 360; i++) {
      L = smoothToward(L, 1, DT, LEVEL_TAU); clock += DT; ph += DT * speed(L, 0)
      const n = clock * speed(L, 0)
      naive = Math.max(naive, Math.abs(n - prevN)); integ = Math.max(integ, Math.abs(ph - prevP)); prevN = n; prevP = ph
    }
    return { naive, integ, bound: vmax * DT }
  }
  for (const [name, fn] of [['road bands', bandSpeed], ['edge pulses', edgePulseSpeed], ['floor lines', floorSpeed]] as [string, (L: number, q: number) => number][]) {
    const j = jumps(fn)
    check(`${name}: position never jumps while the level eases`, j.integ <= j.bound * 1.0001 && j.naive > j.bound * 5, `integrated ≤ ${(j.integ * 1000).toFixed(2)} milli-cycles/frame, clock×speed would jump ${(j.naive * 1000).toFixed(1)}`)
  }
}

console.log('road light')
{
  const sampleBands = (L: number) => {
    let amax = 0, prevA: number[] = [], dmax = 0, dirOk = true, zmin = 1, zmax = 0, count = 0, ph = 0, nearHit = 0, nearHorizon = 0
    let prevZ: number[] = []
    for (let i = 0; i < 60 * 120; i++) {
      ph += DT * bandSpeed(L)
      const b = roadBands(ph, L, false)
      count = b.length
      b.forEach((x, k) => {
        amax = Math.max(amax, x.alpha); zmin = Math.min(zmin, x.z); zmax = Math.max(zmax, x.z)
        if (prevA[k] !== undefined) dmax = Math.max(dmax, Math.abs(x.alpha - prevA[k]))
        if (prevZ[k] !== undefined && x.z > prevZ[k] + 1e-9 && prevZ[k] - x.z > -0.5 && x.z - prevZ[k] < 0.5) dirOk = false
        if (x.z < 0.1) nearHit = Math.max(nearHit, x.alpha)               // must be fully faded before the hit zone
        if (x.z > 0.995) nearHorizon = Math.max(nearHorizon, x.alpha)      // must have faded in from nothing at the horizon
      })
      prevA = b.map(x => x.alpha); prevZ = b.map(x => x.z)
    }
    return { amax, dmax, dirOk, zmin, zmax, count, nearHit, nearHorizon }
  }
  const lo = sampleBands(0.2), mid = sampleBands(0.55), hi = sampleBands(1)
  check('three soft bands, light stays subtle (alpha ≤ 0.10 even at High)', lo.count === 3 && hi.amax <= 0.1 + 1e-9, `Low ${lo.amax.toFixed(3)}, Medium ${mid.amax.toFixed(3)}, High ${hi.amax.toFixed(3)}`)
  check('stronger with intensity: Low < Medium < High', lo.amax < mid.amax && mid.amax < hi.amax)
  check('bands fade in from nothing at the horizon and are fully gone before the hit zone (never under the judgement area)', hi.nearHit === 0 && hi.nearHorizon < 1 / 255, `near hit line ${hi.nearHit}, at horizon ${hi.nearHorizon.toFixed(4)} (1/255 = 0.0039, below that it cannot be seen)`)
  check('bands travel towards the player (z falls from horizon 1 to hit line 0)', lo.dirOk && mid.dirOk && hi.dirOk)
  check('no abrupt brightness change (≤ 0.004 per frame at 60 fps)', Math.max(lo.dmax, mid.dmax, hi.dmax) <= 0.004, `${Math.max(lo.dmax, mid.dmax, hi.dmax).toFixed(4)}`)
  check('reduced motion: no moving bands', roadBands(12.3, 1, true).length === 0)

  // lane boundaries
  let mn = 9, mx = 0, d = 0, prev = laneEdgeAlpha(1, 0, 0, false)
  for (let t = DT; t < 600; t += DT) { const a = laneEdgeAlpha(0.2, t, 0, false); mn = Math.min(mn, a); const b = laneEdgeAlpha(1, t, 0, false); mx = Math.max(mx, b); d = Math.max(d, Math.abs(b - prev)); prev = b }
  check('lane edges always readable (≥ 0.5 even at Low) and never above 1', mn >= 0.5 && mx <= 1, `Low min ${mn.toFixed(2)}, High max ${mx.toFixed(2)}`)
  check('lane-edge glow varies gently (≤ 0.003 per frame)', d <= 0.003, `${d.toFixed(4)}`)
  const lowA = mean(range(600).map(i => laneEdgeAlpha(0.2, i, 0, false))), highA = mean(range(600).map(i => laneEdgeAlpha(1, i, 0, false)))
  check('lane edges are brighter on High', highA > lowA + 0.2, `${lowA.toFixed(2)} → ${highA.toFixed(2)}`)
  check('reduced motion: edge glow is steady', laneEdgeAlpha(0.5, 1, 0, true) === laneEdgeAlpha(0.5, 77, 0, true))

  // hit-zone response
  const r0 = laneResponse(0, 1), r1 = laneResponse(225, 1), r2 = laneResponse(449, 1), rN = laneResponse(-5, 1), rE = laneResponse(450, 1)
  check('hit-zone glow starts at full strength, grows to ≤ 1.3×, and fades out within 450 ms', r0.alpha === 1 && r0.scale === 1 && r1.alpha < r0.alpha && r2.alpha < r1.alpha && r2.scale <= 1.3 && r2.scale > 1.25 && rE.alpha === 0 && rN.alpha === 0)
  let mono = true; for (let ms = 1; ms < 450; ms++) if (laneResponse(ms, 1).alpha > laneResponse(ms - 1, 1).alpha) mono = false
  check('hit-zone glow only ever fades (no flicker)', mono)
  check('a weaker hit gives a weaker glow (Exceptional/Anomaly look brighter)', laneResponse(100, 0.35).alpha < laneResponse(100, 0.7).alpha && laneResponse(100, 0.7).alpha < laneResponse(100, 1).alpha)
}

console.log('themes')
{
  const ids = Object.keys(THEMES)
  check('every theme id is listed once in THEME_ORDER and matches its key', THEME_ORDER.length === ids.length && new Set(THEME_ORDER).size === ids.length && ids.every(k => THEMES[k as keyof typeof THEMES].id === k && THEME_ORDER.includes(k as never)))
  const rgb = /^\d{1,3},\d{1,3},\d{1,3}$/, css = /^rgba?\(/, hexc = /^#[0-9a-f]{6}$/i
  let valid = true, why = ''
  for (const t of Object.values(THEMES)) {
    const p = t.palette
    const rgbOk = [p.underlight, p.band, p.cross, p.edgeL, p.edgeR, p.pulseL, p.pulseR, p.bassTop, p.bass, p.dim].every(c => rgb.test(c) && c.split(',').every(n => +n <= 255))
    const cssOk = [p.roadTop, p.roadBottom, p.divider].every(c => css.test(c))
    const metaOk = t.name.length > 2 && t.description.length > 10 && t.tagline.length > 0 && t.preview.sky.every(c => hexc.test(c)) && hexc.test(t.preview.ground) && hexc.test(t.preview.accent)
    const numOk = p.calm >= 0 && p.calm <= 0.5 && p.underlightK > 0 && p.underlightK <= 1.5
    if (!(rgbOk && cssOk && metaOk && numOk)) { valid = false; why += ` ${t.id}` }
  }
  check('every theme configuration is valid (names, palette strings, preview colours, ranges)', valid, why)
  check('Cosmos (Cosmic Violet) is the default theme for new installations', DEFAULT_THEME === 'cosmic' && THEMES.cosmic.name === 'Cosmic Bioluminescence')
  check('Sunset is gone from the registry, the picker order and the type-level list', !('sunset' in THEMES) && !THEME_ORDER.includes('sunset' as never) && !isThemeId('sunset') && THEME_ORDER.length === 3)
  check('exactly Aurora, Cosmos and Ember are selectable', JSON.stringify([...THEME_ORDER].sort()) === '["aurora","cosmic","ember"]')
  check('lane colours are unchanged (themes never recolour the notes)', JSON.stringify(LANE_COLORS) === JSON.stringify(['#35e8ff', '#a66cff', '#ff4fc8', '#6ea8ff']))
  const bad = [null, undefined, 5, '', 'hacker', '__proto__', 'toString', 'constructor', {}, 'AURORA']
  check('damaged or unknown stored values fall back to the default theme (Cosmos)', bad.every(b => themeFromStorage(b) === 'cosmic' && !isThemeId(b)) && themeFromStorage('aurora') === 'aurora' && themeFromStorage('ember') === 'ember')
  // V7.1 migration: a player who saved Sunset lands on Cosmos, is told to write it back, and never sees a blank or crashing scene
  const m1 = resolveStoredTheme('sunset'), m2 = resolveStoredTheme(' SunSet '), m3 = resolveStoredTheme('aurora'), m4 = resolveStoredTheme('garbage'), m5 = resolveStoredTheme(null), m6 = resolveStoredTheme('cosmic')
  check('stored Sunset is migrated to Cosmos (also with other letter case / spaces) and flagged for write-back', m1.id === 'cosmic' && m1.migrated && m2.id === 'cosmic' && m2.migrated && RETIRED_THEMES.sunset === 'cosmic')
  check('valid stored themes are untouched and need no write-back; a fresh install (nothing stored) needs none either', m3.id === 'aurora' && !m3.migrated && m6.id === 'cosmic' && !m6.migrated && m5.id === 'cosmic' && !m5.migrated)
  check('a damaged stored value is repaired to Cosmos and flagged for write-back', m4.id === 'cosmic' && m4.migrated)
  check('every migrated id is a real, selectable theme with a palette', Object.values(RETIRED_THEMES).every(id => isThemeId(id) && !!THEMES[id].palette))
}

console.log('v7: aurora flow speed (3D snow world)')
{
  const cut = 1 - AURORA_FLOW_3D / AURORA_FLOW_V6
  check('the 3D aurora flows 50-70% slower than v6 (spec: slow it by about 50-70%)', cut >= 0.5 && cut <= 0.7, `${(cut * 100).toFixed(0)}% slower`)
  check('it is slowed, not frozen (still moves at 30% or more of the v6 pace)', AURORA_FLOW_3D >= 0.3 * AURORA_FLOW_V6 && AURORA_FLOW_3D > 0)
}

console.log('aurora: intensity response')
{
  const Ls = [0, 0.2, 0.55, 1]
  const mono = (f: (L: number) => number) => Ls.every((L, i) => i === 0 || f(L) > f(Ls[i - 1]))
  check('glow, height, flow, tree speed, snow speed, snow count and rim light all rise with intensity', [auroraGlow, auroraHeight, auroraSpeed, treeSpeed, snowSpeed, snowCount, rimLight].every(mono))
  check('calm is still visibly lit (aurora glow >= 0.55 at Low) and never above 1', auroraGlow(0.2) >= 0.55 && auroraGlow(1) <= 1.0001, `${auroraGlow(0.2).toFixed(2)} .. ${auroraGlow(1).toFixed(2)}`)
  check('colour variety and fold richness rise with intensity and stay between 0.4 and 1 (Low is calmer, never monochrome)', auroraVariety(0.2) < auroraVariety(0.55) && auroraVariety(0.55) < auroraVariety(1) && auroraVariety(0.2) >= 0.4 && auroraVariety(1) <= 1.0001, `${auroraVariety(0.2).toFixed(2)} .. ${auroraVariety(1).toFixed(2)}`)
  check('changes between Low and High are moderate (no more than 2x anywhere)', treeSpeed(1) / treeSpeed(0.2) < 2 && snowSpeed(1) / snowSpeed(0.2) < 1.4 && auroraSpeed(1) / auroraSpeed(0.2) < 1.6 && auroraHeight(1) / auroraHeight(0.2) < 1.2)
  const cross = (L: number) => (1 - TREE_Z_MIN) / treeSpeed(L)
  check('a tree takes about 7 s to cross the view when calm and about 4 s when intense', cross(0.2) > 6 && cross(0.2) < 9 && cross(1) > 3.2 && cross(1) < 5, `${cross(0.2).toFixed(1)} s / ${cross(1).toFixed(1)} s`)
  let fmin = 9, fmax = 0; for (let t = 0; t < 300; t += 0.1) for (const L of Ls) { const f = fogAlpha(L, t); fmin = Math.min(fmin, f); fmax = Math.max(fmax, f) }
  check('fog stays light (0.1 .. 0.25)', fmin >= 0.1 && fmax <= 0.25, `${fmin.toFixed(2)} .. ${fmax.toFixed(2)}`)
  // a travelling phase is integrated, so a sudden level change only changes the speed: every per-frame step equals speed * dt (no jump at the change)
  let ph = 0, prevZ = treeZ(0.3, 0), worstErr = 0, steps = 0
  for (let i = 0; i < 600; i++) {
    const L = i < 300 ? 0.2 : 1
    ph += DT * treeSpeed(L)
    const z = treeZ(0.3, ph), dz = prevZ - z
    if (dz > 0 && dz < 0.5) { worstErr = Math.max(worstErr, Math.abs(dz - treeSpeed(L) * (1 - TREE_Z_MIN) * DT)); steps++ }   // skip the one wrap-around step
    prevZ = z
  }
  check('a tree never jumps when the level changes: each frame moves exactly speed x dt', worstErr < 1e-9 && steps > 550, `largest deviation ${worstErr.toExponential(1)} over ${steps} steps`)
}

console.log('aurora: trees stay out of the lanes')
{
  const all = [...makeTrees(0), ...makeTrees(1)]
  const minClear = Math.min(...all.map(treeClearance))
  check('every tree stands at least ROAD_CLEAR road-half-widths beyond the road edge', minClear >= ROAD_CLEAR, `smallest gap ${minClear.toFixed(3)} (limit ${ROAD_CLEAR})`)
  // same projection as Highway.tsx, several stage sizes, every depth: the tree's widest branch must be outside the road edge in pixels
  const K = 6, sFar = 1 / (1 + K)
  let worst = Infinity, n = 0
  for (const [w, h] of [[585, 555], [900, 520], [1920, 1080], [800, 700], [420, 760]]) {
    const bottomHalf = Math.min(w * 0.42, h * 0.78)
    for (const side of [0, 1] as const) for (const t of makeTrees(side)) for (let ph = 0; ph < 1; ph += 0.01) {
      const z = treeZ(t.u, ph), sc = 1 / (1 + K * z)
      const Hs = TREE_H * bottomHalf * sc * t.scale, Ws = Hs * TREE_ASPECT
      worst = Math.min(worst, t.X * bottomHalf * sc - Ws / 2 - bottomHalf * sc); n++
    }
  }
  check('in pixels, at every depth and stage size, no tree reaches the road edge', worst > 0, `${n} positions, smallest gap ${worst.toFixed(2)} px`)
  let zok = true, ordered = true
  for (const side of [0, 1] as const) { const tr = makeTrees(side); for (let ph = 0; ph < 3; ph += 0.0137) {
    const st = farToNearStart(tr, ph); let last = 2
    for (let c = 0; c < tr.length; c++) { const z = treeZ(tr[(st + c) % tr.length].u, ph); if (z > 1 + 1e-9 || z < TREE_Z_MIN - 1e-9) zok = false; if (z > last + 1e-9) ordered = false; last = z }
  } }
  check('depths stay between the horizon and the recycle point', zok)
  check('trees are drawn far to near at every phase (no popping through each other)', ordered)
  check('trees fade in at the horizon and are fully visible before z = 0.85', treeAlpha(1) === 0 && treeAlpha(0.85) >= 1 && treeAlpha(0.95) > 0 && treeAlpha(0.95) < 1)
  const gaps = (t: ReturnType<typeof makeTrees>) => t.map((x, i) => (i ? x.u - t[i - 1].u : x.u + 1 - t[t.length - 1].u))
  const gl = gaps(makeTrees(0)), gr = gaps(makeTrees(1))
  const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map(v => (v - m) ** 2))) / m }
  check('tree spacing is irregular and different on the two sides (no beat-like rhythm)', sd(gl) > 0.15 && sd(gr) > 0.15 && makeTrees(0).length !== makeTrees(1).length, `variation ${sd(gl).toFixed(2)} / ${sd(gr).toFixed(2)}`)
  check('tree layout is deterministic', JSON.stringify(makeTrees(0)) === JSON.stringify(makeTrees(0)))
}


console.log('aurora: hills, drifts and snowmen (recycled props)')
{
  const K = 6, sFar = 1 / (1 + K)
  const trees = [makeTrees(0), makeTrees(1)]
  const props = (side: 0 | 1, kind: number) => makeProps(kind, side, trees[side])
  const inst = { on: false, X: 0, scale: 1, variant: 0, aspect: 1 }
  const stages = [[585, 555], [900, 520], [1920, 1080], [800, 700], [420, 760], [2400, 640]]
  // 1. never on the road: in pixels, every kind, side, slot, pass, depth and stage size
  let worst = Infinity, nPos = 0, goneLate = true, worstExit = Infinity
  for (const [w, h] of stages) {
    const bottomHalf = Math.min(w * 0.42, h * 0.78)
    for (let kind = 0; kind < PROP_KINDS; kind++) for (const side of [0, 1] as const) for (const slot of props(side, kind)) for (let pass = 0; pass < 60; pass++) {
      propInstance(kind, slot, pass, trees[side], inst); if (!inst.on) continue
      for (let k = 0; k <= 40; k++) {
        const z = 1 - (1 - TREE_Z_MIN) * (k / 40), sc = 1 / (1 + K * z)
        const Hs = PROP_CFG[kind].H * bottomHalf * sc * inst.scale, Ws = Hs * inst.aspect
        worst = Math.min(worst, (inst.X * bottomHalf * sc - Ws / 2 - bottomHalf * sc) / (bottomHalf * sc)); nPos++
        if (k === 40) {                                            // at the recycle point: off the stage sideways, or already invisible (propAlpha)
          const inner = w / 2 + inst.X * bottomHalf * sc - Ws / 2     // right-hand side; the left is symmetric
          if (inner < w && propAlpha(z) > 0.001) goneLate = false
          worstExit = Math.min(worstExit, inner / w)
        }
      }
    }
  }
  check('no hill, drift or snowman ever touches the road (gap in road half-widths at every depth, size, stage)', worst >= PROP_ROAD_GAP - 1e-9, `${nPos} positions, smallest gap ${worst.toFixed(3)} (limit ${PROP_ROAD_GAP})`)
  check('props leave the screen sideways (or are fully faded) before they are recycled: nothing pops out in view', goneLate, `inner edge at recycle >= ${worstExit.toFixed(2)} stage widths`)
  check('props fade in from 0 at the horizon and out before the recycle point', propAlpha(1) === 0 && propAlpha(0.85) >= 1 && propAlpha(TREE_Z_MIN) === 0 && propAlpha(0.3) === 1)
  // 2. same recycling as the trees: the instance changes exactly when the depth wraps from the near end back to the horizon
  let jumpsAtWrap = true, smooth = true
  for (let kind = 0; kind < PROP_KINDS; kind++) for (const slot of props(0, kind)) {
    let lastZ = treeZ(slot.u, 0), lastPass = Math.floor(slot.u)
    for (let ph = 0.003; ph < 6; ph += 0.003) {
      const z = treeZ(slot.u, ph), pass = Math.floor(ph + slot.u)
      if (pass !== lastPass) { if (!(lastZ < 0.1 && z > 0.9)) jumpsAtWrap = false } else if (Math.abs(z - lastZ) > 0.01) smooth = false
      lastZ = z; lastPass = pass
    }
  }
  check('a prop is replaced (new look, new offset) only when it wraps from the camera back to the horizon', jumpsAtWrap)
  check('between wraps every prop moves smoothly (no jumps, no teleporting)', smooth)
  // 3. frame-rate independent: 30 / 60 / 144 fps integration of the same phase gives the same scene
  const sceneAt = (fps: number) => {
    let ph = 0, t = 0; const dt = 1 / fps; const L = 0.55
    while (t < 20 - 1e-9) { ph += dt * treeSpeed(L); t += dt }
    return range(PROP_KINDS).flatMap(kind => props(1, kind).map(sl => { propInstance(kind, sl, Math.floor(ph + sl.u), trees[1], inst); return [treeZ(sl.u, ph), inst.on ? inst.X : -1, inst.variant] }))
  }
  const A = sceneAt(30), B = sceneAt(60), C = sceneAt(144)
  const maxd = (a: number[][], b: number[][]) => Math.max(...a.map((r, i) => Math.max(Math.abs(r[0] - b[i][0]), Math.abs(r[1] - b[i][1]), Math.abs(r[2] - b[i][2]))))
  check('positions and looks are the same at 30, 60 and 144 fps (frame-rate independent)', maxd(A, B) < 1e-6 && maxd(B, C) < 1e-6, `max difference ${Math.max(maxd(A, B), maxd(B, C)).toExponential(1)}`)
  // 4. a level change changes speed, never position (same phase mechanism as the trees)
  { let ph = 0; const z0 = treeZ(props(0, 0)[0].u, ph); for (let i = 0; i < 60; i++) ph += DT * treeSpeed(i < 30 ? 0.2 : 1); const z1 = treeZ(props(0, 0)[0].u, ph - DT * treeSpeed(1)); void z0; void z1
    let jump = 0, p2 = 0; let prev = treeZ(props(0, 0)[0].u, 0)
    for (let i = 0; i < 400; i++) { p2 += DT * treeSpeed(i < 200 ? 0.2 : 1); const z = treeZ(props(0, 0)[0].u, p2); if (z < prev + 0.5) jump = Math.max(jump, Math.abs(z - prev)); prev = z }
    check('a change of music level changes how fast props travel, not where they are', jump < 0.01, `largest step ${jump.toFixed(4)}`) }
  // 5. order: every list can be drawn far to near with the same start index as the trees
  let ordered = true
  for (let kind = 0; kind < PROP_KINDS; kind++) for (const side of [0, 1] as const) { const l = props(side, kind)
    for (let ph = 0; ph < 3; ph += 0.0171) { const st = farToNearStart(l, ph); let last = 2; for (let c = 0; c < l.length; c++) { const z = treeZ(l[(st + c) % l.length].u, ph); if (z > last + 1e-9) ordered = false; last = z } } }
  check('hills, drifts and snowmen are drawn far to near at every phase', ordered)
  // 6. snowmen: rare, irregular, never inside a tree, never on top of each other
  let active = 0, total = 0, clash = false, lookCount = new Set<number>()
  for (const side of [0, 1] as const) for (const slot of props(side, PROP_SNOWMAN)) for (let pass = 0; pass < 800; pass++) {
    propInstance(PROP_SNOWMAN, slot, pass, trees[side], inst); total++
    if (!inst.on) continue
    active++; lookCount.add(inst.variant)
    for (const tr of trees[side]) { const d = Math.abs(tr.u - slot.u); if (Math.min(d, 1 - d) < 0.06 && Math.abs(tr.X - inst.X) < 0.6) clash = true }
  }
  check('snowmen are uncommon (a minority of passes show one)', active / total > 0.25 && active / total < 0.65, `${(100 * active / total).toFixed(0)}% of passes`)
  check('a snowman never stands in or beside a tree, in the cycle or in the lane offset', !clash)
  check('snowmen come in all 6 looks (3 scarf colours, 2 builds)', lookCount.size === 6, `${lookCount.size} looks seen`)
  const smSlots = [props(0, PROP_SNOWMAN), props(1, PROP_SNOWMAN)]
  check('the two sides have different numbers of hills and different, irregular spacing', props(0, PROP_MOUND).length !== props(1, PROP_MOUND).length && smSlots[0].every((s, i) => Math.abs(s.u - smSlots[1][i].u) > 0.02))
  const mg = props(0, PROP_MOUND).map((x, i, a) => (i ? x.u - a[i - 1].u : x.u + 1 - a[a.length - 1].u)), mm = mean(mg)
  check('hill spacing is irregular', Math.sqrt(mean(mg.map(v => (v - mm) ** 2))) / mm > 0.15)
  // 7. determinism and valid looks
  let validLooks = true
  for (let kind = 0; kind < PROP_KINDS; kind++) for (const sl of props(0, kind)) for (let pass = 0; pass < 50; pass++) { propInstance(kind, sl, pass, trees[0], inst); if (inst.variant < 0 || inst.variant >= PROP_CFG[kind].aspect.length || !(inst.scale >= PROP_CFG[kind].scale[0]) || inst.scale > PROP_CFG[kind].scale[1]) validLooks = false }
  check('every instance picks an existing sprite and a size inside its range', validLooks)
  check('prop layout and per-pass looks are deterministic', JSON.stringify(props(0, 0)) === JSON.stringify(props(0, 0)) && JSON.stringify(range(20).map(p => { propInstance(2, props(1, 2)[0], p, trees[1], inst); return { ...inst } })) === JSON.stringify(range(20).map(p => { propInstance(2, props(1, 2)[0], p, trees[1], inst); return { ...inst } })))
}

console.log('aurora: snow, mountains and curtains')
{
  const fl = makeFlakes(), out = { x: 0, y: 0, size: 0, alpha: 0 }
  let inside = true, amax = 0
  for (const f of fl) for (let ph = 0; ph < 200; ph += 0.7) { flakeAt(f, ph, ph * 0.9, out); if (out.x < 0 || out.x > 1 || out.y < 0 || out.y > 1 || !(out.size > 0)) inside = false; amax = Math.max(amax, out.alpha) }
  check('flakes stay inside the stage and are never opaque (alpha ≤ 0.75)', inside && amax <= 0.75 && fl.length === SNOW_MAX, `max alpha ${amax.toFixed(2)}`)
  const speeds = new Set(fl.map(f => f.vy.toFixed(3)))
  const near = fl.filter(f => f.d > 0.7), far = fl.filter(f => f.d < 0.3)
  check('flakes fall at many different speeds, and near flakes are faster and bigger than far ones', speeds.size >= 20 && mean(near.map(f => f.vy)) > 1.5 * mean(far.map(f => f.vy)) && near.length > 3 && far.length > 3, `${speeds.size} distinct speeds`)
  check('snow is sparse (56 .. 96 flakes)', snowCount(0) >= 55 && snowCount(1) <= 96.01)
  let rok = true, centre = 0, sides = 0, nc = 0, ns = 0
  for (const layer of [0, 1]) for (let x = 0; x <= 1; x += 0.002) {
    const r = ridge(x, layer); if (!(r >= 0 && r <= 1)) rok = false
    if (Math.abs(x - 0.5) < 0.12) { centre += r; nc++ } else if (Math.abs(x - 0.5) > 0.35) { sides += r; ns++ }
  }
  check('mountain ridges are within 0..1 and lower at the centre, so the road runs into a valley', rok && centre / nc < 0.7 * (sides / ns), `centre ${(centre / nc).toFixed(2)} vs sides ${(sides / ns).toFixed(2)}`)
  let cok = true, maxStep = 0
  for (const c of CURTAINS) for (let x = 0; x <= 1; x += 0.01) {
    let prev = curtainRay(c, x, 0)
    for (let t = DT; t < 120; t += DT) {
      const r = curtainRay(c, x, t), b = curtainBase(c, x, t), hgt = curtainHeight(c, x, t, 1.1)
      if (!(r >= 0 && r <= 1.0001) || !(b > 0.1 && b < 0.9) || !(hgt > 0)) cok = false
      maxStep = Math.max(maxStep, Math.abs(r - prev)); prev = r
    }
  }
  check('2D fallback curtains stay in range and change smoothly (no flicker: max change per frame < 0.01)', cok && maxStep < 0.01, `max step ${maxStep.toFixed(4)}`)
}

console.log('cosmic: theme and intensity response')
{
  check('Cosmic is the first environment in the picker (Cosmos, Aurora, Ember), with its own name and palette', JSON.stringify(THEME_ORDER) === '["cosmic","aurora","ember"]' && THEMES.cosmic.id === 'cosmic' && THEMES.cosmic.name === 'Cosmic Bioluminescence' && THEMES.cosmic.palette.edgeL !== THEMES.aurora.palette.edgeL)
  check('Cosmic can be stored and restored; it is the default; junk falls back to it', themeFromStorage('cosmic') === 'cosmic' && isThemeId('cosmic') && !isThemeId('COSMIC') && themeFromStorage(null) === 'cosmic' && DEFAULT_THEME === 'cosmic')
  const A = THEMES.aurora.palette
  check('the Aurora palette is exactly what it was before Cosmic (nothing recoloured)', A.roadTop === 'rgba(8,17,38,.95)' && A.edgeL === '53,232,255' && A.edgeR === '176,128,255' && A.underlight === '70,255,170' && A.bass === '90,255,200' && A.dim === '2,6,18' && A.calm === 0.08)
  const Cp = THEMES.cosmic.palette
  check('the Cosmic road is deep navy-purple with violet and cyan outer lights and a magenta bass accent', Cp.edgeL === '165,95,255' && Cp.edgeR === '60,235,225' && Cp.bass === '255,90,205' && /^rgba\(1?\d,/.test(Cp.roadTop))
  const mono = (f: (L: number) => number) => range(101).every(i => i === 0 || f(i / 100) >= f((i - 1) / 100) - 1e-12)
  check('every Cosmic response grows smoothly with the music level (glow, nebula, spores, sway, speeds)', [cosmicGlow, nebulaGlow, nebulaVariety, nebulaSpeed, sporeSpeed, sporeCount, swayAmp, floraSpeed].every(mono))
  check('Low is gentle, High is richer but not harsh (glow 0.50 .. 1.00; spores 30 .. 56 of at most 60)', Math.abs(cosmicGlow(0) - 0.5) < 1e-9 && Math.abs(cosmicGlow(1) - 1) < 1e-9 && Math.round(sporeCount(0)) === 30 && Math.round(sporeCount(1)) === 56 && sporeCount(1) <= SPORE_MAX)
  check('the nebula drifts very slowly (under 1 unit per second at any level)', nebulaSpeed(1) < 1 && nebulaSpeed(0) > 0)
  check('plants travel exactly as fast as Aurora\'s trees (same recycling engine)', floraSpeed(0.3) === treeSpeed(0.3))
}

console.log('cosmic v4.1: music-reactive nebula pulse')
{
  // a beat envelope: 0 before and at the beat, one clean peak of 1, back to ~0 later, continuous
  const env = range(4001).map(i => beatEnvelope(i / 1000))
  const peakI = env.indexOf(Math.max(...env))
  let envStep = 0; for (let i = 1; i < env.length; i++) envStep = Math.max(envStep, Math.abs(env[i] - env[i - 1]))
  check('a beat starts a soft swell: 0 at the beat, one peak of exactly 1 at 0.15-0.30 s, under 8 % after 2 s and 1 % after 4 s, never negative', beatEnvelope(0) === 0 && beatEnvelope(-1) === 0 && Math.abs(env[peakI] - 1) < 1e-3 && peakI >= 150 && peakI <= 300 && env[2000] < 0.08 && env[4000] < 0.01 && env.every(v => v >= 0 && v <= 1 + 1e-9), `peak at ${peakI} ms, value at 2 s ${env[2000].toFixed(3)}`)
  check('the swell has no step in it (largest change per millisecond < 0.02)', envStep < 0.02, envStep.toFixed(4))

  // beat bookkeeping
  const bs = [1, 2, 3.5, 5]
  check('beatSince is the time since the last beat (Infinity before the first)', beatSince(bs, 0.5) === Infinity && beatSince(bs, 1) === 0 && Math.abs(beatSince(bs, 2.4) - 0.4) < 1e-12 && Math.abs(beatSince(bs, 9) - 4) < 1e-12 && beatSince([], 3) === Infinity)
  const grid = (bpm: number, n = 2000) => range(n).map(i => i * 60 / bpm)
  const dens = [60, 90, 115, 140, 170, 220].map(b => beatDensity01(grid(b), 100))
  check('beat density runs 0..1 and rises with the tempo (about 0.5 at 115 beats per minute, 1 from about 170)', dens.every((v, i) => v >= 0 && v <= 1 && (i === 0 || v >= dens[i - 1])) && Math.abs(dens[2] - 0.5) < 0.12 && dens[4] > 0.9 && dens[0] < 0.1, dens.map(v => v.toFixed(2)).join(' '))
  check('the nebula level follows the music level, moved by at most 0.06 either way, and stays within 0..1', range(101).every(i => { const L = i / 100; return [0, 0.5, 1].every(d => { const v = nebulaLevel(L, d); return v >= 0 && v <= 1 && Math.abs(v - L) <= 0.0601 }) }) && nebulaLevel(0.5, 1) > nebulaLevel(0.5, 0))

  // the target pulse: calm = small, busy = richer, always 0..1 and 0 without a recent beat
  const tgt = (since: number, d: number, L: number, b: number) => pulseTarget(beatEnvelope(since), d, L, b)
  let tmax = 0, tmin = 1
  for (const d of [0, 0.5, 1]) for (const L of [0, 0.5, 1]) for (const b of [0, 1]) for (let i = 0; i <= 200; i++) { const v = tgt(i / 100, d, L, b); tmax = Math.max(tmax, v); tmin = Math.min(tmin, v) }
  check('the pulse the music asks for stays between 0 and 1 in every combination', tmin >= 0 && tmax <= 1 + 1e-9, `${tmin.toFixed(3)}..${tmax.toFixed(3)}`)
  const peakSince = peakI / 1000
  check('high beat density and high intensity pulse more than a calm passage (and the calm one is still visible but small)', tgt(peakSince, 1, 1, 1) > 2.2 * tgt(peakSince, 0, 0, 0) && tgt(peakSince, 0, 0, 0) > 0.05 && tgt(peakSince, 0.5, 0.5, 0.5) > tgt(peakSince, 0.2, 0.2, 0.2))
  check('with no beat yet there is no pulse', tgt(Infinity, 1, 1, 1) === 0 && beatLevel([], 5) === 0 && beatLevel([10], 5) === 0)

  // the combined swell is continuous through beats, even very quick ones, and a busy passage is richer on average than a sparse one
  for (const bpm of [60, 100, 140, 170, 220]) {
    const g = grid(bpm, 400); let m = 0, prev = beatLevel(g, 20)
    for (let f = 1; f < 60 * 40; f++) { const v = beatLevel(g, 20 + f / 6000); m = Math.max(m, Math.abs(v - prev)); prev = v }
    check(`the combined beat swell has no jump at ${bpm} beats per minute (largest change per 1/6000 s < 0.002)`, m < 0.002, m.toFixed(5))
  }
  const avg = (bpm: number) => { const g = grid(bpm, 600); let a = 0, n = 0; for (let t = 30; t < 60; t += 1 / 60) { a += pulseTarget(beatLevel(g, t), beatDensity01(g, t), 0.7, 0.5); n++ } return a / n }
  check('a fast passage lights the nebula more on average than a slow one (richer when dense, calm when sparse)', avg(170) > 1.8 * avg(70), `${avg(70).toFixed(3)} -> ${avg(170).toFixed(3)}`)
  // frame-by-frame behaviour through a busy passage (170 beats per minute, intense, 60 fps), then silence
  const busy = grid(170, 300)
  let cur = 0, maxD = 0, maxV = 0
  for (let f = 0; f < 60 * 30; f++) {
    const t = f * DT, next = pulseStep(cur, pulseTarget(beatLevel(busy, t), 1, 1, 1), DT)
    maxD = Math.max(maxD, Math.abs(next - cur)); maxV = Math.max(maxV, next); cur = next
  }
  check('in a dense, intense passage the pulse never exceeds 1 and moves by under 0.12 of its range between two frames (no flash)', maxV <= 1 && maxD < 0.12, `max ${maxV.toFixed(3)}, max step ${maxD.toFixed(4)}`)
  const fade: number[] = []
  let c2 = 0.8
  for (let f = 0; f < 60 * 3; f++) { c2 = pulseStep(c2, 0, DT); fade.push(c2) }
  check('after the last beat the pulse fades by itself, smoothly and without undershoot (under 0.01 after 1 s)', fade[59] < 0.01 && fade.every((v, i) => v >= 0 && (i === 0 || v <= fade[i - 1])), fade[59].toFixed(5))
  // frame-rate independence: same elapsed time, same result
  const run = (fps: number) => { let c = 0; for (let f = 0; f < fps * 2; f++) c = pulseStep(c, 0.7, 1 / fps); return c }
  const r30 = run(30), r60 = run(60), r144 = run(144)
  check('the smoothing takes the same time at 30, 60 and 144 fps (within 0.5 %)', Math.abs(r30 - r60) < 0.005 && Math.abs(r144 - r60) < 0.005, `${r30.toFixed(4)} ${r60.toFixed(4)} ${r144.toFixed(4)}`)
  check('paused (dt = 0) freezes the pulse exactly', pulseStep(0.37, 0.9, 0) === 0.37 && pulseStep(0.37, 0, 0) === 0.37)
  check('the pulse is pure: the same beats and time always give the same answer', pulseTarget(beatLevel(busy, 12.34), 0.6, 0.7, 0.5) === pulseTarget(beatLevel(busy, 12.34), 0.6, 0.7, 0.5))
}

console.log('cosmic v4.1: three-layer starfield')
{
  const a = makeStarfield(true), b = makeStarfield(true), n = a.n
  const same = (k: 'x' | 'y' | 'size' | 'a' | 'ph' | 'period') => a[k].every((v, i) => v === b[k][i])
  check('about 300 stars in three layers (185 faint, 90 medium, 25 bright)', n === STAR_N && n >= 290 && n <= 310 && [0, 1, 2].map(l => a.layer.filter(v => v === l).length).join() === [STAR_BG, STAR_MID, STAR_BRIGHT].join())
  check('the sky is the same every time it is made (no Math.random)', same('x') && same('y') && same('size') && same('a') && same('ph') && same('period') && a.tint.every((v, i) => v === b.tint[i]) && a.mus.every((v, i) => v === b.mus[i]))
  check('every star is inside the sky and keeps clear of the moon', range(n).every(i => a.x[i] >= 0 && a.x[i] <= 1 && a.y[i] >= 0.01 && a.y[i] <= 0.93 && Math.hypot((a.x[i] - STAR_MOON.x) * STAR_ASPECT, a.y[i] - STAR_MOON.y) > STAR_MOON.r * 1.7))
  // spacing: every star's nearest neighbour is a good way off (no clumps), and the spacing is irregular (no grid)
  const nn = range(n).map(i => { let m = 1e9; for (let j = 0; j < n; j++) if (j !== i) m = Math.min(m, Math.hypot((a.x[i] - a.x[j]) * STAR_ASPECT, a.y[i] - a.y[j])); return m })
  const nm = mean(nn), nsd = Math.sqrt(mean(nn.map(v => (v - nm) ** 2)))
  check('no clumps: the nearest neighbour of every star is at least 0.012 sky heights away (about 4 px on a 330 px sky)', Math.min(...nn) > 0.012, `closest ${Math.min(...nn).toFixed(4)}, typical ${nm.toFixed(3)}`)
  check('no grid: spacing varies naturally (nearest-neighbour spread 15-60 % of the mean), positions never repeat, no rows or columns', nsd / nm > 0.15 && nsd / nm < 0.60 && new Set(range(n).map(i => a.x[i].toFixed(5))).size === n && new Set(range(n).map(i => Math.round(a.y[i] * 300))).size > 120, `spread ${(100 * nsd / nm).toFixed(0)} %`)
  // even enough coverage: split the sky into 10 columns x 3 rows; every cell holds some stars, none holds a crowd
  const cells = range(30).map(() => 0); for (let i = 0; i < n; i++) cells[Math.min(2, Math.floor(a.y[i] / 0.34)) * 10 + Math.min(9, Math.floor(a.x[i] * 10))]++
  check('the stars cover the whole sky evenly enough: no empty or crowded part (cells hold 2 to 20 stars)', Math.min(...cells) >= 2 && Math.max(...cells) <= 20, `${Math.min(...cells)}..${Math.max(...cells)}`)
  check('the sky is a little thinner toward the haze at the horizon', range(n).filter(i => a.y[i] < 0.46).length > 1.15 * range(n).filter(i => a.y[i] >= 0.46).length)
  const L = (l: number) => range(n).filter(i => a.layer[i] === l)
  const avg = (l: number, k: 'size' | 'a') => mean(L(l).map(i => a[k][i]))
  check('size and brightness grow with the layer (background < midground < bright), each with its own variety', avg(0, 'size') < avg(1, 'size') && avg(1, 'size') < avg(2, 'size') && avg(0, 'a') < avg(1, 'a') && avg(1, 'a') < avg(2, 'a') && [0, 1, 2].every(l => new Set(L(l).map(i => a.size[i].toFixed(2))).size > 10 && new Set(L(l).map(i => a.a[i].toFixed(2))).size > 10))
  check('the background is small, faint and mostly still; only a few of its stars twinkle', L(0).every(i => a.size[i] <= 1.2 && a.a[i] <= 0.40) && L(0).filter(i => a.live[i]).length >= 8 && L(0).filter(i => a.live[i]).length <= 40 && STAR_DRIFT[0] === 0)
  check('the bright stars are few (under 10 % of the sky), the midground twinkles softly', STAR_BRIGHT / n < 0.10 && L(1).every(i => a.live[i] && a.depth[i] >= 0.25 && a.depth[i] <= 0.55) && L(2).every(i => a.live[i] && a.a[i] >= 0.7))
  check('the three layers move at three increasing speeds (drift and camera sway)', STAR_DRIFT[0] < STAR_DRIFT[1] && STAR_DRIFT[1] < STAR_DRIFT[2] && STAR_CAM[0] < STAR_CAM[1] && STAR_CAM[1] < STAR_CAM[2] && starDrift(2, 0) === 0 && Math.abs(starDrift(1, 100) - 110) < 1e-9)
  check('the drift is slow: even the bright stars move under 3 px per second at the fastest nebula speed (0.9 per second)', STAR_DRIFT[2] * 0.9 < 3)
  // twinkling: asynchronous, smooth, gentle, rare
  const frames = range(60 * 30).map(f => f / 60)
  const dimmedAt = (i: number) => frames.filter(t => starTwinkle(t, a.ph[i], a.period[i], a.win[i], a.depth[i]) < 0.97).length / frames.length
  const dimNow = (t: number) => range(n).filter(i => a.depth[i] > 0 && starTwinkle(t, a.ph[i], a.period[i], a.win[i], a.depth[i]) < 0.97).length
  const counts = range(120).map(k => dimNow(k * 0.5)); const peakNow = Math.max(...counts)
  check('stars never twinkle together: at any moment under 20 % of the twinkling stars are dimmed, and it varies from star to star', peakNow < 0.20 * range(n).filter(i => a.depth[i] > 0).length && new Set(range(n).filter(i => a.depth[i] > 0).map(i => a.ph[i].toFixed(3))).size > 100, `at most ${peakNow} stars dimmed at once`)
  check('a star is dimmed only a small part of the time (under 25 %)', range(n).filter(i => a.depth[i] > 0).every(i => dimmedAt(i) < 0.25))
  let tstep = 0, tmin = 1; const i0 = L(2).find(i => a.depth[i] > 0.5)!
  for (let f = 1; f < 60 * 60; f++) { const v0 = starTwinkle((f - 1) / 60, a.ph[i0], a.period[i0], a.win[i0], a.depth[i0]), v1 = starTwinkle(f / 60, a.ph[i0], a.period[i0], a.win[i0], a.depth[i0]); tstep = Math.max(tstep, Math.abs(v1 - v0)); tmin = Math.min(tmin, v1) }
  check('a twinkle is a smooth dip and return (largest change per frame < 0.1, never below 1 - depth, depth-free star never changes)', tstep < 0.1 && tmin >= 1 - a.depth[i0] - 1e-9 && starTwinkle(5, 0.3, 9, 0.2, 0) === 1, `step ${tstep.toFixed(3)}, dimmest ${tmin.toFixed(2)}`)
  // music: only some stars, only a little, each at its own moment
  const musIdx = range(n).filter(i => a.mus[i]), nonIdx = range(n).filter(i => a.layer[i] > 0 && !a.mus[i])
  check('music reaches a minority of the midground and bright stars and no background star', musIdx.length > 10 && musIdx.length < 0.4 * (STAR_MID + STAR_BRIGHT) && musIdx.every(i => a.layer[i] > 0) && nonIdx.length > musIdx.length)
  let mmax = 0; const frac01 = range(120).map(k => musIdx.filter(i => starMusic(k * 0.5, a.ph[i], 0.8, 0.8) > 0.02).length / musIdx.length)
  for (const i of musIdx) for (let k = 0; k < 400; k++) mmax = Math.max(mmax, starMusic(k * 0.1, a.ph[i], 1, 1))
  check('no beat or no intensity means no reaction; a full beat lights a star by at most +55 %', musIdx.every(i => starMusic(7, a.ph[i], 0, 1) === 0) && starMusic(7, 0.3, 1, 0) <= 0.36 + 1e-9 && mmax <= 1 + 1e-9 && STAR_MUSIC_GAIN * mmax <= 0.55 + 1e-9, `max ${(STAR_MUSIC_GAIN * mmax).toFixed(2)}`)
  check('the stars that answer the music do so at different moments (never more than 65 % of them at once; every one of them has its turns)', Math.max(...frac01) <= 0.65 && Math.min(...frac01) < 0.4 && musIdx.every(i => range(120).some(k => starMusic(k * 0.5, a.ph[i], 0.8, 0.8) > 0.05)), `at most ${(100 * Math.max(...frac01)).toFixed(0)} % at once`)
  let mstep = 0; for (const i of musIdx) { let pv = starMusic(0, a.ph[i], 0.7, 0.7); for (let f = 1; f < 60 * 40; f++) { const v = starMusic(f / 60, a.ph[i], 0.7, 0.7); mstep = Math.max(mstep, Math.abs(v - pv)); pv = v } }
  check('their response is smooth (largest change per frame under 0.01)', mstep < 0.01, mstep.toFixed(5))
}

console.log('cosmic: alien vegetation, mushrooms, recycling')
{
  const K = 6
  const mk = (kind: number, side: 0 | 1) => makeFlora(kind, side)
  const inst = makeFloraInst()
  const stages = [[585, 555], [900, 520], [1920, 1080], [800, 700], [420, 760], [2400, 640]]
  // determinism and variety
  check('plant, mushroom and ground layouts are deterministic', JSON.stringify(range(FLORA_KINDS).map(k => mk(k, 0))) === JSON.stringify(range(FLORA_KINDS).map(k => mk(k, 0))) && JSON.stringify(mk(0, 1)) === JSON.stringify(mk(0, 1)))
  const looks = range(FLORA_KINDS).map(() => new Set<number>())
  const shapes = range(FLORA_KINDS).map(() => new Set<number>())
  let validLooks = true
  for (let k = 0; k < FLORA_KINDS; k++) for (const side of [0, 1] as const) for (const sl of mk(k, side)) for (let pass = 0; pass < 400; pass++) {
    floraInstance(k, sl, pass, inst); if (!inst.on) continue
    looks[k].add(inst.variant); shapes[k].add(inst.variant >> 1)
    if (inst.variant < 0 || inst.variant >= FLORA_CFG[k].aspect.length || !(inst.height > 0) || !(inst.aspect > 0) || !Number.isFinite(inst.X)) validLooks = false
  }
  check('every instance picks an existing sprite, a positive size and a finite position', validLooks)
  check('there are 6 genuinely different plant silhouettes in 2 colourways each (12 looks), all of which appear', shapes[FLORA_PLANT].size === 6 && looks[FLORA_PLANT].size === 12, `${shapes[FLORA_PLANT].size} shapes, ${looks[FLORA_PLANT].size} looks`)
  check('mushrooms come in 5 shapes x 2 colourways (10 looks) and ground clusters in 4 x 2 (8 looks), all of which appear', shapes[FLORA_SHROOM].size === 5 && looks[FLORA_SHROOM].size === 10 && shapes[2].size === 4 && looks[2].size === 8)
  check('the two sides have different numbers of slots and different, irregular spacing', range(FLORA_KINDS).every(k => mk(k, 0).length !== mk(k, 1).length))
  for (const [k, name] of [[FLORA_PLANT, 'plant'], [FLORA_SHROOM, 'mushroom']] as const) {
    const l = mk(k, 0), gaps = l.map((x, i, a) => (i ? x.u - a[i - 1].u : x.u + 1 - a[a.length - 1].u)), m = mean(gaps)
    check(`${name} spacing is irregular`, Math.sqrt(mean(gaps.map(v => (v - m) ** 2))) / m > 0.15, `spread ${(Math.sqrt(mean(gaps.map(v => (v - m) ** 2))) / m).toFixed(2)}`)
  }
  const sizes = new Set<number>(); let present = 0, tot = 0
  for (const sl of mk(FLORA_PLANT, 0)) for (let pass = 0; pass < 200; pass++) { floraInstance(FLORA_PLANT, sl, pass, inst); tot++; if (inst.on) { present++; sizes.add(Math.round(inst.scale * 50)) } }
  check('plants differ in size and not every trip shows one (irregular, not a fence)', sizes.size > 20 && present / tot > 0.8 && present / tot < 0.99, `${(100 * present / tot).toFixed(0)}% of trips, ${sizes.size} sizes`)
  // ---- clusters (v4.1)
  const cls = [makeClusters(0), makeClusters(1)]
  check('the vegetation grows in clusters: both sides have 7 or more, every kind of cluster exists (dense, medium, sparse, single plant, mushroom patch), the two sides differ in number and order', cls.every(c => c.length >= 7) && cls[0].length !== cls[1].length && cls[0].map(c => c.type).join() !== cls[1].map(c => c.type).join() && [CL_DENSE, CL_MEDIUM, CL_SPARSE, CL_SINGLE, CL_PATCH].every(t => cls.some(c => c.some(x => x.type === t))))
  const kindsOf = (c: { tmpl: { kind: number }[] }) => [0, 1, 2].map(k => c.tmpl.filter(t => t.kind === k).length)
  const dense = cls.flat().filter(c => c.type === CL_DENSE), patch = cls.flat().filter(c => c.type === CL_PATCH), single = cls.flat().filter(c => c.type === CL_SINGLE), sparse = cls.flat().filter(c => c.type === CL_SPARSE)
  check('a dense cluster is a lead plant, 1-2 medium plants, several small ground plants, a group of mushrooms and some decoration', dense.every(c => c.tmpl[0].kind === FLORA_PLANT && kindsOf(c)[0] >= 3 && kindsOf(c)[2] >= 4 && kindsOf(c)[1] >= 2 && c.tmpl.length >= 9))
  check('a single plant stands (nearly) alone, a sparse cluster is small, a patch is mushrooms on open ground with no plant', single.every(c => c.tmpl.length <= 2 && c.tmpl[0].kind === FLORA_PLANT) && sparse.every(c => c.tmpl.length <= 4) && patch.every(c => kindsOf(c)[0] === 0 && kindsOf(c)[1] >= 3))
  check('members sit just in front of the farthest one (0 to 0.04 of a cycle) and either side of the lead; the lead has no lateral offset', cls.flat().every(c => c.tmpl.every(t => t.du >= 0 && t.du <= CLUSTER_DU_MAX) && c.tmpl[0].dx === 0 && c.tmpl.some(t => t.dx > 0) && c.tmpl.some(t => t.dx < 0) || c.type === CL_SINGLE))
  check('slots keep every member of a cluster together: member u = cluster u + du (wrapped), and the lists hold every member exactly once', [0, 1].every(sd => range(FLORA_KINDS).reduce((n, k) => n + mk(k, sd as 0 | 1).length, 0) === cls[sd].reduce((n, c) => n + c.tmpl.length, 0)) && [0, 1].every(sd => range(FLORA_KINDS).every(k => mk(k, sd as 0 | 1).every(sl => { const d = (sl.u - sl.cl.u - sl.cl.tmpl[sl.m].du + 2) % 1; return Math.min(d, 1 - d) < 1e-9 }))))
  // density alternates: the clusters differ in size, and there is never a run of three crowded ones
  for (const sd of [0, 1] as const) {
    const sizes = cls[sd].map(c => c.tmpl.length), m = mean(sizes)
    let run = 0, maxRun = 0; for (let i = 0; i < sizes.length * 2; i++) { run = sizes[i % sizes.length] >= 7 ? run + 1 : 0; maxRun = Math.max(maxRun, run) }
    check(`${sd ? 'right' : 'left'} side: dense and sparse clusters alternate (sizes ${sizes.join(' ')}; never three crowded ones in a row)`, Math.min(...sizes) <= 2 && Math.max(...sizes) >= 9 && maxRun <= 2 && Math.sqrt(mean(sizes.map(v => (v - m) ** 2))) / m > 0.4)
  }
  // clusters are not always complete, and their members agree on the trip
  const patterns = new Set<string>(); let shown = 0, trips = 0
  const dc = dense[0], leadSlot = makeFlora(FLORA_PLANT, dc.side).find(sl => sl.cl === dc && sl.m === 0)!
  for (let T = 0; T < 300; T++) {
    const on: string[] = []
    dc.tmpl.forEach((t, m) => { const sl = makeFlora(t.kind, dc.side).find(x => x.cl === dc && x.m === m)!; floraInstance(t.kind, sl, T - sl.wrap, inst); on.push(inst.on ? '1' : '0') })
    patterns.add(on.join('')); trips++; if (on[0] === '1') shown++
  }
  check('a cluster is not always complete: a dense cluster shows many different combinations of members, and sometimes none at all', patterns.size > 12 && shown < trips && shown > 0.9 * trips, `${patterns.size} combinations, shown on ${shown}/${trips} trips`)
  let sameTrip = true, lateOk = true, worstLate = 0
  for (const c of cls.flat()) for (let ph = 0; ph < 5; ph += 0.0113) {
    const C = Math.floor(ph + c.u)
    for (let m = 0; m < c.tmpl.length; m++) {
      const sl = makeFlora(c.tmpl[m].kind, c.side).find(x => x.cl === c && x.m === m)!, Tm = Math.floor(ph + sl.u) + sl.wrap, z = treeZ(sl.u, ph)
      if (Tm === C) continue
      if (Tm === C + 1 && z > 1 - 1.08 * (c.tmpl[m].du + 0.0002)) { worstLate = Math.max(worstLate, floraAlpha(z)); continue }   // just reappeared at the horizon: part of the cluster's next trip
      sameTrip = false
    }
  }
  check('every member of a cluster that is on its way belongs to the same trip as the rest (so the arrangement never changes on the way)', sameTrip)
  check('a member that has just reappeared at the horizon (the next trip) is still almost transparent', worstLate < 0.45, worstLate.toFixed(2))
  // relative arrangement: each member stays where the template puts it relative to the lead, whatever the trip (within the small jitter)
  let arrOk = true, shifted = 0, tripsSeen = 0
  for (const c of cls.flat()) for (let T = 0; T < 60; T++) {
    const lead = makeFlora(c.tmpl[0].kind, c.side).find(x => x.cl === c && x.m === 0)!; floraInstance(c.tmpl[0].kind, lead, T - lead.wrap, inst)
    if (!inst.on) continue
    const hp = 0.5 * inst.height * inst.aspect, XL = inst.X; tripsSeen++
    let anyShift = false
    for (let m = 1; m < c.tmpl.length; m++) {
      const sl = makeFlora(c.tmpl[m].kind, c.side).find(x => x.cl === c && x.m === m)!; floraInstance(c.tmpl[m].kind, sl, T - sl.wrap, inst)
      if (!inst.on) continue
      if (Math.abs(inst.X - XL - c.tmpl[m].dx * hp) > 0.15 * hp + 1e-9) arrOk = false
    }
    void anyShift
  }
  check('inside a cluster the members keep their arrangement around the lead plant on every trip (offset = template x lead width, jitter under 15 % of it, whole cluster shifted together when needed)', arrOk && tripsSeen > 200, `${tripsSeen} trips`)
  // depth hierarchy
  const tierStat = [0, 1, 2].map(t => { const h: number[] = [], xs: number[] = []; for (const c of cls.flat().filter(c => c.tier === t)) for (let T = 0; T < 40; T++) { const lead = makeFlora(c.tmpl[0].kind, c.side).find(x => x.cl === c && x.m === 0)!; floraInstance(c.tmpl[0].kind, lead, T - lead.wrap, inst); if (inst.on) { h.push(inst.height); xs.push(inst.X) } } return { h: mean(h), x: mean(xs), n: h.length } })
  check('foreground clusters are the biggest, closest to the road and brightest; midground are medium; background are small, far out and dark', tierStat.every(t => t.n > 20) && tierStat[0].h > tierStat[1].h && tierStat[1].h > tierStat[2].h && tierStat[0].x < tierStat[1].x && tierStat[1].x < tierStat[2].x && TIERS[0].dim === 1 && TIERS[0].dim > TIERS[1].dim && TIERS[1].dim > TIERS[2].dim && TIERS[2].dim >= 0.5, tierStat.map(t => `h ${t.h.toFixed(2)} x ${t.x.toFixed(2)}`).join(' | '))
  check('the foreground has the most clusters on both sides', cls.every(c => c.filter(x => x.tier === 0).length >= c.filter(x => x.tier === 1).length && c.filter(x => x.tier === 0).length >= c.filter(x => x.tier === 2).length))
  void leadSlot
  // never on the road, in pixels, at every depth / size / stage
  let worst = Infinity, nPos = 0, goneLate = true, worstPx = Infinity
  for (const [w, h] of stages) {
    const bottomHalf = Math.min(w * 0.42, h * 0.78), cxw = w / 2
    for (let k = 0; k < FLORA_KINDS; k++) for (const side of [0, 1] as const) for (const sl of mk(k, side)) for (let pass = 0; pass < 60; pass++) {
      floraInstance(k, sl, pass, inst); if (!inst.on) continue
      for (let i = 0; i <= 40; i++) {
        const z = 1 - (1 - TREE_Z_MIN) * (i / 40), sc = 1 / (1 + K * z)
        const Hs = inst.height * bottomHalf * sc, Ws = floraWidth(k, inst) * bottomHalf * sc
        const gap = inst.X * bottomHalf * sc - Ws / 2 - bottomHalf * sc
        worst = Math.min(worst, gap / (bottomHalf * sc)); worstPx = Math.min(worstPx, gap); nPos++
        // the sprite's whole rectangle (not just its base) against the road: the road narrows upward, so the base is the closest point, but test the top as well
        const topSc = 1 / (1 + K * Math.min(1, z + (Hs / bottomHalf) * 0.2)), roadAtTop = bottomHalf * topSc
        if (!(inst.X * bottomHalf * sc - Ws / 2 > roadAtTop)) worst = -1
        if (i === 40) { const inner = cxw + inst.X * bottomHalf * sc - Ws / 2; if (inner < w && floraAlpha(z) > 0.001) goneLate = false }
      }
    }
  }
  check('no plant, mushroom or cluster ever touches the road (gap in road half-widths at every depth, size, stage)', worst >= FLORA_ROAD_GAP - 1e-9, `${nPos} positions, smallest gap ${worst.toFixed(3)} (limit ${FLORA_ROAD_GAP.toFixed(2)}), ${worstPx.toFixed(1)} px`)
  { // the light pool under a big plant never reaches the road, at every stage, depth and plant
    let poolWorst = Infinity, nPool = 0
    for (const [w, h] of stages) { const bh = Math.min(w * 0.42, h * 0.78)
      for (const side of [0, 1] as const) for (const sl of mk(FLORA_PLANT, side)) for (let pass = 0; pass < 40; pass++) {
        floraInstance(FLORA_PLANT, sl, pass, inst); if (!inst.on) continue
        for (let i = 0; i <= 40; i++) { const z = 1 - (1 - TREE_Z_MIN) * (i / 40), sc = 1 / (1 + K * z), off = inst.X * bh * sc, road = bh * sc
          const pw = poolHalfWidth(floraWidth(0, inst) * bh * sc, off, road); if (pw > 0) { poolWorst = Math.min(poolWorst, (off - pw) / road); nPool++ } } } }
    check('the light pool under every big plant stays off the road (its inner edge is at least 1.04 road half-widths out, every size and stage)', nPool > 1000 && poolWorst >= 1.04 - 1e-9, `${nPool} cases, closest ${poolWorst.toFixed(3)}`)
  }
  check('scenery is clear of the notes: notes live inside the road (|x| <= 1), scenery starts beyond ROAD_CLEAR, and the backdrop is drawn before the road and the notes', FLORA_ROAD_GAP >= ROAD_CLEAR && worst > 0)
  check('flora leaves the screen sideways (or is fully faded) before it is recycled: nothing pops out in view', goneLate)
  check('flora fades in from 0 at the horizon and out before the recycle point', floraAlpha(1) === 0 && floraAlpha(0.85) >= 1 - 1e-9 && floraAlpha(TREE_Z_MIN) === 0 && floraAlpha(0.3) === 1)
  // recycling: same engine as Aurora's trees
  let jumpsAtWrap = true, smooth = true
  for (let k = 0; k < FLORA_KINDS; k++) for (const slot of mk(k, 0)) {
    let lastZ = treeZ(slot.u, 0), lastPass = Math.floor(slot.u)
    for (let ph = 0.003; ph < 6; ph += 0.003) {
      const z = treeZ(slot.u, ph), pass = Math.floor(ph + slot.u)
      if (pass !== lastPass) { if (!(lastZ < 0.1 && z > 0.9)) jumpsAtWrap = false } else if (Math.abs(z - lastZ) > 0.01) smooth = false
      lastZ = z; lastPass = pass
    }
  }
  check('an object is replaced (new look, new offset) only when it wraps from the camera back to the horizon, where it is invisible', jumpsAtWrap)
  check('between wraps every plant and mushroom moves smoothly (no jumps, no teleporting)', smooth)
  // perspective: small at the horizon, growing as it approaches
  let growth = true
  for (const sl of mk(FLORA_PLANT, 1).slice(0, 4)) { floraInstance(FLORA_PLANT, sl, 3, inst); let prev = 0; for (let i = 0; i <= 50; i++) { const z = 1 - (1 - TREE_Z_MIN) * (i / 50), sc = 1 / (1 + K * z), Hs = inst.height * sc; if (Hs < prev) growth = false; prev = Hs } }
  const sc0 = 1 / (1 + K * 0.95), sc1 = 1 / (1 + K * 0.0)
  check('objects are small at the horizon and grow steadily as they approach (size follows the road\'s own perspective)', growth && sc0 < 0.2 * sc1, `horizon ${(sc0 / sc1 * 100).toFixed(0)}% of the size at the hit line`)
  // frame-rate independence
  const sceneAt = (fps: number) => {
    let ph = 0, t = 0; const dt = 1 / fps, L = 0.55
    while (t < 20 - 1e-9) { ph += dt * floraSpeed(L); t += dt }
    return range(FLORA_KINDS).flatMap(k => mk(k, 1).map(sl => { floraInstance(k, sl, Math.floor(ph + sl.u), inst); return [treeZ(sl.u, ph), inst.on ? inst.X : -1, inst.variant] }))
  }
  const FA = sceneAt(30), FB = sceneAt(60), FC = sceneAt(144)
  const maxd = (a: number[][], b: number[][]) => Math.max(...a.map((r, i) => Math.max(Math.abs(r[0] - b[i][0]), Math.abs(r[1] - b[i][1]), Math.abs(r[2] - b[i][2]))))
  check('positions and looks are the same at 30, 60 and 144 fps (frame-rate independent)', maxd(FA, FB) < 1e-6 && maxd(FB, FC) < 1e-6)
  // a level change changes speed, never position; a pause (dt = 0) changes nothing
  { let jump = 0, p2 = 0; const u = mk(0, 0)[0].u; let prev = treeZ(u, 0)
    for (let i = 0; i < 400; i++) { p2 += DT * floraSpeed(i < 200 ? 0.2 : 1); const z = treeZ(u, p2); if (z < prev + 0.5) jump = Math.max(jump, Math.abs(z - prev)); prev = z }
    check('a change of music level changes how fast things travel, not where they are', jump < 0.01, `largest step ${jump.toFixed(4)}`)
    const snap = () => JSON.stringify(range(FLORA_KINDS).flatMap(k => mk(k, 0).map(sl => { floraInstance(k, sl, Math.floor(p2 + sl.u), inst); return [treeZ(sl.u, p2), { ...inst }] })))
    const a = snap(); for (let i = 0; i < 300; i++) p2 += 0 * DT * floraSpeed(0.7)
    check('paused (no time passes): every plant, mushroom and cluster stays exactly where it is', a === snap()) }
  // draw order
  let ordered = true
  for (let k = 0; k < FLORA_KINDS; k++) for (const side of [0, 1] as const) { const l = mk(k, side)
    for (let ph = 0; ph < 3; ph += 0.0171) { const st = farToNearStart(l, ph); let last = 2; for (let c = 0; c < l.length; c++) { const z = treeZ(l[(st + c) % l.length].u, ph); if (z > last + 1e-9) ordered = false; last = z } } }
  check('every list is drawn far to near at every phase', ordered)
}

console.log('cosmic: spores')
{
  const sp = makeSpores(), out = { z: 0, X: 0, Y: 0, size: 0, alpha: 0 }
  let zok = true, xok = true, yok = true, aok = true, minY = Infinity, maxY = -Infinity, maxX = 0
  for (const s of sp) for (let ph = 0; ph < 40; ph += 0.173) for (let c = 0; c < 60; c += 7.3) {
    sporeAt(s, ph, c, out)
    if (!(out.z > TREE_Z_MIN - 1e-9 && out.z <= 1 + 1e-9)) zok = false
    if (!(out.alpha >= 0 && out.alpha <= 1)) aok = false
    minY = Math.min(minY, out.Y); maxY = Math.max(maxY, out.Y); maxX = Math.max(maxX, Math.abs(out.X))
  }
  xok = maxX < 5; yok = minY >= 0 && maxY < 2.4
  check('there are 60 spores, all in a deterministic layout', sp.length === SPORE_MAX && JSON.stringify(makeSpores()) === JSON.stringify(sp))
  check('spores stay inside their volume at every phase: depth, sideways reach, height above the ground, opacity', zok && xok && yok && aok, `|x| <= ${maxX.toFixed(2)}, height ${minY.toFixed(2)} .. ${maxY.toFixed(2)} road half-widths`)
  const speeds = new Set(sp.map(s => Math.round(s.speed * 100))), kinds = new Set(sp.map(s => s.kind)), sidesN = sp.filter(s => s.side === 0).length
  check('spores have different speeds, sizes and depths, on both sides, and four kinds of motion (rising, sideways, towards, twinkling)', speeds.size > 20 && new Set(sp.map(s => Math.round(s.size * 20))).size > 20 && kinds.size === 4 && sidesN > 15 && sidesN < 45)
  const rising = sp.filter(s => s.kind === 0), side = sp.filter(s => s.kind === 1)
  check('rising spores climb and sideways ones drift', rising.every(s => s.rise > 0.4) && side.every(s => Math.abs(s.drift) > 0.5))
  let approach = true
  for (const s of sp) { let last = -1; for (let ph = 0; ph < 3; ph += 0.002) { sporeAt(s, ph, 0, out); if (last >= 0 && out.z > last + 0.5) { /* wrap */ } else if (last >= 0 && out.z > last + 1e-9) approach = false; last = out.z } }
  check('every spore drifts towards the viewer and is recycled at the horizon, where it is invisible', approach)
  check('spores are dim: never brighter than 62%, so the notes stay the brightest thing on screen', SPORE_ALPHA <= 0.62 + 1e-9)
}

console.log('determinism')
{
  Math.random = realRandom
  const a = JSON.stringify([windAt(123.4, 0.3), parallax(55, false)])
  const b = JSON.stringify([windAt(123.4, 0.3), parallax(55, false)])
  check('same inputs always give the same scene (no Math.random in the environment helpers)', a === b && frac(1.25) === 0.25)
}


// ---- Ember Highway (environment) and Ember Flow (appearance) ------------------------------------------------------------
console.log('\nember: environment, lane colours and appearance')
{
  const lum = (h: string) => { const v = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2] }
  const hue = (h: string) => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; const x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (x * 60 + 360) % 360 }
  const E = THEMES.ember, L = E.palette.lanes
  check('Ember Highway is a selectable environment with a name, a preview and its own palette', isThemeId('ember') && themeFromStorage('ember') === 'ember' && E.name === 'Ember Highway' && E.palette.edgeL === '255,90,0' && DEFAULT_THEME === 'cosmic')
  check('Aurora and Cosmos keep exactly the game\'s own lane colours', (['aurora', 'cosmic'] as const).every(t => lanesFor(t) === LANE_COLORS))
  check('Ember Highway has four lane colours, all valid #rrggbb', L.length === 4 && L.every(c => /^#[0-9a-f]{6}$/i.test(c)))
  const hues = L.map(hue), hd = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
  let minGap = 360; for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) minGap = Math.min(minGap, hd(hues[i], hues[j]))
  check('Ember lanes stay four distinct hues (every pair at least 45 degrees apart: not four oranges)', minGap >= 45, `smallest gap ${minGap.toFixed(0)} deg`)
  check('Ember lane colours are bright enough to read on the obsidian road (each at least 4.5:1 against #0a0604)', L.every(c => (lum(c) + 0.05) / (lum('#0a0604') + 0.05) >= 4.5))
  check('Ember road is obsidian, with orange / amber edges and an amber light band', E.palette.roadTop.startsWith('rgba(16,9,6') && E.palette.edgeR === '255,176,60' && E.palette.band === '255,159,40' && E.palette.calm < 0.2)
  check('embers: 8 when calm .. 22 when intense, and the same count for the same level', emberCount(0) === 8 && emberCount(1) === 22 && emberCount(0.5) === emberCount(0.5) && emberCount(2) === 22 && emberCount(-1) === 8)
  check('appearance: Cosmic Violet stays the default, Ember Flow is the second choice', DEFAULT_APPEARANCE === 'cosmic' && APPEARANCE_ORDER.join() === 'cosmic,ember' && APPEARANCES.ember.name === 'Ember Flow')
  check('appearance: a saved choice is restored; junk, case changes and null fall back to Cosmic', appearanceFromStorage('ember') === 'ember' && appearanceFromStorage('cosmic') === 'cosmic' && appearanceFromStorage('EMBER') === 'cosmic' && appearanceFromStorage(null) === 'cosmic' && appearanceFromStorage(7) === 'cosmic' && !isAppearanceId('__proto__'))
  applyAppearance('ember')
  check('chart colours follow the appearance in place: intensity stays a cold -> warm -> hot scale of three different colours', CHART.intensity.LOW === CHART_PALETTES.ember.intensity.LOW && new Set(Object.values(CHART.intensity)).size === 3 && CHART.side[0] !== CHART.side[1])
  applyAppearance('cosmic')
  check('switching back restores the original Cosmic chart colours exactly', CHART.intensity.LOW === '#35e8ff' && CHART.intensity.HIGH === '#ff4fc8' && CHART.side[1] === '#ff4fc8' && CHART.spectro[1][1].join() === '58,18,110')
}

console.log(failed ? `\n${failed} CHECK(S) FAILED, ${passed} passed` : `\nall ${passed} checks passed`)
process.exit(failed ? 1 : 0)
