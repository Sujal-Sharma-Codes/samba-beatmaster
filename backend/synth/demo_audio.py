"""
demo_audio.py — SYNTHETIC samba-style percussion loops with a KNOWN tempo.

These are for validating the code (does the pipeline recover a tempo we
chose? do beat times line up with the audio after silence trimming?).
They are NOT real music and results on them say nothing about accuracy
on real songs. Every file/plot built from them is labelled "synthetic".
"""

from typing import Dict, List

import numpy as np

SR = 22050


def _env(n, decay):
    return np.exp(-np.arange(n) / (decay * SR))


def _surdo_low(n=None):
    n = n or int(0.30 * SR)
    t = np.arange(n) / SR
    return 0.9 * np.sin(2 * np.pi * 62 * t) * _env(n, 0.09)


def _surdo_mid():
    n = int(0.22 * SR)
    t = np.arange(n) / SR
    return 0.7 * np.sin(2 * np.pi * 110 * t) * _env(n, 0.06)


def _caixa(rng):
    n = int(0.08 * SR)
    noise = rng.standard_normal(n)
    # crude high-pass: first difference
    return 0.45 * np.diff(noise, prepend=0.0) * _env(n, 0.025)


def _agogo():
    n = int(0.18 * SR)
    t = np.arange(n) / SR
    s = np.sin(2 * np.pi * 1700 * t) + 0.6 * np.sin(2 * np.pi * 2350 * t)
    return 0.3 * s * _env(n, 0.05)


def make_loop(bpm: float, duration_sec: float = 30.0, lead_silence_sec: float = 1.5,
              seed: int = 0) -> Dict:
    """Returns {"y", "sr", "true_beats", "bpm", "lead_silence_sec"}.
    Pattern: 4/4, 16 steps/bar. surdo grave on beats 2 & 4, surdo médio on
    beats 1 & 3, caixa on every 8th plus a syncopated 16th, agogô on a
    3-3-2 cell. true_beats are the quarter-note times in the FILE's clock
    (i.e. including the leading silence)."""
    rng = np.random.default_rng(seed)
    n_total = int((duration_sec + lead_silence_sec) * SR)
    y = np.zeros(n_total, dtype=np.float64)

    step = 60.0 / bpm / 4.0
    low, mid, agogo = _surdo_low(), _surdo_mid(), _agogo()

    def put(sound, t):
        i = int(round(t * SR))
        if i >= n_total:
            return
        j = min(n_total, i + len(sound))
        y[i:j] += sound[: j - i]

    k = 0
    while True:
        t = lead_silence_sec + k * step
        if t >= lead_silence_sec + duration_sec:
            break
        s = k % 16
        if s in (4, 12):
            put(low, t)
        if s in (0, 8):
            put(mid, t)
        if s % 2 == 0 or s == 7:
            put(_caixa(rng), t)
        if s in (0, 3, 6, 10, 13):
            put(agogo, t)
        k += 1

    peak = np.max(np.abs(y))
    if peak > 0:
        y = 0.9 * y / peak
    beat_dt = 60.0 / bpm
    true_beats: List[float] = list(np.arange(
        lead_silence_sec, lead_silence_sec + duration_sec, beat_dt))
    return {"y": y.astype(np.float32), "sr": SR, "true_beats": true_beats,
            "bpm": float(bpm), "lead_silence_sec": float(lead_silence_sec)}


def write_wav(path: str, loop: Dict) -> str:
    import soundfile as sf
    sf.write(path, loop["y"], loop["sr"], subtype="PCM_16")
    return path
