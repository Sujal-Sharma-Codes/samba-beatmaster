"""
Tests for timeline.py — row-count/type consistency and beat-position
alignment, using real (if synthetic) inputs.
"""

import numpy as np
from analysis import features, onset_detection, beat_tracking, timeline


def test_timeline_rows_match_frame_count(rhythmic_click_track):
    y, sr = rhythmic_click_track
    ff = features.extract_frame_features(y, sr)
    onset_result = onset_detection.detect_onsets(y, sr, hop_length=ff.hop_length)
    beat_result = beat_tracking.estimate_bpm(y, sr)

    rows = timeline.build_timeline_rows(ff, onset_result, beat_result)

    assert len(rows) == ff.n_frames
    required_keys = {
        "timestamp", "energy", "low_energy", "low_mid_energy",
        "high_mid_energy", "high_energy", "spectral_centroid",
        "spectral_flux", "onset_strength", "is_beat",
        "nearest_beat_time", "beats_elapsed", "intensity",
    }
    for row in rows:
        assert required_keys.issubset(row.keys())


def test_timestamps_are_non_decreasing(rhythmic_click_track):
    y, sr = rhythmic_click_track
    ff = features.extract_frame_features(y, sr)
    onset_result = onset_detection.detect_onsets(y, sr, hop_length=ff.hop_length)
    beat_result = beat_tracking.estimate_bpm(y, sr)
    rows = timeline.build_timeline_rows(ff, onset_result, beat_result)

    timestamps = [r["timestamp"] for r in rows]
    assert timestamps == sorted(timestamps)


def test_beats_elapsed_is_monotonic_nondecreasing(rhythmic_click_track):
    y, sr = rhythmic_click_track
    ff = features.extract_frame_features(y, sr)
    onset_result = onset_detection.detect_onsets(y, sr, hop_length=ff.hop_length)
    beat_result = beat_tracking.estimate_bpm(y, sr)
    rows = timeline.build_timeline_rows(ff, onset_result, beat_result)

    elapsed = [r["beats_elapsed"] for r in rows]
    assert elapsed == sorted(elapsed)


def test_intensity_is_always_none_this_milestone(rhythmic_click_track):
    """Musical intensity classification is explicitly not implemented yet —
    every row must say so, never a guessed label."""
    y, sr = rhythmic_click_track
    ff = features.extract_frame_features(y, sr)
    onset_result = onset_detection.detect_onsets(y, sr, hop_length=ff.hop_length)
    beat_result = beat_tracking.estimate_bpm(y, sr)
    rows = timeline.build_timeline_rows(ff, onset_result, beat_result)

    assert all(r["intensity"] is None for r in rows)
