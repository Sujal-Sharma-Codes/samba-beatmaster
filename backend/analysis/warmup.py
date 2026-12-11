"""
warmup.py: run one short synthetic analysis so everything slow happens now and not during the first player's upload:
importing scipy / scikit-learn / pandas, planning the FFTs, and (the big one) compiling librosa's numba code into the on-disk cache.
Used by the API server (background thread at start-up) and by scripts/warm_cache.py (run by run_web.bat before the servers start).
"""
import os
import tempfile
import time


def warm_up() -> float:
    """Seconds it took. Raises on failure; callers decide whether that matters."""
    import numpy as np
    import soundfile as sf
    from analysis.pipeline import analyze_song
    from api.visuals import build_visuals
    t0 = time.time()
    sr = 22050
    n = sr * 12
    rng = np.random.default_rng(1)
    y = (0.05 * rng.standard_normal(n)).astype("float32")
    for k in range(12 * 2):                                          # a click every half second (120 BPM)
        i = int(k * 0.5 * sr)
        y[i:i + 400] += np.hanning(400).astype("float32") * 0.8
    fd, path = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        sf.write(path, y, sr)
        analyze_song(path, song_name="warm-up")
        build_visuals(path)
    finally:
        os.remove(path)
    return time.time() - t0
