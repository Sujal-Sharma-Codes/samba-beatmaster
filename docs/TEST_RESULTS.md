# Test & Verification Results

This document separates **what was directly executed and verified in this repository** from **earlier container runs** and **unverified areas**.

## 1. Executed & Verified on Current Codebase

After fixing the TypeScript `HighlightRange` narrowing error in `frontend/src/pages/Play.tsx` and cleaning redundant repository artifacts, the following suites ran and passed on Windows (Python `3.13.17`, Node `v26.13.1`, npm `11.20.0`):

### Backend (`cd backend && python -m pytest -v`)
- **Result:** **333 passed, 2 skipped** (`90.05 s`)
- **Skipped (2):**
  - `tests/test_dashboard.py` (`pytest.importorskip("streamlit")` — optional Legacy Path A dependency)
  - `tests/test_game_headless.py` (`pytest.importorskip("pygame")` — optional Legacy Path A dependency)
- **Covered & passing:** Audio loading/format sniffing (`MP3/MPEG/M4A/FLAC/WAV`, damaged sample handling), Windows `scipy_compat` fallbacks, beat tracking & onset detection, K-Means intensity clustering, single-decode caching/visuals, FastAPI REST library/upload endpoints, SQLite leaderboard validation/API/rankings, multiplayer `Hub` / `Match` / `clip_start` custom 90 s charts / `plan_chart` vs TypeScript golden parity (`test_mp_chart.py`), and live `python-socketio` WebSocket integration tests (`test_mp_server.py`).

### Frontend Build & Check Suites (`cd frontend`)

| Command | Result | Scope |
|---|---|---|
| `npm run build` (`tsc -b && vite build`) | **Passed** (`exit 0`, `4.33 s`) | Full TypeScript strict check + Vite production bundle (`1712` modules) |
| `npm run check:chart -- ../backend/data/analysis` | **Passed** | Rule invariants & seed variance on bundled demo analysis |
| `npm run check:chart -- ../backend/tests/fixtures/regression` | **Passed** | Rule invariants across all 7 regression fixtures |
| `npm run check:voice` | **21 / 21 passed** | Voice cadence rationing & end-of-song lines |
| `npm run check:bot` | **58 / 58 passed** | Auto-play demo bot grade distribution & parity with backend constants |
| `npm run check:scene` | **177 / 177 passed** | Wind, parallax, Cosmos/Aurora/Ember math, starfield, road clearance, reduced motion |
| `npm run check:battle` | **62 / 62 passed** | Chart checksums, `ClockSync`, `Outbox`, `scheduleAtPerf`, `syncVerdict` / `awaitSync` |
| `npm run check:leaderboard` | **26 / 26 passed** | Rankability, custom section clamping (`15 s–300 s`), one-submission-per-run |
| `npm run check:results` | **40 / 40 passed** | Profile identity rules, score breakdown math (`500` random duels) |
| `npm run check:lobby` | **172 / 172 passed** | Lobby guide, connection panel, invite copy/share fallbacks, notice lifecycle, QR encoder, match takeaway |
| `npm run check:notices` | **33 / 33 passed** | `BattleController` notification state transitions & timers |
| `npm run check:qr` | **16 / 16 decoded** | OpenCV QR verification across versions 1–10 and UTF-8 payloads |
| `npm run check:menu` | **57 / 57 passed** | `resolveMenuLook`, page camera poses (`POSES`), retry & status store |
| `npm run check:audio` | **40 / 40 passed** | All 23 synthesized UI SFX, *Gravity Parade* crossfade loop seam, scene routing |
| `npm run check:session` | **41 / 41 passed** | Gameplay session state machine (completed vs abandoned runs) |
| `npm run check:formats` | **25 / 25 passed** | Audio/container extension & MIME acceptance |
| `npm run check:gfx` | **20 / 20 passed** | Graphics quality presets & legacy key parsing |
| `npm run check:regression` | **40 / 40 passed** | Browser `planChart` density & spacing across synthetic regression fixtures |
| `npm run check:gl` | **35 / 35 passed** | `Gl3dHost` lifecycle, context loss/restore, 90-switch stress, performance hand-over |
| `npm run check:highlight` | **48 / 48 passed** | Auto highlight selection, rebasing, custom section rules |
| `npm run check:upgrade` | **20 / 20 passed** | Combo milestones (`10–100×`), progression tasks/levels, song vibes, theme overdrive |

## 2. Not Executed in This Cleanup Verification

Be aware that the following suites/targets were **not** executed during this repository cleanup pass:

- **Playwright Browser E2E (`e2e:all`, `e2e:audio`, `e2e:menu`, `e2e:session`, `gfx_e2e`):** Requires installing Playwright's Chromium binary (`npm run e2e:install`) and running live backend/preview servers. Historical v7.1 notes recorded `gfx_e2e` (`21/21`) and `menu_e2e` (`35/35` at default timing, sensitive under CPU throttling), while `e2e:all` had timing-sensitive failures on a 2-CPU software-WebGL container (`11/19` scenarios passed in v7.1 vs `233/233` in v5.1). Treat multi-browser timing E2E as requiring verification on target hardware.
- **Portable Windows Desktop Build (`build_desktop.bat` / `desktop/build.js`):** Not built or executed here; `build.js` downloads Electron and bundles local Python/dependencies.
- **Two-device real Wi-Fi multiplayer & real GPU frame-rate measurements:** Not tested here.
- **Legacy Path A (`backend/desktop/app.py`, `backend/dashboard/app.py`):** Not launch-tested here (`pygame` and `streamlit` were not installed in the Python environment).
- **PostgreSQL leaderboard backend:** Only the default SQLite path is exercised by automated tests; `SAMBA_DATABASE_URL=postgresql://...` relies on portable SQL and was not tested against a live Postgres server.
