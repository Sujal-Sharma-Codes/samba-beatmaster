"""A downloaded MP3 with a few damaged samples (NaN / inf) must analyse normally, not fail at 'preprocess'."""
import numpy as np
import pytest

from analysis import loader, preprocessing
from analysis.pipeline import analyze_song


def _song(seconds=20, sr=22050):
    t = np.arange(int(seconds * sr)) / sr
    clicks = (np.sin(2 * np.pi * 2.0 * t) > 0.995).astype(np.float32)
    return (0.3 * np.sin(2 * np.pi * 220 * t) * (1 + clicks * 3)).astype(np.float32)


def test_preprocess_survives_nan_and_inf():
    y = _song(); y[5000:5010] = np.nan; y[9000] = np.inf; y[9001] = -np.inf
    out, off = preprocessing.preprocess_with_offset(y)
    assert np.isfinite(out).all() and len(out) > 0
    assert np.isfinite(preprocessing.preprocess(y)).all()


def test_loader_replaces_damaged_samples(monkeypatch, tmp_path):
    y = _song(); y[100:120] = np.nan
    monkeypatch.setattr(loader.librosa, "load", lambda *a, **k: (y.copy(), 22050))
    monkeypatch.setattr(loader, "_ffmpeg_decode", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("no ffmpeg")))
    la = loader.load_audio(str(tmp_path / "x.mp3"))
    assert np.isfinite(la.y).all() and la.duration_sec == pytest.approx(20, abs=0.1)


def test_full_analysis_of_damaged_audio(monkeypatch, tmp_path):
    y = _song(); y[3000:3050] = np.nan
    la = loader.LoadedAudio(y=y, sr=22050, duration_sec=len(y) / 22050)
    res = analyze_song(str(tmp_path / "x.mp3"), loaded=la)
    assert "tempo" in res and res["metadata"]["n_frames"] > 100
