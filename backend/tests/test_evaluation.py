from evaluation.bpm_eval import (classify_tempo_error, tempo_table, tempo_summary,
                                 beat_f_measure)


def test_tempo_error_types():
    assert classify_tempo_error(100.0, 100.0) == "ok"
    assert classify_tempo_error(103.5, 100.0) == "ok"        # within 4 %
    assert classify_tempo_error(200.0, 100.0) == "double"
    assert classify_tempo_error(50.0, 100.0) == "half"
    assert classify_tempo_error(300.0, 100.0) == "triple"
    assert classify_tempo_error(131.0, 100.0) == "other"
    assert classify_tempo_error(None, 100.0) == "not_detected"


def test_summary_acc1_acc2():
    df = tempo_table([
        {"name": "a", "reference_bpm": 100, "estimated_bpm": 101},
        {"name": "b", "reference_bpm": 100, "estimated_bpm": 200},
        {"name": "c", "reference_bpm": 100, "estimated_bpm": 140},
        {"name": "d", "reference_bpm": 100, "estimated_bpm": None},
    ])
    s = tempo_summary(df)
    assert s["n"] == 4 and s["n_detected"] == 3
    assert s["acc1"] == 0.25 and s["acc2"] == 0.5


def test_beat_f_measure_perfect_and_shifted():
    ref = [1.0, 1.5, 2.0, 2.5]
    assert beat_f_measure(ref, ref)["f1"] == 1.0
    shifted = [t + 0.25 for t in ref]                 # half a beat off
    assert beat_f_measure(shifted, ref)["f1"] == 0.0
    near = [t + 0.03 for t in ref]
    r = beat_f_measure(near, ref)
    assert r["f1"] == 1.0 and abs(r["errors_ms"][0] - 30) < 1e-6
