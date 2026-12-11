"""
batch_analyze.py — offline analysis for ONE song file.

This is the "built-in library" path: run this ahead of time for each of
the 20-25 bundled songs, commit the resulting JSON to
frontend/assets/analysis/, and the game never needs a live Python process
to play those songs.

Usage:
    python -m scripts.batch_analyze /path/to/song.mp3 --name my_song

Outputs (into backend/data/processed/):
    <name>.json           — the full analysis contract (same shape the
                             live API returns, so the frontend can't tell
                             the difference)
    <name>_timeline.csv   — the timeline as a flat CSV, for quick
                             inspection in a spreadsheet or notebook
    <name>_overview.png   — energy/onset/beat plot (Milestone 2)

Also prints an EDA summary (genuine Pandas .describe()/correlation/BPM
output) to stdout, so this script itself is proof the full pipeline runs
on real extracted data.
"""

import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from analysis.pipeline import analyze_song, AnalysisError
from analysis.timeline import timeline_to_dataframe
from analytics.eda import summarize, summarize_timing, energy_onset_relationship, plot_song_overview

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "processed")


def main():
    parser = argparse.ArgumentParser(description="Offline batch analysis for one song.")
    parser.add_argument("audio_path", help="Path to an audio file (mp3/wav/etc.)")
    parser.add_argument("--name", help="Song identifier used for output filenames "
                                        "(defaults to the audio file's name)")
    parser.add_argument("--out-dir", default=DATA_DIR, help="Where to write outputs")
    parser.add_argument("--no-plot", action="store_true", help="Skip generating the overview PNG")
    args = parser.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)

    print(f"Analyzing: {args.audio_path}")
    try:
        result = analyze_song(args.audio_path, song_name=args.name)
    except AnalysisError as e:
        print(f"\nERROR: {e}")
        print("This file could not be analyzed — check it's a valid, readable audio file.")
        sys.exit(1)

    song_name = result["song"]["name"]
    json_path = os.path.join(args.out_dir, f"{song_name}.json")
    csv_path = os.path.join(args.out_dir, f"{song_name}_timeline.csv")
    png_path = os.path.join(args.out_dir, f"{song_name}_overview.png")

    with open(json_path, "w") as f:
        json.dump(result, f, indent=2)

    df = timeline_to_dataframe(result["timeline"])
    df.to_csv(csv_path, index=False)

    print(f"\nDuration: {result['song']['duration']:.2f}s")
    print(f"Frames extracted: {result['metadata']['n_frames']} "
          f"(hop_length={result['metadata']['hop_length']}, sr={result['metadata']['sr']})")
    print(f"Leading silence trimmed (already added back into all times): "
          f"{result['song']['trim_offset_sec']:.3f}s")
    print(f"Analysis time: {result['metadata']['analysis_time_sec']:.3f}s")
    print(f"Implemented: {', '.join(result['metadata']['implemented_features'])}")
    print(f"Not yet implemented: {', '.join(result['metadata']['not_yet_implemented'])}")

    print("\n--- Tempo / beats / onsets ---")
    timing = summarize_timing(result)
    if timing["bpm_reliable"]:
        print(f"BPM: {timing['bpm']} (confidence heuristic: {timing['bpm_confidence']})")
        print(f"  cross-check from median beat spacing: {timing['bpm_from_beat_spacing']:.2f} BPM")
        print(f"  beats detected: {timing['n_beats']}, "
              f"mean interval: {timing['beat_interval_mean_sec']:.3f}s "
              f"(std: {timing['beat_interval_std_sec']:.3f}s)")
    else:
        print("BPM: not reliably detected for this audio (reported honestly, not guessed)")
    print(f"Onsets detected: {timing['n_onsets']}"
          + (f" ({timing['onset_rate_per_sec']:.2f}/sec)" if timing['onset_rate_per_sec'] else ""))

    it = result["intensity"]
    if it["reliable"]:
        print("\n--- Intensity (KMeans k=3, unsupervised) ---")
        sil = f"{it['silhouette']:.2f}" if it["silhouette"] is not None else "n/a"
        print(f"Silhouette score: {sil}")
        for name, v in it["cluster_summary"].items():
            print(f"  {name:7s} {v['share_of_song']*100:5.1f}% of song, "
                  f"mean energy {v['mean_energy']:.3f}")
    else:
        print(f"\nIntensity: not available ({it['reason']})")

    rel = energy_onset_relationship(df)
    if rel["available"]:
        print(f"Energy <-> onset-strength correlation: {rel['pearson_correlation']:.3f} "
              f"(n={rel['n_valid_frames']} frames)")
    else:
        print(f"Energy <-> onset-strength correlation: unavailable ({rel['reason']})")

    print("\n--- EDA summary (Pandas) ---")
    eda = summarize(df)
    print(f"Frames covered: {eda['n_frames']}, duration covered: {eda['duration_covered_sec']:.2f}s")
    if eda["energy_trend"]:
        et = eda["energy_trend"]
        print(f"Energy trend (rolling {et['window_frames']}-frame mean): "
              f"start={et['start_value']:.4f} -> end={et['end_value']:.4f}, "
              f"peak={et['peak_value']:.4f} at t={et['peak_timestamp']:.2f}s")
    print("\nPer-feature describe() (mean row):")
    for feat, stats in eda["describe"].items():
        print(f"  {feat:20s} mean={stats['mean']:.4f}  std={stats['std']:.4f}  "
              f"min={stats['min']:.4f}  max={stats['max']:.4f}")

    print(f"\nWrote: {json_path}")
    print(f"Wrote: {csv_path}")

    if not args.no_plot:
        try:
            plot_song_overview(df, result, png_path)
            print(f"Wrote: {png_path}")
        except Exception as e:
            print(f"(Overview plot skipped: {e})")


if __name__ == "__main__":
    main()
