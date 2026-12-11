"""
multiplayer/match.py: one battle. The server's authoritative score and the validation of every reported event.

What the client reports is NOT a score. It is a list of events: "I pressed lane L and it was `o` ms off note N",
"note N went by", "I pressed lane L and hit nothing". The server holds the same chart (chart.py), so it can check each
event against it and compute the score itself with the same formula as the single-player game (Play.tsx):

    hit  : combo += 1;  score += POINTS[grade] + min(30, combo // 2)      grade comes from |offset|, not from the client
    miss : combo = 0
    stray: score = max(0, score - 5)

The client's own display stays immediate (it never waits for the server); this is what the opponent sees and what the
results screen shows. In honest play the two agree. They can differ only when an event is rejected or arrives very late.

Checks on every event: the match is playing, events arrive in order (strictly increasing q, resends are ignored), the note
exists, the lane is the note's lane, the offset is inside the judgement window, the moment it describes is not in the future
(beyond a small slack) nor stale, the note is not already judged (idempotent: a duplicate changes nothing), two hits in
one lane are not impossibly close, and stray presses are capped. Notes the client never reports are counted as misses:
implicitly when a later hit shows the song has moved on, by a server timer a grace period after their window, and at the end.

What this cannot stop (documented in the README): a modified client that sends perfect timings for every note. The
server cannot see a keyboard. It can only make sure that the claimed play is physically possible for the chart.
"""
import logging
import math
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

from .chart import GOOD_MS, GRADE_WEIGHT, POINTS, grade_for, letter_grade
from .protocol import MPConfig

GRADES = ("ANOMALY", "EXCEPTIONAL", "PERFECT", "GREAT", "GOOD", "MISS")
log = logging.getLogger("samba.multiplayer")
IMPLICIT_MISS_SLACK = 0.25   # seconds: a later hit proves a note unreported for this long past its window was missed


def _num(x: Any) -> Optional[float]:
    if isinstance(x, bool) or not isinstance(x, (int, float)):
        return None
    return float(x) if math.isfinite(x) else None


def _lane(x: Any) -> Optional[int]:
    """A lane is exactly the integer 0..3: not a bool, not an integral float such as 1.0, not a string or null."""
    if type(x) is int and 0 <= x <= 3:
        return x
    return None


def _downsample(points: List[Tuple[float, int]], limit: int) -> List[List[float]]:
    """The score history for the results chart: every point if there are few, otherwise evenly spread, always keeping the first and last."""
    pts = [[round(t, 2), int(v)] for t, v in points]
    if len(pts) <= limit:
        return pts
    step = (len(pts) - 1) / (limit - 1)
    idx = sorted({round(i * step) for i in range(limit)} | {len(pts) - 1})
    return [pts[i] for i in idx]


@dataclass
class PlayerState:
    n_notes: int
    status: bytearray = field(default_factory=bytearray)     # per note: 0 unjudged, 1 hit, 2 missed
    cursor: int = 0                                          # every note before this index is judged
    score: int = 0
    combo: int = 0
    max_combo: int = 0
    counts: Dict[str, int] = field(default_factory=lambda: {g: 0 for g in GRADES})
    last_q: int = 0
    strays: int = 0
    rejected: int = 0
    reject_reasons: Dict[str, int] = field(default_factory=dict)
    lane_last: List[float] = field(default_factory=lambda: [-1e9] * 4)
    finished: bool = False
    finished_at: Optional[float] = None                      # seconds into the song when the server accepted the finish
    chart_ok: bool = False
    scheduled: bool = False
    resume_at: float = 0.0                                   # wall time from which unreported notes may be auto-missed
    dirty: bool = True
    # The score, taken apart exactly as the formula builds it:  score == base_points + combo_bonus - stray_penalty  (always)
    base_points: int = 0                                     # sum of POINTS[grade] over hits
    combo_bonus: int = 0                                     # sum of min(30, combo // 2) over hits
    stray_penalty: int = 0                                   # points really taken off by stray presses (never below a score of 0)
    history: List[Tuple[float, int]] = field(default_factory=lambda: [(0.0, 0)])   # (song time, score) at every change of the score

    def __post_init__(self):
        if not self.status:
            self.status = bytearray(self.n_notes)

    @property
    def judged(self) -> int:
        return self.counts["MISS"] + sum(self.counts[g] for g in GRADES[:5])

    @property
    def hits(self) -> int:
        return sum(self.counts[g] for g in GRADES[:5])

    @property
    def accuracy_so_far(self) -> float:
        """Weighted accuracy over the notes judged so far (what the live scoreboard shows)."""
        j = self.judged
        return 0.0 if j == 0 else 100.0 * sum(GRADE_WEIGHT[g] * c for g, c in self.counts.items()) / j

    @property
    def accuracy(self) -> float:
        """Weighted accuracy over ALL notes (the result): the same as game.ts weightedAccuracy once everything is judged."""
        n = self.n_notes
        return 0.0 if n == 0 else 100.0 * sum(GRADE_WEIGHT[g] * c for g, c in self.counts.items()) / n


class Match:
    def __init__(self, match_id: str, notes: List[Dict[str, Any]], checksum: str, config: Dict[str, Any],
                 player_ids: List[str], cfg: MPConfig):
        self.id = match_id
        self.notes = notes
        self.checksum = checksum
        self.config = config                      # song_id, analysis_id, difficulty, mode, seed, generator_version, duration
        self.cfg = cfg
        self.difficulty: str = config["difficulty"]
        self.good = GOOD_MS[self.difficulty] / 1000.0
        self.duration: float = float(config["duration"])
        self.index = {n["id"]: i for i, n in enumerate(notes)}
        self.start_at: Optional[float] = None     # server epoch seconds at which song time 0 happens
        self.players: Dict[str, PlayerState] = {p: PlayerState(len(notes)) for p in player_ids}
        self.result: Optional[Dict[str, Any]] = None
        self.created: float = 0.0

    # ---- time ----
    def song_time(self, now: float) -> float:
        return float("-inf") if self.start_at is None else now - self.start_at

    @property
    def active(self) -> bool:
        return self.start_at is not None and self.result is None

    # ---- judging (shared by reported events and server-side misses) ----
    def _miss(self, ps: PlayerState, i: int) -> None:
        ps.status[i] = 2
        ps.combo = 0
        ps.counts["MISS"] += 1
        ps.dirty = True
        while ps.cursor < ps.n_notes and ps.status[ps.cursor] != 0:
            ps.cursor += 1

    def _hit(self, ps: PlayerState, i: int, grade: str) -> None:
        ps.status[i] = 1
        ps.combo += 1
        ps.max_combo = max(ps.max_combo, ps.combo)
        bonus = min(30, ps.combo // 2)
        ps.score += POINTS[grade] + bonus
        ps.base_points += POINTS[grade]
        ps.combo_bonus += bonus
        ps.counts[grade] += 1
        ps.dirty = True
        while ps.cursor < ps.n_notes and ps.status[ps.cursor] != 0:
            ps.cursor += 1

    def _reject(self, ps: PlayerState, why: str) -> str:
        ps.rejected += 1
        ps.reject_reasons[why] = ps.reject_reasons.get(why, 0) + 1
        return "rejected:" + why

    def _implicit_misses(self, ps: PlayerState, up_to: float) -> None:
        """Every unjudged note whose window closed more than the slack before `up_to` was missed."""
        i = ps.cursor
        while i < ps.n_notes and self.notes[i]["time"] + self.good < up_to - IMPLICIT_MISS_SLACK:
            if ps.status[i] == 0:
                self._miss(ps, i)
            i += 1

    # ---- events from a client ----
    def apply_event(self, pid: str, ev: Any, now: float) -> str:
        """Returns 'ok', 'dup' (nothing changed), or 'rejected:<reason>'."""
        ps = self.players[pid]
        if not isinstance(ev, dict):
            return self._reject(ps, "shape")
        k = ev.get("k")
        st = self.song_time(now)
        if k == "h":
            n, lane, o = ev.get("n"), ev.get("l"), _num(ev.get("o"))
            if not (isinstance(n, int) and not isinstance(n, bool)) or n not in self.index:
                return self._reject(ps, "note")
            if o is None:
                return self._reject(ps, "shape")
            i = self.index[n]
            note = self.notes[i]
            lane = _lane(lane)
            if lane is None or lane != note["lane"]:
                return self._reject(ps, "lane")
            if abs(o) > self.good * 1000.0 + 0.5:
                return self._reject(ps, "window")
            if ps.status[i] == 1:
                return "dup"
            if ps.status[i] == 2:
                return self._reject(ps, "late")
            t_claim = note["time"] + o / 1000.0
            if t_claim > st + self.cfg.early_slack:
                return self._reject(ps, "future")
            if t_claim < st - self.cfg.late_slack:
                return self._reject(ps, "stale")
            if abs(t_claim - ps.lane_last[lane]) < self.cfg.min_lane_spacing:
                return self._reject(ps, "spacing")
            self._implicit_misses(ps, t_claim)
            if ps.status[i] != 0:
                return self._reject(ps, "late")
            ps.lane_last[lane] = t_claim
            self._hit(ps, i, grade_for(abs(o), self.difficulty))
            ps.history.append((t_claim, ps.score))
            return "ok"
        if k == "m":
            n = ev.get("n")
            if not (isinstance(n, int) and not isinstance(n, bool)) or n not in self.index:
                return self._reject(ps, "note")
            i = self.index[n]
            if ps.status[i] != 0:
                return "dup"
            self._miss(ps, i)
            return "ok"
        if k == "s":
            lane, t = _lane(ev.get("l")), _num(ev.get("t"))
            if lane is None or t is None:
                return self._reject(ps, "shape")
            if t > st + self.cfg.early_slack or t < st - self.cfg.late_slack:
                return self._reject(ps, "time")
            if ps.strays >= self.cfg.max_strays:
                return "dup"
            ps.strays += 1
            taken = min(5, ps.score)                 # same as score = max(0, score - 5), but remembering what was really taken
            ps.score -= taken
            ps.stray_penalty += taken
            ps.dirty = True
            ps.history.append((t, ps.score))
            return "ok"
        return self._reject(ps, "kind")

    def submit(self, pid: str, events: List[Any], now: float) -> Dict[str, Any]:
        """A batch of events, each with a strictly increasing sequence number q. Returns {ack, applied, rejected}."""
        ps = self.players[pid]
        applied = rejected = 0
        if ps.finished or not self.active:
            return {"ack": ps.last_q, "applied": 0, "rejected": 0}
        for ev in events[: self.cfg.max_events_per_batch]:
            q = ev.get("q") if isinstance(ev, dict) else None
            if isinstance(q, bool) or not isinstance(q, int):
                rejected += 1
                self._reject(ps, "shape")
                continue
            if q <= ps.last_q:
                continue                         # a resend of something already processed
            if q != ps.last_q + 1:
                break                            # a gap: the client must resend from ack + 1
            ps.last_q = q
            try:
                r = self.apply_event(pid, ev, now)
            except Exception:                    # never let one malformed event kill the handler or leave the ack stuck
                log.exception("multiplayer: unexpected error while applying event q=%s", q)
                r = self._reject(ps, "internal")
            if r == "ok":
                applied += 1
            elif r.startswith("rejected"):
                rejected += 1
        return {"ack": ps.last_q, "applied": applied, "rejected": rejected}

    def finish(self, pid: str, q_last: Any, now: float) -> Tuple[bool, str]:
        """The client says it has played everything. Accepted only once every event it numbered up to q_last has arrived."""
        ps = self.players[pid]
        if ps.finished:
            return True, "ok"
        if not self.active:
            return False, "inactive"
        if isinstance(q_last, bool) or not isinstance(q_last, int) or q_last < 0:
            return False, "shape"
        if ps.last_q < q_last:
            return False, "resend"
        st = self.song_time(now)
        if self.notes and st < self.notes[-1]["time"]:
            return False, "early"                # cannot be finished before the last note has even happened
        self._force_finish(pid, now)
        return True, "ok"

    def _force_finish(self, pid: str, now: float) -> None:
        ps = self.players[pid]
        for i in range(ps.cursor, ps.n_notes):
            if ps.status[i] == 0:
                self._miss(ps, i)
        ps.finished = True
        ps.finished_at = max(0.0, self.song_time(now))
        ps.dirty = True

    # ---- server timers ----
    def auto_miss(self, pid: str, now: float, connected: bool) -> bool:
        """Count notes the client has not reported once their window and a grace period are over. Only for a connected player."""
        ps = self.players[pid]
        if ps.finished or not self.active or not connected:
            return False
        if now < ps.resume_at + self.cfg.miss_grace:
            return False
        st = self.song_time(now)
        changed = False
        i = ps.cursor
        while i < ps.n_notes and self.notes[i]["time"] + self.good + self.cfg.miss_grace < st:
            if ps.status[i] == 0:
                self._miss(ps, i)
                changed = True
            i += 1
        return changed

    def finish_due(self, pid: str, now: float, connected: bool) -> bool:
        """A connected player who has not reported finishing a while after the song ended is finished by the server."""
        ps = self.players[pid]
        if ps.finished or not self.active or not connected:
            return False
        if self.song_time(now) >= self.duration + self.cfg.finish_timeout and now >= ps.resume_at + self.cfg.miss_grace:
            self._force_finish(pid, now)
            return True
        return False

    # ---- views ----
    def board(self, pid: str) -> Dict[str, Any]:
        ps = self.players[pid]
        return {"score": ps.score, "accuracy": round(ps.accuracy_so_far, 2), "combo": ps.combo, "max_combo": ps.max_combo,
                "hits": ps.hits, "misses": ps.counts["MISS"], "judged": ps.judged, "total": ps.n_notes, "finished": ps.finished}

    def snapshot(self, pid: str) -> Dict[str, Any]:
        """What a reconnecting player needs to carry on: the server's view of them, and the last event it processed."""
        ps = self.players[pid]
        return {"ack": ps.last_q, "finished": ps.finished, "board": self.board(pid), "counts": dict(ps.counts),
                "status": "".join(str(b) for b in ps.status), "combo": ps.combo, "max_combo": ps.max_combo}

    def result_for(self, forfeiter: Optional[str], reason: str) -> Dict[str, Any]:
        rows = {}
        for pid, ps in self.players.items():
            rows[pid] = {"score": ps.score, "accuracy": round(ps.accuracy, 2), "grade": letter_grade(ps.accuracy),
                         "max_combo": ps.max_combo, "hits": ps.hits, "misses": ps.counts["MISS"], "counts": dict(ps.counts),
                         "finished": ps.finished, "completion_time": None if ps.finished_at is None else round(ps.finished_at, 2),
                         "rejected_events": ps.rejected, "judged": ps.judged, "total": ps.n_notes,
                         "base_points": ps.base_points, "combo_bonus": ps.combo_bonus, "stray_penalty": ps.stray_penalty, "strays": ps.strays,
                         "history": _downsample(ps.history, 160)}
        ids = list(self.players)
        winner: Optional[str]
        if forfeiter is not None:
            winner = next(p for p in ids if p != forfeiter)
        else:
            a, b = ids
            winner = a if rows[a]["score"] > rows[b]["score"] else b if rows[b]["score"] > rows[a]["score"] else None
        return {"match_id": self.id, "reason": reason, "winner": winner, "draw": winner is None, "forfeiter": forfeiter,
                "players": rows, "config": {k: self.config[k] for k in ("song_id", "difficulty", "mode", "seed")},
                "notes": len(self.notes), "duration": self.duration,
                "points": dict(POINTS), "combo_bonus_cap": 30, "stray_cost": 5}
