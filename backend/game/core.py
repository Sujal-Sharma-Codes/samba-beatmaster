"""
core.py — game logic with NO graphics: turns an analysis result into a
note chart, judges key presses against it, and logs every press.

Pure Python + pandas, so it is unit-testable and shared by the Pygame
game, the Streamlit chart preview, and the player-analytics code.

Honesty notes
- Notes come from DETECTED beats (and, on HARD, detected onsets). The
  analysis does not know which instrument played what.
- A note's lane comes from how bright the sound is around that note
  (spectral-centroid quartiles: darker -> A, brighter -> F). It is a
  data-driven mapping, not instrument recognition.
"""

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

LANES = ["surdo1", "surdo2", "caixa", "agogo"]
LANE_KEYS = ["a", "s", "d", "f"]
LANE_LABELS = ["SURDO GRAVE", "SURDO MÉDIO", "CAIXA", "AGOGÔ"]
BAND_COLUMNS = ["low_energy", "low_mid_energy", "high_mid_energy", "high_energy"]

DIFFICULTIES = ("easy", "normal", "hard")
WINDOWS = {"PERFECT": 0.050, "GOOD": 0.100, "OK": 0.150}   # seconds
POINTS = {"PERFECT": 100, "GOOD": 70, "OK": 40}
STRAY_PENALTY = 5
LEAD_IN_SEC = 1.5          # no notes before this, so the player can get ready
HARD_MIN_GAP_SEC = 0.15
HARD_ONSET_BEAT_GAP_SEC = 0.12


class ChartError(Exception):
    """Raised when a playable chart can't be built (e.g. no reliable beats)."""


@dataclass
class Note:
    time: float
    lane: int
    source: str                     # "beat" | "onset"
    judgement: Optional[str] = None  # PERFECT/GOOD/OK/MISS once resolved
    press_time: Optional[float] = None


def _local_centroid(df: pd.DataFrame, t: float, half_window: float = 0.06) -> float:
    """Mean spectral centroid (Hz) in a +/-60 ms window around time t."""
    ts = df["timestamp"].values
    lo = np.searchsorted(ts, t - half_window, side="left")
    hi = np.searchsorted(ts, t + half_window, side="right")
    if hi <= lo:
        i = int(np.clip(np.searchsorted(ts, t), 0, len(ts) - 1))
        lo, hi = i, i + 1
    return float(df["spectral_centroid"].iloc[lo:hi].mean())


def _assign_lanes(notes: List["Note"], df: pd.DataFrame) -> None:
    """Brightness quartiles. Each note gets the mean spectral centroid
    around its time; notes are ranked by that value and split into four
    equal groups: darkest quarter -> lane 0 (A), brightest -> lane 3 (F).

    Why not "strongest frequency band"? On a first attempt that put every
    note in the low lane, because on this kind of music a bass drum lands
    on almost every beat. Ranking by brightness keeps lanes balanced by
    construction and stays a pure data-driven rule."""
    if not notes:
        return
    cents = pd.Series([_local_centroid(df, n.time) for n in notes])
    ranks = cents.rank(method="first").values - 1          # 0..n-1
    for n, r in zip(notes, ranks):
        n.lane = int(min(3, np.floor(4.0 * r / len(notes))))


def build_chart(result: Dict[str, Any], difficulty: str = "normal") -> List[Note]:
    if difficulty not in DIFFICULTIES:
        raise ValueError(f"difficulty must be one of {DIFFICULTIES}")
    tempo = result.get("tempo", {})
    beats = list(result.get("beats", []))
    if not tempo.get("reliable") or len(beats) < 4:
        raise ChartError("No reliable beats were detected for this song, "
                         "so no chart can be built (nothing is invented).")

    df = pd.DataFrame(result["timeline"])

    beat_times = [b for b in beats if b >= LEAD_IN_SEC]
    if difficulty == "easy":
        beat_times = beat_times[::2]
    notes = [Note(time=float(b), lane=0, source="beat")
             for b in beat_times]

    if difficulty == "hard":
        all_beats = np.array(beats)
        last = -1e9
        extra = []
        for o in sorted(result.get("onsets", {}).get("times", [])):
            if o < LEAD_IN_SEC:
                continue
            if np.min(np.abs(all_beats - o)) < HARD_ONSET_BEAT_GAP_SEC:
                continue
            if o - last < HARD_MIN_GAP_SEC:
                continue
            extra.append(Note(time=float(o), lane=0, source="onset"))
            last = o
        notes = sorted(notes + extra, key=lambda n: n.time)
        # enforce the minimum gap across the merged list too
        cleaned: List[Note] = []
        for n in notes:
            if cleaned and n.time - cleaned[-1].time < HARD_MIN_GAP_SEC:
                continue
            cleaned.append(n)
        notes = cleaned

    if not notes:
        raise ChartError("Chart is empty after filtering.")
    _assign_lanes(notes, df)
    return notes


def chart_to_dataframe(notes: List[Note]) -> pd.DataFrame:
    return pd.DataFrame([{"time": n.time, "lane": n.lane, "lane_name": LANES[n.lane],
                          "key": LANE_KEYS[n.lane].upper(), "source": n.source}
                         for n in notes])


class GameSession:
    """Judges presses against a chart. All times are SONG time in seconds
    (latency correction is the caller's job)."""

    def __init__(self, notes: List[Note], song: str = "", difficulty: str = "",
                 bpm: Optional[float] = None, player: str = "player"):
        self.notes = notes
        self.song, self.difficulty, self.bpm, self.player = song, difficulty, bpm, player
        self.score = 0
        self.combo = 0
        self.best_combo = 0
        self.log: List[Dict[str, Any]] = []

    # -- judging ---------------------------------------------------------
    def press(self, lane: int, t: float) -> Dict[str, Any]:
        best, best_err = None, None
        for n in self.notes:
            if n.judgement is not None or n.lane != lane:
                continue
            err = t - n.time
            if abs(err) <= WINDOWS["OK"] and (best is None or abs(err) < abs(best_err)):
                best, best_err = n, err
        if best is None:
            self.score = max(0, self.score - STRAY_PENALTY)
            self.combo = 0
            ev = self._record(lane, None, t, None, "STRAY")
            return ev
        j = self._judge(abs(best_err))
        best.judgement, best.press_time = j, t
        self.combo += 1
        self.best_combo = max(self.best_combo, self.combo)
        self.score += POINTS[j] + min(self.combo, 30)
        return self._record(lane, best.time, t, best_err * 1000.0, j)

    def update(self, t: float) -> List[Dict[str, Any]]:
        """Mark notes whose hit window has fully passed as MISS."""
        events = []
        for n in self.notes:
            if n.judgement is None and t > n.time + WINDOWS["OK"]:
                n.judgement = "MISS"
                self.combo = 0
                events.append(self._record(n.lane, n.time, None, None, "MISS"))
        return events

    @staticmethod
    def _judge(abs_err: float) -> str:
        for name in ("PERFECT", "GOOD", "OK"):
            if abs_err <= WINDOWS[name]:
                return name
        return "OK"

    def _record(self, lane, note_time, press_time, err_ms, judgement):
        ev = {"song": self.song, "difficulty": self.difficulty, "bpm": self.bpm,
              "player": self.player, "lane": lane, "lane_name": LANES[lane],
              "note_time": note_time, "press_time": press_time,
              "error_ms": err_ms, "judgement": judgement, "combo_after": self.combo}
        self.log.append(ev)
        return ev

    # -- state / results --------------------------------------------------
    @property
    def finished(self) -> bool:
        return all(n.judgement is not None for n in self.notes)

    def counts(self) -> Dict[str, int]:
        c = {k: 0 for k in ("PERFECT", "GOOD", "OK", "MISS")}
        for n in self.notes:
            if n.judgement in c:
                c[n.judgement] += 1
        return c

    def accuracy(self) -> float:
        """Weighted hit quality in [0,1]: PERFECT=1, GOOD=.7, OK=.4, MISS=0."""
        if not self.notes:
            return 0.0
        w = {"PERFECT": 1.0, "GOOD": 0.7, "OK": 0.4, "MISS": 0.0}
        return float(np.mean([w.get(n.judgement, 0.0) for n in self.notes]))

    def log_dataframe(self) -> pd.DataFrame:
        return pd.DataFrame(self.log)
