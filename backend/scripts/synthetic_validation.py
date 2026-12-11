"""
synthetic_validation.py — run the real pipeline on synthetic percussion
loops of KNOWN tempo and report tempo + beat-timing accuracy.

Usage (from backend/):
    python -m scripts.synthetic_validation
Writes data/reference/synthetic_validation.csv. Synthetic audio proves the
code works and shows failure modes (octave errors, phase errors); it does
NOT measure accuracy on real music. For that, fill in
data/reference/bpm_reference.csv with real songs and run
python -m scripts.evaluate_bpm.
"""

import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from analysis.pipeline import analyze_song
from evaluation.bpm_eval import tempo_table, tempo_summary, beat_f_measure
from synth.demo_audio import make_loop, write_wav

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "data", "reference", "synthetic_validation.csv")
BPMS = [80, 90, 100, 105, 110, 120, 128, 135]


def run(bpms=BPMS, lead_silence=1.5, duration=30.0):
    rows = []
    with tempfile.TemporaryDirectory() as td:
        for bpm in bpms:
            loop = make_loop(bpm, duration, lead_silence)
            path = os.path.join(td, f"synthetic_{bpm}bpm.wav")
            write_wav(path, loop)
            res = analyze_song(path, f"synthetic_{bpm}bpm")
            bf = beat_f_measure(res["beats"], loop["true_beats"])
            rows.append({
                "name": f"synthetic_{bpm}bpm", "reference_bpm": bpm,
                "estimated_bpm": res["tempo"]["bpm"],
                "beat_f1": bf["f1"],
                "median_beat_err_ms": (sorted(abs(e) for e in bf["errors_ms"])[len(bf["errors_ms"]) // 2]
                                       if bf["errors_ms"] else None),
                "trim_offset_sec": res["song"]["trim_offset_sec"],
                "source": "synthetic",
            })
    return tempo_table(rows)


if __name__ == "__main__":
    df = run()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    df.to_csv(OUT, index=False)
    print(df[["name", "estimated_bpm", "pct_error", "error_type", "beat_f1"]].to_string(index=False))
    print(tempo_summary(df))
    print("wrote", OUT)
