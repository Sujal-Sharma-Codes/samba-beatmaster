"""
regression_songs.py: SYNTHETIC songs with a known energy plan, for testing the chart generator (V7.1).

Each song is built from three independent layers, each with its own gain curve, so the TYPE of energy can be controlled:

  kick   a low drum on every beat (the pulse; always on the beat grid)
  perc   caixa (8th notes) plus an agogo cell: many sharp transients -> many onsets
  voice  a SUSTAINED, legato, vocal-like tone (harmonics with a formant bump, vibrato, slow attack, notes that glide into each other).
         It adds a lot of energy and spectral weight but almost no onsets, which is exactly what a held vocal climax looks like.

A section is (name, seconds, kick, perc, voice). Gains ramp linearly over RAMP_S at the section borders, except for sections
marked abrupt=True (a sudden burst). None of this is real music, and nothing here claims to represent any particular song:
the point is that the SAME sections can be played through the real analysis pipeline and the real chart generator and the
resulting note density compared with what the music is doing.
"""

from typing import Dict, List, Tuple

import numpy as np

from . import demo_audio as da

SR = da.SR
BPM = 108.0
RAMP_S = 0.35

Section = Tuple[str, float, float, float, float, bool]   # name, seconds, kick, perc, voice, abrupt


def _sec(name: str, secs: float, kick: float, perc: float, voice: float, abrupt: bool = False) -> Section:
    return (name, secs, kick, perc, voice, abrupt)


# name -> list of sections. The names are the six regression scenarios of the V7.1 brief.
SONGS: Dict[str, List[Section]] = {
    # 1. a conventional song that fades out over its last third
    "fade_out": [
        _sec("intro", 12, 0.40, 0.0, 0.0), _sec("verse", 24, 0.60, 0.40, 0.22), _sec("chorus", 24, 0.80, 0.65, 0.42),
        _sec("fade", 30, 0.0, 0.0, 0.0),            # replaced below by a true linear fade
    ],
    # 2. a very energetic late climax (drums + voice), 80 % of the way into the song
    "late_climax": [
        _sec("intro", 16, 0.25, 0.0, 0.0), _sec("verse", 24, 0.50, 0.30, 0.25), _sec("chorus", 16, 0.75, 0.55, 0.45),
        _sec("break", 10, 0.30, 0.0, 0.12), _sec("climax", 24, 0.95, 0.90, 1.00),
    ],
    # 2b. the SAME climax, early in the song, followed by a calm tail: position must not matter
    "early_climax": [
        _sec("intro", 16, 0.25, 0.0, 0.0), _sec("climax", 24, 0.95, 0.90, 1.00), _sec("tail", 24, 0.50, 0.30, 0.25),
        _sec("break", 10, 0.30, 0.0, 0.12), _sec("tail2", 16, 0.75, 0.55, 0.45),
    ],
    # 3. a held, high-energy vocal passage: strong voice, modest pulse, few onsets (the bug found in play-testing)
    "sustained_vocal": [
        _sec("groove", 30, 0.60, 0.40, 0.0), _sec("calm_vocal", 20, 0.55, 0.0, 0.30), _sec("held_climax", 30, 0.70, 0.0, 1.00),
        _sec("calm_again", 20, 0.55, 0.0, 0.30),
    ],
    # 4. a steady groove with one short, loud instrumental burst
    "sudden_burst": [
        _sec("groove_a", 40, 0.45, 0.35, 0.20), _sec("burst", 3, 1.0, 1.0, 1.0, True), _sec("groove_b", 47, 0.45, 0.35, 0.20),
    ],
    # 5. alternating quiet and loud passages
    "alternating": [
        _sec("quiet1", 15, 0.20, 0.0, 0.10), _sec("loud1", 15, 0.90, 0.80, 0.70), _sec("quiet2", 15, 0.20, 0.0, 0.10),
        _sec("loud2", 15, 0.90, 0.80, 0.70), _sec("quiet3", 15, 0.20, 0.0, 0.10), _sec("loud3", 15, 0.90, 0.80, 0.70),
    ],
    # 6. consistent energy throughout
    "consistent": [_sec("flat", 90, 0.50, 0.40, 0.30)],
}


def _gain_curve(sections: List[Section], n: int, which: int) -> np.ndarray:
    """Per-sample gain of one layer (which = 2 kick, 3 perc, 4 voice), linear ramps between sections."""
    pts_t, pts_g = [0.0], [sections[0][which]]
    t = 0.0
    for name, secs, *_ in sections:
        g, abrupt = sections_gain(sections, name, which)
        t_end = t + secs
        ramp = 0.02 if abrupt else RAMP_S
        pts_t += [t + ramp, t_end - 1e-3]
        pts_g += [g, g]
        t = t_end
    return np.interp(np.arange(n) / SR, pts_t, pts_g)


def sections_gain(sections: List[Section], name: str, which: int):
    for s in sections:
        if s[0] == name:
            return s[which], s[5]
    raise KeyError(name)


def _voice(n: int, gain: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """A legato vocal-like tone: harmonics shaped by two formant bumps, vibrato, notes that glide into each other."""
    scale = np.array([196.0, 220.0, 246.9, 261.6, 293.7, 329.6, 349.2])
    beat = 60.0 / BPM
    f0 = np.zeros(n)
    i, note = 0, 0
    while i < n:
        length = int(beat * rng.choice([2, 3, 4]) * SR)
        f = scale[note % len(scale)] * (2.0 if rng.random() < 0.25 else 1.0)
        f0[i:i + length] = f
        note = (note + int(rng.choice([1, 2, -1, 3]))) % len(scale)
        i += length
    glide = int(0.12 * SR)                                        # legato: smooth the steps between notes (no new "attack")
    f0 = np.convolve(f0, np.ones(glide) / glide, mode="same")
    t = np.arange(n) / SR
    vib = 1.0 + 0.004 * np.sin(2 * np.pi * 5.5 * t)
    phase = 2 * np.pi * np.cumsum(f0 * vib) / SR
    y = np.zeros(n)
    for h in range(1, 17):
        fh = f0 * h
        formant = np.exp(-((fh - 800.0) / 450.0) ** 2) + 0.7 * np.exp(-((fh - 2600.0) / 900.0) ** 2) + 0.12
        y += (formant / h ** 0.6) * np.sin(h * phase)
    am = 0.88 + 0.12 * np.sin(2 * np.pi * 0.35 * t)               # a slow swell, not a pulse
    return y * am * gain / np.max(np.abs(y))


def make_song(name: str, seed: int = 7) -> Dict:
    """{"y", "sr", "bpm", "sections": [(name, start, end)], "true_beats"} for one of SONGS."""
    sections = list(SONGS[name])
    total = sum(s[1] for s in sections)
    n = int((total + 0.5) * SR)
    rng = np.random.default_rng(seed)
    gk, gp, gv = (_gain_curve(sections, n, w) for w in (2, 3, 4))
    if name == "fade_out":                                         # a genuine, smooth fade of every layer over the last 30 s
        fade = np.clip((total - np.arange(n) / SR) / 30.0, 0.0, 1.0) ** 1.3
        last = sections[-2]
        gk = np.where(np.arange(n) / SR >= total - 30.0, last[2] * fade, gk)
        gp = np.where(np.arange(n) / SR >= total - 30.0, last[3] * fade, gp)
        gv = np.where(np.arange(n) / SR >= total - 30.0, last[4] * fade, gv)

    y = np.zeros(n)
    step = 60.0 / BPM / 4.0
    low, mid, agogo = da._surdo_low(), da._surdo_mid(), da._agogo()

    def put(sound, t, g):
        i = int(round(t * SR))
        if i >= n or g <= 1e-4:
            return
        j = min(n, i + len(sound))
        y[i:j] += sound[: j - i] * g

    k = 0
    while k * step < total:
        t = k * step
        gi = min(n - 1, int(t * SR))
        s = k % 16
        if s in (0, 4, 8, 12):                                      # the pulse: a drum on every beat
            put(low if s in (4, 12) else mid, t, gk[gi])
        if s % 2 == 0 or s == 7:
            put(da._caixa(rng), t, gp[gi])
        if s in (0, 3, 6, 10, 13):
            put(agogo, t, gp[gi])
        k += 1
    y += 0.45 * _voice(n, gv, rng)
    y = (0.9 * y / np.max(np.abs(y))).astype(np.float32)

    bounds, t0 = [], 0.0
    for sname, secs, *_ in sections:
        bounds.append((sname, t0, t0 + secs))
        t0 += secs
    return {"y": y, "sr": SR, "bpm": BPM, "sections": bounds, "duration": total,
            "true_beats": list(np.arange(0.0, total, 60.0 / BPM))}
