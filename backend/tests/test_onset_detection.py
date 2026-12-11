"""
Tests for onset_detection.py — structural correctness only, per the
project rule against claiming musical-analysis accuracy from synthetic
fixtures.
"""

import numpy as np
from analysis.onset_detection import detect_onsets, OnsetResult


def test_empty_input_is_unreliable_not_crashing():
    result = detect_onsets(np.array([]), sr=22050)
    assert isinstance(result, OnsetResult)
    assert result.reliable is False
    assert result.onset_times == []
    assert result.onset_strength_envelope == []


def test_rhythmic_input_returns_well_typed_result(rhythmic_click_track):
    y, sr = rhythmic_click_track
    result = detect_onsets(y, sr)
    assert result.reliable is True
    assert isinstance(result.onset_times, list)
    assert all(isinstance(t, float) for t in result.onset_times)
    assert all(t >= 0 for t in result.onset_times)
    assert result.onset_times == sorted(result.onset_times)

    assert isinstance(result.onset_strength_envelope, list)
    assert len(result.onset_strength_envelope) == len(result.frame_times)
    assert all(isinstance(v, float) for v in result.onset_strength_envelope)


def test_white_noise_does_not_crash(white_noise):
    y, sr = white_noise
    result = detect_onsets(y, sr)
    assert isinstance(result, OnsetResult)
