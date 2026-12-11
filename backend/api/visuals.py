"""
visuals.py: picture-ready data for the web UI, computed from the audio.

Why this lives on the server: a mel spectrogram is a standard librosa
calculation, and doing it here (instead of a hand-rolled FFT in the
browser) gives correct frequency scaling, a proper decibel range and one
implementation to test. Everything is on the ORIGINAL file's clock
(column 0 = 0 s of the file), the same clock as beats and onsets.
"""

import base64
from typing import Any, Dict, Optional

import librosa
import numpy as np

from analysis.loader import load_audio

SR = 22050
N_MELS = 96
FMAX = 11025
HOP = 512
MAX_COLUMNS = 720
WAVE_BINS = 1200
DB_RANGE = 80.0


def build_visuals(path: str, max_seconds: Optional[float] = None, loaded=None) -> Dict[str, Any]:
    """`loaded`: the same audio already decoded by the caller (22.05 kHz mono, same max_seconds): skips decoding the file a second time."""
    if loaded is None or loaded.sr != SR:
        loaded = load_audio(path, sr=SR, max_seconds=max_seconds)
    y, sr = loaded.y, loaded.sr
    duration = float(len(y)) / sr

    # --- waveform envelope: peak |x| per bin, scaled 0..1 -------------
    n = max(1, len(y) // WAVE_BINS)
    usable = (len(y) // n) * n
    peaks = np.abs(y[:usable]).reshape(-1, n).max(axis=1)
    top = float(peaks.max()) or 1.0
    peaks = np.round(peaks / top, 3)

    # --- mel spectrogram, pooled to at most MAX_COLUMNS columns --------
    S = librosa.feature.melspectrogram(y=y, sr=sr, n_fft=2048, hop_length=HOP,
                                       n_mels=N_MELS, fmax=FMAX)
    group = max(1, int(np.ceil(S.shape[1] / MAX_COLUMNS)))
    cols = (S.shape[1] // group) * group
    if cols == 0:
        cols, group = S.shape[1], 1
    pooled = S[:, :cols].reshape(S.shape[0], cols // group, group).mean(axis=2)
    db = librosa.power_to_db(pooled, ref=np.max, top_db=DB_RANGE)       # -80..0
    q = np.clip((db + DB_RANGE) / DB_RANGE * 255.0, 0, 255).astype(np.uint8)
    seconds_per_column = group * HOP / sr

    return {
        "spectrogram": {
            "n_mels": int(q.shape[0]),
            "columns": int(q.shape[1]),
            "fmax": FMAX,
            "seconds_per_column": float(seconds_per_column),
            "db_range": DB_RANGE,
            "freqs": [round(float(f), 1) for f in librosa.mel_frequencies(N_MELS, fmin=0.0, fmax=FMAX)],
            "encoding": "uint8 column-major base64 (each column = n_mels values, low to high frequency)",
            "data": base64.b64encode(np.ascontiguousarray(q.T).tobytes()).decode("ascii"),
        },
        "waveform": {"duration": duration, "bins": int(len(peaks)), "peaks": peaks.tolist()},
    }
