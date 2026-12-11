# Graphics, 3D Worlds & Fallback Architecture

Samba Beatmaster renders two distinct visual layers:
1. **Menu Backdrop (`frontend/src/components/menu/`):** A shared Three.js full-screen shader canvas (`menuScene.ts`, `MenuBackdrop.tsx`) with horizon silhouettes matching the active world and two UI appearances (`Cosmic Violet` and `Ember Flow`), controlled by `resolveMenuLook(appearance, environment)` in `frontend/src/engine/menuEnv.ts`.
2. **Gameplay Highway (`frontend/src/components/Highway.tsx` & `Gl3dHost.ts`):** Lazy-loaded Three.js 3D worlds + custom 3D tracks (`components/worlds/`, `components/tracks/`) behind a crisp 2D canvas overlay (hit feedback, lane labels, judgements, combo bursts), with automatic fallback to layered 2D canvas/WebGL shaders if WebGL is unavailable or performance drops.

## 1. Selectable Worlds (`frontend/src/engine/themes.ts`)

Three worlds exist (`Sunset Synthwave` was retired in v7.1; any stored `sunset` preference migrates automatically to `cosmos`):

| World | Key | World File | Track File | Visual Character |
|---|---|---|---|---|
| **Cosmic Bioluminescence** *(default)* | `cosmos` | `worlds/CosmosWorld.ts` | `tracks/CrystalTrack.ts` | Domain-warped violet/cyan/magenta nebula, ringed planet, three-layer starfield, crystal spires, luminous mist, glow jellies, alien flora clusters & spores, crystal bridge |
| **Aurora Highway** | `aurora` | `worlds/SnowWorld.ts` | `tracks/IceTrack.ts` | Flowing northern lights, height-field snow mountains, frozen lake, ruined ice arches, bare branching trees, boulders, ice spikes, ground mist & spindrift, ice-crystal notes |
| **Ember Highway** | `ember` | `worlds/EmberWorld.ts` | `tracks/EmberTrack.ts` | Volcanic ridge & volcanoes, flowing lava shaders, basalt causeway & columns, obsidian shards, lava falls into crusted pools, ash fall, heat shimmer, molten notes |

Worlds are **strictly cosmetic**: note positions, hit windows, BPM, difficulty, and scoring are unaffected by theme or graphics preset. Under `prefers-reduced-motion`, parallax, drifting spores/snow, and camera motion freeze while intensity color shifts remain.

## 2. Graphics Quality Presets (`frontend/src/components/gfxQuality.ts`)

Configured under **Settings → 3D graphics quality** (stored in `localStorage['sb.gfx3d']`):

| Preset | Key | Scenery Share | Particles | Atmosphere Layers | LOD Distance | Rich Shader Extras | Resolution / MSAA |
|---|---|---:|---:|---:|---|---|---|
| **Ultra** | `ultra` | 100% | 100% | 3 | `1.35×` | Yes | Up to `2×` DPR, `8.3 MP`, MSAA `4` |
| **High** | `high` | 85% | 80% | 2 | `1.00×` | Yes | Up to `1.5×` DPR, `2.4 MP`, MSAA `4` |
| **Balanced** | `medium` | 60% | 55% | 2 | `0.80×` | No | Up to `1.25×` DPR, `2.0 MP`, world scale `0.8`, MSAA `2`, light sharpen |
| **Performance** | `low` | 35% | 30% | 1 | `0.60×` | No | `1×` DPR, `0.9 MP`, world scale `0.55`, no MSAA, sharpen |
| **Auto** *(default)* | `auto` | Dynamic | Dynamic | Dynamic | Dynamic | Dynamic | Starts at High; governor steps down `Ultra → High → Balanced → Performance → dynamic resolution scale → 2D fallback` |

Menu effects are controlled separately under **Settings → Menu effects** (`Auto / High / Medium / Low / Off`) and automatically pause during gameplay so they never compete with frame pacing.

## 3. Stability, Context Loss & 2D Fallback (`Gl3dHost.ts` & `Gl3d.ts`)

- **Per-theme state machine:** Handles `idle / loading / ready / failed` slots with async cancellation tokens so fast theme switching disposes stale scenes cleanly without leaking WebGL contexts.
- **Context recovery:** Listens for `webglcontextlost` / `webglcontextrestored`, waits up to 3 s for browser restoration, retries cleanly with bounded cooldowns, and surfaces a visible `"2D mode"` chip (`GlStatusChip.tsx`) with a **Retry 3D** action when degraded.
- **Combo overdrive (`comboEffects.ts`):** Reaching combo milestones (`10 / 20 / 30 / 40 / 50 / 75 / 100×`) scales subtle 3D scene overdrive (disabled automatically under reduced motion).

## 4. Honest Visual & Hardware Caveats

- All automated graphics checks (`check:scene`, `check:gfx`, `check:gl`, `check:menu`) run deterministically in Node; earlier Playwright GPU/memory-leak runs (`gfx_e2e.cjs`, `menu_e2e.cjs`) ran under headless software WebGL (`SwiftShader` / `llvmpipe`), not real discrete or integrated GPUs.
- **Ember Highway** remains predominantly warm/orange despite added blue-black sky, obsidian shards, and grey ash contrast passes.
- Governor thresholds (`~30 ms` slow / `~66 ms` severe) are unit-tested logic and may benefit from tuning on target laptops via the in-game FPS readout.
