"""
pipeline.py — the ONE function that turns an audio file into the analysis
JSON contract. batch_analyze.py (offline) and api/app.py (live upload)
both call analyze_song() from here. Neither re-implements any of this —
that duplication is exactly what the project rules say not to do.

Milestone 2: adds real BPM/beat tracking (beat_tracking.py) and real
onset detection (onset_detection.py) into the same contract. Musical
intensity classification remains a stub (intensity.py) — deliberately
not started yet.
"""

import logging
import os
import time
from typing import Any, Dict, Optional

import numpy as np
import pandas as pd

from . import (loader, preprocessing, features, timeline, beat_tracking,
               onset_detection, intensity)

CONTRACT_VERSION = "0.5.0-ds"   # 0.5: beats keep the trailing bars (no trim), intensity segments keep short high sections (V7.1)


log = logging.getLogger("samba.analysis")


class AnalysisError(Exception):
    """
    Raised when analyze_song() cannot complete — e.g. the file is missing,
    unreadable, or corrupt. Callers (batch script, API endpoint) catch
    this specifically so a bad input file produces a clear message
    instead of an unhandled traceback. This is NOT used for "BPM/onset
    unreliable" cases — those are legitimate partial results and are
    reported via the reliable=False fields in the contract, not as an
    error.
    """
    def __init__(self, stage: str, path: str, original: Exception):
        self.stage = stage
        self.path = path
        self.original = original
        super().__init__(f"Analysis failed at stage '{stage}' for '{path}': {original}")


def analyze_song(path: str, song_name: Optional[str] = None,
                 max_seconds: Optional[float] = None,
                 full_duration: Optional[float] = None,
                 loaded: Optional[loader.LoadedAudio] = None) -> Dict[str, Any]:
    """
    Run the full (currently-implemented) analysis pipeline on one audio
    file and return the JSON-serializable analysis contract.

    Anything not yet implemented (musical intensity states) is reported
    as null / absent with a clear flag — never a fabricated value. BPM
    and onsets ARE implemented as of this milestone, but each carries its
    own `reliable` flag: a short or unusual audio clip can legitimately
    fail beat tracking, and that failure is reported honestly rather than
    papered over with a guessed number.

    Raises AnalysisError (not a raw exception) if the file itself can't
    be loaded/decoded/processed at all.
    """
    if song_name is None:
        song_name = os.path.splitext(os.path.basename(path))[0]

    t0 = time.time()
    stage: Dict[str, float] = {}
    mark = [t0]

    def lap(name: str) -> None:
        now = time.time()
        stage[name] = round(now - mark[0], 3)
        mark[0] = now

    # `loaded`: audio the caller has already decoded (the upload endpoint decodes once and shares it with the visuals).
    try:
        if loaded is None:
            loaded = loader.load_audio(path, max_seconds=max_seconds)
    except Exception as e:
        raise AnalysisError("load_audio", path, e) from e
    lap("decode")

    try:
        y, offset_samples = preprocessing.preprocess_with_offset(loaded.y)
        offset_sec = float(offset_samples) / loaded.sr
    except Exception as e:
        raise AnalysisError("preprocess", path, e) from e
    lap("preprocess")

    try:
        ff = features.extract_frame_features(y, loaded.sr)
    except Exception as e:
        raise AnalysisError("extract_frame_features", path, e) from e
    lap("features")

    # Onset detection and beat tracking degrade gracefully on their own
    # (reliable=False) rather than raising, so they're not wrapped here —
    # a failure to find a beat is not the same class of problem as a
    # corrupt file.
    onset_result = onset_detection.detect_onsets(y, loaded.sr, hop_length=ff.hop_length)
    lap("onsets")
    # The pulse test inside the beat module needs the same plain onset-strength curve (hop 512) that was just computed: hand it over.
    env = None
    if onset_result.reliable and ff.hop_length == beat_tracking.PULSE_HOP and onset_result.onset_strength_envelope:
        env = np.asarray(onset_result.onset_strength_envelope, dtype=np.float32)
    beat_result = beat_tracking.estimate_bpm(y, loaded.sr, onset_envelope=env)
    lap("beats")

    try:
        rows = timeline.build_timeline_rows(ff, onset_result, beat_result)
    except Exception as e:
        raise AnalysisError("build_timeline_rows", path, e) from e
    lap("timeline")

    # --- map everything back onto the ORIGINAL file's clock -------------
    # Analysis ran on audio with leading silence trimmed, so every time
    # above is "seconds since the trimmed start". Add the trim offset back
    # so beats/onsets/timeline line up with the audio the player hears.
    beat_times = [t + offset_sec for t in beat_result.beat_times]
    onset_times = [t + offset_sec for t in onset_result.onset_times]
    for r in rows:
        r["timestamp"] += offset_sec
        if r["nearest_beat_time"] is not None:
            r["nearest_beat_time"] += offset_sec

    # Unsupervised intensity labelling (KMeans) — see intensity.py.
    try:
        intensity_result = intensity.classify_intensity(pd.DataFrame(rows))
    except Exception as e:
        intensity_result = {
            "method": intensity.METHOD, "reliable": False,
            "reason": f"intensity failed: {e}", "labels": None,
            "segments": [], "cluster_summary": {}, "silhouette": None,
        }
    if intensity_result["reliable"]:
        for r, lab in zip(rows, intensity_result["labels"]):
            r["intensity"] = lab

    lap("intensity")
    elapsed = time.time() - t0
    log.info("analysed %.0f s of audio in %.1f s: %s", loaded.duration_sec, elapsed, stage)

    implemented = [
        "energy", "low_energy", "low_mid_energy", "high_mid_energy", "high_energy",
        "spectral_centroid", "spectral_flux", "onset_strength", "onset_times",
        "bpm", "beats", "intensity",
    ]
    not_yet_implemented = ["musical_structure"]

    return {
        "contract_version": CONTRACT_VERSION,
        "song": {
            "name": song_name,
            "duration": loaded.duration_sec,
            # True when only the first max_seconds of a longer file were analysed.
            "truncated": bool(max_seconds and full_duration and full_duration > loaded.duration_sec + 1.0),
            "full_duration": full_duration if full_duration else loaded.duration_sec,
            # seconds of leading silence trimmed before analysis; already
            # added back into every time below (beats, onsets, timeline).
            "trim_offset_sec": offset_sec,
        },
        "tempo": {
            "bpm": beat_result.bpm,
            "confidence": beat_result.confidence,
            "reliable": beat_result.reliable,
            "method": beat_result.method,
            # how strongly onsets repeat at the beat period (0..1); see beat_tracking._pulse_strength
            "pulse_strength": beat_result.pulse_strength,
        },
        "beats": beat_times,
        "onsets": {
            "times": onset_times,
            "reliable": onset_result.reliable,
            "method": onset_result.method,
        },
        "features": {
            "energy": [r["energy"] for r in rows],
            "onset_strength": [r["onset_strength"] for r in rows],
            "low_energy": [r["low_energy"] for r in rows],
            "low_mid_energy": [r["low_mid_energy"] for r in rows],
            "high_mid_energy": [r["high_mid_energy"] for r in rows],
            "high_energy": [r["high_energy"] for r in rows],
            "spectral_centroid": [r["spectral_centroid"] for r in rows],
            "spectral_flux": [r["spectral_flux"] for r in rows],
        },
        "intensity": {
            "method": intensity_result["method"],
            "reliable": intensity_result["reliable"],
            "reason": intensity_result["reason"],
            "silhouette": intensity_result["silhouette"],
            "segments": intensity_result["segments"],
            "cluster_summary": intensity_result["cluster_summary"],
        },
        "timeline": rows,
        "metadata": {
            "sr": ff.sr,
            "hop_length": ff.hop_length,
            "frame_length": ff.frame_length,
            "n_frames": ff.n_frames,
            "analysis_time_sec": elapsed,
            "stage_sec": stage,
            "implemented_features": implemented,
            "not_yet_implemented": not_yet_implemented,
        },
    }

