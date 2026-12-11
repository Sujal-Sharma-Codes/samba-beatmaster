"""
make_demo_data.py — regenerates the bundled SYNTHETIC demo files:
  data/audio/demo_synthetic_100bpm.wav
  data/analysis/demo_synthetic_100bpm.json
  data/sessions/simulated_demo_*.csv   (a scripted fake player, 3 sessions)
Run from backend/:  python -m scripts.make_demo_data
Everything it writes is labelled synthetic/simulated.
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from analysis.pipeline import analyze_song
from analytics.player import save_session
from game.core import build_chart
from game.simulate import simulate_session
from synth.demo_audio import make_loop, write_wav

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAME = "demo_synthetic_100bpm"


def main():
    audio = os.path.join(ROOT, "data", "audio", f"{NAME}.wav")
    analysis = os.path.join(ROOT, "data", "analysis", f"{NAME}.json")
    sessions = os.path.join(ROOT, "data", "sessions")
    for d in (os.path.dirname(audio), os.path.dirname(analysis), sessions):
        os.makedirs(d, exist_ok=True)

    write_wav(audio, make_loop(100, 30.0, 1.5))
    result = analyze_song(audio, NAME)
    with open(analysis, "w") as f:
        json.dump(result, f)
    print(f"wrote {audio}\nwrote {analysis}  (BPM {result['tempo']['bpm']:.1f})")

    chart = build_chart(result, "normal")
    # three simulated sessions of a player who improves: less jitter, less lateness
    for i, (sd, bias, miss) in enumerate([(80, 45, 0.15), (55, 22, 0.08), (38, 6, 0.04)], 1):
        s = simulate_session(chart, skill_sd_ms=sd, bias_ms=bias, miss_prob=miss,
                             seed=i, song=NAME, difficulty="normal",
                             bpm=result["tempo"]["bpm"], player="simulated")
        path = save_session(s, sessions, prefix=f"simulated_demo_{i}")
        print("wrote", path)


if __name__ == "__main__":
    main()
