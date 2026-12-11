"""V7.1 speed work must not change a single analysis value: sharing the decoded audio and the onset envelope is an optimisation only."""
import numpy as np
import librosa
import soundfile as sf

from analysis.loader import load_audio
from analysis.pipeline import analyze_song
from analysis import beat_tracking
from api.visuals import build_visuals


def _click_song(tmp_path, seconds=20, bpm=120):
    sr = 22050
    rng = np.random.default_rng(3)
    y = (0.05 * rng.standard_normal(sr * seconds)).astype("float32")
    step = 60.0 / bpm
    for k in range(int(seconds / step)):
        i = int(k * step * sr)
        y[i:i + 600] += np.hanning(600).astype("float32") * 0.8
    p = tmp_path / "clicks.wav"
    sf.write(str(p), y, sr)
    return str(p)


def test_shared_decode_gives_identical_analysis_and_visuals(tmp_path):
    p = _click_song(tmp_path)
    a = analyze_song(p, song_name="x")
    L = load_audio(p)
    b = analyze_song(p, song_name="x", loaded=L)
    for r in (a, b):
        r["metadata"].pop("analysis_time_sec"); r["metadata"].pop("stage_sec")
    assert a == b
    assert build_visuals(p) == build_visuals(p, loaded=L)


def test_pulse_strength_with_a_shared_onset_envelope_is_identical():
    sr = 22050
    rng = np.random.default_rng(5)
    y = (0.05 * rng.standard_normal(sr * 15)).astype("float32")
    for k in range(30):
        y[int(k * 0.5 * sr):int(k * 0.5 * sr) + 500] += 0.8
    env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=512)
    assert beat_tracking.estimate_bpm(y, sr).pulse_strength == beat_tracking.estimate_bpm(y, sr, onset_envelope=env).pulse_strength


def test_the_analysis_reports_where_the_time_went(tmp_path):
    r = analyze_song(_click_song(tmp_path, seconds=12), song_name="x")
    st = r["metadata"]["stage_sec"]
    assert set(st) >= {"decode", "preprocess", "features", "onsets", "beats", "timeline", "intensity"}
    assert all(v >= 0 for v in st.values())
