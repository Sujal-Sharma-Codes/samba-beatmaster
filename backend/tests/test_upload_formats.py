"""Websites serve MP3 as 'audio/mpeg', so downloads are named .mpeg / .mpga / .mp2 and nobody should have to convert them by hand.
MP3 bytes under any name stay MP3; other formats (MPEG video, MP2, ...) are analysed and kept as a lossless FLAC the browser can play."""
import os
import subprocess

import imageio_ffmpeg
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

import api.app as appmod
from analysis.loader import looks_like_mp3
from api.library import Library

DEMO_WAV = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "audio", "demo_synthetic_100bpm.wav")
FF = imageio_ffmpeg.get_ffmpeg_exe()


def ff(*args):
    subprocess.run([FF, "-y", "-v", "error", *args], check=True)


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(appmod, "library", Library(str(tmp_path / "lib")))
    return TestClient(appmod.app)


@pytest.fixture(scope="module")
def media(tmp_path_factory):
    d = tmp_path_factory.mktemp("media")
    ff("-i", DEMO_WAV, "-t", "20", "-b:a", "128k", str(d / "a.mp3"))
    ff("-i", DEMO_WAV, "-t", "20", "-c:a", "mp2", str(d / "a.mp2"))
    ff("-f", "lavfi", "-i", "testsrc=size=160x120:rate=25", "-i", DEMO_WAV, "-t", "20", "-c:v", "mpeg1video", "-c:a", "mp2", "-f", "mpeg", str(d / "v.mpg"))
    return d


def upload(client, path, name):
    with open(path, "rb") as f:
        return client.post("/api/analyze/upload", files={"file": (name, f)})


def stored(client, lid):
    return sorted(os.listdir(os.path.join(appmod.library.root, lid)))


def test_sniffing(media):
    assert looks_like_mp3((media / "a.mp3").read_bytes())
    assert not looks_like_mp3((media / "v.mpg").read_bytes())          # MPEG program stream (video)
    assert not looks_like_mp3((media / "a.mp2").read_bytes())          # MPEG Layer II
    assert not looks_like_mp3(b"RIFF....WAVE" + b"\x00" * 100)
    assert not looks_like_mp3(b"")


@pytest.mark.parametrize("name", ["song.mpeg", "song.mpga", "song.MPEG", "song", "song.mp2"])
def test_mp3_bytes_under_an_mpeg_name_are_kept_as_mp3(client, media, name):
    r = upload(client, media / "a.mp3", name)
    assert r.status_code == 200, r.text
    lid = r.json()["library_id"]
    assert "audio.mp3" in stored(client, lid) and not [f for f in stored(client, lid) if f.startswith("audio.") and f != "audio.mp3"]
    assert abs(r.json()["song"]["duration"] - 20) < 1.0
    assert client.get(f"/api/library/{lid}/audio").status_code == 200


@pytest.mark.parametrize("name,src", [("clip.mpg", "v.mpg"), ("clip.mpeg", "v.mpg"), ("clip.mp2", "a.mp2")])
def test_other_mpeg_files_are_analysed_and_kept_as_flac(client, media, name, src):
    r = upload(client, media / src, name)
    assert r.status_code == 200, r.text
    lid = r.json()["library_id"]
    assert [f for f in stored(client, lid) if f.startswith("audio.")] == ["audio.flac"]
    assert r.json()["tempo"]["bpm"] > 0
    audio = client.get(f"/api/library/{lid}/audio")
    assert audio.status_code == 200
    p = media / "served.flac"
    p.write_bytes(audio.content)
    info = sf.info(str(p))
    assert abs(info.duration - r.json()["song"]["duration"]) < 0.5      # the file played in the browser is as long as what was analysed


def test_the_same_mpeg_file_uploaded_again_is_a_cache_hit(client, media):
    a = upload(client, media / "v.mpg", "one.mpeg").json()
    b = upload(client, media / "v.mpg", "two.mpg").json()
    assert a["library_id"] == b["library_id"] and b["metadata"]["cache_hit"] is True
    assert [f for f in stored(client, a["library_id"]) if f.startswith("audio.")] == ["audio.flac"]


def test_random_header_like_bytes_do_not_make_a_file_an_mp3():
    junk = (b"\x00\x00\x01\xba" + b"\xff\xfb\x90\x00" * 3 + bytes(range(256)) * 8)         # looks like a header, but no frames line up
    assert not looks_like_mp3(junk)
    one = b"\xff\xfb\x90\x00" + bytes(2000)
    assert not looks_like_mp3(one)


def test_every_mp3_encoding_is_recognised(tmp_path):
    for i, args in enumerate((["-b:a", "128k"], ["-b:a", "320k"], ["-q:a", "2"], ["-ar", "22050", "-b:a", "64k"], ["-ac", "1", "-b:a", "96k"])):
        out = tmp_path / f"m{i}.mp3"
        ff("-i", DEMO_WAV, "-t", "5", *args, str(out))
        assert looks_like_mp3(out.read_bytes()), args
        assert looks_like_mp3(b"\x00" * 300 + out.read_bytes()), args                       # junk in front
