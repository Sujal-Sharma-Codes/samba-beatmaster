# Online Battle (1v1 LAN / Socket.IO Multiplayer) & Audio Architecture

Online Battle is a 1v1 real-time head-to-head mode served by a dedicated Socket.IO process (`backend/multiplayer/asgi.py` on port `8001` by default) separate from the REST analysis service (`:8000`) so heavy audio decoding/analysis never stalls live match traffic.

## 1. Architecture & Components

```text
Browser A ─┐                                      ┌─ REST API   :8000  (analysis, library, leaderboard)
           ├─ Socket.IO (WebSocket) ── :8001 ─────┤
Browser B ─┘   battle server (python-socketio)    └─ (separate process prevents event-loop blocking)
```

- **`backend/multiplayer/`:**
  - `hub.py` — Pure room & match state machine (`lobby → preparing → countdown → playing → finished → rematch`), dependency-injected clock for deterministic unit testing.
  - `match.py` — Server-authoritative event validation & scoring (`score = base_points + combo_bonus - stray_penalty`, matching `Play.tsx`).
  - `chart.py` — Bit-exact Python port of TypeScript `planChart()` (`planchart-2`), plus `clip_chart()` for 90 s custom segments.
  - `songs.py` — Reads analysed tracks from `SAMBA_LIBRARY_DIR` (plus bundled `"demo"`) using stdlib only so `:8001` avoids importing `librosa`.
  - `server.py`, `protocol.py`, `rooms.py`, `rate_limit.py`, `asgi.py`.
- **`frontend/src/pages/Battle.tsx` & `engine/battleNet.ts`:** Lazy-loaded chunk (`React.lazy` in `App.tsx`) so single-player never downloads `socket.io-client`.

## 2. Match Flow & Features

1. **Device Identity (`profile.ts`):** First-launch screen asks for a display name (`<= 16` chars) and creates a random `crypto.randomUUID()` profile ID (`sb.profile` in `localStorage`, or `sessionStorage` if *Remember this device* is unchecked). Two tabs in one browser share a profile ID and are prevented from occupying both seats in the same room — use two devices, two browsers, or a private window.
2. **Song Selection:** Host picks any track already analysed in the shared backend library (`SongCatalog`), or the bundled synthetic demo. The guest automatically fetches the selected track's analysis and audio from `:8000`.
3. **Custom 90 s Part (`ClipPicker`):** For songs longer than `90 s`, the host can toggle **Full song** vs **Pick a 90 s part**, drag on the energy overview SVG or use `±5 s` / range controls, run a **10 s audio preview**, and lock the slice (`clip_start` / `clip_end`) for both players. Changing settings un-readies both players.
4. **LAN Invites & QR Quick-Join (`qr.ts`, `invite.ts`):** When opened from a LAN IP (not `localhost` / `127.0.0.1`), the room card generates an offline SVG QR code and `?battleRoom=CODE` join link.
5. **Clock Sync & Preparation (`battle.ts`):** Clients exchange `ping_t` samples (`>= 3` samples, best `RTT <= 800 ms`, offset spread `<= 150 ms`). In `preparing`, both clients generate the chart from the server's seed and report `chartChecksum()`; any mismatch aborts cleanly back to lobby. Countdown runs against an absolute server timestamp (`start_at_ms`).
6. **Live Play, Room Vibes & Reconnect:** Clients batch hit/miss/stray events via an acknowledged outbox; server broadcasts throttled live scoreboards (`0.2 s`). Players can send lobby reactions (`send_reaction` / `BATTLE_REACTIONS`). A dropped player gets a `15 s` reconnect window (page reload resumes via `sessionStorage` token); exceeding `15 s` awards forfeit win.
7. **Results & Rematch:** Displays exact server point attribution (`more notes hit`, `higher-quality hits`, `combo bonus`, `stray presses`), SVG charts, match takeaway, and two-player rematch voting (`rematch_vote`) or immediate `Return to lobby`.

## 3. Audio Architecture (`uiAudio.ts`, `musicLoop.ts`, `sfx.ts`)

- **Menu Soundtrack (`frontend/public/audio/gravity_parade.mp3`):** Bundled `69.38 s` MP3 shipped unmodified (`1,672,866` bytes). Because the file has `37 ms` leading silence and ends at `66.655 s` followed by `~2.7 s` of digital silence, `musicLoop.ts` loops `0.037 s → 66.655 s` with a `0.12 s` equal-power crossfade. Falls back to an **Enable Music** prompt when browser autoplay policy blocks initial playback.
- **COSMIC GROOVE UI SFX (`sfx.ts`):** 23 deterministic Web Audio synthesized UI effects (hover, click, back, transitions, countdown 3-2-1, victory, game over) running on a separate audio context so UI sounds never interfere with gameplay hit timing.
- **Voice Callouts (`public/voice/`):** 15 recorded MP3 clips rationed by `voiceRules.ts` (`Cadence`) so callouts do not overlap or spam.

## 4. Security Notes & Honest Limits

- **Not tamper-proof:** Profile IDs are browser-generated labels, not accounts. The server validates event ordering, lane types, timing windows, minimum lane spacing (`30 ms`), and stray caps (`400`), but cannot observe the player's physical keyboard — a modified client could still send forged timings. Do not use for monetary/prize tournaments.
- **No TLS / auth:** Suitable for LAN, local demos, or behind a reverse proxy you harden yourself.
- **In-memory rooms:** Restarting `:8001` drops active rooms (max `200` rooms, `10` room creations/min/IP, `64 KB` max socket payload, `origin_allowed()` checks).
- **Audio sync limits:** Measured clock alignment only accounts for software audio-context timing and reported browser output latency; unreported Bluetooth speaker/headphone delay must be offset manually via **Settings → Timing calibration**.
- **Two-device testing caveat:** Automated tests verify hub/match logic (`pytest`), Socket.IO integration on localhost, and client clock/lobby logic (`check:battle`, `check:lobby`, `check:notices`). Multi-device Wi-Fi behaviour should always be spot-checked on actual target devices using `run_web.bat` / `run_web.sh` (ports `5173`, `8000`, `8001`).
