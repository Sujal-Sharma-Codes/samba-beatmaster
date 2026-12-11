"""
bpm_eval.py — how good is the BPM / beat detector, measured honestly.

Metrics (standard in music-information-retrieval evaluation):
- abs/pct error: |estimate - reference|
- Acc1: estimate within 4% of the reference tempo
- Acc2: Acc1, but also accepting a x2, x1/2, x3 or x1/3 multiple of the
  reference ("octave-tolerant"), because tempo is often ambiguous
- error_type: "ok" | "double" | "half" | "triple" | "third" | "other" |
  "not_detected" — tells you HOW a miss was wrong
- beat F-measure: do detected beat TIMES land within +/-70 ms of reference
  beat times? (needs reference beat times, available for synthetic audio
  or hand-annotated clips)
"""

from typing import Dict, Iterable, List, Optional

import numpy as np
import pandas as pd

TOL_PCT = 0.04
MULTIPLES = {"double": 2.0, "half": 0.5, "triple": 3.0, "third": 1.0 / 3.0}


def classify_tempo_error(est: Optional[float], ref: float, tol: float = TOL_PCT) -> str:
    if est is None or not np.isfinite(est) or est <= 0:
        return "not_detected"
    if abs(est - ref) <= tol * ref:
        return "ok"
    for name, m in MULTIPLES.items():
        if abs(est - ref * m) <= tol * ref * m:
            return name
    return "other"


def tempo_table(pairs: Iterable[Dict]) -> pd.DataFrame:
    """pairs: dicts with name, reference_bpm, estimated_bpm (may be None)."""
    rows = []
    for p in pairs:
        ref = float(p["reference_bpm"])
        est = p.get("estimated_bpm")
        kind = classify_tempo_error(est, ref)
        rows.append({
            "name": p["name"],
            "reference_bpm": ref,
            "estimated_bpm": None if est is None else float(est),
            "abs_error": None if est is None else abs(float(est) - ref),
            "pct_error": None if est is None else 100.0 * abs(float(est) - ref) / ref,
            "error_type": kind,
            "acc1": kind == "ok",
            "acc2": kind in ("ok", "double", "half", "triple", "third"),
            **{k: v for k, v in p.items()
               if k not in ("name", "reference_bpm", "estimated_bpm")},
        })
    return pd.DataFrame(rows)


def tempo_summary(df: pd.DataFrame) -> Dict:
    if df is None or len(df) == 0:
        return {"n": 0}
    det = df.dropna(subset=["estimated_bpm"])
    return {
        "n": int(len(df)),
        "n_detected": int(len(det)),
        "acc1": float(df["acc1"].mean()),
        "acc2": float(df["acc2"].mean()),
        "mae_bpm": float(det["abs_error"].mean()) if len(det) else None,
        "median_pct_error": float(det["pct_error"].median()) if len(det) else None,
        "error_types": df["error_type"].value_counts().to_dict(),
    }


def beat_f_measure(est: List[float], ref: List[float], tol: float = 0.07) -> Dict:
    """Greedy one-to-one matching of estimated to reference beats within
    +/-tol seconds. Returns precision, recall, F1 and the signed timing
    errors (ms) of matched beats (negative = estimate early)."""
    est = np.sort(np.asarray(est, dtype=float))
    ref = np.sort(np.asarray(ref, dtype=float))
    if len(est) == 0 or len(ref) == 0:
        return {"precision": 0.0, "recall": 0.0, "f1": 0.0,
                "n_matched": 0, "errors_ms": []}
    used = np.zeros(len(est), dtype=bool)
    errors = []
    for r in ref:
        d = np.abs(est - r)
        d[used] = np.inf
        j = int(np.argmin(d))
        if d[j] <= tol:
            used[j] = True
            errors.append(float((est[j] - r) * 1000.0))
    m = len(errors)
    p = m / len(est)
    rc = m / len(ref)
    f1 = 0.0 if (p + rc) == 0 else 2 * p * rc / (p + rc)
    return {"precision": float(p), "recall": float(rc), "f1": float(f1),
            "n_matched": int(m), "errors_ms": errors}
