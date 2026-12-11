"""
intensity.py — unsupervised musical-intensity labelling (replaces the old
stub).

What it does: groups the song's frames into LOW / MEDIUM / HIGH intensity
with KMeans clustering on smoothed, standardised features (RMS energy,
four frequency bands, spectral centroid, onset strength). Clusters are
ordered by their mean energy, so "HIGH" always means "the highest-energy
cluster in THIS song".

What it is NOT: a trained classifier and not validated against listener
judgements. The labels are relative to each song (a quiet song still gets
a HIGH section) and k=3 is a choice, not a discovery. The silhouette
score is returned so you can report how well-separated the clusters are.
"""

from typing import Any, Dict, List

import numpy as np
import pandas as pd

LABELS = ["LOW", "MEDIUM", "HIGH"]
METHOD = "KMeans(k=3) on 1s-smoothed standardised features"
FEATURES = [
    "energy", "low_energy", "low_mid_energy", "high_mid_energy",
    "high_energy", "spectral_centroid", "onset_strength",
]
MIN_FRAMES = 30
MIN_SEGMENT_SEC = 2.0
EVENT_RATIO = 1.3            # ...if its smoothed energy is at least this many times the song's median (noise blips are ~1.0, a real burst ~3)
MIN_HIGH_SEGMENT_SEC = 0.75   # a high-energy section this short is still a real event (a burst, a hit): never merged away
MIN_ENERGY_CV = 0.05   # smoothed-energy std/mean below this = effectively flat


def _unreliable(reason: str) -> Dict[str, Any]:
    return {
        "method": METHOD, "reliable": False, "reason": reason,
        "labels": None, "segments": [], "cluster_summary": {},
        "silhouette": None,
    }


def _segments(times: np.ndarray, labels: List[str], end_time: float):
    segs = []
    start = 0
    for i in range(1, len(labels) + 1):
        if i == len(labels) or labels[i] != labels[start]:
            segs.append({
                "start": float(times[start]),
                "end": float(times[i]) if i < len(labels) else float(end_time),
                "label": labels[start],
            })
            start = i
    return segs


def _merge_short(segs, min_len: float, protect_label: str = "HIGH", protect_len: float = MIN_HIGH_SEGMENT_SEC, is_event=None):
    """Remove flicker without erasing real events (V7.1).

    A segment shorter than min_len is folded into the neighbour whose label is closest in intensity (ties: the longer neighbour),
    shortest first and repeated until nothing short is left, so a chain of short pieces collapses instead of cascading into
    its predecessor. The old rule folded every short segment into the PREVIOUS one, whatever its label, which erased a short
    high-energy burst (a 3 s instrumental hit became part of the quiet section before it). A segment of the protected
    (highest) label is kept as long as it is at least protect_len seconds AND is_event(segment) is true: K-Means also splits
    plain noise into "HIGH" blips on a flat song, so a short HIGH must stand clearly above the song's usual level to count."""
    segs = [dict(s) for s in segs]
    rank = {name: i for i, name in enumerate(LABELS)}

    def short(s):
        length = s["end"] - s["start"]
        if s["label"] == protect_label and (is_event is None or is_event(s)):
            return length < protect_len
        return length < min_len

    while len(segs) > 1:
        cand = [i for i, s in enumerate(segs) if short(s)]
        if not cand:
            break
        i = min(cand, key=lambda k: (segs[k]["end"] - segs[k]["start"], k))
        left, right = (segs[i - 1] if i > 0 else None), (segs[i + 1] if i + 1 < len(segs) else None)
        if left is None:
            into = i + 1
        elif right is None:
            into = i - 1
        else:
            dl = abs(rank.get(left["label"], 1) - rank.get(segs[i]["label"], 1))
            dr = abs(rank.get(right["label"], 1) - rank.get(segs[i]["label"], 1))
            ll, lr = left["end"] - left["start"], right["end"] - right["start"]
            into = i - 1 if (dl, -ll) <= (dr, -lr) else i + 1
        tgt = segs[into]
        tgt["start"], tgt["end"] = min(tgt["start"], segs[i]["start"]), max(tgt["end"], segs[i]["end"])
        del segs[i]
        merged: List[Dict[str, Any]] = []
        for s in segs:                                   # neighbours that now share a label become one segment
            if merged and merged[-1]["label"] == s["label"]:
                merged[-1]["end"] = s["end"]
            else:
                merged.append(s)
        segs = merged
    return segs


def classify_intensity(timeline_df: pd.DataFrame, n_clusters: int = 3,
                       smooth_sec: float = 1.0, random_state: int = 0) -> Dict[str, Any]:
    from sklearn.cluster import KMeans
    from sklearn.metrics import silhouette_score
    from sklearn.preprocessing import StandardScaler

    if timeline_df is None or len(timeline_df) < MIN_FRAMES:
        return _unreliable("too few frames")

    cols = [c for c in FEATURES if c in timeline_df.columns]
    X = timeline_df[cols].astype(float).fillna(0.0)
    dt = float(timeline_df["timestamp"].diff().median())
    if not np.isfinite(dt) or dt <= 0:
        return _unreliable("bad timestamps")
    window = max(1, int(round(smooth_sec / dt)))
    Xs = X.rolling(window=window, min_periods=1, center=True).mean()

    mean_e = float(Xs["energy"].mean())
    if mean_e <= 1e-9 or float(Xs["energy"].std()) / mean_e < MIN_ENERGY_CV:
        # KMeans will happily split noise into 3 groups, so refuse instead
        return _unreliable("energy is essentially constant over the song "
                           "(smoothed coefficient of variation < 0.05)")
    if len(np.unique(Xs.round(6).values, axis=0)) < n_clusters:
        return _unreliable("fewer distinct frames than clusters")

    Z = StandardScaler().fit_transform(Xs.values)
    km = KMeans(n_clusters=n_clusters, n_init=10, random_state=random_state).fit(Z)

    order = np.argsort([Xs["energy"].values[km.labels_ == c].mean()
                        for c in range(n_clusters)])
    rank = {int(c): int(r) for r, c in enumerate(order)}
    label_names = LABELS if n_clusters == 3 else [f"LEVEL_{i+1}" for i in range(n_clusters)]
    labels = [label_names[rank[int(c)]] for c in km.labels_]

    sil = None
    try:
        rng = np.random.default_rng(random_state)
        idx = rng.choice(len(Z), size=min(2000, len(Z)), replace=False)
        if len(set(km.labels_[idx])) > 1:
            sil = float(silhouette_score(Z[idx], km.labels_[idx]))
    except Exception:
        sil = None

    times = timeline_df["timestamp"].values
    energy = Xs["energy"].values
    usual = float(np.median(energy))

    def is_event(seg) -> bool:
        m = (times >= seg["start"]) & (times < seg["end"])
        return bool(m.any()) and float(energy[m].mean()) >= EVENT_RATIO * usual

    segs = _merge_short(_segments(times, labels, float(times[-1] + dt)), MIN_SEGMENT_SEC, is_event=is_event)

    summary = {}
    for name in label_names:
        mask = np.array([l == name for l in labels])
        if mask.any():
            summary[name] = {
                "share_of_song": float(mask.mean()),
                "mean_energy": float(Xs["energy"].values[mask].mean()),
                "mean_centroid_hz": float(Xs["spectral_centroid"].values[mask].mean()),
            }

    return {
        "method": METHOD, "reliable": True, "reason": None,
        "labels": labels, "segments": segs, "cluster_summary": summary,
        "silhouette": sil,
    }
