"""Smoke test: the Pygame game runs a whole song headlessly with a scripted
bot (deterministic clock) and saves a session log."""
import os

import pytest

pytest.importorskip("pygame")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def test_bot_plays_full_song_and_saves_log(tmp_path):
    from game.play import run
    s = run(os.path.join(ROOT, "data", "audio", "demo_synthetic_100bpm.wav"),
            os.path.join(ROOT, "data", "analysis", "demo_synthetic_100bpm.json"),
            "normal", 0.0, str(tmp_path), bot=True, headless=True, fixed_dt=1 / 60)
    assert s is not None and s.finished
    c = s.counts()
    assert c["PERFECT"] + c["GOOD"] + c["OK"] > 0.8 * len(s.notes)
    assert any(f.startswith("bot_") for f in os.listdir(tmp_path))
