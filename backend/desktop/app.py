"""Samba Beatmaster — one-window desktop application (Pygame).

Run from backend/:
    python -m desktop.app

Flow: Load -> Analysis -> Play -> Results.
The app reuses analysis.pipeline.analyze_song and game.core.build_chart /
GameSession. No Streamlit, browser, network connection, or HTML is required.

Controls
--------
LOAD: Browse or drop an audio file onto the window.
ANALYSIS: click the tempo-grid and difficulty buttons; Enter starts play.
PLAY: A/S/D/F hit the lanes, SPACE pauses/resumes, C toggles beat-clicks,
      ESC returns to analysis. +/- adjusts input latency in 5 ms steps.
RESULTS: R replays, L loads another song, ESC returns to analysis.
"""

from __future__ import annotations

import argparse
import copy
import json
import math
import os
import queue
import re
import sys
import threading
import time
from bisect import bisect_left, bisect_right
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd

# Permit both `python -m desktop.app` from backend/ and direct execution.
BACKEND_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_ROOT not in sys.path:
    sys.path.insert(0, BACKEND_ROOT)

from analysis.pipeline import AnalysisError, analyze_song
from game.core import (
    ChartError,
    DIFFICULTIES,
    GameSession,
    LANE_KEYS,
    LANE_LABELS,
    LANES,
    build_chart,
)

APP_TITLE = "Samba Beatmaster — Music Analysis & Rhythm Game"
WINDOW_W, WINDOW_H = 1360, 860
FPS = 120
AUDIO_EXTENSIONS = {".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aiff", ".aif"}
TEMPO_MULTIPLIERS = (0.5, 1.0, 2.0)
LANE_COLORS = [(232, 91, 76), (242, 158, 76), (236, 196, 83), (75, 184, 154)]
INTENSITY_COLORS = {
    "LOW": (43, 83, 104),
    "MEDIUM": (142, 105, 45),
    "HIGH": (145, 63, 71),
}
BG = (12, 17, 25)
PANEL = (22, 30, 42)
PANEL_2 = (29, 39, 53)
INK = (238, 243, 247)
MUTED = (151, 166, 184)
ACCENT = (98, 190, 170)
GOLD = (241, 191, 79)
RED = (230, 93, 87)
GREEN = (86, 190, 132)


# ---------------------------------------------------------------------------
# Pure helpers — separately tested, safe to import without Pygame.
# ---------------------------------------------------------------------------
def scale_beat_times(beats: Sequence[float], multiplier: float) -> List[float]:
    """Build a half/normal/double beat grid without copying the full analysis."""
    if multiplier not in TEMPO_MULTIPLIERS:
        raise ValueError(f"multiplier must be one of {TEMPO_MULTIPLIERS}")
    ordered = sorted(float(b) for b in beats)
    if multiplier == 0.5:
        return ordered[::2]
    if multiplier == 2.0:
        expanded: List[float] = []
        for i, beat in enumerate(ordered[:-1]):
            expanded.append(beat)
            nxt = ordered[i + 1]
            if nxt > beat:
                expanded.append((beat + nxt) / 2.0)
        if ordered:
            expanded.append(ordered[-1])
        return expanded
    return ordered


def apply_tempo_multiplier(result: Dict[str, Any], multiplier: float) -> Dict[str, Any]:
    """Return a copied analysis with an explicit half/normal/double beat grid.

    0.5x keeps every second detected beat. 2x inserts a midpoint between
    neighbouring detected beats. Existing beat phase and local timing are
    preserved; this does not re-run beat detection or claim a corrected truth.
    """
    if multiplier not in TEMPO_MULTIPLIERS:
        raise ValueError(f"multiplier must be one of {TEMPO_MULTIPLIERS}")
    adjusted = copy.deepcopy(result)
    adjusted["beats"] = scale_beat_times(adjusted.get("beats", []), multiplier)
    bpm = adjusted.get("tempo", {}).get("bpm")
    if bpm is not None:
        adjusted["tempo"]["bpm"] = float(bpm) * multiplier
    adjusted["tempo"]["desktop_grid_multiplier"] = multiplier
    return adjusted


def intensity_at(segments: Sequence[Dict[str, Any]], song_time: float) -> str:
    """Return the intensity label active at song_time, or MEDIUM as fallback."""
    for segment in segments or []:
        if float(segment.get("start", 0.0)) <= song_time < float(segment.get("end", 0.0)):
            return str(segment.get("label", "MEDIUM")).upper()
    return "MEDIUM"


def _safe_song_slug(name: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9_-]+", "_", name).strip("_")
    return (slug[:48] or "song").lower()


def _save_desktop_session(session: GameSession, sessions_dir: str) -> str:
    """Persist a real desktop-play session without overwriting same-second logs."""
    os.makedirs(sessions_dir, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    path = os.path.join(
        sessions_dir,
        f"desktop_{_safe_song_slug(session.song)}_{session.difficulty}_{stamp}.csv",
    )
    session.log_dataframe().to_csv(path, index=False)
    return path


def _waveform_peaks(y: np.ndarray, width: int) -> Tuple[np.ndarray, np.ndarray]:
    """Min/max waveform envelope with one vertical line per horizontal pixel."""
    if len(y) == 0 or width <= 0:
        return np.zeros(0), np.zeros(0)
    chunk = max(1, int(math.ceil(len(y) / width)))
    mins, maxs = [], []
    for start in range(0, len(y), chunk):
        block = y[start:start + chunk]
        if len(block):
            mins.append(float(np.min(block)))
            maxs.append(float(np.max(block)))
    return np.asarray(mins), np.asarray(maxs)


def _series_sample(values: Sequence[float], max_points: int) -> np.ndarray:
    arr = np.asarray(values, dtype=float)
    if len(arr) <= max_points:
        return arr
    indices = np.linspace(0, len(arr) - 1, max_points).astype(int)
    return arr[indices]


# ---------------------------------------------------------------------------
# Audio loading and analysis worker
# ---------------------------------------------------------------------------
def _mel_spectrogram_rgb(y: np.ndarray, sr: int) -> np.ndarray:
    """Create a compact time-by-frequency RGB preview from a real mel spectrogram."""
    import librosa
    mel = librosa.feature.melspectrogram(
        y=y, sr=sr, n_fft=1024, hop_length=256, n_mels=64, power=2.0
    )
    db = librosa.power_to_db(mel, ref=np.max)
    strength = np.clip((db + 75.0) / 75.0, 0.0, 1.0)
    stops = np.array([0.0, 0.22, 0.48, 0.74, 1.0], dtype=np.float32)
    palette = np.array([
        [8, 5, 22], [58, 24, 95], [153, 42, 110],
        [231, 104, 65], [255, 220, 130],
    ], dtype=np.float32)
    rgb = np.stack([
        np.interp(strength, stops, palette[:, channel])
        for channel in range(3)
    ], axis=-1).astype(np.uint8)
    # Surface convention is x=time, y=frequency; high frequencies at top.
    return np.ascontiguousarray(np.transpose(rgb[::-1, :, :], (1, 0, 2)))


def _analyse_file(path: str) -> Dict[str, Any]:
    """Run the shared pipeline and prepare a compact waveform for drawing."""
    result = analyze_song(path, song_name=Path(path).stem)
    try:
        import librosa
        y, sr = librosa.load(path, sr=11025, mono=True)
    except Exception as exc:
        raise RuntimeError(f"Analysis completed, but waveform decoding failed: {exc}") from exc
    spectrogram_rgb = _mel_spectrogram_rgb(y, int(sr))
    return {
        "result": result,
        "waveform": y.astype(np.float32),
        "waveform_sr": int(sr),
        "spectrogram_rgb": spectrogram_rgb,
    }


# ---------------------------------------------------------------------------
# Pygame UI helpers
# ---------------------------------------------------------------------------
def _draw_text(pg, surface, font, text, x, y, color=INK, anchor="topleft"):
    img = font.render(str(text), True, color)
    rect = img.get_rect()
    setattr(rect, anchor, (int(x), int(y)))
    surface.blit(img, rect)
    return rect


def _draw_panel(pg, surface, rect, fill=PANEL, border=None, radius=14):
    pg.draw.rect(surface, fill, rect, border_radius=radius)
    if border:
        pg.draw.rect(surface, border, rect, width=1, border_radius=radius)


def _draw_button(pg, surface, font, rect, label, active=False, disabled=False):
    fill = (54, 99, 103) if active else PANEL_2
    if disabled:
        fill = (35, 42, 52)
    border = ACCENT if active else (60, 76, 94)
    pg.draw.rect(surface, fill, rect, border_radius=10)
    pg.draw.rect(surface, border, rect, 2 if active else 1, border_radius=10)
    color = MUTED if disabled else INK
    img = font.render(label, True, color)
    surface.blit(img, img.get_rect(center=rect.center))


def _draw_line_chart(pg, surface, rect, values, color, beats=None,
                     timestamps=None, duration=None, fill_zero=False):
    x, y, w, h = rect
    pg.draw.rect(surface, (14, 20, 29), rect, border_radius=8)
    pg.draw.rect(surface, (48, 63, 80), rect, 1, border_radius=8)
    for i in range(1, 4):
        gy = y + int(h * i / 4)
        pg.draw.line(surface, (38, 50, 65), (x + 1, gy), (x + w - 1, gy), 1)
    vals = np.asarray(values, dtype=float)
    if vals.size < 2:
        return
    vals = np.nan_to_num(vals, nan=0.0, posinf=0.0, neginf=0.0)
    if timestamps is not None and len(timestamps) == len(vals) and duration and duration > 0:
        xs = x + np.clip(np.asarray(timestamps) / duration, 0, 1) * w
    else:
        xs = np.linspace(x, x + w, len(vals))
    lo = float(np.min(vals))
    hi = float(np.max(vals))
    if hi - lo < 1e-9:
        hi = lo + 1.0
    pad = 5
    ys = y + h - pad - ((vals - lo) / (hi - lo)) * (h - 2 * pad)
    pts = [(int(px), int(py)) for px, py in zip(xs, ys)]
    if len(pts) > 1:
        pg.draw.lines(surface, color, False, pts, 2)
    if beats and duration:
        for b in beats:
            bx = x + int(float(b) / duration * w)
            if x <= bx <= x + w:
                pg.draw.line(surface, (111, 69, 68), (bx, y + 2), (bx, y + h - 2), 1)


def _draw_intensity_bar(pg, surface, rect, segments, duration):
    x, y, w, h = rect
    pg.draw.rect(surface, (14, 20, 29), rect, border_radius=7)
    if duration <= 0:
        return
    for seg in segments or []:
        start = max(0.0, float(seg.get("start", 0.0)))
        end = min(duration, float(seg.get("end", duration)))
        if end <= start:
            continue
        sx = x + int(start / duration * w)
        ex = x + int(end / duration * w)
        color = INTENSITY_COLORS.get(str(seg.get("label", "MEDIUM")).upper(), INTENSITY_COLORS["MEDIUM"])
        pg.draw.rect(surface, color, (sx, y, max(1, ex - sx), h))


def _create_click_sounds(pg):
    """Create two short synthesized beat clicks matching the active mixer format."""
    import numpy as np
    init = pg.mixer.get_init()
    if not init:
        return None, None
    sample_rate, sample_size, channels = init
    if sample_size != -16:
        # The app initializes signed 16-bit audio; retain a fallback if device overrides it.
        return None, None
    def make(freq: float, amp: float):
        n = int(sample_rate * 0.035)
        t = np.arange(n, dtype=np.float32) / sample_rate
        wave = np.sin(2 * np.pi * freq * t) * np.exp(-t * 95.0) * amp
        pcm = (wave * 32767).astype(np.int16)
        if channels == 2:
            pcm = np.column_stack((pcm, pcm))
        return pg.mixer.Sound(buffer=pcm.tobytes())
    return make(1750.0, 0.62), make(2350.0, 0.78)


# ---------------------------------------------------------------------------
# Main application
# ---------------------------------------------------------------------------
def run_app(initial_audio: Optional[str] = None, sessions_dir: Optional[str] = None,
            start_fullscreen: bool = False) -> None:
    try:
        import pygame as pg
    except ImportError as exc:
        raise SystemExit(
            "Pygame is not installed. From backend/, run: python -m pip install -r requirements.txt"
        ) from exc

    try:
        import tkinter as tk
        from tkinter import filedialog
    except Exception:
        tk = None
        filedialog = None

    if sessions_dir is None:
        sessions_dir = os.path.join(BACKEND_ROOT, "data", "sessions")
    os.makedirs(sessions_dir, exist_ok=True)

    pg.mixer.pre_init(44100, -16, 2, 512)
    pg.init()
    mixer_ok = pg.mixer.get_init() is not None
    mixer_error = ""
    if not mixer_ok:
        try:
            pg.mixer.init(44100, -16, 2, 512)
            mixer_ok = True
        except Exception as exc:
            mixer_error = str(exc)

    flags = pg.FULLSCREEN if start_fullscreen else 0
    screen = pg.display.set_mode((WINDOW_W, WINDOW_H), flags)
    pg.display.set_caption(APP_TITLE)
    clock = pg.time.Clock()
    font_xl = pg.font.SysFont("arial", 36, bold=True)
    font_lg = pg.font.SysFont("arial", 25, bold=True)
    font_md = pg.font.SysFont("arial", 19, bold=True)
    font_sm = pg.font.SysFont("arial", 15)
    font_xs = pg.font.SysFont("arial", 12)

    click_soft, click_accent = _create_click_sounds(pg) if mixer_ok else (None, None)
    click_channel = None
    if mixer_ok:
        try:
            click_channel = pg.mixer.Channel(2)
        except Exception:
            click_channel = None

    state = "load"
    status_message = "Drop an audio file here, or browse your device."
    error_message = ""
    worker_queue: "queue.Queue[Tuple[str, Any]]" = queue.Queue()
    worker_running = False
    current_path: Optional[str] = None
    result: Optional[Dict[str, Any]] = None
    waveform = np.zeros(0, dtype=np.float32)
    waveform_sr = 11025
    waveform_min = np.zeros(0)
    waveform_max = np.zeros(0)
    onset_plot_values = np.zeros(0)
    onset_plot_times = np.zeros(0)
    spectrogram_surface = None
    energy_times_array = np.zeros(0)
    energy_values_array = np.zeros(0)
    duration = 0.0
    tempo_multiplier = 1.0
    difficulty = "normal"
    latency_ms = 0.0
    click_enabled = False
    preview_playing = False
    preview_cursor = 0
    analysis_result: Optional[Dict[str, Any]] = None
    session: Optional[GameSession] = None
    notes = []
    saved_path: Optional[str] = None
    audio_error = mixer_error
    audio_loaded = False
    paused = False
    paused_t = 0.0
    play_start_perf = 0.0
    current_t = 0.0
    previous_t = 0.0
    last_hit_label = ""
    last_hit_until = 0.0
    lane_flash_until = [0.0] * 4
    note_speed = 445.0
    hit_y = 704
    lane_x0 = 90
    lane_w = 162
    board_top = 140
    board_bottom = 742
    play_end_time = 0.0
    result_message = ""
    button_rects: Dict[str, Any] = {}

    def stop_music():
        nonlocal preview_playing, paused
        preview_playing = False
        paused = False
        if mixer_ok:
            try:
                pg.mixer.music.stop()
            except Exception:
                pass

    def choose_file():
        nonlocal error_message
        if filedialog is None:
            error_message = "Native file picker is unavailable. Drag a file onto this window instead."
            return
        root = None
        try:
            root = tk.Tk()
            root.withdraw()
            try:
                root.attributes("-topmost", True)
            except Exception:
                pass
            path = filedialog.askopenfilename(
                title="Choose a song for Samba Beatmaster",
                filetypes=[("Audio files", "*.mp3 *.wav *.ogg *.flac *.m4a *.aiff *.aif"),
                           ("All files", "*.*")],
            )
        except Exception as exc:
            error_message = f"Could not open file picker: {exc}"
            path = ""
        finally:
            if root is not None:
                try:
                    root.destroy()
                except Exception:
                    pass
        if path:
            begin_analysis(path)

    def begin_analysis(path: str):
        nonlocal state, status_message, error_message, worker_running, current_path
        nonlocal result, session, notes, saved_path, waveform, waveform_min, waveform_max
        nonlocal onset_plot_values, onset_plot_times, spectrogram_surface
        nonlocal energy_times_array, energy_values_array
        path = os.path.abspath(os.path.expanduser(path))
        if not os.path.isfile(path):
            error_message = f"File not found: {path}"
            state = "load"
            return
        if Path(path).suffix.lower() not in AUDIO_EXTENSIONS:
            error_message = "Unsupported format. Choose MP3, WAV, OGG, FLAC, M4A or AIFF."
            state = "load"
            return
        stop_music()
        current_path = path
        result = None
        session = None
        notes = []
        saved_path = None
        waveform = np.zeros(0, dtype=np.float32)
        waveform_min = np.zeros(0)
        waveform_max = np.zeros(0)
        onset_plot_values = np.zeros(0)
        onset_plot_times = np.zeros(0)
        spectrogram_surface = None
        energy_times_array = np.zeros(0)
        energy_values_array = np.zeros(0)
        error_message = ""
        status_message = f"Analysing {Path(path).name} …"
        state = "loading"
        worker_running = True

        def worker():
            try:
                worker_queue.put(("success", _analyse_file(path)))
            except Exception as exc:
                worker_queue.put(("error", f"{type(exc).__name__}: {exc}"))
        threading.Thread(target=worker, daemon=True).start()

    def prepare_chart() -> Tuple[Dict[str, Any], List[Any]]:
        if result is None:
            raise ChartError("Load and analyse a song first.")
        adjusted = apply_tempo_multiplier(result, tempo_multiplier)
        chart = build_chart(adjusted, difficulty)
        return adjusted, chart

    def start_game():
        nonlocal state, analysis_result, notes, session, saved_path, audio_error
        nonlocal audio_loaded, paused, play_start_perf, current_t, previous_t
        nonlocal play_end_time, last_hit_label, last_hit_until, lane_flash_until
        nonlocal preview_cursor, error_message
        try:
            analysis_result, notes = prepare_chart()
        except (ChartError, ValueError) as exc:
            error_message = str(exc)
            return
        session = GameSession(
            notes, song=analysis_result["song"]["name"], difficulty=difficulty,
            bpm=analysis_result.get("tempo", {}).get("bpm"), player="desktop_player",
        )
        saved_path = None
        audio_error = ""
        audio_loaded = False
        paused = False
        current_t = 0.0
        previous_t = 0.0
        play_start_perf = time.perf_counter()
        last_hit_label = ""
        last_hit_until = 0.0
        lane_flash_until = [0.0] * 4
        play_end_time = max(float(analysis_result["song"]["duration"]),
                            max((n.time for n in notes), default=0.0)) + 1.0
        preview_cursor = 0
        if mixer_ok and current_path:
            try:
                pg.mixer.music.stop()
                pg.mixer.music.load(current_path)
                pg.mixer.music.play()
                audio_loaded = True
            except Exception as exc:
                audio_error = f"Audio playback unavailable: {exc}. The chart can still run silently."
        state = "play"

    def game_song_time() -> float:
        if paused:
            return paused_t
        if audio_loaded and mixer_ok:
            try:
                pos = pg.mixer.music.get_pos()
                if pos >= 0:
                    return max(0.0, pos / 1000.0)
            except Exception:
                pass
        return max(0.0, time.perf_counter() - play_start_perf)

    def toggle_pause():
        nonlocal paused, paused_t, play_start_perf
        if not session:
            return
        if not paused:
            paused_t = game_song_time()
            paused = True
            if audio_loaded and mixer_ok:
                pg.mixer.music.pause()
        else:
            paused = False
            if audio_loaded and mixer_ok:
                pg.mixer.music.unpause()
            else:
                play_start_perf = time.perf_counter() - paused_t

    def update_clicks(song_t: float):
        nonlocal preview_cursor, previous_t
        if not click_enabled or not click_channel or not analysis_result:
            return
        beat_list = analysis_result.get("beats", [])
        while preview_cursor < len(beat_list) and float(beat_list[preview_cursor]) <= song_t + 0.012:
            beat_time = float(beat_list[preview_cursor])
            if beat_time >= previous_t - 0.025:
                sound = click_accent if preview_cursor % 4 == 0 else click_soft
                if sound:
                    click_channel.play(sound)
            preview_cursor += 1

    def start_click_clock():
        nonlocal preview_cursor
        preview_cursor = 0

    def switch_to_analysis():
        nonlocal state, session, notes
        stop_music()
        session = None
        notes = []
        state = "analysis"

    def hit_lane(lane: int, song_t: float):
        nonlocal last_hit_label, last_hit_until
        if session is None or paused:
            return
        corrected_t = max(0.0, song_t - latency_ms / 1000.0)
        event = session.press(lane, corrected_t)
        lane_flash_until[lane] = song_t + 0.12
        last_hit_label = event["judgement"]
        last_hit_until = song_t + 0.55

    # Load initial CLI path in the worker before first frame.
    if initial_audio:
        begin_analysis(initial_audio)

    running = True
    while running:
        dt = clock.tick(FPS) / 1000.0
        # Receive analysis result without blocking the UI thread.
        try:
            while True:
                kind, payload = worker_queue.get_nowait()
                worker_running = False
                if kind == "success":
                    result = payload["result"]
                    waveform = payload["waveform"]
                    waveform_sr = payload["waveform_sr"]
                    spec_array = payload.get("spectrogram_rgb")
                    if spec_array is not None:
                        raw_surface = pg.surfarray.make_surface(np.ascontiguousarray(spec_array))
                        spectrogram_surface = pg.transform.smoothscale(raw_surface, (620, 109))
                    else:
                        spectrogram_surface = None
                    duration = float(result["song"]["duration"])
                    waveform_min, waveform_max = _waveform_peaks(waveform, 1160)
                    timeline_rows = result.get("timeline", [])
                    timeline_df = pd.DataFrame(timeline_rows)
                    if not timeline_df.empty:
                        n_points = min(1300, len(timeline_df))
                        sampled_indices = np.linspace(0, len(timeline_df) - 1, n_points).astype(int)
                        onset_plot_values = timeline_df["onset_strength"].to_numpy(dtype=float)[sampled_indices]
                        onset_plot_times = timeline_df["timestamp"].to_numpy(dtype=float)[sampled_indices]
                        energy_times_array = timeline_df["timestamp"].to_numpy(dtype=float)
                        energy_values_array = timeline_df["energy"].to_numpy(dtype=float)
                    tempo_multiplier = 1.0
                    difficulty = "normal"
                    state = "analysis"
                    status_message = f"Analysis complete · {Path(current_path).name}"
                    if mixer_ok and current_path:
                        try:
                            pg.mixer.music.load(current_path)
                            audio_error = ""
                        except Exception as exc:
                            audio_error = f"Preview audio unavailable: {exc}"
                else:
                    error_message = payload
                    state = "load"
        except queue.Empty:
            pass

        for event in pg.event.get():
            if event.type == pg.QUIT:
                running = False
            elif event.type == getattr(pg, "DROPFILE", -999):
                begin_analysis(getattr(event, "file", ""))
            elif event.type == pg.KEYDOWN:
                if event.key == pg.K_ESCAPE:
                    if state == "play":
                        switch_to_analysis()
                    elif state == "results":
                        switch_to_analysis()
                    elif state in ("analysis", "loading"):
                        stop_music()
                        state = "load"
                elif state == "load" and event.key in (pg.K_b, pg.K_RETURN):
                    choose_file()
                elif state == "analysis":
                    if event.key in (pg.K_1, pg.K_KP1):
                        difficulty = "easy"
                    elif event.key in (pg.K_2, pg.K_KP2):
                        difficulty = "normal"
                    elif event.key in (pg.K_3, pg.K_KP3):
                        difficulty = "hard"
                    elif event.key == pg.K_h:
                        tempo_multiplier = 0.5
                    elif event.key == pg.K_n:
                        tempo_multiplier = 1.0
                    elif event.key == pg.K_d:
                        tempo_multiplier = 2.0
                    elif event.key in (pg.K_PLUS, pg.K_EQUALS, pg.K_KP_PLUS):
                        latency_ms = min(200.0, latency_ms + 5.0)
                    elif event.key in (pg.K_MINUS, pg.K_KP_MINUS):
                        latency_ms = max(-200.0, latency_ms - 5.0)
                    elif event.key in (pg.K_RETURN, pg.K_SPACE):
                        start_game()
                elif state == "play":
                    if event.key == pg.K_SPACE:
                        toggle_pause()
                    elif event.key == pg.K_c:
                        click_enabled = not click_enabled
                        start_click_clock()
                    elif event.key in (pg.K_PLUS, pg.K_EQUALS, pg.K_KP_PLUS):
                        latency_ms = min(200.0, latency_ms + 5.0)
                    elif event.key in (pg.K_MINUS, pg.K_KP_MINUS):
                        latency_ms = max(-200.0, latency_ms - 5.0)
                    elif event.key in (pg.K_a, pg.K_s, pg.K_d, pg.K_f):
                        idx = (pg.K_a, pg.K_s, pg.K_d, pg.K_f).index(event.key)
                        hit_lane(idx, game_song_time())
                elif state == "results":
                    if event.key == pg.K_r:
                        start_game()
                    elif event.key == pg.K_l:
                        stop_music()
                        state = "load"
                        choose_file()
            elif event.type == pg.MOUSEBUTTONDOWN and event.button == 1:
                pos = event.pos
                if state == "load" and "browse" in button_rects and button_rects["browse"].collidepoint(pos):
                    choose_file()
                elif state == "analysis":
                    for mult in TEMPO_MULTIPLIERS:
                        key = f"tempo_{mult}"
                        if key in button_rects and button_rects[key].collidepoint(pos):
                            tempo_multiplier = mult
                    for diff in DIFFICULTIES:
                        key = f"diff_{diff}"
                        if key in button_rects and button_rects[key].collidepoint(pos):
                            difficulty = diff
                    if "play" in button_rects and button_rects["play"].collidepoint(pos):
                        start_game()
                    if "browse" in button_rects and button_rects["browse"].collidepoint(pos):
                        choose_file()
                elif state == "play":
                    if "pause" in button_rects and button_rects["pause"].collidepoint(pos):
                        toggle_pause()
                    if "click" in button_rects and button_rects["click"].collidepoint(pos):
                        click_enabled = not click_enabled
                        start_click_clock()
                    if "back" in button_rects and button_rects["back"].collidepoint(pos):
                        switch_to_analysis()
                elif state == "results":
                    if "replay" in button_rects and button_rects["replay"].collidepoint(pos):
                        start_game()
                    if "new" in button_rects and button_rects["new"].collidepoint(pos):
                        stop_music()
                        state = "load"
                        choose_file()

        # Preserve the previous frame's hit targets while processing events;
        # rebuild them now for clicks in the next frame.
        button_rects = {}

        # ------------------------------- DRAW: shared chrome
        screen.fill(BG)
        pg.draw.rect(screen, (17, 25, 36), (0, 0, WINDOW_W, 78))
        _draw_text(pg, screen, font_lg, "SAMBA BEATMASTER", 34, 24, INK)
        _draw_text(pg, screen, font_sm, "ONE DESKTOP APP  ·  OFFLINE ANALYSIS + RHYTHM GAME",
                   360, 31, MUTED)
        if state != "load":
            _draw_text(pg, screen, font_sm, f"{state.upper()}", WINDOW_W - 35, 31, ACCENT, "topright")

        if state == "load":
            _draw_panel(pg, screen, (120, 150, 1120, 570), PANEL)
            _draw_text(pg, screen, font_xl, "Analyse the music. Reveal the rhythm. Play it.",
                       WINDOW_W // 2, 228, INK, "midtop")
            _draw_text(pg, screen, font_md,
                       "Choose a song from your device or drag an audio file into this window.",
                       WINDOW_W // 2, 300, MUTED, "midtop")
            drop_rect = pg.Rect(270, 380, 820, 155)
            pg.draw.rect(screen, (18, 28, 39), drop_rect, border_radius=18)
            pg.draw.rect(screen, (69, 111, 119), drop_rect, 2, border_radius=18)
            _draw_text(pg, screen, font_lg, "DROP YOUR SONG HERE", WINDOW_W // 2, 413, ACCENT, "midtop")
            _draw_text(pg, screen, font_sm, "MP3  ·  WAV  ·  OGG  ·  FLAC  ·  M4A  ·  AIFF",
                       WINDOW_W // 2, 462, MUTED, "midtop")
            browse_rect = pg.Rect(525, 570, 310, 62)
            button_rects["browse"] = browse_rect
            _draw_button(pg, screen, font_md, browse_rect, "BROWSE SONG")
            _draw_text(pg, screen, font_sm, status_message, WINDOW_W // 2, 676, MUTED, "midtop")
            if error_message:
                _draw_text(pg, screen, font_sm, error_message[:150], WINDOW_W // 2, 706, RED, "midtop")
            if not mixer_ok and mixer_error:
                _draw_text(pg, screen, font_xs, f"Audio device not ready: {mixer_error[:110]}",
                           WINDOW_W // 2, 748, GOLD, "midtop")

        elif state == "loading":
            _draw_panel(pg, screen, (170, 185, 1020, 440), PANEL)
            _draw_text(pg, screen, font_xl, "ANALYSING YOUR SONG", WINDOW_W // 2, 280, INK, "midtop")
            _draw_text(pg, screen, font_md, Path(current_path or "song").name,
                       WINDOW_W // 2, 353, MUTED, "midtop")
            progress_w = 640
            pg.draw.rect(screen, (43, 57, 73), (360, 440, progress_w, 13), border_radius=7)
            sweep = (time.perf_counter() * 0.7) % 1.0
            pg.draw.rect(screen, ACCENT, (360, 440, int(progress_w * (0.18 + 0.32 * (1 + math.sin(sweep * math.tau)) / 2)), 13), border_radius=7)
            _draw_text(pg, screen, font_sm, "Running the same BPM, beat, onset and intensity pipeline used by the project.",
                       WINDOW_W // 2, 498, MUTED, "midtop")
            _draw_text(pg, screen, font_xs, "This can take a few seconds. The window stays responsive while analysis runs.",
                       WINDOW_W // 2, 536, MUTED, "midtop")

        elif state == "analysis" and result is not None:
            title = result["song"]["name"]
            _draw_text(pg, screen, font_lg, title, 34, 96, INK)
            _draw_text(pg, screen, font_xs,
                       f"{duration:.1f}s  ·  SR {result.get('metadata', {}).get('sr', 22050)} Hz  ·  "
                       f"Analysis {result.get('metadata', {}).get('analysis_time_sec', 0):.2f}s",
                       WINDOW_W - 34, 105, MUTED, "topright")
            bpm = float(result.get("tempo", {}).get("bpm") or 0.0) * tempo_multiplier
            beat_count = len(scale_beat_times(result.get("beats", []), tempo_multiplier))
            cards = [
                ("TEMPO GRID", f"{bpm:.1f} BPM" if bpm else "—"),
                ("DETECTED BEATS", str(beat_count)),
                ("ONSETS", str(len(result.get("onsets", {}).get("times", [])))),
                ("INTENSITY", "KMeans" if result.get("intensity", {}).get("reliable") else "Unavailable"),
                ("REGULARITY", f"{result.get('tempo', {}).get('confidence'):.3f}" if result.get("tempo", {}).get("confidence") is not None else "—"),
            ]
            card_w, card_gap, card_y = 245, 14, 138
            for i, (label, value) in enumerate(cards):
                x = 34 + i * (card_w + card_gap)
                _draw_panel(pg, screen, (x, card_y, card_w, 72), PANEL)
                _draw_text(pg, screen, font_xs, label, x + 15, card_y + 12, MUTED)
                _draw_text(pg, screen, font_lg, value, x + 15, card_y + 34, INK)

            # Waveform overview with beat markers.
            _draw_panel(pg, screen, (34, 226, 1292, 144), PANEL)
            _draw_text(pg, screen, font_sm, "WAVEFORM  ·  vertical markers = candidate beats", 50, 234, MUTED)
            plot = pg.Rect(50, 258, 1258, 96)
            pg.draw.rect(screen, (14, 20, 29), plot, border_radius=7)
            if len(waveform_min):
                mid_y = plot.centery
                half = plot.height * 0.43
                for i, (mn, mx) in enumerate(zip(waveform_min, waveform_max)):
                    px = plot.x + int(i / max(1, len(waveform_min) - 1) * plot.width)
                    y1 = int(mid_y - float(mx) * half)
                    y2 = int(mid_y - float(mn) * half)
                    pg.draw.line(screen, (91, 153, 190), (px, y1), (px, y2), 1)
            candidate_beats = scale_beat_times(result.get("beats", []), tempo_multiplier)
            for b in candidate_beats:
                bx = plot.x + int(float(b) / max(duration, 1e-6) * plot.width)
                if plot.x <= bx <= plot.right:
                    pg.draw.line(screen, (162, 91, 89), (bx, plot.y), (bx, plot.bottom), 1)

            # Onset novelty chart.
            _draw_panel(pg, screen, (34, 384, 635, 151), PANEL)
            _draw_text(pg, screen, font_sm, "ONSET STRENGTH  ·  peaks indicate sudden sound changes", 50, 393, MUTED)
            _draw_line_chart(pg, screen, (50, 420, 602, 101), onset_plot_values,
                             (92, 193, 137), candidate_beats, onset_plot_times, duration)

            # Four frequency-band activity rows.
            _draw_panel(pg, screen, (671, 384, 655, 151), PANEL)
            _draw_text(pg, screen, font_sm, "MEL SPECTROGRAM  ·  high frequencies at top", 687, 393, MUTED)
            if spectrogram_surface is not None:
                screen.blit(spectrogram_surface, (687, 419))
                pg.draw.rect(screen, (48, 63, 80), (687, 419, 620, 109), 1, border_radius=6)
            else:
                pg.draw.rect(screen, (14, 20, 29), (687, 419, 620, 109), border_radius=6)

            # Intensity strip.
            _draw_panel(pg, screen, (34, 548, 1292, 76), PANEL)
            _draw_text(pg, screen, font_sm, "RELATIVE INTENSITY SECTIONS  ·  LOW / MEDIUM / HIGH", 50, 556, MUTED)
            _draw_intensity_bar(pg, screen, (50, 584, 1258, 22),
                                result.get("intensity", {}).get("segments", []), duration)
            for label, col, xx in [("LOW", INTENSITY_COLORS["LOW"], 50),
                                   ("MEDIUM", INTENSITY_COLORS["MEDIUM"], 105),
                                   ("HIGH", INTENSITY_COLORS["HIGH"], 205)]:
                pg.draw.circle(screen, col, (xx + 4, 614), 4)
                _draw_text(pg, screen, font_xs, label, xx + 14, 608, MUTED)

            # Tempo-grid and difficulty controls.
            _draw_text(pg, screen, font_sm, "TEMPO GRID", 50, 650, MUTED)
            for i, mult in enumerate(TEMPO_MULTIPLIERS):
                rect = pg.Rect(50 + i * 102, 675, 91, 42)
                button_rects[f"tempo_{mult}"] = rect
                label = {0.5: "½ TIME", 1.0: "DETECTED", 2.0: "DOUBLE"}[mult]
                _draw_button(pg, screen, font_xs, rect, label, active=(tempo_multiplier == mult))
            _draw_text(pg, screen, font_sm, "DIFFICULTY", 390, 650, MUTED)
            for i, diff in enumerate(DIFFICULTIES):
                rect = pg.Rect(390 + i * 115, 675, 103, 42)
                button_rects[f"diff_{diff}"] = rect
                _draw_button(pg, screen, font_xs, rect, diff.upper(), active=(difficulty == diff))
            _draw_text(pg, screen, font_xs,
                       f"Latency adjust: {latency_ms:+.0f} ms   (+ / − changes by 5 ms)",
                       748, 684, MUTED)
            play_rect = pg.Rect(1114, 667, 194, 58)
            button_rects["play"] = play_rect
            _draw_button(pg, screen, font_md, play_rect, "PLAY SONG  →")
            browse_rect = pg.Rect(1114, 735, 194, 39)
            button_rects["browse"] = browse_rect
            _draw_button(pg, screen, font_xs, browse_rect, "LOAD ANOTHER SONG")
            if error_message:
                _draw_text(pg, screen, font_xs, error_message[:120], 34, 803, RED)
            _draw_text(pg, screen, font_xs,
                       "Keys: 1/2/3 difficulty · H/N/D tempo grid · Enter to play · +/- latency · C toggles beat clicks in Play",
                       34, 832, MUTED)

        elif state == "play" and analysis_result is not None and session is not None:
            raw_t = game_song_time()
            current_t = raw_t
            if not paused:
                update_clicks(raw_t)
                corrected_t = max(0.0, raw_t - latency_ms / 1000.0)
                events = session.update(corrected_t)
                if events:
                    last_hit_label = events[-1]["judgement"]
                    last_hit_until = raw_t + 0.5
            previous_t = raw_t
            current_intensity = intensity_at(
                analysis_result.get("intensity", {}).get("segments", []), raw_t
            )
            intensity_color = INTENSITY_COLORS.get(current_intensity, INTENSITY_COLORS["MEDIUM"])
            # Beat-reactive background pulse uses the selected grid.
            nearest = None
            beat_times = analysis_result.get("beats", [])
            beat_pos = bisect_right(beat_times, raw_t) - 1
            if beat_pos >= 0:
                nearest = raw_t - float(beat_times[beat_pos])
            pulse = max(0.0, 1.0 - (nearest or 99.0) / 0.18) if nearest is not None else 0.0
            bg = tuple(min(255, int(BG[i] + intensity_color[i] * 0.17 + (25 * pulse))) for i in range(3))
            screen.fill(bg)
            _draw_text(pg, screen, font_md, analysis_result["song"]["name"], 30, 20, INK)
            bpm = analysis_result.get("tempo", {}).get("bpm") or 0
            _draw_text(pg, screen, font_sm,
                       f"{bpm:.1f} BPM  ·  {difficulty.upper()}  ·  GRID {tempo_multiplier:g}x",
                       30, 51, MUTED)
            _draw_text(pg, screen, font_lg, str(session.score), WINDOW_W - 38, 20, GOLD, "topright")
            _draw_text(pg, screen, font_sm,
                       f"COMBO {session.combo}  ·  BEST {session.best_combo}  ·  ACC {session.accuracy()*100:.0f}%",
                       WINDOW_W - 38, 55, MUTED, "topright")

            # Game board and four lanes.
            board = pg.Rect(lane_x0 - 8, board_top, lane_w * 4 + 16, board_bottom - board_top)
            _draw_panel(pg, screen, board, (17, 24, 34), (48, 62, 80), 12)
            for lane in range(4):
                lx = lane_x0 + lane * lane_w
                shade = tuple(int(c * (0.22 if lane_flash_until[lane] <= raw_t else 0.68)) for c in LANE_COLORS[lane])
                pg.draw.rect(screen, shade, (lx + 4, board_top + 4, lane_w - 8, board_bottom - board_top - 8), border_radius=8)
                pg.draw.rect(screen, LANE_COLORS[lane], (lx + 4, hit_y - 5, lane_w - 8, 10), border_radius=5)
                key_label = font_lg.render(LANE_KEYS[lane].upper(), True, INK)
                screen.blit(key_label, key_label.get_rect(center=(lx + lane_w // 2, hit_y + 35)))
                _draw_text(pg, screen, font_xs, LANE_LABELS[lane], lx + lane_w // 2,
                           hit_y + 61, MUTED, "midtop")

            # Falling chart notes: target line is hit_y; note reaches it at song time.
            for note in notes:
                if note.judgement in ("PERFECT", "GOOD", "OK"):
                    continue
                note_y = hit_y - (float(note.time) - raw_t) * note_speed
                if note_y < board_top - 30 or note_y > board_bottom + 30:
                    continue
                lx = lane_x0 + int(note.lane) * lane_w
                color = LANE_COLORS[int(note.lane)]
                if note.judgement == "MISS":
                    color = tuple(int(c * 0.4) for c in color)
                rect = pg.Rect(lx + 18, int(note_y) - 13, lane_w - 36, 26)
                pg.draw.rect(screen, color, rect, border_radius=8)
                if note.source == "onset":
                    pg.draw.rect(screen, INK, rect, width=2, border_radius=8)

            # Right-side intensity + energy monitor.
            side = pg.Rect(770, 140, 550, 602)
            _draw_panel(pg, screen, side, PANEL)
            _draw_text(pg, screen, font_sm, "LIVE ANALYSIS MONITOR", 794, 161, MUTED)
            pg.draw.circle(screen, intensity_color, (805, 216), 9)
            _draw_text(pg, screen, font_lg, current_intensity, 828, 199, INK)
            if click_enabled:
                _draw_text(pg, screen, font_xs, "BEAT CLICKS ON  ·  C to disable", 794, 248, ACCENT)
            else:
                _draw_text(pg, screen, font_xs, "BEAT CLICKS OFF  ·  C to enable", 794, 248, MUTED)
            _draw_text(pg, screen, font_xs, "ENERGY · last 12 seconds", 794, 287, MUTED)
            if len(energy_times_array) >= 2:
                left_t = max(0.0, raw_t - 12.0)
                i0 = int(np.searchsorted(energy_times_array, left_t, side="left"))
                i1 = int(np.searchsorted(energy_times_array, raw_t + 0.1, side="right"))
                if i1 - i0 >= 2:
                    indices = np.linspace(i0, i1 - 1, min(300, i1 - i0)).astype(int)
                    local_times = energy_times_array[indices]
                    local_energy = energy_values_array[indices]
                    local_duration = max(1e-6, raw_t - left_t)
                    _draw_line_chart(pg, screen, (794, 316, 495, 170), local_energy,
                                     ACCENT, timestamps=local_times - left_t,
                                     duration=local_duration)
            # Current song progress and beat confidence note.
            prog_rect = pg.Rect(794, 520, 495, 10)
            pg.draw.rect(screen, (49, 63, 79), prog_rect, border_radius=5)
            pg.draw.rect(screen, ACCENT,
                         (prog_rect.x, prog_rect.y,
                          int(prog_rect.w * min(1.0, raw_t / max(duration, 1e-6))), prog_rect.h),
                         border_radius=5)
            _draw_text(pg, screen, font_xs, f"{raw_t:05.1f}s / {duration:.1f}s", 794, 540, MUTED)
            _draw_text(pg, screen, font_xs,
                       f"Latency {latency_ms:+.0f} ms  ·  +/- to adjust  ·  SPACE pause",
                       794, 571, MUTED)
            _draw_text(pg, screen, font_xs,
                       "A S D F hit lanes  ·  ESC back to analysis",
                       794, 595, MUTED)
            pause_rect = pg.Rect(794, 642, 208, 52)
            click_rect = pg.Rect(1018, 642, 271, 52)
            back_rect = pg.Rect(794, 704, 495, 31)
            button_rects["pause"] = pause_rect
            button_rects["click"] = click_rect
            button_rects["back"] = back_rect
            _draw_button(pg, screen, font_sm, pause_rect, "RESUME" if paused else "PAUSE")
            _draw_button(pg, screen, font_sm, click_rect,
                         "BEAT CLICKS: ON" if click_enabled else "BEAT CLICKS: OFF",
                         active=click_enabled)
            _draw_button(pg, screen, font_xs, back_rect, "BACK TO ANALYSIS")
            # Current judgement appears near the top of the board.
            if last_hit_label and raw_t <= last_hit_until:
                col = {"PERFECT": GOLD, "GOOD": GREEN, "OK": MUTED, "MISS": RED, "STRAY": RED}.get(last_hit_label, INK)
                _draw_text(pg, screen, font_lg, last_hit_label, lane_x0 + lane_w * 2,
                           106, col, "midtop")
            if paused:
                shade = pg.Surface((WINDOW_W, WINDOW_H), pg.SRCALPHA)
                shade.fill((5, 9, 14, 150))
                screen.blit(shade, (0, 0))
                _draw_text(pg, screen, font_xl, "PAUSED", WINDOW_W // 2, WINDOW_H // 2 - 25,
                           INK, "center")
                _draw_text(pg, screen, font_sm, "Press SPACE to resume", WINDOW_W // 2,
                           WINDOW_H // 2 + 22, MUTED, "midtop")
            if audio_error:
                _draw_text(pg, screen, font_xs, audio_error[:120], 30, 828, GOLD)
            if raw_t > play_end_time and session.finished:
                saved_path = _save_desktop_session(session, sessions_dir)
                result_message = "Session saved to Player Analytics."
                stop_music()
                state = "results"

        elif state == "results" and session is not None:
            screen.fill(BG)
            _draw_panel(pg, screen, (100, 95, 1160, 690), PANEL)
            counts = session.counts()
            _draw_text(pg, screen, font_xl, "SESSION COMPLETE", WINDOW_W // 2, 134, INK, "midtop")
            _draw_text(pg, screen, font_md, session.song,
                       WINDOW_W // 2, 190, MUTED, "midtop")
            summary_cards = [
                ("SCORE", f"{session.score:,}"),
                ("ACCURACY", f"{session.accuracy() * 100:.1f}%"),
                ("BEST COMBO", str(session.best_combo)),
                ("NOTES", str(len(session.notes))),
            ]
            for i, (label, value) in enumerate(summary_cards):
                x = 150 + i * 270
                _draw_panel(pg, screen, (x, 245, 240, 94), PANEL_2)
                _draw_text(pg, screen, font_xs, label, x + 15, 259, MUTED)
                _draw_text(pg, screen, font_xl, value, x + 15, 286, GOLD if i < 2 else INK)
            _draw_text(pg, screen, font_md, "TIMING RESULTS", 160, 375, INK)
            counts_x = 160
            for label, color in [("PERFECT", GOLD), ("GOOD", GREEN), ("OK", MUTED), ("MISS", RED)]:
                _draw_text(pg, screen, font_sm, f"{label}: {counts.get(label, 0)}",
                           counts_x, 415, color)
                counts_x += 145
            # Timing-error histogram (hits only).
            errors = [float(e["error_ms"]) for e in session.log
                      if e.get("judgement") in ("PERFECT", "GOOD", "OK") and e.get("error_ms") is not None]
            hist_rect = pg.Rect(160, 460, 720, 190)
            pg.draw.rect(screen, (14, 20, 29), hist_rect, border_radius=8)
            pg.draw.line(screen, (75, 88, 104), (hist_rect.centerx, hist_rect.y + 8),
                         (hist_rect.centerx, hist_rect.bottom - 8), 1)
            if errors:
                bins = np.histogram(np.asarray(errors), bins=24, range=(-150, 150))[0]
                max_count = max(1, int(bins.max()))
                bar_w = hist_rect.w / len(bins)
                for i, count in enumerate(bins):
                    bh = int((count / max_count) * (hist_rect.h - 28))
                    bx = hist_rect.x + int(i * bar_w)
                    by = hist_rect.bottom - 12 - bh
                    pg.draw.rect(screen, ACCENT, (bx + 1, by, max(1, int(bar_w) - 2), bh))
            _draw_text(pg, screen, font_xs, "EARLY  ←  -150 ms       0       +150 ms  →  LATE",
                       hist_rect.centerx, hist_rect.bottom + 9, MUTED, "midtop")
            mean_err = float(np.mean(errors)) if errors else 0.0
            median_err = float(np.median(errors)) if errors else 0.0
            _draw_panel(pg, screen, (920, 375, 270, 275), PANEL_2)
            _draw_text(pg, screen, font_md, "TIMING PROFILE", 940, 394, INK)
            _draw_text(pg, screen, font_sm, f"Mean: {mean_err:+.1f} ms", 940, 445, MUTED)
            _draw_text(pg, screen, font_sm, f"Median: {median_err:+.1f} ms", 940, 477, MUTED)
            _draw_text(pg, screen, font_sm, f"Latency hint: {median_err:+.0f} ms", 940, 509, GOLD)
            _draw_text(pg, screen, font_xs, "Positive = late · negative = early", 940, 556, MUTED)
            _draw_text(pg, screen, font_xs, "Hint is an estimate, not an automatic calibration.",
                       940, 578, MUTED)
            _draw_text(pg, screen, font_xs, result_message, WINDOW_W // 2, 696,
                       ACCENT, "midtop")
            replay_rect = pg.Rect(330, 727, 260, 52)
            new_rect = pg.Rect(620, 727, 330, 52)
            button_rects["replay"] = replay_rect
            button_rects["new"] = new_rect
            _draw_button(pg, screen, font_md, replay_rect, "PLAY AGAIN")
            _draw_button(pg, screen, font_md, new_rect, "LOAD ANOTHER SONG")

        pg.display.flip()

    stop_music()
    pg.quit()


def main() -> None:
    parser = argparse.ArgumentParser(description="Samba Beatmaster one-window desktop app")
    parser.add_argument("--audio", help="optional audio file to analyse immediately")
    parser.add_argument("--sessions-dir", default=os.path.join(BACKEND_ROOT, "data", "sessions"))
    parser.add_argument("--fullscreen", action="store_true")
    args = parser.parse_args()
    run_app(args.audio, args.sessions_dir, args.fullscreen)


if __name__ == "__main__":
    main()
