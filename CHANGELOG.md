# Changelog

Summary of major milestones reflected in this repository (ordered newest to oldest).

## v7.5.x — Battle Song Picker, Custom 90s Clip, Progression & Vibes
- **Host song selection & custom 90 s part in Online Battle:** Hosts can select any analysed library track in Online Battle (`SongCatalog` backed by `SAMBA_LIBRARY_DIR`), pick a custom 90-second section via an interactive energy map / slider with a 10-second preview (`ClipPicker`), and play only that slice synchronously (`clip_start` / `clip_full` / `clip_chart`).
- **Player Progression & Tasks:** Added `Rookie → Experienced → Advanced → Mastery` levels, 15 song-agnostic tasks (`TasksModal`), Beat Memories timeline, and personal song dedications (`progression.ts`, `progressionStore.ts`).
- **Musical Vibes & Room Reactions:** Added human-readable song vibe descriptions (`describeSongVibe`), post-run encouragement (`describeRunMoment`), and 6 positive Online Battle room reactions (`send_reaction`).
- **Combo Milestones & Theme Overdrive:** Added `10 / 20 / 30 / 40 / 50 / 75 / 100×` milestone bursts, audio cues, and combo-reactive 3D scene overdrive (`comboEffects.ts`).
- **Repository cleanup & build fix (GitHub prep):** Fixed TypeScript `HighlightRange` type narrowing in `frontend/src/pages/Play.tsx` so `npm run build` (`tsc -b`) passes cleanly; removed build caches, raw test dumps, old dev screenshot tools, and redundant root READMEs; consolidated documentation under `README.md` and `docs/`.

## v7.4.1 — Leaderboard & Custom Section Fixes
- Added missing `leaderboard` page camera pose in `menuEnv.ts` (fixing crash when navigating to Ranks) and expanded `menu_check.ts` to verify every `Page` union member.
- Upgraded single-player custom section selection to separate start/end bounds (`15 s–300 s`, snapped to whole seconds) with waveform preview.

## v7.3 / v7.2 — Rewards, Game Feel & Global Leaderboard
- **Global Leaderboard:** Added FastAPI router & SQLite/PostgreSQL store (`backend/leaderboard/`) and Ranks page (`Leaderboard.tsx`) with challenge-scoped fairness, Global/Difficulty/Per-Song/Personal tabs, and Highlight vs Full-song separation.
- **Rewards & Game Feel:** Added 1–3 star ratings, 6 badges, `NEW BEST` indicators, best-pattern replay, score count-up, grade stamp, confetti (`>= 85%`), and optional pentatonic key tones.

## v7.1 — World & Music Intelligence Overhaul
- **Continuous chart intensity (`planchart-2`, contract `0.5.0-ds`):** Replaced segment-label-only density with continuous sustained-loudness + transient curves across browser and multiplayer server; fixed `librosa.beat.beat_track(trim=False)` dropping trailing sustained beats and `_merge_short` absorbing short loud sections.
- **Sunset retired:** Removed Sunset Synthwave; Cosmos (Cosmic Violet) became the default alongside Aurora and Ember, with new world scenery (`snowExtras`, `cosmicExtras`, `emberExtras`) and feature-scaling graphics presets (`Ultra / High / Balanced / Performance`).
- **Analysis speed, MPEG/container support & Windows desktop:** Background engine warm-up (`warm_cache.py`), single-decode pipeline, `imageio-ffmpeg` fallback + strict MP3 frame validation, Windows Application Control `scipy_compat` pure-Python fallbacks (`_pava_pybind`, `_sosfilt`, `_linear_filter`), browser Web Audio decode fallback (`browserDecode.ts`), and Electron portable Windows packager (`desktop/`).

## v7.0 (Stable) — 3D Lifecycle & Session State Machine
- Per-theme `Gl3dHost` state machine, context-loss recovery, frame-rate governor with visible `"2D mode"` fallback chip, unified `resolveMenuLook()`, and strict `session.ts` state machine preventing abandoned runs from recording scores or speaking completion lines.

## v6.0 — Immersive 3D Menus
- Added shared Three.js `MenuBackdrop`, floating rail navigation, `Cosmic Violet` & `Ember Flow` appearances, and layered glass UI.

## v5.2–v5.9 — Three.js Worlds & Custom Tracks
- Replaced 2D-only highway backdrops with lazy-loaded Three.js worlds (`EmberWorld`, `SnowWorld`, `CosmosWorld`) paired with bespoke 3D tracks (`EmberTrack`, `IceTrack`, `CrystalTrack`), height-field terrain, and native-resolution rendering.

## v5.0–v5.1 — Online Battle, Polish Pack & Audio
- Added 1v1 Socket.IO Online Battle (`:8001`), server-authoritative scoring & chart checksum verification, clock-offset sync, `15 s` reconnect window, device profile identity, QR quick-join, smart lobby guide, match takeaway explanations, *Gravity Parade* crossfaded menu loop, and synthesized COSMIC GROOVE UI audio.

## v3.0–v4.1 — Path B Web App & Layered Environments
- Introduced React + TypeScript + FastAPI web app with Highlight Mode, pattern variety seeds, 5-tier judgement windows + rationed voice callouts, and 2D/WebGL Aurora & Cosmic environments.

## v1.0–v2.x — Path A (Data Science Lab)
- Python/librosa audio pipeline, beat trim-offset sync fix, K-Means intensity clustering, Pygame single-window desktop app (`backend/desktop/`), Streamlit analytics dashboard (`backend/dashboard/`), and Colab notebook.
