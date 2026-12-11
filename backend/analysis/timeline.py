"""
timeline.py — assembles extracted per-frame features into the row-based
timeline structure described in the project's data contract (one row per
analysis frame, ready to be loaded straight into a Pandas DataFrame).

Milestone 2 adds onset_strength (real, from onset_detection.py) and
beat-position info (real, derived from beat_tracking.py's beat_times) to
each row. bpm is intentionally NOT duplicated per-row — it's a single
song-level value and lives in the top-level "tempo" object, not repeated
345 times in the timeline.
"""

from typing import List, Dict, Any, Optional
import bisect
import pandas as pd

from .features import FrameFeatures
from .onset_detection import OnsetResult
from .beat_tracking import BeatResult


def _align_onset_envelope(onset: OnsetResult, n_frames: int) -> List[Optional[float]]:
    """
    onset_strength's internal framing can differ by a frame or two from
    features.py's framing even with the same hop_length (different
    default window handling). Align by trimming/padding to n_frames
    rather than pretending they're guaranteed identical length.
    """
    if not onset.reliable or not onset.onset_strength_envelope:
        return [None] * n_frames
    env = onset.onset_strength_envelope
    if len(env) >= n_frames:
        return [float(v) for v in env[:n_frames]]
    # shorter than expected: pad the tail with None rather than fabricating values
    return [float(v) for v in env] + [None] * (n_frames - len(env))


def build_timeline_rows(
    ff: FrameFeatures,
    onset: OnsetResult,
    beats: BeatResult,
    beat_window_sec: float = 0.05,
) -> List[Dict[str, Any]]:
    onset_env_aligned = _align_onset_envelope(onset, ff.n_frames)
    beat_times_sorted = sorted(beats.beat_times) if beats.reliable else []

    rows = []
    for i in range(ff.n_frames):
        ts = float(ff.timestamps[i])

        # Real, computed beat-position info — not gameplay patterns, just
        # "where is this frame relative to detected beats":
        is_beat = False
        nearest_beat_time = None
        beats_elapsed = 0
        if beat_times_sorted:
            idx = bisect.bisect_left(beat_times_sorted, ts)
            candidates = [beat_times_sorted[j] for j in (idx - 1, idx) if 0 <= j < len(beat_times_sorted)]
            if candidates:
                nearest_beat_time = min(candidates, key=lambda b: abs(b - ts))
                is_beat = abs(nearest_beat_time - ts) <= beat_window_sec
            beats_elapsed = bisect.bisect_right(beat_times_sorted, ts)

        rows.append({
            "timestamp": ts,
            "energy": float(ff.energy[i]),
            "low_energy": float(ff.band_energy["low_energy"][i]),
            "low_mid_energy": float(ff.band_energy["low_mid_energy"][i]),
            "high_mid_energy": float(ff.band_energy["high_mid_energy"][i]),
            "high_energy": float(ff.band_energy["high_energy"][i]),
            "spectral_centroid": float(ff.spectral_centroid[i]),
            "spectral_flux": float(ff.spectral_flux[i]),
            "onset_strength": onset_env_aligned[i],
            "is_beat": is_beat,
            "nearest_beat_time": nearest_beat_time,
            "beats_elapsed": beats_elapsed,
            # Still not implemented — left explicit rather than omitted:
            "intensity": None,
        })
    return rows


def timeline_to_dataframe(rows: List[Dict[str, Any]]) -> pd.DataFrame:
    return pd.DataFrame(rows)
