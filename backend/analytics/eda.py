"""
eda.py — exploratory analysis over one song's analysis result. Genuine
Pandas/NumPy computation over real extracted features and real
beat/onset detections — nothing here is placeholder.

Milestone 2 adds:
- summarize_timing(): BPM/beat/onset-specific EDA
- energy_onset_relationship(): correlation between energy and onset activity
- plot_song_overview(): a real matplotlib figure (energy + onsets + beats)
"""

import pandas as pd
import numpy as np


def summarize(df: pd.DataFrame) -> dict:
    numeric_cols = ["energy", "low_energy", "low_mid_energy",
                     "high_mid_energy", "high_energy",
                     "spectral_centroid", "spectral_flux"]
    present = [c for c in numeric_cols if c in df.columns]

    desc = df[present].describe().to_dict()

    if len(df) > 1:
        approx_frame_dt = df["timestamp"].diff().median()
        window = max(1, int(round(1.0 / approx_frame_dt))) if approx_frame_dt else 1
        rolling_energy = df["energy"].rolling(window=window, min_periods=1).mean()
        energy_trend = {
            "window_frames": window,
            "start_value": float(rolling_energy.iloc[0]),
            "end_value": float(rolling_energy.iloc[-1]),
            "peak_value": float(rolling_energy.max()),
            "peak_timestamp": float(df["timestamp"].iloc[rolling_energy.idxmax()]),
        }
    else:
        energy_trend = None

    corr = df[present].corr().to_dict() if len(present) > 1 else {}

    return {
        "n_frames": int(len(df)),
        "duration_covered_sec": float(df["timestamp"].iloc[-1]) if len(df) else 0.0,
        "describe": desc,
        "energy_trend": energy_trend,
        "feature_correlations": corr,
    }


def summarize_timing(result: dict) -> dict:
    """
    EDA over the BPM/beat/onset outputs of one analyze_song() result.
    Reads only what's actually in the contract — reports "not available"
    rather than guessing when tempo/beat detection was unreliable.
    """
    tempo = result.get("tempo", {})
    beats = result.get("beats", [])
    onsets = result.get("onsets", {})
    onset_times = onsets.get("times", [])

    out = {
        "bpm": tempo.get("bpm"),
        "bpm_confidence": tempo.get("confidence"),
        "bpm_reliable": tempo.get("reliable", False),
        "n_beats": len(beats),
        "n_onsets": len(onset_times),
    }

    if len(beats) >= 2:
        intervals = np.diff(beats)
        out["beat_interval_mean_sec"] = float(np.mean(intervals))
        out["beat_interval_std_sec"] = float(np.std(intervals))
        # BPM implied purely by median beat spacing, independent of librosa's
        # own tempo estimate — a useful cross-check, not a duplicate number.
        out["bpm_from_beat_spacing"] = float(60.0 / np.median(intervals))
    else:
        out["beat_interval_mean_sec"] = None
        out["beat_interval_std_sec"] = None
        out["bpm_from_beat_spacing"] = None

    if len(onset_times) >= 2:
        onset_intervals = np.diff(onset_times)
        out["onset_rate_per_sec"] = float(
            len(onset_times) / result["song"]["duration"]
        ) if result.get("song", {}).get("duration") else None
        out["onset_interval_mean_sec"] = float(np.mean(onset_intervals))
    else:
        out["onset_rate_per_sec"] = None
        out["onset_interval_mean_sec"] = None

    return out


def energy_onset_relationship(df: pd.DataFrame) -> dict:
    """
    Real correlation between energy and onset_strength on frames where
    onset_strength is actually available (it can be None for a tail of
    frames — see timeline.py's alignment note). Reports None rather than
    a computed-on-garbage value if too few frames qualify.
    """
    if "onset_strength" not in df.columns:
        return {"available": False, "reason": "onset_strength column missing"}

    valid = df.dropna(subset=["onset_strength", "energy"])
    if len(valid) < 3:
        return {"available": False, "reason": "not enough valid frames"}

    corr = float(valid["energy"].corr(valid["onset_strength"]))
    return {
        "available": True,
        "n_valid_frames": int(len(valid)),
        "pearson_correlation": corr,
    }


def plot_song_overview(df: pd.DataFrame, result: dict, out_path: str) -> str:
    """
    Save a real matplotlib figure: energy over time, onset-strength
    envelope, and detected beat positions as vertical lines. Returns the
    path written. Uses the Agg backend so this works headless.
    """
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, axes = plt.subplots(2, 1, figsize=(12, 6), sharex=True)

    axes[0].plot(df["timestamp"], df["energy"], color="tab:blue", linewidth=1)
    axes[0].set_ylabel("Energy (RMS)")
    axes[0].set_title(f"{result['song']['name']} — energy & beats")
    for bt in result.get("beats", []):
        axes[0].axvline(bt, color="tab:red", alpha=0.25, linewidth=0.8)

    onset_env = df["onset_strength"].astype(float)
    axes[1].plot(df["timestamp"], onset_env, color="tab:green", linewidth=1)
    for ot in result.get("onsets", {}).get("times", []):
        axes[1].axvline(ot, color="black", alpha=0.15, linewidth=0.8)
    axes[1].set_ylabel("Onset strength")
    axes[1].set_xlabel("Time (s)")

    bpm = result.get("tempo", {}).get("bpm")
    bpm_note = f"BPM: {bpm}" if bpm else "BPM: not reliably detected"
    fig.suptitle(bpm_note, fontsize=9, y=0.995)

    fig.tight_layout()
    fig.savefig(out_path, dpi=120)
    plt.close(fig)
    return out_path
