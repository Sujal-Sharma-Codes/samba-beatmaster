"""
onset_detection.py — real onset detection (Milestone 2).

Two separate outputs, kept distinct from features.spectral_flux:
- onset_strength_envelope: continuous per-frame envelope
  (librosa.onset.onset_strength)
- onset_times: discrete peak-picked timestamps (librosa.onset.onset_detect)

No musical labeling happens here (kick vs vocal etc.).
"""

from dataclasses import dataclass, field
from typing import List

import numpy as np
import librosa

METHOD = "librosa.onset.onset_strength + onset_detect"


@dataclass
class OnsetResult:
    onset_times: List[float] = field(default_factory=list)
    onset_strength_envelope: List[float] = field(default_factory=list)
    frame_times: List[float] = field(default_factory=list)
    reliable: bool = False
    method: str = METHOD


def detect_onsets(y: np.ndarray, sr: int, hop_length: int = 512) -> OnsetResult:
    if y is None or len(y) < 2:
        return OnsetResult()
    try:
        env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop_length)
        if len(env) == 0:
            return OnsetResult()
        frames = librosa.onset.onset_detect(
            onset_envelope=env, sr=sr, hop_length=hop_length
        )
        onset_times = [float(t) for t in librosa.frames_to_time(
            frames, sr=sr, hop_length=hop_length)]
        frame_times = [float(t) for t in librosa.frames_to_time(
            np.arange(len(env)), sr=sr, hop_length=hop_length)]
        return OnsetResult(
            onset_times=sorted(onset_times),
            onset_strength_envelope=[float(v) for v in env],
            frame_times=frame_times,
            reliable=True,
        )
    except Exception:
        return OnsetResult()
