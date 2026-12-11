import copy
import pytest

from desktop.app import apply_tempo_multiplier, intensity_at


def _result():
    return {
        "tempo": {"bpm": 100.0, "reliable": True},
        "beats": [1.0, 1.6, 2.2, 2.8],
        "song": {"name": "fixture"},
        "timeline": [],
    }


def test_tempo_grid_half_keeps_alternate_beats_and_does_not_mutate_source():
    original = _result()
    before = copy.deepcopy(original)
    adjusted = apply_tempo_multiplier(original, 0.5)
    assert adjusted["beats"] == [1.0, 2.2]
    assert adjusted["tempo"]["bpm"] == 50.0
    assert original == before


def test_tempo_grid_normal_preserves_detected_beats():
    adjusted = apply_tempo_multiplier(_result(), 1.0)
    assert adjusted["beats"] == [1.0, 1.6, 2.2, 2.8]
    assert adjusted["tempo"]["bpm"] == 100.0


def test_tempo_grid_double_inserts_midpoints():
    adjusted = apply_tempo_multiplier(_result(), 2.0)
    assert adjusted["beats"] == pytest.approx([1.0, 1.3, 1.6, 1.9, 2.2, 2.5, 2.8])
    assert adjusted["tempo"]["bpm"] == 200.0


def test_tempo_grid_rejects_unknown_multiplier():
    with pytest.raises(ValueError):
        apply_tempo_multiplier(_result(), 1.5)


def test_intensity_lookup_and_fallback():
    segments = [
        {"start": 0.0, "end": 5.0, "label": "LOW"},
        {"start": 5.0, "end": 9.0, "label": "HIGH"},
    ]
    assert intensity_at(segments, 1.0) == "LOW"
    assert intensity_at(segments, 5.0) == "HIGH"
    assert intensity_at(segments, 12.0) == "MEDIUM"


def test_desktop_tempo_candidates_feed_the_existing_chart_builder(synthetic_result):
    from game.core import build_chart

    normal = build_chart(apply_tempo_multiplier(synthetic_result, 1.0), "normal")
    double = build_chart(apply_tempo_multiplier(synthetic_result, 2.0), "normal")
    half = build_chart(apply_tempo_multiplier(synthetic_result, 0.5), "normal")
    assert len(half) < len(normal) < len(double)
    assert double[-1].time == pytest.approx(normal[-1].time)
