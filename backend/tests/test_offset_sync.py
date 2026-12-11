"""The trim-offset fix: beats must be in the ORIGINAL file's time."""
import numpy as np

from evaluation.bpm_eval import beat_f_measure


def test_trim_offset_reported_and_applied(synthetic_loop, synthetic_result):
    loop, _ = synthetic_loop
    off = synthetic_result["song"]["trim_offset_sec"]
    assert 1.0 < off <= 1.5            # ~1.5 s of leading silence was trimmed
    assert min(synthetic_result["beats"]) >= off - 1e-6
    assert synthetic_result["timeline"][0]["timestamp"] >= off - 1e-6


def test_beats_line_up_with_reference_beats(synthetic_loop, synthetic_result):
    loop, _ = synthetic_loop
    bf = beat_f_measure(synthetic_result["beats"], loop["true_beats"], tol=0.07)
    # Without the offset fix every beat would be ~1.46 s early and F1 would be 0.
    assert bf["f1"] > 0.8
    assert abs(float(np.median(bf["errors_ms"]))) < 50


def test_contract_has_intensity_block(synthetic_result):
    it = synthetic_result["intensity"]
    assert it["reliable"] is True
    assert {s["label"] for s in it["segments"]} <= {"LOW", "MEDIUM", "HIGH"}
    assert synthetic_result["timeline"][len(synthetic_result["timeline"]) // 2]["intensity"] in ("LOW", "MEDIUM", "HIGH")
