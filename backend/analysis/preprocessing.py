"""
preprocessing.py — cleanup applied to the raw waveform before feature
extraction. Deliberately minimal and deliberately real: every operation
here actually changes the signal that gets analyzed, nothing here is
cosmetic or fake.
"""

import numpy as np
import librosa


def trim_silence(y: np.ndarray, top_db: float = 30.0) -> np.ndarray:
    """Trim leading/trailing near-silence so the timeline doesn't start
    with several seconds of near-zero energy from a fade-in or an intro
    of true silence."""
    trimmed, _ = librosa.effects.trim(y, top_db=top_db)
    return trimmed if len(trimmed) > 0 else y


def trim_silence_with_offset(y: np.ndarray, top_db: float = 30.0):
    """Same trim as trim_silence(), but ALSO returns how many samples were
    cut from the START. Every timestamp measured on the trimmed audio must
    have this offset added back to line up with the original file — without
    it, a song with 1.5 s of leading silence would have every beat reported
    1.5 s too early relative to the audio the player actually hears."""
    trimmed, (start, _end) = librosa.effects.trim(y, top_db=top_db)
    if len(trimmed) == 0:
        return y, 0
    return trimmed, int(start)


def peak_normalize(y: np.ndarray) -> np.ndarray:
    """Scale so the loudest sample hits ~1.0. This makes RMS/energy values
    comparable across songs that were mastered at different loudness —
    without this, "energy" would mostly just measure the source file's
    volume rather than the music's actual dynamics."""
    peak = float(np.max(np.abs(y))) if len(y) else 0.0
    if peak < 1e-8:
        return y
    return y / peak


def preprocess(y: np.ndarray, top_db: float = 30.0) -> np.ndarray:
    y = trim_silence(_finite(y), top_db=top_db)
    y = peak_normalize(y)
    return y


def _finite(y: np.ndarray) -> np.ndarray:
    """Never let a stray NaN / inf sample (damaged decode) stop the whole analysis."""
    return y if np.isfinite(y).all() else np.nan_to_num(y, nan=0.0, posinf=0.0, neginf=0.0)


def preprocess_with_offset(y: np.ndarray, top_db: float = 30.0):
    """preprocess() plus the leading-trim offset in samples. Used by the
    pipeline so beat/onset/timeline times can be mapped back to the
    original file's clock."""
    y, offset_samples = trim_silence_with_offset(_finite(y), top_db=top_db)
    y = peak_normalize(y)
    return y, offset_samples
