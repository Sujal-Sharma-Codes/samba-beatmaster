"""
leaderboard/store.py: persistent score storage and ranking. Standard library only (sqlite3); PostgreSQL is used when
SAMBA_DATABASE_URL=postgresql://... and psycopg (v3) or psycopg2 is installed. The SQL below is portable on purpose
(plain tables, ON CONFLICT upserts, '?' placeholders that are rewritten to '%s' for PostgreSQL).

FAIRNESS. A performance is only ever compared with performances of the SAME challenge:
    song id + difficulty + chart version + chart mode + section (full song, or the exact Highlight window) + pattern
Full-song and Highlight records are never mixed. The pattern is 'fixed' (the same chart for everyone) or 'seed-N' (a seeded
variation changes which notes exist, so it is its own board).
Boards that span songs (Global, Difficulty) rank by a rating: for every challenge the player has played, 100 * score / the best
score of that challenge, added up. Raw scores of different songs are never compared directly.

TRUST. There are no accounts: the player id is the random device-profile id of the web app (see engine/profile.ts). Anyone who
edits their own browser storage or calls the API directly can submit any values; the server only checks that the numbers are
possible. Do not treat this as tamper-proof competition.
"""
from __future__ import annotations

import os
import re
import sqlite3
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

CHART_VERSION = "planchart-2"          # keep equal to CHART_VERSION in frontend/src/engine/leaderboard.ts
POINTS_MAX_PER_NOTE = 210              # 180 (best grade) + 30 (combo bonus cap); frontend/src/engine/game.ts
MAX_NOTES = 20000
MAX_SCORE = 5_000_000
MIN_NOTES = 10
TOP_LIMIT = 100
DIFFICULTIES = ("easy", "normal", "hard")
MODES = ("half", "normal", "double")
SECTION_TYPES = ("full", "highlight")

_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
_SONG_RE = re.compile(r"^[A-Za-z0-9_.-]{1,128}$")
_VER_RE = re.compile(r"^[A-Za-z0-9_.-]{1,32}$")
_GRADE_RE = re.compile(r"^[A-Za-z0-9+]{1,8}$")
_BAD_CHARS = re.compile(r"[\u0000-\u001f\u007f<>&\"'`]")


class ValidationError(ValueError):
    pass


def clean_text(raw: Any, limit: int) -> str:
    """Same rule as the web app's cleanName: printable characters only, no markup characters, collapsed spaces."""
    if not isinstance(raw, str):
        return ""
    return re.sub(r"\s+", " ", _BAD_CHARS.sub("", raw)).strip()[:limit]


def pattern_key(seed: Optional[int]) -> str:
    return "fixed" if seed is None else f"seed-{int(seed)}"


def section_key(section_type: str, start: Optional[float], end: Optional[float]) -> str:
    return "full" if section_type == "full" else f"hl-{start:.1f}-{end:.1f}"


def validate_submission(d: Dict[str, Any]) -> Dict[str, Any]:
    """Return a clean, complete record or raise ValidationError. Never trusts the types of the input."""
    def need(cond: bool, msg: str) -> None:
        if not cond:
            raise ValidationError(msg)

    def num(k: str, lo: float, hi: float, integer: bool = False) -> Any:
        v = d.get(k)
        need(isinstance(v, (int, float)) and not isinstance(v, bool) and v == v, f"{k} must be a number")
        need(lo <= v <= hi, f"{k} must be between {lo} and {hi}")
        if integer:
            need(float(v).is_integer(), f"{k} must be a whole number")
            return int(v)
        return float(v)

    need(d.get("completed") is True, "Only completed runs are ranked")
    need(d.get("auto") is not True, "Auto-play demo runs are not ranked")
    pid, rid, sid = d.get("player_id"), d.get("run_id"), d.get("song_id")
    need(isinstance(pid, str) and _ID_RE.match(pid) is not None, "invalid player_id")
    need(isinstance(rid, str) and _ID_RE.match(rid) is not None, "invalid run_id")
    need(isinstance(sid, str) and _SONG_RE.match(sid) is not None, "invalid song_id")
    name = clean_text(d.get("display_name"), 16)
    need(len(name) >= 1, "display_name is required")
    song_name = clean_text(d.get("song_name"), 120)
    need(len(song_name) >= 1, "song_name is required")
    diff, mode = d.get("difficulty"), d.get("mode")
    need(diff in DIFFICULTIES, "difficulty must be easy, normal or hard")
    need(mode in MODES, "mode must be half, normal or double")
    ver = d.get("chart_version")
    need(isinstance(ver, str) and _VER_RE.match(ver) is not None, "invalid chart_version")
    stype = d.get("section_type")
    need(stype in SECTION_TYPES, "section_type must be full or highlight")
    hs = he = None
    if stype == "highlight":
        hs = num("highlight_start", 0, 36000)
        he = num("highlight_end", 0, 36000)
        need(5 <= he - hs <= 300, "highlight section must be 5 to 300 seconds long")
    seed = d.get("seed")
    if seed is not None:
        need(isinstance(seed, int) and not isinstance(seed, bool) and 0 <= seed <= 999999, "seed must be 0..999999 or null")
    notes = num("notes", MIN_NOTES, MAX_NOTES, True)
    score = num("score", 0, MAX_SCORE, True)
    acc = num("accuracy", 0, 100)
    combo = num("max_combo", 0, MAX_NOTES, True)
    need(combo <= notes, "max_combo cannot exceed the number of notes")
    need(score <= notes * POINTS_MAX_PER_NOTE, "score is not possible for this number of notes")
    grade = d.get("grade", "")
    need(isinstance(grade, str) and _GRADE_RE.match(grade) is not None, "invalid grade")
    return {
        "player_id": pid, "run_id": rid, "display_name": name, "song_id": sid, "song_name": song_name,
        "difficulty": diff, "mode": mode, "chart_version": ver, "section_type": stype,
        "section_key": section_key(stype, hs, he), "pattern": pattern_key(seed),
        "score": score, "accuracy": round(acc, 2), "max_combo": combo, "notes": notes, "grade": grade,
        "challenge_key": "|".join([sid, diff, ver, mode, section_key(stype, hs, he), pattern_key(seed)]),
    }


_SCHEMA = [
    """CREATE TABLE IF NOT EXISTS players (
        player_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS records (
        player_id TEXT NOT NULL, challenge_key TEXT NOT NULL, song_id TEXT NOT NULL, song_name TEXT NOT NULL,
        difficulty TEXT NOT NULL, chart_version TEXT NOT NULL, mode TEXT NOT NULL, section_type TEXT NOT NULL,
        section_key TEXT NOT NULL, pattern TEXT NOT NULL, score INTEGER NOT NULL, accuracy DOUBLE PRECISION NOT NULL,
        max_combo INTEGER NOT NULL, notes INTEGER NOT NULL, grade TEXT NOT NULL, achieved_at BIGINT NOT NULL,
        PRIMARY KEY (player_id, challenge_key))""",
    "CREATE INDEX IF NOT EXISTS idx_records_challenge ON records (challenge_key, score)",
    "CREATE INDEX IF NOT EXISTS idx_records_scope ON records (section_type, mode, pattern, chart_version, difficulty)",
    """CREATE TABLE IF NOT EXISTS submissions (
        run_id TEXT PRIMARY KEY, player_id TEXT NOT NULL, created_at BIGINT NOT NULL)""",
]


class _Db:
    """One short-lived connection per operation (thread-safe for the API server). For heavy PostgreSQL traffic put a pool here."""

    def __init__(self, url: str) -> None:
        self.url = url
        self.pg = url.startswith(("postgres://", "postgresql://"))
        if self.pg:
            self.kind = "postgresql"
            self.path = ""
        else:
            self.kind = "sqlite"
            p = url[len("sqlite:///"):] if url.startswith("sqlite:///") else url
            self.path = os.path.abspath(p)
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
        self._lock = threading.Lock()                    # SQLite allows one writer at a time; serialise writes cleanly

    def connect(self):
        if self.pg:
            try:
                import psycopg                              # type: ignore
                return psycopg.connect(self.url)
            except ImportError:
                import psycopg2                             # type: ignore
                return psycopg2.connect(self.url)
        con = sqlite3.connect(self.path, timeout=15)
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("PRAGMA synchronous=NORMAL")
        return con

    def sql(self, q: str) -> str:
        return q.replace("?", "%s") if self.pg else q


class LeaderboardStore:
    def __init__(self, url: str) -> None:
        self.db = _Db(url)
        with self.db._lock:
            con = self.db.connect()
            try:
                cur = con.cursor()
                for stmt in _SCHEMA:
                    cur.execute(stmt)
                cur.execute(self.db.sql("DELETE FROM submissions WHERE created_at < ?"), (int(time.time() * 1000) - 90 * 86400 * 1000,))
                con.commit()
            finally:
                con.close()

    # ---- helpers ----
    def _all(self, q: str, args: Tuple = ()) -> List[Tuple]:
        con = self.db.connect()
        try:
            cur = con.cursor()
            cur.execute(self.db.sql(q), args)
            return list(cur.fetchall())
        finally:
            con.close()

    @staticmethod
    def _better(s1: int, a1: float, c1: int, s0: int, a0: float, c0: int) -> bool:
        return (s1, a1, c1) > (s0, a0, c0)

    # ---- submit ----
    def submit(self, rec: Dict[str, Any], now_ms: Optional[int] = None) -> Dict[str, Any]:
        now = now_ms if now_ms is not None else int(time.time() * 1000)
        with self.db._lock:
            con = self.db.connect()
            try:
                cur = con.cursor()
                q = self.db.sql
                cur.execute(q("INSERT INTO submissions (run_id, player_id, created_at) VALUES (?, ?, ?) ON CONFLICT (run_id) DO NOTHING"),
                            (rec["run_id"], rec["player_id"], now))
                duplicate = cur.rowcount == 0
                cur.execute(q("""INSERT INTO players (player_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)
                                 ON CONFLICT (player_id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at"""),
                            (rec["player_id"], rec["display_name"], now, now))
                cur.execute(q("SELECT score, accuracy, max_combo FROM records WHERE player_id = ? AND challenge_key = ?"),
                            (rec["player_id"], rec["challenge_key"]))
                old = cur.fetchone()
                improved = False
                if not duplicate and (old is None or self._better(rec["score"], rec["accuracy"], rec["max_combo"], old[0], old[1], old[2])):
                    improved = True
                    cur.execute(q("""INSERT INTO records (player_id, challenge_key, song_id, song_name, difficulty, chart_version, mode,
                                       section_type, section_key, pattern, score, accuracy, max_combo, notes, grade, achieved_at)
                                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                                     ON CONFLICT (player_id, challenge_key) DO UPDATE SET song_name = excluded.song_name, score = excluded.score,
                                       accuracy = excluded.accuracy, max_combo = excluded.max_combo, notes = excluded.notes,
                                       grade = excluded.grade, achieved_at = excluded.achieved_at"""),
                                (rec["player_id"], rec["challenge_key"], rec["song_id"], rec["song_name"], rec["difficulty"], rec["chart_version"],
                                 rec["mode"], rec["section_type"], rec["section_key"], rec["pattern"], rec["score"], rec["accuracy"],
                                 rec["max_combo"], rec["notes"], rec["grade"], now))
                con.commit()
            except Exception:
                con.rollback()
                raise
            finally:
                con.close()
        best = self.personal_record(rec["player_id"], rec["challenge_key"])
        return {"accepted": True, "duplicate": duplicate, "improved": improved, "personal_best": best}

    def personal_record(self, player_id: str, challenge_key: str) -> Optional[Dict[str, Any]]:
        rows = self._all("""SELECT score, accuracy, max_combo, grade, achieved_at, song_name, difficulty, section_type, pattern, mode
                            FROM records WHERE player_id = ? AND challenge_key = ?""", (player_id, challenge_key))
        if not rows:
            return None
        s, a, c, g, t, sn, df, st, pt, md = rows[0]
        rank, total = self.challenge_rank(challenge_key, s, a, c, t)
        return {"score": s, "accuracy": a, "max_combo": c, "grade": g, "song_name": sn, "difficulty": df, "section_type": st,
                "pattern": pt, "mode": md, "rank": rank, "total": total}

    def challenge_rank(self, challenge_key: str, s: int, a: float, c: int, t: int) -> Tuple[int, int]:
        better = self._all("""SELECT COUNT(*) FROM records WHERE challenge_key = ? AND (score > ? OR (score = ? AND accuracy > ?)
                              OR (score = ? AND accuracy = ? AND max_combo > ?) OR (score = ? AND accuracy = ? AND max_combo = ? AND achieved_at < ?))""",
                           (challenge_key, s, s, a, s, a, c, s, a, c, t))[0][0]
        total = self._all("SELECT COUNT(*) FROM records WHERE challenge_key = ?", (challenge_key,))[0][0]
        return int(better) + 1, int(total)

    # ---- boards ----
    def board(self, kind: str, *, section_type: str = "full", mode: str = "normal", pattern: str = "fixed",
              chart_version: str = CHART_VERSION, difficulty: Optional[str] = None, song_id: Optional[str] = None,
              section: Optional[str] = None, player_id: Optional[str] = None, limit: int = TOP_LIMIT) -> Dict[str, Any]:
        limit = max(1, min(TOP_LIMIT, int(limit)))
        if kind not in ("global", "difficulty", "song"):
            raise ValidationError("kind must be global, difficulty or song")
        if section_type not in SECTION_TYPES:
            raise ValidationError("section_type must be full or highlight")
        if mode not in MODES:
            raise ValidationError("mode must be half, normal or double")
        if difficulty is not None and difficulty not in DIFFICULTIES:
            raise ValidationError("difficulty must be easy, normal or hard")
        if kind == "difficulty" and difficulty is None:
            raise ValidationError("difficulty is required for the difficulty board")
        if kind == "song":
            if not song_id or difficulty is None:
                raise ValidationError("song_id and difficulty are required for the song board")
            if section_type == "highlight" and not section:
                raise ValidationError("section is required for a Highlight song board")
        scope = {"kind": kind, "section_type": section_type, "mode": mode, "pattern": pattern, "chart_version": chart_version,
                 "difficulty": difficulty, "song_id": song_id, "section": ("full" if section_type == "full" else section) if kind == "song" else None}
        where = "section_type = ? AND mode = ? AND pattern = ? AND chart_version = ?"
        args: List[Any] = [section_type, mode, pattern, chart_version]
        if difficulty is not None:
            where += " AND difficulty = ?"; args.append(difficulty)
        if kind == "song":
            where += " AND song_id = ? AND section_key = ?"; args += [song_id, scope["section"]]
        names = dict(self._all("SELECT player_id, display_name FROM players"))
        if kind == "song":
            rows = self._all(f"""SELECT player_id, score, accuracy, max_combo, song_name, difficulty, grade, achieved_at FROM records WHERE {where}
                                 ORDER BY score DESC, accuracy DESC, max_combo DESC, achieved_at ASC""", tuple(args))
            ranked = [{"player_id": r[0], "score": r[1], "accuracy": r[2], "max_combo": r[3], "song_name": r[4], "difficulty": r[5],
                       "grade": r[6], "rating": None, "boards": 1} for r in rows]
        else:
            rows = self._all(f"""SELECT r.player_id, r.score, r.accuracy, r.max_combo, r.song_name, r.difficulty, r.grade, r.achieved_at, t.top
                                 FROM records r JOIN (SELECT challenge_key, MAX(score) AS top FROM records WHERE {where} GROUP BY challenge_key) t
                                 ON t.challenge_key = r.challenge_key WHERE {where.replace('section_type', 'r.section_type').replace('mode =', 'r.mode =').replace('pattern', 'r.pattern').replace('chart_version', 'r.chart_version').replace('difficulty', 'r.difficulty')}""",
                             tuple(args) + tuple(args))
            agg: Dict[str, Dict[str, Any]] = {}
            for pid, s, a, c, sn, df, g, t, top in rows:
                p = agg.setdefault(pid, {"player_id": pid, "rating": 0.0, "boards": 0, "best": None})
                p["rating"] += (100.0 * s / top) if top else 0.0
                p["boards"] += 1
                key = (s, a, c, -t)
                if p["best"] is None or key > p["best"][0]:
                    p["best"] = (key, {"score": s, "accuracy": a, "max_combo": c, "song_name": sn, "difficulty": df, "grade": g})
            ranked = []
            for p in agg.values():
                b = p["best"][1]
                ranked.append({"player_id": p["player_id"], "rating": round(p["rating"], 1), "boards": p["boards"], **b, "_t": -p["best"][0][3]})
            ranked.sort(key=lambda e: (-e["rating"], -e["score"], -e["accuracy"], e["_t"]))
        out, me = [], None
        for i, e in enumerate(ranked, 1):
            entry = {"rank": i, "name": names.get(e["player_id"], "Player"), "score": e["score"], "accuracy": e["accuracy"],
                     "max_combo": e["max_combo"], "song_name": e["song_name"], "difficulty": e["difficulty"], "grade": e["grade"],
                     "rating": e["rating"], "boards": e["boards"], "is_me": bool(player_id) and e["player_id"] == player_id}
            if i <= limit:
                out.append(entry)
            if entry["is_me"]:
                me = entry
        return {"scope": scope, "total_players": len(ranked), "entries": out, "me": me}

    # ---- personal ----
    def personal(self, player_id: str, limit: int = 100) -> Dict[str, Any]:
        rows = self._all("""SELECT challenge_key, song_id, song_name, difficulty, mode, section_type, section_key, pattern, chart_version,
                                   score, accuracy, max_combo, grade, achieved_at FROM records WHERE player_id = ?
                            ORDER BY score DESC, achieved_at DESC LIMIT ?""", (player_id, max(1, min(200, int(limit)))))
        recs = []
        for ck, sid, sn, df, md, st, sk, pt, cv, s, a, c, g, t in rows:
            rank, total = self.challenge_rank(ck, s, a, c, t)
            recs.append({"song_id": sid, "song_name": sn, "difficulty": df, "mode": md, "section_type": st, "section": sk, "pattern": pt,
                         "chart_version": cv, "score": s, "accuracy": a, "max_combo": c, "grade": g, "rank": rank, "total": total, "achieved_at": t})
        return {"records": recs, "best": max(recs, key=lambda r: r["score"]) if recs else None}

    # ---- options (what boards exist) ----
    def options(self, limit: int = 500) -> Dict[str, Any]:
        rows = self._all("""SELECT song_id, MAX(song_name), difficulty, mode, section_type, section_key, pattern, chart_version, COUNT(*)
                            FROM records GROUP BY song_id, difficulty, mode, section_type, section_key, pattern, chart_version
                            ORDER BY COUNT(*) DESC, song_id LIMIT ?""", (max(1, min(1000, int(limit))),))
        return {"boards": [{"song_id": r[0], "song_name": r[1], "difficulty": r[2], "mode": r[3], "section_type": r[4], "section": r[5],
                            "pattern": r[6], "chart_version": r[7], "players": r[8]} for r in rows]}

    def status(self) -> Dict[str, Any]:
        n = self._all("SELECT COUNT(*) FROM records")[0][0]
        p = self._all("SELECT COUNT(*) FROM players")[0][0]
        return {"database": self.db.kind, "records": int(n), "players": int(p), "chart_version": CHART_VERSION}


_STORE: Optional[LeaderboardStore] = None
_STORE_LOCK = threading.Lock()


def default_url() -> str:
    env = os.environ.get("SAMBA_DATABASE_URL") or os.environ.get("SAMBA_LEADERBOARD_DB")
    if env:
        return env
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    lib = os.environ.get("SAMBA_LIBRARY_DIR", os.path.join(here, "data", "library"))     # the desktop app puts this under its data folder
    return os.path.join(os.path.dirname(os.path.abspath(lib)), "leaderboard.sqlite3")


def get_store() -> LeaderboardStore:
    global _STORE
    with _STORE_LOCK:
        if _STORE is None:
            _STORE = LeaderboardStore(default_url())
        return _STORE


def configure(url: Optional[str]) -> Optional[LeaderboardStore]:
    """Tests: point the module at another database (or None to forget the current one)."""
    global _STORE
    with _STORE_LOCK:
        _STORE = LeaderboardStore(url) if url else None
        return _STORE
