"""
evaluate_bpm.py — measure BPM accuracy on REAL songs against references
you provide.

1. Put audio files in data/audio/ (or anywhere).
2. Fill data/reference/bpm_reference.csv:  filename,reference_bpm,source
   (source = how you know the BPM: e.g. "tap tempo", "label", "DAW").
3. From backend/:  python -m scripts.evaluate_bpm --audio-dir data/audio
Writes data/reference/real_validation.csv, which the dashboard's
Validation page shows. Songs listed in the CSV but missing on disk are
skipped and reported.
"""

import argparse
import os
import sys

import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from analysis.pipeline import analyze_song, AnalysisError
from evaluation.bpm_eval import tempo_table, tempo_summary

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REF = os.path.join(ROOT, "data", "reference", "bpm_reference.csv")
OUT = os.path.join(ROOT, "data", "reference", "real_validation.csv")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio-dir", default=os.path.join(ROOT, "data", "audio"))
    ap.add_argument("--reference", default=REF)
    a = ap.parse_args()

    ref = pd.read_csv(a.reference)
    pairs, skipped = [], []
    for _, r in ref.iterrows():
        path = os.path.join(a.audio_dir, str(r["filename"]))
        if not os.path.exists(path):
            skipped.append(r["filename"])
            continue
        try:
            res = analyze_song(path)
        except AnalysisError as e:
            print("skip (analysis failed):", e)
            continue
        pairs.append({"name": r["filename"], "reference_bpm": float(r["reference_bpm"]),
                      "estimated_bpm": res["tempo"]["bpm"],
                      "confidence": res["tempo"]["confidence"],
                      "source": r.get("source", "")})
    if not pairs:
        print("No songs evaluated. Missing files:", skipped)
        return
    df = tempo_table(pairs)
    df.to_csv(OUT, index=False)
    print(df[["name", "reference_bpm", "estimated_bpm", "pct_error", "error_type"]].to_string(index=False))
    print(tempo_summary(df))
    if skipped:
        print("Not found on disk:", skipped)
    print("wrote", OUT)


if __name__ == "__main__":
    main()
