"""
player.py — analytics over game sessions (the "data analytics" half of
the game). Every press is logged by game.core.GameSession; this module
saves those logs and summarises them with pandas.

Files whose name starts with "simulated_" come from game/simulate.py (a
scripted fake player) and must be labelled as simulated wherever shown.
"""

import glob
import os
import time
from typing import Dict, Optional

import numpy as np
import pandas as pd

HIT = ("PERFECT", "GOOD", "OK")


def save_session(session, out_dir: str, prefix: str = "session") -> str:
    os.makedirs(out_dir, exist_ok=True)
    stamp = time.strftime("%Y%m%d_%H%M%S")
    path = os.path.join(out_dir, f"{prefix}_{stamp}.csv")
    session.log_dataframe().to_csv(path, index=False)
    return path


def load_sessions(directory: str) -> pd.DataFrame:
    frames = []
    for p in sorted(glob.glob(os.path.join(directory, "*.csv"))):
        try:
            d = pd.read_csv(p)
        except Exception:
            continue
        if d.empty or "judgement" not in d.columns:
            continue
        d["session_id"] = os.path.splitext(os.path.basename(p))[0]
        d["is_simulated"] = d["session_id"].str.startswith("simulated_")
        frames.append(d)
    return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()


def summarize(df: pd.DataFrame) -> Dict:
    """Overall stats for a set of logged presses (one or many sessions)."""
    notes = df[df["judgement"] != "STRAY"]
    if notes.empty:
        return {"n_notes": 0}
    hits = notes[notes["judgement"].isin(HIT)]
    err = hits["error_ms"].astype(float)
    n = len(notes)
    return {
        "n_notes": int(n),
        "hit_rate": float(len(hits) / n),
        "perfect_rate": float((notes["judgement"] == "PERFECT").mean()),
        "miss_rate": float((notes["judgement"] == "MISS").mean()),
        "stray_presses": int((df["judgement"] == "STRAY").sum()),
        "mean_error_ms": float(err.mean()) if len(err) else None,
        "median_error_ms": float(err.median()) if len(err) else None,
        "sd_error_ms": float(err.std()) if len(err) > 1 else None,
        "late_share": float((err > 0).mean()) if len(err) else None,
        # Press timing is relative to the note: positive = late. If a player
        # is consistently late/early by X ms, adding X to --latency-ms
        # recentres them (it also absorbs the device's audio latency).
        "suggested_latency_adjust_ms": float(err.median()) if len(err) else None,
    }


def by_lane(df: pd.DataFrame) -> pd.DataFrame:
    notes = df[df["judgement"] != "STRAY"].copy()
    if notes.empty:
        return pd.DataFrame()
    notes["is_hit"] = notes["judgement"].isin(HIT)
    notes["err"] = notes["error_ms"].astype(float)
    g = notes.groupby("lane_name").agg(
        notes=("judgement", "size"), hit_rate=("is_hit", "mean"),
        mean_error_ms=("err", "mean"), sd_error_ms=("err", "std"))
    return g.reset_index()


def by_session(df: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for sid, d in df.groupby("session_id", sort=True):
        s = summarize(d)
        if s["n_notes"]:
            rows.append({"session_id": sid, "song": d["song"].iloc[0],
                         "difficulty": d["difficulty"].iloc[0], **s,
                         "is_simulated": bool(d["is_simulated"].iloc[0])
                         if "is_simulated" in d else False})
    return pd.DataFrame(rows)
