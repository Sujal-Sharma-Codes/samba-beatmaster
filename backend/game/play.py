"""
play.py — the Pygame rhythm game. Python only, no HTML.

Run (from backend/):
    python -m game.play --audio data/audio/demo_synthetic_100bpm.wav \
        --analysis data/analysis/demo_synthetic_100bpm.json --difficulty normal

Keys: A S D F hit the four lanes, SPACE starts, ESC quits.
The notes are generated from the song's DETECTED beats (see game/core.py);
every press is logged and saved to data/sessions/ for the dashboard.

--latency-ms: audio/input delay compensation. If you consistently hit
late, raise it by the "suggested latency adjust" shown on the dashboard's
Player analytics page.
"""

import argparse
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from game.core import (GameSession, build_chart, ChartError, LANE_KEYS, LANE_LABELS,
                       WINDOWS, LEAD_IN_SEC)
from analytics.player import save_session

W, H = 640, 760
LANE_W = 130
LANE_X0 = (W - 4 * LANE_W) // 2
HIT_Y = 640
SPEED = 430.0               # pixels per second
LANE_COLORS = [(232, 67, 47), (255, 140, 40), (242, 183, 5), (18, 164, 138)]
BG, PANEL, INK, DIM = (10, 13, 18), (19, 25, 34), (245, 239, 228), (124, 135, 148)
JUDGE_COLORS = {"PERFECT": (242, 183, 5), "GOOD": (47, 174, 92), "OK": (185, 192, 201),
                "MISS": (232, 67, 47), "STRAY": (124, 135, 148)}


def run(audio_path, analysis_path, difficulty="normal", latency_ms=0.0,
        sessions_dir=None, bot=False, headless=False, fixed_dt=None,
        screenshot=None, player="player"):
    if headless:
        os.environ["SDL_VIDEODRIVER"] = "dummy"
        os.environ["SDL_AUDIODRIVER"] = "dummy"
    import pygame
    import random

    with open(analysis_path) as f:
        result = json.load(f)
    try:
        notes = build_chart(result, difficulty)
    except ChartError as e:
        print(f"Cannot start: {e}")
        return None

    song = result["song"]["name"]
    bpm = result["tempo"]["bpm"]
    session = GameSession(notes, song=song, difficulty=difficulty, bpm=bpm,
                          player="bot" if bot else player)

    pygame.init()
    audio_ok = True
    try:
        pygame.mixer.init()
        pygame.mixer.music.load(audio_path)
    except Exception as e:
        audio_ok = False
        print(f"(audio unavailable: {e}) — playing silent")
    screen = pygame.display.set_mode((W, H))
    pygame.display.set_caption("Samba Beatmaster — data-driven rhythm game")
    clock = pygame.time.Clock()
    f_big = pygame.font.SysFont(None, 56)
    f_mid = pygame.font.SysFont(None, 30)
    f_small = pygame.font.SysFont(None, 22)

    rng = random.Random(1)
    bot_events = sorted(((n.time + rng.gauss(0, 0.04), n.lane) for n in notes
                         if rng.random() > 0.05)) if bot else []
    bot_i = 0

    state = "ready" if not (bot or fixed_dt) else "play"
    t0 = None
    frame = 0
    flash = {}            # lane -> time until which the key glows
    last_judge = ("", 0.0)
    end_time = max(n.time for n in notes) + 1.0
    saved_path = None
    running = True

    def song_time():
        if fixed_dt:
            return frame * fixed_dt
        return time.perf_counter() - t0 - latency_ms / 1000.0

    if state == "play":
        if audio_ok and not fixed_dt:
            pygame.mixer.music.play()
        t0 = time.perf_counter()

    while running:
        for ev in pygame.event.get():
            if ev.type == pygame.QUIT:
                running = False
            elif ev.type == pygame.KEYDOWN:
                if ev.key == pygame.K_ESCAPE:
                    running = False
                elif state == "ready" and ev.key == pygame.K_SPACE:
                    if audio_ok:
                        pygame.mixer.music.play()
                    t0 = time.perf_counter()
                    state = "play"
                elif state == "play" and not bot:
                    name = pygame.key.name(ev.key)
                    if name in LANE_KEYS:
                        lane = LANE_KEYS.index(name)
                        t = song_time()
                        e = session.press(lane, t)
                        flash[lane] = t + 0.12
                        last_judge = (e["judgement"], t)

        t = song_time() if state == "play" else 0.0
        if state == "play":
            while bot and bot_i < len(bot_events) and bot_events[bot_i][0] <= t:
                bt, lane = bot_events[bot_i]
                bot_i += 1
                e = session.press(lane, bt)
                flash[lane] = t + 0.12
                last_judge = (e["judgement"], t)
            for e in session.update(t):
                last_judge = (e["judgement"], t)
            if t > end_time and session.finished:
                state = "done"
                if sessions_dir:
                    prefix = "bot" if bot else "session"
                    saved_path = save_session(session, sessions_dir, prefix)
                if audio_ok:
                    pygame.mixer.music.stop()

        # ---------------- drawing ----------------
        screen.fill(BG)
        pygame.draw.rect(screen, PANEL, (LANE_X0 - 10, 0, 4 * LANE_W + 20, H))
        for i in range(4):
            x = LANE_X0 + i * LANE_W
            glow = flash.get(i, 0) > t and state == "play"
            pygame.draw.rect(screen, tuple(int(c * (0.35 if not glow else 0.7)) for c in LANE_COLORS[i]),
                             (x + 4, 0, LANE_W - 8, H), 0)
            pygame.draw.rect(screen, LANE_COLORS[i], (x + 4, HIT_Y - 22, LANE_W - 8, 44), 3, border_radius=10)
            lab = f_mid.render(LANE_KEYS[i].upper(), True, INK)
            screen.blit(lab, (x + LANE_W // 2 - lab.get_width() // 2, HIT_Y + 34))
            sm = f_small.render(LANE_LABELS[i], True, DIM)
            screen.blit(sm, (x + LANE_W // 2 - sm.get_width() // 2, HIT_Y + 62))

        for n in notes:
            y = HIT_Y - (n.time - t) * SPEED
            if y < -30 or y > H + 30:
                continue
            if n.judgement in ("PERFECT", "GOOD", "OK"):
                continue
            x = LANE_X0 + n.lane * LANE_W + 12
            col = LANE_COLORS[n.lane]
            if n.judgement == "MISS":
                col = tuple(int(c * 0.35) for c in col)
            pygame.draw.rect(screen, col, (x, y - 14, LANE_W - 24, 28), border_radius=8)
            if n.source == "onset":
                pygame.draw.rect(screen, INK, (x, y - 14, LANE_W - 24, 28), 2, border_radius=8)

        c = session.counts()
        hud = [f"{song}", f"BPM {bpm:.1f}  ·  {difficulty.upper()}" if bpm else difficulty.upper()]
        screen.blit(f_mid.render(hud[0], True, INK), (16, 12))
        screen.blit(f_small.render(hud[1], True, DIM), (16, 40))
        sc = f_big.render(str(session.score), True, (242, 183, 5))
        screen.blit(sc, (W - sc.get_width() - 16, 10))
        screen.blit(f_small.render(f"combo {session.combo}   best {session.best_combo}   "
                                   f"acc {session.accuracy()*100:.0f}%", True, DIM), (W - 270, 62))
        if last_judge[0] and t - last_judge[1] < 0.5 and state == "play":
            jt = f_big.render(last_judge[0], True, JUDGE_COLORS[last_judge[0]])
            screen.blit(jt, (W // 2 - jt.get_width() // 2, 330))

        if state == "ready":
            msg = f_mid.render("Press SPACE to start", True, INK)
            sub = f_small.render(f"{len(notes)} notes from {len(result['beats'])} detected beats"
                                 f"  ·  keys A S D F", True, DIM)
            screen.blit(msg, (W // 2 - msg.get_width() // 2, 300))
            screen.blit(sub, (W // 2 - sub.get_width() // 2, 336))
        if state == "done":
            shade = pygame.Surface((W, H), pygame.SRCALPHA)
            shade.fill((10, 13, 18, 220))
            screen.blit(shade, (0, 0))
            lines = [("SESSION COMPLETE", f_big, INK),
                     (f"Score {session.score}   Accuracy {session.accuracy()*100:.0f}%   "
                      f"Best combo {session.best_combo}", f_mid, (242, 183, 5)),
                     (f"Perfect {c['PERFECT']}  Good {c['GOOD']}  OK {c['OK']}  Miss {c['MISS']}", f_mid, INK),
                     ("Log saved — open the dashboard's Player analytics page" if saved_path
                      else "ESC to quit", f_small, DIM)]
            y = 250
            for text, fnt, col in lines:
                s = fnt.render(text, True, col)
                screen.blit(s, (W // 2 - s.get_width() // 2, y))
                y += 56

        pygame.display.flip()
        frame += 1
        if fixed_dt is None:
            clock.tick(120)
        if screenshot and state == "play" and abs(t - screenshot[1]) < (fixed_dt or 0.01):
            pygame.image.save(screen, screenshot[0])
        if fixed_dt and state == "done":
            if screenshot and screenshot[1] < 0:
                pygame.image.save(screen, screenshot[0])
            break

    pygame.quit()
    return session


def main():
    ap = argparse.ArgumentParser(description="Samba Beatmaster rhythm game (Pygame).")
    ap.add_argument("--audio", required=True)
    ap.add_argument("--analysis", required=True, help="analysis JSON from batch_analyze / dashboard")
    ap.add_argument("--difficulty", choices=["easy", "normal", "hard"], default="normal")
    ap.add_argument("--latency-ms", type=float, default=0.0)
    ap.add_argument("--player", default="player")
    ap.add_argument("--sessions-dir", default=os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "sessions"))
    ap.add_argument("--bot", action="store_true", help="scripted auto-player (demo/testing)")
    a = ap.parse_args()
    run(a.audio, a.analysis, a.difficulty, a.latency_ms, a.sessions_dir, bot=a.bot, player=a.player)


if __name__ == "__main__":
    main()
