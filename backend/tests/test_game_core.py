import pytest

from game.core import (ChartError, GameSession, Note, WINDOWS, build_chart,
                       chart_to_dataframe)


def test_chart_refuses_unreliable_beats():
    bad = {"tempo": {"reliable": False}, "beats": [], "onsets": {"times": []},
           "timeline": []}
    with pytest.raises(ChartError):
        build_chart(bad, "normal")


def test_chart_difficulties_and_lane_balance(synthetic_result):
    easy = build_chart(synthetic_result, "easy")
    normal = build_chart(synthetic_result, "normal")
    hard = build_chart(synthetic_result, "hard")
    assert len(easy) < len(normal) < len(hard)
    assert all(n.time >= 1.5 for n in normal)
    df = chart_to_dataframe(normal)
    counts = df["lane"].value_counts()
    assert set(counts.index) == {0, 1, 2, 3}
    assert counts.max() - counts.min() <= 1          # balanced by construction
    times = [n.time for n in hard]
    assert times == sorted(times)
    assert min(b - a for a, b in zip(times, times[1:])) >= 0.15 - 1e-9


def _session(times, lanes=None):
    lanes = lanes or [0] * len(times)
    return GameSession([Note(t, l, "beat") for t, l in zip(times, lanes)], song="x")


def test_judgement_windows():
    s = _session([1.0, 2.0, 3.0, 4.0])
    assert s.press(0, 1.00)["judgement"] == "PERFECT"
    assert s.press(0, 2.08)["judgement"] == "GOOD"
    assert s.press(0, 3.13)["judgement"] == "OK"
    assert s.press(0, 4.20)["judgement"] == "STRAY"     # outside every window
    s.update(10.0)
    assert s.notes[3].judgement == "MISS"
    assert s.counts() == {"PERFECT": 1, "GOOD": 1, "OK": 1, "MISS": 1}


def test_wrong_lane_is_stray_and_breaks_combo():
    s = _session([1.0, 2.0], lanes=[0, 0])
    s.press(0, 1.0)
    assert s.combo == 1
    ev = s.press(2, 1.5)
    assert ev["judgement"] == "STRAY" and s.combo == 0


def test_note_cannot_be_hit_twice_and_error_sign():
    s = _session([1.0])
    ev = s.press(0, 1.03)
    assert ev["error_ms"] == pytest.approx(30.0)          # late = positive
    assert s.press(0, 1.03)["judgement"] == "STRAY"


def test_miss_only_after_window_passes():
    s = _session([1.0])
    assert s.update(1.0 + WINDOWS["OK"] - 0.01) == []
    assert len(s.update(1.0 + WINDOWS["OK"] + 0.01)) == 1
    assert s.finished


def test_accuracy_weights_and_log():
    s = _session([1.0, 2.0])
    s.press(0, 1.0)
    s.update(5.0)
    assert s.accuracy() == pytest.approx(0.5)
    log = s.log_dataframe()
    assert set(["note_time", "press_time", "error_ms", "judgement", "lane_name"]) <= set(log.columns)
