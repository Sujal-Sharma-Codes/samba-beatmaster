"""
conftest.py — synthetic audio fixtures.

Per Milestone 2 rules: synthetic audio here is used ONLY to check that
the code handles input correctly (doesn't crash, returns right shapes/
types, degrades gracefully). No test asserts a specific "correct" BPM or
claims these fixtures represent real music.
"""

import numpy as np
import pytest


@pytest.fixture
def rhythmic_click_track():
    """
    A simple periodic click track at a known, fixed interval — steady
    enough that a beat tracker has a real, unambiguous rhythmic signal
    to work with. This is a MECHANICAL fixture (proves beat tracking runs
    and returns sane types on rhythmic input); it is not a claim that any
    particular BPM is "correct" for real music.
    """
    sr = 22050
    duration = 6.0
    click_interval = 0.5  # a click every 0.5s = clear periodic pulse
    n = int(sr * duration)
    y = np.zeros(n, dtype=np.float32)
    t = 0.0
    while t < duration:
        idx = int(t * sr)
        click_len = int(0.01 * sr)
        end = min(idx + click_len, n)
        y[idx:end] = 0.9
        t += click_interval
    return y, sr


@pytest.fixture
def silence():
    sr = 22050
    return np.zeros(int(sr * 2.0), dtype=np.float32), sr


@pytest.fixture
def white_noise():
    sr = 22050
    rng = np.random.default_rng(42)
    return (0.3 * rng.standard_normal(int(sr * 3.0))).astype(np.float32), sr


@pytest.fixture
def click_track_wav_file(tmp_path, rhythmic_click_track):
    import soundfile as sf
    y, sr = rhythmic_click_track
    path = tmp_path / "click_track.wav"
    sf.write(str(path), y, sr)
    return str(path)


@pytest.fixture(scope="session")
def synthetic_loop(tmp_path_factory):
    """Synthetic samba-style loop at a KNOWN 100 BPM with 1.5 s of leading
    silence. Used to test that beat times line up with the original file's
    clock (the trim-offset fix) — not as a musical-accuracy benchmark."""
    from synth.demo_audio import make_loop, write_wav
    loop = make_loop(100, 30.0, 1.5)
    path = tmp_path_factory.mktemp("synth") / "loop100.wav"
    write_wav(str(path), loop)
    return loop, str(path)


@pytest.fixture(scope="session")
def synthetic_result(synthetic_loop):
    from analysis.pipeline import analyze_song
    _loop, path = synthetic_loop
    return analyze_song(path, "loop100")
