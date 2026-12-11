"""
Where does the time go? Run this on the slow computer and send the output.

    cd backend
    python scripts/bench_analysis.py path\\to\\song.mp3

Prints the import time, then the analysis time of the SAME file twice. The first run includes the one-time compilation of librosa's
numba code; the second shows what a normal upload costs. Each run is split into stages (decode, features, onsets, beats, ...).
"""
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))


def main(args):
    if len(args) != 1:
        print(__doc__)
        return 2
    path = args[0]
    t = time.time()
    import librosa  # noqa: F401
    from analysis.loader import load_audio, probe_duration
    from analysis.pipeline import analyze_song
    from api.visuals import build_visuals
    print(f"imports: {time.time() - t:.1f} s")
    print(f"cpu threads: {os.cpu_count()}")
    t = time.time()
    d = probe_duration(path)
    print(f"probe duration: {time.time() - t:.1f} s  (song is {d:.0f} s long)")
    for run in (1, 2):
        t0 = time.time()
        loaded = load_audio(path, max_seconds=600)
        t_dec = time.time() - t0
        r = analyze_song(path, max_seconds=600, full_duration=d, loaded=loaded)
        t1 = time.time()
        build_visuals(path, max_seconds=600, loaded=loaded)
        t_vis = time.time() - t1
        total = time.time() - t0
        print(f"run {run}{' (includes one-time compilation)' if run == 1 else ''}: total {total:.1f} s | decode {t_dec:.1f} s | "
              f"analysis stages {r['metadata']['stage_sec']} | visuals {t_vis:.1f} s")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
