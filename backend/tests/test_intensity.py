import numpy as np
import pandas as pd

from analysis.intensity import classify_intensity


def _df(levels, frames_per_level=200, dt=0.0232):
    rows = []
    t = 0.0
    rng = np.random.default_rng(0)
    for lvl in levels:
        for _ in range(frames_per_level):
            e = lvl + rng.normal(0, 0.002)
            rows.append({"timestamp": t, "energy": e, "low_energy": e * 2,
                         "low_mid_energy": e, "high_mid_energy": e / 2,
                         "high_energy": e / 4, "spectral_centroid": 1000 + lvl * 5000,
                         "onset_strength": lvl * 10})
            t += dt
    return pd.DataFrame(rows)


def test_three_plateaus_are_ordered_low_medium_high():
    out = classify_intensity(_df([0.05, 0.2, 0.5]))
    assert out["reliable"]
    labs = [s["label"] for s in out["segments"]]
    assert labs == ["LOW", "MEDIUM", "HIGH"]
    assert out["silhouette"] is not None and out["silhouette"] > 0.5


def test_constant_signal_is_unreliable_not_guessed():
    out = classify_intensity(_df([0.3, 0.3, 0.3]))
    assert out["reliable"] is False
    assert out["labels"] is None


def test_too_short_is_unreliable():
    assert classify_intensity(_df([0.1], frames_per_level=5))["reliable"] is False


# ---- V7.1: short sections --------------------------------------------------------------------------------------------------

from analysis.intensity import _merge_short


def _seg(a, b, label):
    return {"start": float(a), "end": float(b), "label": label}


def test_a_short_high_section_is_not_merged_away():
    """The old rule folded every short segment into the previous one: a 3 s HIGH burst became part of the quiet LOW before it."""
    segs = [_seg(0, 40, "LOW"), _seg(40, 43, "HIGH"), _seg(43, 90, "LOW")]
    out = _merge_short(segs, 5.0)
    assert [(s["label"], s["start"], s["end"]) for s in out] == [("LOW", 0, 40), ("HIGH", 40, 43), ("LOW", 43, 90)]


def test_short_low_and_medium_blips_are_still_removed():
    segs = [_seg(0, 20, "LOW"), _seg(20, 20.4, "MEDIUM"), _seg(20.4, 40, "LOW")]
    out = _merge_short(segs, 2.0)
    assert [(s["label"], s["start"], s["end"]) for s in out] == [("LOW", 0, 40)]


def test_a_chain_of_short_pieces_collapses_without_cascading_into_a_wrong_label():
    segs = [_seg(0, 30, "LOW"), _seg(30, 30.5, "MEDIUM"), _seg(30.5, 31, "LOW"), _seg(31, 31.5, "MEDIUM"), _seg(31.5, 60, "LOW")]
    out = _merge_short(segs, 2.0)
    assert [s["label"] for s in out] == ["LOW"] and out[0]["start"] == 0 and out[0]["end"] == 60


def test_a_short_first_segment_is_folded_forward_and_coverage_stays_complete():
    segs = [_seg(0, 0.8, "HIGH"), _seg(0.8, 1.2, "LOW"), _seg(1.2, 30, "MEDIUM")]
    out = _merge_short(segs, 2.0)
    assert out[0]["start"] == 0 and out[-1]["end"] == 30
    assert all(a["end"] == b["start"] for a, b in zip(out, out[1:]))             # no gaps, no overlaps


def test_a_blip_goes_to_the_neighbour_with_the_closest_intensity():
    segs = [_seg(0, 30, "LOW"), _seg(30, 30.5, "MEDIUM"), _seg(30.5, 60, "HIGH")]
    out = _merge_short(segs, 2.0)
    assert out[0]["label"] == "LOW" and out[-1]["label"] == "HIGH" and len(out) == 2


def test_the_synthetic_burst_survives_the_whole_pipeline_segmentation():
    import json
    import os
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "regression", "sudden_burst.json")
    with open(p, encoding="utf-8") as f:
        a = json.load(f)
    segs = a["intensity"]["segments"]
    high = [s for s in segs if s["label"] == "HIGH" and s["end"] > 39 and s["start"] < 44]
    assert high, segs
