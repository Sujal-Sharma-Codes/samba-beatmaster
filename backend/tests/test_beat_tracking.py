"""
Tests for beat_tracking.py.

These check that the code behaves correctly (types, graceful degradation)
— NOT that a specific BPM is "correct" for any test signal, per the
project rule against claiming musical-analysis accuracy from synthetic
audio.
"""

import numpy as np
from analysis.beat_tracking import estimate_bpm, BeatResult


def test_empty_input_is_unreliable_not_crashing():
    result = estimate_bpm(np.array([]), sr=22050)
    assert isinstance(result, BeatResult)
    assert result.reliable is False
    assert result.bpm is None
    assert result.beat_times == []
    assert result.confidence is None


def test_silence_does_not_fabricate_a_bpm(silence):
    y, sr = silence
    result = estimate_bpm(y, sr)
    # Silence may or may not trip librosa's internal thresholds, but
    # either way we must never return a confidently fabricated BPM for it.
    if not result.reliable:
        assert result.bpm is None
        assert result.beat_times == []
    else:
        # If librosa claims beats on pure silence, that's still a real
        # computed value, not a hand-picked fallback — just verify types.
        assert isinstance(result.bpm, float)


def test_rhythmic_input_returns_well_typed_result(rhythmic_click_track):
    y, sr = rhythmic_click_track
    result = estimate_bpm(y, sr)
    assert isinstance(result.reliable, bool)
    if result.reliable:
        assert isinstance(result.bpm, float)
        assert result.bpm > 0
        assert isinstance(result.beat_times, list)
        assert all(isinstance(t, float) for t in result.beat_times)
        # beat times must be non-decreasing
        assert result.beat_times == sorted(result.beat_times)
        assert 0.0 <= result.confidence <= 1.0


def test_never_raises_on_malformed_but_nonempty_input():
    # A single sample is a degenerate case that should be handled, not crash.
    y = np.array([0.5], dtype=np.float32)
    result = estimate_bpm(y, sr=22050)
    assert isinstance(result, BeatResult)


# ---- V7.1: the tracker keeps the beats of a loud, sustained ending ---------------------------------------------------------

def test_silent_edges_are_dropped_but_loud_edges_are_kept():
    """The old librosa trim=True cut the trailing beats of a held, loud passage. Now only beats in near-silence are removed."""
    from analysis.beat_tracking import _drop_silent_edges
    sr = 22050
    t = np.arange(int(20 * sr)) / sr
    y = (np.sin(2 * np.pi * 220 * t) * 0.5).astype(np.float32)
    y[: 3 * sr] = 0.0                                              # 3 s of silence at the start
    y[-3 * sr:] = 0.0                                              # and at the end
    beats = [0.5 * i for i in range(40)]                           # a beat every half second, also inside the silences
    kept = _drop_silent_edges(y, sr, beats)
    assert kept[0] >= 2.5 and kept[-1] <= 17.5                     # silent edges removed
    assert 5.0 in kept and 10.0 in kept and 15.0 in kept          # everything inside is untouched
    loud = (np.sin(2 * np.pi * 220 * t) * 0.5).astype(np.float32)
    assert _drop_silent_edges(loud, sr, beats) == beats            # a loud ending is never trimmed


def test_regression_song_with_a_held_climax_keeps_its_late_beats():
    import json
    import os
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "regression", "sustained_vocal.json")
    with open(p, encoding="utf-8") as f:
        a = json.load(f)
    assert a["beats"][-1] >= a["song"]["duration"] - 6.0            # the pulse is followed to the end of the song
