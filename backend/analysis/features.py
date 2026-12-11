"""
features.py — per-frame feature extraction (Milestone 1).

One STFT is computed and every feature below is derived from it, so all
arrays share the same framing (n_frames, hop_length, timestamps).

Features per frame:
- energy: RMS
- band energy: mean STFT magnitude in 4 coarse frequency bands
  (low / low-mid / high-mid / high). Bands are NOT pre-assigned to any drum.
- spectral_centroid: brightness, in Hz
- spectral_flux: how much the spectrum changed since the previous frame
  (sqrt of summed positive magnitude differences; 0 for the first frame)
"""

from dataclasses import dataclass
from typing import Dict

import numpy as np
import librosa

FRAME_LENGTH = 2048
HOP_LENGTH = 512

BAND_HZ = {
    "low_energy":      (20.0,   250.0),
    "low_mid_energy":  (250.0,  2000.0),
    "high_mid_energy": (2000.0, 6000.0),
    "high_energy":     (6000.0, 16000.0),
}


@dataclass
class FrameFeatures:
    sr: int
    hop_length: int
    frame_length: int
    n_frames: int
    timestamps: np.ndarray
    energy: np.ndarray
    band_energy: Dict[str, np.ndarray]
    spectral_centroid: np.ndarray
    spectral_flux: np.ndarray


def extract_frame_features(
    y: np.ndarray,
    sr: int,
    frame_length: int = FRAME_LENGTH,
    hop_length: int = HOP_LENGTH,
) -> FrameFeatures:
    S = np.abs(librosa.stft(y, n_fft=frame_length, hop_length=hop_length))
    n_frames = S.shape[1]

    energy = librosa.feature.rms(S=S, frame_length=frame_length, hop_length=hop_length)[0]

    freqs = librosa.fft_frequencies(sr=sr, n_fft=frame_length)
    band_energy = {}
    for name, (lo, hi) in BAND_HZ.items():
        mask = (freqs >= lo) & (freqs < hi)
        if mask.any():
            band_energy[name] = S[mask, :].mean(axis=0)
        else:
            band_energy[name] = np.zeros(n_frames)

    centroid = librosa.feature.spectral_centroid(S=S, sr=sr)[0]

    diff = np.diff(S, axis=1)
    flux = np.sqrt((np.maximum(diff, 0.0) ** 2).sum(axis=0))
    flux = np.concatenate([[0.0], flux])

    timestamps = librosa.frames_to_time(
        np.arange(n_frames), sr=sr, hop_length=hop_length
    )

    return FrameFeatures(
        sr=int(sr),
        hop_length=int(hop_length),
        frame_length=int(frame_length),
        n_frames=int(n_frames),
        timestamps=timestamps,
        energy=energy,
        band_energy=band_energy,
        spectral_centroid=centroid,
        spectral_flux=flux,
    )
