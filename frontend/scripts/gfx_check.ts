// V7.1 graphics-profile check: names, backward-compatible stored keys, damaged values, and that presets are ordered by what they draw.
import { GFX_PRESETS, GFX_LABELS, GFX_ORDER, parseGfxPref, startLevel } from '../src/components/gfxQuality'
let pass = 0, fail = 0
const ok = (n: string, c: boolean, d?: unknown) => { if (c) { pass++; console.log('  ok  ', n) } else { fail++; console.log('  FAIL', n, d === undefined ? '' : JSON.stringify(d)) } }
ok('the four profiles are called Ultra / High / Balanced / Performance', GFX_ORDER.map(k => GFX_LABELS[k].name).join('/') === 'Ultra/High/Balanced/Performance', GFX_ORDER.map(k => GFX_LABELS[k].name))
for (const [stored, want] of [['ultra', 'ultra'], ['high', 'high'], ['medium', 'medium'], ['low', 'low'], ['auto', 'auto'], ['balanced', 'medium'], ['Performance', 'low'], [' ULTRA ', 'ultra'], ['', 'auto'], ['garbage', 'auto'], [null, 'auto'], [42, 'auto']] as const)
  ok(`stored ${JSON.stringify(stored)} -> ${want}`, parseGfxPref(stored) === want, parseGfxPref(stored))
ok('Auto starts at High', startLevel('auto') === 'high')
const f = GFX_ORDER.map(k => GFX_PRESETS[k].features)
for (const k of ['detail', 'particles', 'layers', 'lod'] as const) ok(`${k} never increases from Ultra down to Performance`, f.every((x, i) => i === 0 || x[k] <= f[i - 1][k]) && f[0][k] > f[3][k], f.map(x => x[k]))
ok('every feature stays inside its range', f.every(x => x.detail > 0 && x.detail <= 1 && x.particles > 0 && x.particles <= 1 && x.layers >= 1 && x.layers <= 3 && x.lod > 0))
ok('Performance keeps a third of the scenery (notes and road are never thinned)', GFX_PRESETS.low.features.detail >= 0.3)
console.log(`\n${fail ? `${pass} of ${pass + fail} passed, ${fail} FAILED` : `all ${pass} checks passed`}`); process.exit(fail ? 1 : 0)
