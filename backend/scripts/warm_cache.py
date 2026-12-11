"""
Prepare the analysis engine once, before the servers start (run_web.bat / run_web.sh call this).

The first analysis on a computer compiles librosa's code, which is slow on an older laptop. Doing it here, with a clear message, means the
first song in the app is as fast as every other. The compiled code is kept in backend/data/numba_cache, so later starts only take seconds.
"""
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))


def main() -> int:
    t = time.time()
    try:
        from analysis.warmup import warm_up
        warm_up()
    except Exception as e:                                           # never block the app from starting
        print(f"Analysis engine preparation skipped ({e}); the first song will be slower.")
        return 0
    print(f"Analysis engine ready ({time.time() - t:.1f} s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
