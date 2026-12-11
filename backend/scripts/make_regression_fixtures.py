"""
Builds the six V7.1 regression songs (synth/regression_songs.py), runs each through the REAL analysis pipeline
(analysis.pipeline.analyze_song) and writes the analysis JSON next to the tests:

    tests/fixtures/regression/<name>.json      the analysis contract, plus a "regression" key with the known sections

The synthetic songs are deterministic (fixed seeds), so the fixtures can be rebuilt at any time:
    python -m scripts.make_regression_fixtures [name ...]
"""
import json
import os
import sys
import tempfile

from analysis.pipeline import analyze_song
from synth.demo_audio import write_wav
from synth.regression_songs import SONGS, make_song

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tests", "fixtures", "regression")


def build(name: str) -> dict:
    song = make_song(name)
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, f"{name}.wav")
        write_wav(p, song)
        a = analyze_song(p, name)
    a["regression"] = {"bpm": song["bpm"], "sections": [{"name": n, "start": s, "end": e} for n, s, e in song["sections"]]}
    # keep the fixtures small: the full per-frame feature arrays are duplicated in "timeline" and are not used by the chart generator
    a.pop("features", None)
    return a


def main(names):
    os.makedirs(OUT, exist_ok=True)
    for name in names or SONGS:
        a = build(name)
        path = os.path.join(OUT, f"{name}.json")
        with open(path, "w") as f:
            json.dump(a, f, separators=(",", ":"))
        print(f"{name}: {a['song']['duration']:.0f}s bpm={a['tempo']['bpm']:.1f} beats={len(a['beats'])} onsets={len(a['onsets']['times'])} "
              f"segments={[(s['label'][0], round(s['start']), round(s['end'])) for s in a['intensity']['segments']]}")


if __name__ == "__main__":
    main(sys.argv[1:])
