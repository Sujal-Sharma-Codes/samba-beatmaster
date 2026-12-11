"""
simulate.py — a SIMULATED player, used to test the game logic and to give
the player-analytics page something to show before real people have
played. Anything produced here is labelled "simulated" and must never be
presented as real player data.
"""

from typing import List, Optional

import numpy as np

from .core import GameSession, Note


def simulate_session(notes: List[Note], skill_sd_ms: float = 45.0,
                     bias_ms: float = 0.0, miss_prob: float = 0.05,
                     stray_prob: float = 0.03, seed: int = 0,
                     song: str = "", difficulty: str = "", bpm: Optional[float] = None,
                     player: str = "simulated") -> GameSession:
    rng = np.random.default_rng(seed)
    # fresh copies so the caller's chart isn't mutated
    fresh = [Note(time=n.time, lane=n.lane, source=n.source) for n in notes]
    s = GameSession(fresh, song=song, difficulty=difficulty, bpm=bpm, player=player)
    events = []
    for n in fresh:
        if rng.random() < miss_prob:
            continue
        err = rng.normal(bias_ms, skill_sd_ms) / 1000.0
        events.append((n.time + err, n.lane))
        if rng.random() < stray_prob:
            events.append((n.time + rng.uniform(0.2, 0.4), int(rng.integers(0, 4))))
    events.sort()
    for t, lane in events:
        s.update(t)
        s.press(lane, t)
    s.update(max(n.time for n in fresh) + 1.0)
    return s
