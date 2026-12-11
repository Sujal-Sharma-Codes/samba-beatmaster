<p align="center">
  <img src="docs/assets/banner.png" alt="Samba Beatmaster — Music Intelligence, 3D Rhythm Engine & 1v1 Online Battle" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/Sujal-Sharma-Codes/samba-beatmaster/actions/workflows/ci.yml"><img src="https://github.com/Sujal-Sharma-Codes/samba-beatmaster/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-F97316?style=flat-square&labelColor=252A35" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/Python-3.10%2B-FBBF24?style=flat-square&labelColor=252A35" alt="Python 3.10+" />
  <img src="https://img.shields.io/badge/React%2018-TypeScript%20%2B%20Three.js-252A35?style=flat-square&labelColor=111318" alt="React TypeScript Three.js" />
  <img src="https://img.shields.io/badge/Realtime-Socket.IO%201v1-252A35?style=flat-square&labelColor=111318" alt="Socket.IO 1v1" />
</p>

**Music intelligence, beat-synced 4-lane rhythm game, 3D WebGL worlds, and 1v1 LAN Online Battle.**

Upload an audio track, inspect its detected tempo, beat grid, spectrogram, onset curve, and intensity contour, then play an adaptive 4-lane rhythm chart in Three.js worlds or challenge a friend over local Wi-Fi.

---

## Screenshots

> *Note: These captures are from the v6/v7 UI and world builds (before later additions like the Ranks tab, Progression pill, and v7.5 Battle song/clip pickers).*

| Home & Import Station | Audio Analysis Dashboard |
|---|---|
| ![Home screen in Cosmic Violet](docs/screenshots/home_cosmic.jpg) | ![Analyse page showing waveform, spectrogram, and onset curve](docs/screenshots/analyse_cosmic.jpg) |

| Cosmos (Default 3D World) | Aurora Highway |
|---|---|
| ![Cosmic Bioluminescence 3D gameplay](docs/screenshots/world_cosmos.jpg) | ![Aurora Highway 3D gameplay](docs/screenshots/world_aurora.jpg) |

| Ember Highway | Results & Timing Analytics |
|---|---|
| ![Ember Highway 3D gameplay](docs/screenshots/world_ember.jpg) | ![Results screen with timing histogram and lane accuracy](docs/screenshots/results_cosmic.jpg) |

---

## Honest Scope & Limitations

This project aims to be transparent about what is real signal processing/engineering and what is **not** implemented:

- **What the audio engine actually computes:** Tempo (`librosa` beat tracking), beat timestamps, onset peaks, 4-band mix energy (`low`, `low-mid`, `high-mid`, `high`), spectral centroid/flux, and unsupervised K-Means (`k = 3`) intensity segments (`LOW` / `MEDIUM` / `HIGH`).
- **What is NOT implemented:** Vocal fundamental-pitch (`F0`) tracking, vocal/stem separation, instrument recognition, lyric synchronization, or verse/chorus structural labeling. Lanes (`A / S / D / F`) are seeded by spectral brightness quartiles and deterministic pattern variety, not drum classification.
- **Tempo octave ambiguity (2× / ½×):** Beat trackers regularly lock onto half or double the felt tempo on real songs. No automatic octave guesser worked reliably across genres, so the app provides `0.5× / 1.0× / 2.0×` modes, audible beat clicks, and a `T`-key tap-tempo checker you can save per track.
- **Heuristics, not probabilities:** "Pulse strength" (`0..1`) is an onset-periodicity heuristic; songs below `0.15` fall back to onset-based charting. "Beat regularity" is spacing consistency, not BPM correctness confidence.
- **Demo/LAN trust model:** There are no user accounts, passwords, or TLS out of the box. Player identity is a browser-stored `crypto.randomUUID()` label (`sb.profile`). The leaderboard and battle server run plausibility validation, rate limits, and constant-time session tokens, but cannot prevent a modified client from sending forged timings or scores. Do not expose directly to the public internet or use for prizes.
- **Audio & hardware caveats:** Software clock sync in Online Battle aligns the browser audio timeline, not unreported Bluetooth headphone/speaker latency (calibrate manually in **Settings → Timing calibration**). Only the default SQLite path (`backend/leaderboard/`) was exercised in automated tests; PostgreSQL support (`SAMBA_DATABASE_URL`) is untested here against a live Postgres instance.

---

## Features

### Single-Player & Music Intelligence
- **Import & Format Support:** Drag-and-drop `MP3`, `MPEG`, `WAV`, `FLAC`, `OGG`, `OPUS`, `M4A`, `AAC`, `MP4`, `WMA`, `WEBM` (up to **100 MB** and **30 minutes**; the first **10 minutes** are analysed and charted). Includes `imageio-ffmpeg` decoding fallback, strict MP3 frame-chain detection, browser-side Web Audio fallback (`browserDecode.ts`), and pure-Python `scipy` shims (`scipy_compat.py`) when Windows Application Control blocks native `.pyd` extensions.
- **Analyse View:** Interactive waveform with beat markers, log-frequency mel spectrogram, onset-strength curve, K-Means intensity timeline, live beat-click check, `0.5× / 1.0× / 2.0×` tempo comparison, tap-tempo (`T`), song vibe summary, and personal song notes.
- **Adaptive Chart Engine (`planchart-2`):** Continuous sustained loudness + transient burst intensity curve (`chartIntensity.ts`) drives `Sparse / Steady / Dense / Intense` tiers across **Easy / Normal / Hard**, with deterministic seed-based pattern variation (`New each play`, `Replay a seed`, or `Fixed`).
- **Highlight & Custom Sections:** Automatically detects an energetic `60–90 s` highlight window, or lets you pick exact whole-second start/end bounds (`15 s–300 s`).
- **3D Worlds & Fallback:** Lazy-loaded Three.js worlds (**Cosmos** default, **Aurora**, **Ember**) with `Ultra / High / Balanced / Performance / Auto` presets, `Cosmic Violet` & `Ember Flow` UI appearances, context-loss recovery, and automatic fallback to 2D canvas/shaders.
- **Progression, Rewards & Audio:** `Rookie → Experienced → Advanced → Mastery` progression with 15 song-agnostic tasks, 1–3 stars, 6 badges, combo milestones (`10–100×`), *Gravity Parade* crossfaded menu soundtrack, 23 synthesized COSMIC GROOVE UI sounds, and 15 rationed voice callouts.

### Online Battle (1v1 Multiplayer)
- Separate Socket.IO server (`:8001`) so REST audio analysis (`:8000`) never blocks match sync.
- **Host Controls:** Host selects any analysed track in the shared library, sets difficulty/tempo mode, or picks a **custom 90-second battle clip** with an interactive energy map and 10-second audio preview.
- **Sync & Resilience:** 5-character room codes, offline LAN QR quick-join (`?battleRoom=CODE`), ping-based clock offset estimation, chart checksum verification, throttled live opponent HUD, room vibe reactions, 15-second disconnect/reload recovery, server-authoritative score breakdown, and rematch voting.

### Global / Local Leaderboard
- Persistent SQLite database (`backend/data/leaderboard.sqlite3`) or optional PostgreSQL via `SAMBA_DATABASE_URL`.
- **Global**, **Difficulty**, **Per Song**, and **Personal Best** tabs, strictly scoped by `song_id + difficulty + chart_version + mode + section + pattern`.

---

## Architecture

```mermaid
flowchart TB
    User["Browser Client (React 18, TypeScript, Three.js, Web Audio)"]
    User -->|"REST & Static Media (:8000)"| API["FastAPI REST API (backend/api/app.py)"]
    User -->|"Realtime Room Sync (:8001)"| MP["Socket.IO Battle Server (backend/multiplayer/asgi.py)"]

    API --> DSP["Librosa + scikit-learn + Numba Analysis Pipeline"]
    DSP --> Lib["SHA-256 Local Track Library & Features"]
    API --> LB["Leaderboard Router & Store (SQLite / PostgreSQL)"]

    MP --> Hub["Hub & Room Match State Machine (hub.py, match.py)"]
    MP --> ChartPy["Python planchart-2 Generator (chart.py)"]
```

### Why These Architectural Choices Exist

- **Dedicated Socket.IO Battle port (`:8001`) separate from REST API (`:8000`):** Librosa/Numba audio analysis and waveform/spectrogram extraction are CPU-heavy operations; isolating WebSocket room state and clock pings prevents audio decoding spikes from stalling live 1v1 timing updates.
- **Bit-exact TypeScript/Python `planchart-2` parity:** Single-player charts can be generated client-side or validated against [`chart.py`](backend/multiplayer/chart.py) so host and challenger always receive identical lane assignments and SHA checksums for the same seed and section bounds (`npm run check:chart` enforces parity across regression fixtures).
- **Optional pure-Python Windows SciPy fallback (`scipy_compat.py`):** Allows offline audio analysis to continue even when strict Windows Application Control blocks unsigned native C/Fortran `.pyd` extensions.

---

## Technology Stack

| Layer | Technologies Used | Role |
|---|---|---|
| **Frontend UI & State** | React 18, TypeScript, Vite, CSS themes (`Cosmic Violet` / `Ember Flow`) | Multi-page SPA (`Home`, `Analyse`, `Play`, `Results`, `Library`, `Battle`, `Leaderboard`, `Settings`) |
| **3D Rendering & Audio** | Three.js WebGL worlds (`Cosmos`, `Aurora`, `Ember`), 2D canvas fallback, Web Audio API | Beat-synced 4-lane highway, custom effects, timing calibration & COSMIC GROOVE synth FX |
| **DSP & Clustering** | Python 3.10+, Librosa, NumPy, SciPy, scikit-learn (K-Means `k = 3`), Numba | Beat grid, onset envelope, 4-band energy mix, centroid/flux, highlight selection |
| **Backend & Multiplayer** | FastAPI, Uvicorn, `python-socketio`, SQLite (`sqlite3`) / optional PostgreSQL | Library CRUD, leaderboard queries, 5-char battle rooms, clock ping offset, reconnect grace |
| **Packaging & QA** | `pytest`, Node/esbuild deterministic checks, GitHub Actions CI, Electron (`desktop/`) | 333 backend tests, 19 frontend checks (`check:*`), portable Windows desktop wrapper |

---

## Requirements

- **OS:** Windows 10/11, macOS, or Linux
- **Python:** 3.10+ (tested on Python 3.13)
- **Node.js:** 20+ and npm (tested on Node 26 / npm 11)
- Internet access for initial dependency installation

---

## Quick Start

### Option A — One-Step Launchers (Recommended)

- **Windows:** Double-click `run_web.bat` (or run `.\run_web.bat` in terminal).
- **macOS / Linux:**
  ```bash
  chmod +x run_web.sh
  ./run_web.sh
  ```

Both scripts set up `.venv`, install `backend/requirements-web.txt`, warm up the Numba/librosa cache (`backend/scripts/warm_cache.py`), start the REST API (`:8000`), Battle server (`:8001`), and Vite dev server (`:5173`), and print the exact address to open.

> **LAN / Two-Device Mode:** Enabled by default (`LAN=1` on Windows / `LAN=1` on Unix) so a phone or second laptop on the same Wi-Fi can join Online Battles at `http://<host-ip>:5173`. Use `set LAN=0` (Windows) or `LAN=0 ./run_web.sh` (macOS/Linux) for localhost-only mode.

### Option B — Manual Start (3 Terminals)

1. **Backend REST API (`:8000`):**
   ```bash
   cd backend
   python -m venv ../.venv
   # Windows: ..\.venv\Scripts\activate
   # macOS/Linux: source ../.venv/bin/activate
   python -m pip install -r requirements-web.txt
   python -m uvicorn api.app:app --host 127.0.0.1 --port 8000
   ```
2. **Online Battle Server (`:8001`, optional for single-player):**
   ```bash
   cd backend
   python -m uvicorn multiplayer.asgi:app --host 127.0.0.1 --port 8001
   ```
3. **Frontend (`:5173`):**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Open **http://127.0.0.1:5173**. Health checks: `http://127.0.0.1:8000/health` and `http://127.0.0.1:8001/health`.

### Option C — Portable Windows Desktop App (Electron Wrapper)

To package a self-contained offline Windows folder (`desktop/out/SambaBeatmaster-win32-x64/SambaBeatmaster.exe`) bundling Python, the single-port ASGI server, and the built web app, run `build_desktop.bat` on Windows. See [`docs/DESKTOP.md`](docs/DESKTOP.md) for details and caveats.

### Option D — Legacy Path A (Python-Only Pygame / Streamlit)

The original Python-only Pygame desktop player (`run_desktop.bat` / `run_desktop.sh`) and Streamlit EDA dashboard (`backend/dashboard/app.py`) remain available via `backend/requirements.txt`. See [`docs/LEGACY_PATH_A.md`](docs/LEGACY_PATH_A.md).

---

## Configuration (Environment Variables)

| Variable | Side | Purpose |
|---|---|---|
| `SAMBA_MP_LAN` | Backend & Vite | Set to `1` to bind LAN interfaces and accept private-IP origins (`10/8`, `172.16/12`, `192.168/16`, `*.local`) |
| `SAMBA_CORS_ORIGINS` | REST API | Comma-separated extra allowed origins for `:8000` |
| `SAMBA_MP_ORIGINS` | Battle Server | Comma-separated extra allowed origins for `:8001` |
| `SAMBA_LIBRARY_DIR` | Backend | Override path to saved library tracks (default: `backend/data/library`) |
| `SAMBA_DATABASE_URL` | Leaderboard | SQLite (`sqlite:///...`) or PostgreSQL (`postgresql://...`) connection URL |
| `SAMBA_STATIC_DIR` | REST API | Serve built `frontend/dist` directly from FastAPI (used by `desktop_server.py`) |
| `SAMBA_NO_WARMUP` | REST API | Set to `1` to skip background librosa/Numba startup warm-up |
| `VITE_API` / `VITE_MP_URL` | Frontend | Build-time overrides for REST API and Battle server URLs (e.g., for shared deployment) |

---

## Verification & Tests

Verified directly on the final cleaned tree:

- **Backend suite (`cd backend && python -m pytest -v`):** **333 passed, 2 skipped** (`test_dashboard.py` and `test_game_headless.py` skip when optional `streamlit` / `pygame` are absent).
- **Frontend production build (`cd frontend && npm run build`):** `tsc -b && vite build` exited `0` (`1712` modules).
- **Frontend deterministic check suites (`cd frontend`):** All 18 `check:*` scripts (`check:voice`, `check:bot`, `check:scene`, `check:battle`, `check:leaderboard`, `check:results`, `check:lobby`, `check:notices`, `check:qr`, `check:menu`, `check:audio`, `check:session`, `check:formats`, `check:gfx`, `check:regression`, `check:gl`, `check:highlight`, `check:upgrade`) plus `npm run check:chart` against `../backend/data/analysis` and `../backend/tests/fixtures/regression` passed with `0` failures.
- **Not run in this cleanup pass:** Playwright two-browser E2E (`e2e:all`, `e2e:audio`, `e2e:menu`, `e2e:session`, `gfx_e2e`), Windows Electron desktop packaging (`build_desktop.bat`), live Wi-Fi two-device tests, and PostgreSQL integration.

See [`docs/TEST_RESULTS.md`](docs/TEST_RESULTS.md) for the exact per-suite breakdown.

---

## Repository Structure

```text
.
├── backend/
│   ├── analysis/           # librosa/scipy pipeline, onset/beat tracking, KMeans intensity, Windows shims
│   ├── analytics/          # Session & EDA analytics
│   ├── api/                # FastAPI upload/library/visuals endpoints
│   ├── dashboard/          # Optional Streamlit dashboard (Path A)
│   ├── data/               # Bundled synthetic demo track, reference CSVs, demo sessions
│   ├── desktop/            # Optional Pygame app (Path A)
│   ├── evaluation/         # BPM & beat F-measure evaluation helpers
│   ├── leaderboard/        # SQLite/PostgreSQL leaderboard router & store
│   ├── multiplayer/        # Socket.IO hub, match scorer, chart parity port, rate limiter
│   ├── scripts/            # warm_cache, prepare_library, bench_analysis, diagnose_analysis, evaluate_bpm
│   ├── synth/              # Synthetic audio generators for regression testing
│   ├── tests/              # pytest suite & chart regression fixtures
│   └── desktop_server.py   # Single-port ASGI server for Electron desktop packaging
├── desktop/                # Electron desktop wrapper & Windows portable build scripts
├── docs/                   # Technical documentation & screenshots
├── frontend/
│   ├── e2e/                # Playwright end-to-end test scripts
│   ├── public/             # Menu track (gravity_parade.mp3) & 15 voice callout clips
│   ├── scripts/            # 19 Node/esbuild/Python verification scripts
│   └── src/                # React + TypeScript app, Three.js worlds/tracks, audio & chart engines
├── notebooks/              # Colab audio analysis notebook
├── CHANGELOG.md
├── run_web.bat / run_web.sh
├── run_desktop.bat / run_desktop.sh
├── build_desktop.bat
└── diagnose_analysis.bat
```

## Documentation Index

- [`docs/MUSIC_INTELLIGENCE.md`](docs/MUSIC_INTELLIGENCE.md) — Analysis pipeline, `planchart-2` intensity curve, Highlight Mode, and regression benchmarks
- [`docs/GRAPHICS_AND_WORLDS.md`](docs/GRAPHICS_AND_WORLDS.md) — Cosmos, Aurora, and Ember 3D worlds, graphics quality presets, and 2D fallback
- [`docs/ONLINE_BATTLE.md`](docs/ONLINE_BATTLE.md) — Socket.IO architecture, clock sync, custom 90 s clips, QR quick-join, audio & security limits
- [`docs/LEADERBOARD.md`](docs/LEADERBOARD.md) — Shared leaderboard deployment, SQLite/PostgreSQL config, and fairness rules
- [`docs/DESKTOP.md`](docs/DESKTOP.md) — Building and running the portable offline Windows Electron app
- [`docs/LEGACY_PATH_A.md`](docs/LEGACY_PATH_A.md) — Python-only Pygame desktop app & Streamlit dashboard guide
- [`docs/TEST_RESULTS.md`](docs/TEST_RESULTS.md) — Detailed test results and unverified test targets
- [`CHANGELOG.md`](CHANGELOG.md) — Version history

## Roadmap

- Exercise the `SAMBA_DATABASE_URL` PostgreSQL leaderboard configuration against an integration PostgreSQL instance in CI.
- Add headless browser Playwright E2E coverage into GitHub Actions alongside existing unit and `check:chart` parity verification.
- Evaluate optional TURN/relay or authenticated token modes before deploying Online Battle beyond trusted local Wi-Fi / LAN sessions.

---

## License

Released under the [MIT License](LICENSE).
