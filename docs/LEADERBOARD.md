# Global Leaderboard

Scores are stored by the FastAPI backend (`backend/leaderboard/`), never in the browser.

## Shared server requirement (read this)
A leaderboard is only *global* when **every player's game talks to the same deployed backend and the same database**.
Separate local installs each have their own database, so their scores are never shared. The Leaderboard screen says so
when it is connected to a local (127.0.0.1 / localhost) server.

To go global: deploy the backend once on a reachable host, point every client at it (build the frontend with
`VITE_API=https://your-server`), and allow the frontend's origin with `SAMBA_CORS_ORIGINS=https://your-frontend`.

## Database
* Pattern default: new installs play the Fixed pattern (same chart for everyone) so the shared board is fair; players who saved another setting keep it.
* Default: SQLite file `backend/data/leaderboard.sqlite3` (desktop app: next to its library data). Survives restarts.
* Override: `SAMBA_DATABASE_URL=sqlite:///path/file.db` or `SAMBA_DATABASE_URL=postgresql://user:pass@host/db`.
  PostgreSQL needs `pip install "psycopg[binary]"` (or psycopg2). Tables are created on first use. The SQL is portable
  (ON CONFLICT upserts); the PostgreSQL path has not been exercised in this repository's test run.
* SQLite is for one server process on one disk. Use PostgreSQL for several server processes/hosts.

## API (`/api/leaderboard`)
`POST /submit` · `GET /?kind=global|difficulty|song&section_type=full|highlight&difficulty=&song_id=&section=&mode=&pattern=&player_id=`
· `GET /personal?player_id=` · `GET /options` · `GET /status`

## Fairness rules
Records are compared only with the same **song id + difficulty + chart version + chart mode + section + pattern**.
Full-song and Highlight (exact window) are separate. `pattern` is `fixed` or `seed-N` because a seeded pattern changes which
notes exist. Global/Difficulty boards rank by a rating (sum over played challenges of 100 × score ÷ best score of that challenge),
so raw scores of different songs are never compared. Bump `CHART_VERSION` (backend `leaderboard/store.py` and frontend
`engine/leaderboard.ts`) when the chart generator changes; old records then stay on their own boards.

## Highlight sections
Besides the automatic Highlight, players can pick their own 60-second section (Play page → Custom 1:00, start snaps to whole seconds). Each exact section is its own board, so players who choose the same start compete together.

## Submission rules
Only completed, real runs (not abandoned, not Auto-play, not Online Battle) are sent, once per run id. The server keeps each
player's best result per challenge, ignores repeated run ids, validates ranges and plausibility, and rate-limits (20/min per
player id and per address).

## Limits
No accounts: the player id is the device-profile id. Anyone can call the API with made-up numbers; the server only rejects
impossible ones. Not suitable for prize competitions without real authentication and server-side run verification.
Global boards are computed on request from all records in scope (fine for thousands of players; cache/materialise beyond that).

## Tests
`backend`: `pytest tests/test_leaderboard_store.py tests/test_leaderboard_api.py` · `frontend`: `npm run check:leaderboard`
