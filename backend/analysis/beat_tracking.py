"""
beat_tracking.py — real BPM + beat tracking via librosa.beat.beat_track
(Milestone 2).

BPM is only reported when at least MIN_BEATS beats were found with a
positive tempo. Otherwise reliable=False and bpm/confidence are None —
there is no guessed fallback value.

`confidence` is a disclosed heuristic, NOT a probability: how regular the
spacing between detected beats is, 1 / (1 + coefficient_of_variation) of
the inter-beat intervals.
"""

from dataclasses import dataclass, field
from typing import List, Optional

import numpy as np
import librosa

MIN_BEATS = 4
METHOD = "librosa.beat.beat_track"


@dataclass
class BeatResult:
    bpm: Optional[float]
    beat_times: List[float] = field(default_factory=list)
    confidence: Optional[float] = None
    reliable: bool = False
    method: str = METHOD
    pulse_strength: Optional[float] = None


SILENT_EDGE_RMS = 0.02   # of the song's loudest 1-second RMS


def _drop_silent_edges(y, sr, beat_times: List[float]) -> List[float]:
    """Remove leading and trailing beats that sit in (near) silence; beats inside the song are never touched."""
    if not beat_times:
        return beat_times
    hop = 512
    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=hop)[0]
    if rms.size == 0:
        return beat_times
    win = max(1, int(sr / hop))
    smooth = np.convolve(rms, np.ones(win) / win, mode="same")
    floor = SILENT_EDGE_RMS * float(np.max(smooth))

    def quiet(t: float) -> bool:
        i = min(len(smooth) - 1, max(0, int(t * sr / hop)))
        return bool(smooth[i] < floor)

    lo, hi = 0, len(beat_times)
    while lo < hi and quiet(beat_times[lo]):
        lo += 1
    while hi > lo and quiet(beat_times[hi - 1]):
        hi -= 1
    return beat_times[lo:hi]


def _unreliable() -> BeatResult:
    return BeatResult(bpm=None, beat_times=[], confidence=None, reliable=False)


def estimate_bpm(y: np.ndarray, sr: int, onset_envelope: Optional[np.ndarray] = None) -> BeatResult:
    """`onset_envelope`: the plain (mean-aggregated) onset-strength curve of the same audio at hop 512, when the caller already has it; the
    pulse test then does not compute it again (a full mel spectrogram). beat_track needs its own median-aggregated curve, so it still
    computes that itself: passing this one to it would change the beats."""
    if y is None or len(y) < 2:
        return _unreliable()
    try:
        # trim=False (V7.1): librosa's default trim=True deletes beats at the start and END of the song whose onset strength is
        # below the song's average. A held, drum-light vocal climax at the end of a song was losing its whole beat grid that
        # way (measured: 70 % of the beats of a test song), and with it its notes. Truly silent edges are removed below instead.
        tempo, beat_times = librosa.beat.beat_track(y=y, sr=sr, units="time", trim=False)
        bpm = float(np.atleast_1d(tempo)[0])
        beat_times = sorted(float(t) for t in np.atleast_1d(beat_times))
        beat_times = _drop_silent_edges(y, sr, beat_times)
    except Exception:
        return _unreliable()

    if len(beat_times) < MIN_BEATS or not np.isfinite(bpm) or bpm <= 0:
        return _unreliable()

    intervals = np.diff(beat_times)
    mean_iv = float(np.mean(intervals))
    if mean_iv <= 0:
        return _unreliable()
    cv = float(np.std(intervals) / mean_iv)
    confidence = float(min(1.0, max(0.0, 1.0 / (1.0 + cv))))

    return BeatResult(
        bpm=bpm,
        beat_times=beat_times,
        confidence=confidence,
        reliable=True,
        pulse_strength=_pulse_strength(y, sr, bpm, onset_envelope),
    )


PULSE_HOP = 512


def _pulse_strength(y: np.ndarray, sr: int, bpm: float, onset_envelope: Optional[np.ndarray] = None) -> Optional[float]:
    """
    How strongly the onset-strength curve repeats at the beat period, 0..1
    (normalised autocorrelation at lag = 60/bpm seconds).

    This is a better "is there a steady pulse?" test than `confidence`:
    beat_track's dynamic programming forces evenly spaced beats even on
    music with no pulse, so interval regularity stays high for random
    clicks (0.93 on a test clip) while this value drops to ~0.04. On three
    real songs it was 0.29-0.67. The front end switches to an onset-based
    chart below 0.15; that cut-off is based on those few examples only.
    """
    try:
        env = onset_envelope if onset_envelope is not None else librosa.onset.onset_strength(y=y, sr=sr, hop_length=PULSE_HOP)
        env = env - float(np.mean(env))
        if len(env) < 8 or not np.any(env):
            return None
        ac = np.correlate(env, env, mode="full")[len(env) - 1:]
        if ac[0] <= 0:
            return None
        ac = ac / ac[0]
        lag = int(round((60.0 / bpm) * sr / PULSE_HOP))
        if lag < 1 or lag + 3 >= len(ac):
            return None
        return float(max(0.0, min(1.0, ac[max(0, lag - 2): lag + 3].max())))
    except Exception:
        return None
