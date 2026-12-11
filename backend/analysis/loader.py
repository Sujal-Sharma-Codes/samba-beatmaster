"""
loader.py — audio decoding and cheap duration probing.

load_audio() returns mono float32 audio at a fixed sample rate so every
downstream stage (preprocessing, features, beats, onsets) sees the same
sr. probe_duration() reads only file metadata/headers where possible, so
the API can reject over-long uploads before paying for full analysis.
"""

from dataclasses import dataclass
from typing import Optional

import os

import logging
import numpy as np
import librosa

TARGET_SR = 22050


@dataclass
class LoadedAudio:
    y: np.ndarray
    sr: int
    duration_sec: float

log = logging.getLogger(__name__)


def _ffmpeg_decode(path: str, sr: int, max_seconds: Optional[float]) -> np.ndarray:
    """Fallback decoder: a bundled ffmpeg (pip package imageio-ffmpeg) -> mono float32 at sr.

    Used when librosa/soundfile cannot read a file (typically M4A/AAC and some MP3 variants),
    so every common format goes through the same path on any computer.
    """
    import subprocess
    import imageio_ffmpeg

    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(sr)]
    if max_seconds:
        cmd += ["-t", str(max_seconds)]
    cmd += ["-f", "f32le", "-"]
    out = subprocess.run(cmd, capture_output=True, timeout=300)
    if out.returncode != 0 or not out.stdout:
        raise ValueError("ffmpeg could not decode this file: " + out.stderr.decode("utf-8", "ignore")[:200])
    return np.frombuffer(out.stdout, dtype=np.float32).copy()


# Formats every browser decodes reliably (the game plays the stored file through the browser, so this is what may stay as uploaded).
BROWSER_SAFE_EXT = {"mp3", "wav", "flac", "ogg", "m4a"}


_MP3_BITRATES = {  # kbit/s, Layer III: MPEG-1 and MPEG-2/2.5
    1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
}
_MP3_RATES = {3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000]}   # keyed by the 2 version bits


def _mp3_frame(raw: bytes, i: int):
    """(frame length, version bits, sample-rate index) if a valid MPEG audio Layer III frame header starts at i, else None."""
    if i + 4 > len(raw) or raw[i] != 0xFF or (raw[i + 1] & 0xE0) != 0xE0:
        return None
    ver, layer = (raw[i + 1] >> 3) & 3, (raw[i + 1] >> 1) & 3
    br, sr = raw[i + 2] >> 4, (raw[i + 2] >> 2) & 3
    if ver == 1 or layer != 1 or br in (0, 15) or sr == 3:                # reserved version, not Layer III, free/bad bitrate, bad rate
        return None
    kbps = _MP3_BITRATES[1 if ver == 3 else 2][br]
    rate = _MP3_RATES[ver][sr]
    pad = (raw[i + 2] >> 1) & 1
    length = (144 * kbps * 1000 // rate if ver == 3 else 72 * kbps * 1000 // rate) + pad
    return (length, ver, sr) if length > 4 else None


def looks_like_mp3(raw: bytes) -> bool:
    """True for MP3 bytes: an ID3 tag, or a run of MPEG audio Layer III frames that line up (each header is exactly one frame length after the
    previous one, with the same version and sample rate). One header-like byte pair is not enough: MPEG video and other binary data contain
    those by chance. Websites serve MP3 as 'audio/mpeg', so the file is often called .mpeg / .mpga / .mp2 / nothing at all."""
    if raw[:3] == b"ID3":
        return True
    for i in range(min(len(raw) - 4, 8192)):                              # tolerate a little junk before the first frame
        f = _mp3_frame(raw, i)
        if not f:
            continue
        pos, n = i, 1
        while n < 4:
            nxt = _mp3_frame(raw, pos + f[0])
            if not nxt or nxt[1:] != f[1:]:
                break
            pos, f, n = pos + f[0], nxt, n + 1
        if n >= 4:
            return True
    return False


def transcode_to_flac(src: str, dst: str) -> None:
    """Lossless FLAC copy of the audio of any file ffmpeg can read (MPEG video, MP2, WMA, AAC, Opus, ...), so the browser can play what was analysed."""
    import subprocess
    import imageio_ffmpeg

    out = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-v", "error", "-i", src, "-vn", "-c:a", "flac", dst],
                         capture_output=True, timeout=600)
    if out.returncode != 0 or not os.path.exists(dst) or os.path.getsize(dst) == 0:
        raise ValueError("ffmpeg could not convert this file: " + out.stderr.decode("utf-8", "ignore")[:200])


def load_audio(path: str, sr: int = TARGET_SR, max_seconds: Optional[float] = None) -> LoadedAudio:
    """Decode to mono float32 at sr; only the first max_seconds are read when given."""
    try:
        y, sr_out = librosa.load(path, sr=sr, mono=True, duration=max_seconds)
    except Exception:
        y, sr_out = _ffmpeg_decode(path, sr, max_seconds), sr
    if y is None or len(y) == 0:
        raise ValueError("decoded audio is empty")
    y = np.asarray(y, dtype=np.float32)
    if not np.isfinite(y).all():
        # Some downloaded MP3 / MPEG files decode with damaged frames (NaN / inf samples), which later stops the analysis.
        # First try the other decoder; if the damage is still there, silence just those samples (never invent audio).
        try:
            alt = np.asarray(_ffmpeg_decode(path, sr, max_seconds), dtype=np.float32)
            if len(alt) and np.isfinite(alt).all():
                y, sr_out = alt, sr
        except Exception:
            pass
        bad = int((~np.isfinite(y)).sum())
        if bad:
            log.warning("%s: %d damaged samples replaced by silence", path, bad)
            y = np.nan_to_num(y, nan=0.0, posinf=0.0, neginf=0.0)
    return LoadedAudio(y=y, sr=int(sr_out), duration_sec=float(len(y) / sr_out))


def probe_duration(path: str) -> float:
    try:
        return float(librosa.get_duration(path=path))
    except Exception:
        return float(len(_ffmpeg_decode(path, 8000, None)) / 8000.0)
