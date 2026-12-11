import base64
import os

import numpy as np
import pytest
from fastapi.testclient import TestClient

import api.app as appmod
from api.library import Library
from api.visuals import build_visuals

DEMO_WAV = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                        "data", "audio", "demo_synthetic_100bpm.wav")


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(appmod, "library", Library(str(tmp_path / "lib")))
    return TestClient(appmod.app)


def test_visuals_shape_and_range():
    v = build_visuals(DEMO_WAV)
    s = v["spectrogram"]
    raw = base64.b64decode(s["data"])
    assert len(raw) == s["n_mels"] * s["columns"]
    assert s["columns"] <= 720 and len(s["freqs"]) == s["n_mels"]
    arr = np.frombuffer(raw, dtype=np.uint8)
    assert arr.max() == 255 and arr.min() < 255
    w = v["waveform"]
    assert w["bins"] == len(w["peaks"]) and max(w["peaks"]) <= 1.0


def test_demo_registered_in_library(client):
    items = client.get("/api/library").json()["items"]
    assert items[0]["id"] == "demo" and items[0]["builtin"]
    got = client.get("/api/library/demo").json()
    assert "visuals" in got["analysis"]
    assert client.get("/api/library/demo/audio").status_code == 200


def test_upload_is_stored_cached_and_deletable(client):
    with open(DEMO_WAV, "rb") as f:
        raw = f.read()
    r1 = client.post("/api/analyze/upload", files={"file": ("tone.wav", raw, "audio/wav")})
    assert r1.status_code == 200
    lid = r1.json()["library_id"]
    assert r1.json()["metadata"]["cache_hit"] is False
    r2 = client.post("/api/analyze/upload", files={"file": ("tone.wav", raw, "audio/wav")})
    assert r2.json()["metadata"]["cache_hit"] is True
    assert client.get(f"/api/library/{lid}/audio").status_code == 200
    # score keeps the best only
    client.post(f"/api/library/{lid}/score", json={"score": 500, "accuracy": 70.0, "grade": "B"})
    m = client.post(f"/api/library/{lid}/score", json={"score": 100, "accuracy": 40.0, "grade": "D"}).json()
    assert m["best_score"] == 500 and m["best_grade"] == "B"
    assert client.delete(f"/api/library/{lid}").status_code == 200
    assert client.get(f"/api/library/{lid}").status_code == 404


def test_bad_ids_and_demo_protected(client):
    assert client.get("/api/library/..%2Fetc").status_code == 404
    assert client.get("/api/library/nothere0000000000").status_code == 404
    client.get("/api/library")
    assert client.delete("/api/library/demo").status_code == 400


def test_corrupt_upload_leaves_no_residue(client):
    r = client.post("/api/analyze/upload", files={"file": ("x.mp3", b"not audio at all" * 50, "audio/mpeg")})
    assert r.status_code in (400, 500)
    assert [i for i in client.get("/api/library").json()["items"] if not i["builtin"]] == []


def test_ffmpeg_fallback_decodes_when_librosa_fails(monkeypatch):
    import librosa
    from analysis import loader

    def boom(*a, **k):
        raise RuntimeError("simulated decoder failure")

    monkeypatch.setattr(librosa, "load", boom)
    out = loader.load_audio(DEMO_WAV, max_seconds=5)
    assert out.sr == 22050 and 4.5 < out.duration_sec < 5.5


def test_m4a_upload_works(client, tmp_path):
    import subprocess
    import imageio_ffmpeg
    m4a = str(tmp_path / "clip.m4a")
    r = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-y", "-i", DEMO_WAV, "-c:a", "aac", m4a])
    assert r.returncode == 0
    with open(m4a, "rb") as f:
        resp = client.post("/api/analyze/upload", files={"file": ("clip.m4a", f.read(), "audio/mp4")})
    assert resp.status_code == 200, resp.text
    assert resp.json()["song"]["duration"] > 20


def test_long_song_is_truncated_not_rejected(client, monkeypatch):
    monkeypatch.setattr(appmod, "MAX_ANALYSED_SEC", 12.0)
    with open(DEMO_WAV, "rb") as f:
        raw = f.read()
    resp = client.post("/api/analyze/upload", files={"file": ("long.wav", raw, "audio/wav")})
    assert resp.status_code == 200, resp.text
    song = resp.json()["song"]
    assert song["truncated"] is True and 11 < song["duration"] < 13 and song["full_duration"] > 25


def test_pulse_strength_separates_steady_from_irregular(tmp_path):
    import soundfile as sf
    from analysis.pipeline import analyze_song
    sr = 22050
    rng = np.random.default_rng(3)
    y = np.zeros(sr * 20)
    x = 1.0
    while x < 19:
        i, n = int(x * sr), int(0.06 * sr)
        k = np.arange(n)
        y[i:i + n] += 0.6 * np.exp(-k / (0.012 * sr)) * np.sin(2 * np.pi * rng.uniform(300, 3000) * k / sr)
        x += rng.uniform(0.15, 1.4)
    p = str(tmp_path / "irregular.wav")
    sf.write(p, y.astype(np.float32), sr)
    irregular = analyze_song(p)["tempo"]
    steady = analyze_song(DEMO_WAV)["tempo"]
    assert steady["pulse_strength"] is not None and irregular["pulse_strength"] is not None
    assert steady["pulse_strength"] > 0.15 > irregular["pulse_strength"]


def test_stale_cached_analysis_is_redone_and_keeps_the_players_data(client, tmp_path):
    """V7.1: an analysis from an older contract (old beat tracker) is re-analysed on the next upload; best score and name survive."""
    import json
    from analysis.pipeline import CONTRACT_VERSION
    with open(DEMO_WAV, "rb") as f:
        raw = f.read()
    first = client.post("/api/analyze/upload", files={"file": ("song.wav", raw, "audio/wav")}).json()
    assert first["metadata"]["cache_hit"] is False and first["contract_version"] == CONTRACT_VERSION
    again = client.post("/api/analyze/upload", files={"file": ("song.wav", raw, "audio/wav")}).json()
    assert again["metadata"]["cache_hit"] is True                                    # current contract: served from the library

    lib = appmod.library
    item = first["library_id"]
    lib.update_meta(item, best_score=1234, best_grade="A", tap_bpm=99.5)
    path = os.path.join(lib.root, item, "analysis.json")
    with open(path, encoding="utf-8") as f:
        old = json.load(f)
    old["contract_version"] = "0.4.0-ds"
    with open(path, "w", encoding="utf-8") as f:
        json.dump(old, f)

    redone = client.post("/api/analyze/upload", files={"file": ("song.wav", raw, "audio/wav")}).json()
    assert redone["metadata"]["cache_hit"] is False and redone["contract_version"] == CONTRACT_VERSION
    meta = lib.meta(item)
    assert (meta["best_score"], meta["best_grade"], meta["tap_bpm"]) == (1234, "A", 99.5)
