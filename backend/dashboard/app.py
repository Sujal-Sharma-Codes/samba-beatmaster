"""
Samba Beatmaster — Data Science Lab (Streamlit dashboard).

Run (from backend/):
    python -m streamlit run dashboard/app.py

Pure Python: no HTML is written anywhere in this project's own code.
Pages: song & tempo, features/EDA, validation, game chart, player
analytics. Every page reads the SAME analysis result the game uses.
"""

import glob
import json
import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import streamlit as st

from analysis.pipeline import analyze_song, AnalysisError
from analysis.loader import probe_duration
from analytics import eda, player
from evaluation.bpm_eval import tempo_summary
from game.core import (ChartError, DIFFICULTIES, LANE_KEYS, LANE_LABELS, WINDOWS,
                       build_chart, chart_to_dataframe)
from game.simulate import simulate_session

ANALYSIS_DIR = os.path.join(ROOT, "data", "analysis")
AUDIO_DIR = os.path.join(ROOT, "data", "audio")
UPLOAD_DIR = os.path.join(ROOT, "data", "uploads")
SESSIONS_DIR = os.path.join(ROOT, "data", "sessions")
REF_DIR = os.path.join(ROOT, "data", "reference")
MAX_UPLOAD_SEC = 90.0
AUDIO_EXTS = (".wav", ".mp3", ".ogg", ".flac", ".m4a")
LANE_COLORS = ["#e8432f", "#ff8c28", "#f2b705", "#12a48a"]
INTENSITY_COLORS = {"LOW": "#9fb8d0", "MEDIUM": "#f2b705", "HIGH": "#e8432f"}

st.set_page_config(page_title="Samba Beatmaster — Data Science Lab",
                   page_icon="🥁", layout="wide")


# --------------------------------------------------------------- helpers --
def find_audio(name: str):
    for folder in (AUDIO_DIR, UPLOAD_DIR):
        for ext in AUDIO_EXTS:
            p = os.path.join(folder, name + ext)
            if os.path.exists(p):
                return p
    return None


def is_synthetic(name: str) -> bool:
    return name.startswith(("demo_synthetic", "synthetic"))


@st.cache_data(show_spinner=False)
def load_result(path: str, mtime: float):
    with open(path) as f:
        return json.load(f)


@st.cache_data(show_spinner=False)
def load_audio(path: str, mtime: float):
    import librosa
    y, sr = librosa.load(path, sr=22050, mono=True)
    return y, sr


def analyze_uploaded(data: bytes, filename: str):
    """Save an upload, run the shared pipeline, store audio + JSON so the
    Pygame game can use them. Returns (result, audio_path)."""
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    os.makedirs(ANALYSIS_DIR, exist_ok=True)
    safe = "".join(c if c.isalnum() or c in "-_." else "_" for c in filename)
    name, ext = os.path.splitext(safe)
    audio_path = os.path.join(UPLOAD_DIR, name + (ext or ".wav"))
    with open(audio_path, "wb") as f:
        f.write(data)
    duration = probe_duration(audio_path)
    if duration > MAX_UPLOAD_SEC:
        os.remove(audio_path)
        raise ValueError(f"Please upload a clip of {MAX_UPLOAD_SEC:.0f}s or less "
                         f"(this one is {duration:.0f}s).")
    result = analyze_song(audio_path, song_name=name)
    with open(os.path.join(ANALYSIS_DIR, name + ".json"), "w") as f:
        json.dump(result, f)
    return result, audio_path


def beat_lines(ax, beats, t0=None, t1=None, **kw):
    for b in beats:
        if (t0 is None or b >= t0) and (t1 is None or b <= t1):
            ax.axvline(b, **kw)


# --------------------------------------------------------------- sidebar --
st.sidebar.title("🥁 Samba Beatmaster")
st.sidebar.caption("Data Science Lab · one analysis, two experiences")

page = st.sidebar.radio(
    "Page",
    ["1 · Song & tempo", "2 · Features & EDA", "3 · Validation",
     "4 · Game chart", "5 · Player analytics"],
)

st.sidebar.divider()
st.sidebar.subheader("Song")
available = sorted(glob.glob(os.path.join(ANALYSIS_DIR, "*.json")))
names = [os.path.splitext(os.path.basename(p))[0] for p in available]
source = st.sidebar.radio("Source", ["Analysed songs", "Upload a song"], horizontal=True)

result, audio_path = None, None
if source == "Analysed songs":
    if names:
        pick = st.sidebar.selectbox("Choose", names)
        jp = os.path.join(ANALYSIS_DIR, pick + ".json")
        result = load_result(jp, os.path.getmtime(jp))
        audio_path = find_audio(pick)
    else:
        st.sidebar.info("No analysed songs yet — upload one.")
else:
    up = st.sidebar.file_uploader("Audio file (≤ 90 s)", type=[e[1:] for e in AUDIO_EXTS])
    if up is not None:
        key = f"{up.name}:{up.size}"
        if st.session_state.get("_upload_key") != key:
            with st.spinner("Running the analysis pipeline…"):
                try:
                    st.session_state["_upload"] = analyze_uploaded(up.getvalue(), up.name)
                    st.session_state["_upload_key"] = key
                    st.session_state.pop("_upload_err", None)
                except (ValueError, AnalysisError) as e:
                    st.session_state["_upload_err"] = str(e)
                    st.session_state.pop("_upload", None)
                    st.session_state["_upload_key"] = key
        if "_upload_err" in st.session_state:
            st.sidebar.error(st.session_state["_upload_err"])
        elif "_upload" in st.session_state:
            result, audio_path = st.session_state["_upload"]
            st.sidebar.success(f"Analysed {result['song']['name']}")

st.sidebar.divider()
with st.sidebar.expander("What this does and doesn't claim"):
    st.markdown(
        "- BPM and beats come from `librosa.beat.beat_track` — a classical "
        "signal-processing method, not a trained model.\n"
        "- The *confidence* number is a regularity heuristic, **not** a probability.\n"
        "- Intensity labels are unsupervised KMeans clusters, relative to each song.\n"
        "- Detected beats ≠ drum instruments.\n"
        "- Synthetic and simulated data are always labelled as such."
    )

if result is None:
    st.title("Samba Beatmaster — Data Science Lab")
    st.info("Pick an analysed song or upload one in the sidebar to begin.")
    st.stop()

name = result["song"]["name"]
tempo = result["tempo"]
beats = result["beats"]
onsets = result["onsets"]["times"]
df = pd.DataFrame(result["timeline"])
synthetic = is_synthetic(name)

st.title(f"{name}")
if synthetic:
    st.warning("**Synthetic audio** — generated by code with a known tempo, to test the "
               "system. Results here show the pipeline works; they say nothing about real "
               "music.")


# ------------------------------------------------------------ page 1 -----
if page.startswith("1"):
    c = st.columns(5)
    c[0].metric("Duration", f"{result['song']['duration']:.1f} s")
    c[1].metric("BPM", f"{tempo['bpm']:.1f}" if tempo["reliable"] else "not detected")
    c[2].metric("Regularity heuristic",
                f"{tempo['confidence']:.2f}" if tempo["confidence"] is not None else "—",
                help="1/(1+CV) of beat intervals. NOT a probability that the BPM is right.")
    c[3].metric("Beats", len(beats))
    c[4].metric("Onsets", len(onsets))
    st.caption(f"Leading silence trimmed before analysis: "
               f"{result['song']['trim_offset_sec']:.2f} s — added back to every time "
               f"below so beats line up with the audio you hear.")

    if audio_path:
        st.audio(audio_path)
    else:
        st.caption("Audio file not found next to this analysis — plots that need the "
                   "waveform are skipped.")

    if audio_path:
        import librosa
        import librosa.display
        y, sr = load_audio(audio_path, os.path.getmtime(audio_path))
        dur = len(y) / sr
        cols = st.columns([1, 1])
        win = cols[0].select_slider("Window (s)", [5, 10, 20, 40, 90], value=10)
        start = cols[1].slider("Start (s)", 0.0, max(0.0, dur - 1.0), 0.0, 0.5)
        t1 = min(dur, start + win)
        seg = y[int(start * sr):int(t1 * sr)]

        fig, axes = plt.subplots(3, 1, figsize=(12, 8), sharex=True)
        librosa.display.waveshow(seg, sr=sr, ax=axes[0], offset=start, color="#4c78a8")
        beat_lines(axes[0], beats, start, t1, color="#e8432f", alpha=0.6, lw=1)
        axes[0].set_title("Waveform with detected beats (red)")
        axes[0].set_ylabel("Amplitude")

        S = librosa.power_to_db(librosa.feature.melspectrogram(y=seg, sr=sr, n_mels=96), ref=np.max)
        librosa.display.specshow(S, sr=sr, x_axis="time", y_axis="mel", ax=axes[1],
                                 x_coords=np.linspace(start, t1, S.shape[1]), cmap="magma")
        beat_lines(axes[1], beats, start, t1, color="white", alpha=0.5, lw=0.8)
        axes[1].set_title("Mel spectrogram (frequency content over time)")

        m = (df["timestamp"] >= start) & (df["timestamp"] <= t1)
        axes[2].plot(df.loc[m, "timestamp"], df.loc[m, "onset_strength"], color="#2fae5c", lw=1)
        beat_lines(axes[2], beats, start, t1, color="#e8432f", alpha=0.5, lw=1)
        for o in onsets:
            if start <= o <= t1:
                axes[2].plot([o], [df["onset_strength"].max() * 0.04], "k|", alpha=0.6)
        axes[2].set_title("Onset-strength curve (novelty) · black ticks = onsets · red = beats")
        axes[2].set_xlabel("Time (s)")
        axes[2].set_xlim(start, t1)
        fig.tight_layout()
        st.pyplot(fig)
        plt.close(fig)

    timing = eda.summarize_timing(result)
    left, right = st.columns(2)
    with left:
        st.subheader("Timing statistics")
        rows = {
            "BPM (librosa)": timing["bpm"],
            "BPM from median beat spacing (cross-check)": timing["bpm_from_beat_spacing"],
            "Mean beat interval (s)": timing["beat_interval_mean_sec"],
            "Beat interval std (s)": timing["beat_interval_std_sec"],
            "Onsets per second": timing["onset_rate_per_sec"],
        }
        st.dataframe(pd.DataFrame({"value": rows}).astype(str), width="stretch")
    with right:
        st.subheader("How the BPM is obtained")
        st.markdown(
            "1. Onset-strength envelope: how much the spectrum *increases* frame to frame.\n"
            "2. Tempo estimate: autocorrelation of that envelope.\n"
            "3. Dynamic programming picks beat times that match the tempo and sit on strong onsets.\n\n"
            "Tempo is reported only if ≥ 4 beats were found — otherwise it says *not detected*."
        )

# ------------------------------------------------------------ page 2 -----
elif page.startswith("2"):
    st.subheader("Per-frame feature table (pandas)")
    st.caption(f"{len(df)} frames · hop {result['metadata']['hop_length']} samples at "
               f"{result['metadata']['sr']} Hz → one row every "
               f"{1000 * result['metadata']['hop_length'] / result['metadata']['sr']:.0f} ms")
    st.dataframe(df.head(200), width="stretch", height=240)
    st.download_button("Download full timeline CSV", df.to_csv(index=False).encode(),
                       file_name=f"{name}_timeline.csv", mime="text/csv")

    feat_cols = ["energy", "low_energy", "low_mid_energy", "high_mid_energy",
                 "high_energy", "spectral_centroid", "spectral_flux", "onset_strength"]
    st.subheader("Descriptive statistics")
    st.dataframe(df[feat_cols].describe().T, width="stretch")

    a, b = st.columns(2)
    with a:
        st.subheader("Energy by frequency band")
        band = df.set_index("timestamp")[["low_energy", "low_mid_energy", "high_mid_energy", "high_energy"]]
        st.line_chart(band)
        st.caption("Bands: 20–250 Hz, 250–2000 Hz, 2–6 kHz, 6–16 kHz. Not tied to any drum.")
    with b:
        st.subheader("Feature correlations (Pearson)")
        corr = df[feat_cols].astype(float).corr()
        fig, ax = plt.subplots(figsize=(6, 5))
        im = ax.imshow(corr.values, cmap="coolwarm", vmin=-1, vmax=1)
        ax.set_xticks(range(len(feat_cols)))
        ax.set_xticklabels(feat_cols, rotation=60, ha="right", fontsize=8)
        ax.set_yticks(range(len(feat_cols)))
        ax.set_yticklabels(feat_cols, fontsize=8)
        for i in range(len(feat_cols)):
            for j in range(len(feat_cols)):
                ax.text(j, i, f"{corr.values[i, j]:.1f}", ha="center", va="center", fontsize=7)
        fig.colorbar(im, ax=ax, fraction=0.04)
        fig.tight_layout()
        st.pyplot(fig)
        plt.close(fig)
        rel = eda.energy_onset_relationship(df)
        if rel["available"]:
            st.caption(f"Energy ↔ onset strength: r = {rel['pearson_correlation']:.2f} "
                       f"(n = {rel['n_valid_frames']})")

    st.subheader("Intensity (unsupervised KMeans, k = 3)")
    it = result["intensity"]
    if it["reliable"]:
        fig, ax = plt.subplots(figsize=(12, 3))
        ax.plot(df["timestamp"], df["energy"], color="#333", lw=0.8)
        for s in it["segments"]:
            ax.axvspan(s["start"], s["end"], color=INTENSITY_COLORS.get(s["label"], "#ccc"), alpha=0.35)
        ax.set_xlabel("Time (s)")
        ax.set_ylabel("RMS energy")
        ax.set_title("Energy with LOW (blue) / MEDIUM (yellow) / HIGH (red) segments")
        fig.tight_layout()
        st.pyplot(fig)
        plt.close(fig)
        cs = pd.DataFrame(it["cluster_summary"]).T
        st.dataframe(cs, width="stretch")
        if it["silhouette"] is not None:
            st.caption(f"Silhouette score: {it['silhouette']:.2f} (−1…1; higher = better-separated "
                       f"clusters). Labels are relative to this song and not validated against "
                       f"listener judgements.")
    else:
        st.info(f"Intensity not available: {it['reason']}")

# ------------------------------------------------------------ page 3 -----
elif page.startswith("3"):
    st.subheader("How accurate is the BPM detector?")
    st.markdown(
        "- **Acc1** — estimate within 4 % of the reference.\n"
        "- **Acc2** — Acc1, also accepting ×2, ×½, ×3, ×⅓ (octave-tolerant).\n"
        "- **Beat F1** — detected beat *times* within ±70 ms of reference beats."
    )

    def show_validation(path, title, banner=None):
        st.markdown(f"### {title}")
        if not os.path.exists(path):
            return False
        d = pd.read_csv(path)
        if banner:
            st.warning(banner)
        s = tempo_summary(d.assign(acc1=d["acc1"].astype(bool), acc2=d["acc2"].astype(bool)))
        m = st.columns(4)
        m[0].metric("Songs", s["n"])
        m[1].metric("Acc1", f"{s['acc1'] * 100:.0f} %")
        m[2].metric("Acc2", f"{s['acc2'] * 100:.0f} %")
        m[3].metric("MAE (BPM)", f"{s['mae_bpm']:.1f}" if s["mae_bpm"] is not None else "—")
        cols = [c for c in ["name", "reference_bpm", "estimated_bpm", "pct_error",
                            "error_type", "beat_f1", "median_beat_err_ms"] if c in d.columns]
        st.dataframe(d[cols], width="stretch")
        fig, ax = plt.subplots(figsize=(5.5, 4.5))
        ax.scatter(d["reference_bpm"], d["estimated_bpm"], c="#e8432f", zorder=3)
        lim = [min(d["reference_bpm"].min(), d["estimated_bpm"].min()) * 0.9,
               max(d["reference_bpm"].max(), d["estimated_bpm"].max()) * 1.1]
        ax.plot(lim, lim, "k--", lw=1, label="perfect")
        ax.plot(lim, [2 * x for x in lim], ":", color="grey", lw=1, label="×2 (octave error)")
        ax.set_xlim(lim)
        ax.set_ylim(lim[0], lim[1] * 1.7)
        ax.set_xlabel("Reference BPM")
        ax.set_ylabel("Estimated BPM")
        ax.legend()
        fig.tight_layout()
        st.pyplot(fig)
        plt.close(fig)
        return True

    real_ok = show_validation(os.path.join(REF_DIR, "real_validation.csv"),
                              "Real songs")
    if not real_ok:
        st.info("**No real-song validation yet.** This is the most important missing "
                "result. Put songs in `data/audio/`, list their true BPM in "
                "`data/reference/bpm_reference.csv`, then run "
                "`python -m scripts.evaluate_bpm`.")
    show_validation(
        os.path.join(REF_DIR, "synthetic_validation.csv"), "Synthetic test loops",
        "Synthetic percussion loops with a known tempo — a code test, not a measure of "
        "accuracy on real music.")
    st.markdown(
        "**What the synthetic run shows:** tempo is mostly within a few percent, but one "
        "loop came back at ×2 (an octave error), and several loops have a **beat F1 of 0** "
        "even though the BPM looks right — the detected beats were a steady half-beat away "
        "from the true ones (a phase error). A BPM number alone would hide that, which is "
        "why beat times are evaluated separately."
    )

# ------------------------------------------------------------ page 4 -----
elif page.startswith("4"):
    st.subheader("From analysis to game")
    st.markdown(
        "The Pygame game reads this song's **detected beats** (and, on Hard, detected "
        "onsets) and turns each into a note. Lanes come from the brightness of the sound "
        "around the note (spectral-centroid quartiles: darker → A, brighter → F) — a "
        "data-driven rule, not instrument recognition."
    )
    diff = st.radio("Difficulty", list(DIFFICULTIES), index=1, horizontal=True)
    try:
        chart = build_chart(result, diff)
    except ChartError as e:
        st.error(str(e))
        st.stop()
    cdf = chart_to_dataframe(chart)
    m = st.columns(4)
    m[0].metric("Notes", len(cdf))
    m[1].metric("From beats", int((cdf["source"] == "beat").sum()))
    m[2].metric("From onsets", int((cdf["source"] == "onset").sum()))
    m[3].metric("Notes / second", f"{len(cdf) / result['song']['duration']:.2f}")

    fig, ax = plt.subplots(figsize=(12, 3.2))
    ax.plot(df["timestamp"], df["energy"] / df["energy"].max() * 3.2 - 0.6, color="#bbb", lw=0.8)
    ax.scatter(cdf["time"], cdf["lane"], c=[LANE_COLORS[i] for i in cdf["lane"]], s=28, zorder=3)
    ax.set_yticks(range(4))
    ax.set_yticklabels([f"{LANE_KEYS[i].upper()} · {LANE_LABELS[i]}" for i in range(4)])
    ax.set_xlabel("Time (s)")
    ax.set_title("Generated chart (dots) over the song's energy (grey)")
    fig.tight_layout()
    st.pyplot(fig)
    plt.close(fig)

    st.download_button("Download chart CSV", cdf.to_csv(index=False).encode(),
                       file_name=f"{name}_{diff}_chart.csv", mime="text/csv")

    st.markdown("#### Play it (needs a computer with Python + Pygame)")
    audio_arg = os.path.relpath(audio_path, ROOT) if audio_path else "<audio file>"
    st.code(f"cd backend\npython -m game.play --audio {audio_arg} "
            f"--analysis data/analysis/{name}.json --difficulty {diff}", language="bash")

    st.markdown("#### Timing windows — try a simulated player")
    st.caption("A scripted fake player, to show how the judging works. Not real player data.")
    c1, c2, c3 = st.columns(3)
    sd = c1.slider("Timing jitter (ms, std)", 10, 150, 45)
    bias = c2.slider("Average lateness (ms)", -80, 80, 0)
    miss = c3.slider("Notes skipped (%)", 0, 40, 5)
    sim = simulate_session(chart, skill_sd_ms=sd, bias_ms=bias, miss_prob=miss / 100,
                           seed=7, song=name, difficulty=diff, bpm=tempo["bpm"])
    cnt = sim.counts()
    r = st.columns(5)
    r[0].metric("Score", sim.score)
    r[1].metric("Accuracy", f"{sim.accuracy() * 100:.0f} %")
    r[2].metric("Perfect", cnt["PERFECT"])
    r[3].metric("Good / OK", f"{cnt['GOOD']} / {cnt['OK']}")
    r[4].metric("Miss", cnt["MISS"])
    st.caption(f"Windows: PERFECT ±{WINDOWS['PERFECT'] * 1000:.0f} ms · GOOD ±{WINDOWS['GOOD'] * 1000:.0f} ms "
               f"· OK ±{WINDOWS['OK'] * 1000:.0f} ms")

# ------------------------------------------------------------ page 5 -----
else:
    st.subheader("Player analytics")
    sessions = player.load_sessions(SESSIONS_DIR)
    if sessions.empty:
        st.info("No sessions logged yet. Play the game (`python -m game.play …`) — every "
                "press is saved to `data/sessions/` and appears here.")
        st.stop()
    has_sim = bool(sessions["is_simulated"].any())
    if has_sim:
        st.warning("Files starting with `simulated_` come from a **scripted fake player** "
                   "(game/simulate.py) to demonstrate this page. They are not real people.")
    include_sim = st.checkbox("Include simulated sessions", value=True)
    data = sessions if include_sim else sessions[~sessions["is_simulated"]]
    if data.empty:
        st.info("Only simulated sessions exist so far. Tick the box above to see them.")
        st.stop()

    s = player.summarize(data)
    m = st.columns(5)
    m[0].metric("Notes played", s["n_notes"])
    m[1].metric("Hit rate", f"{s['hit_rate'] * 100:.0f} %")
    m[2].metric("Perfect rate", f"{s['perfect_rate'] * 100:.0f} %")
    m[3].metric("Mean timing error", f"{s['mean_error_ms']:+.0f} ms" if s["mean_error_ms"] is not None else "—",
                help="Positive = late, negative = early")
    m[4].metric("Consistency (std)", f"{s['sd_error_ms']:.0f} ms" if s["sd_error_ms"] is not None else "—")

    a, b = st.columns(2)
    with a:
        st.markdown("**Timing-error distribution**")
        err = data.loc[data["judgement"].isin(player.HIT), "error_ms"].astype(float)
        fig, ax = plt.subplots(figsize=(6, 3.6))
        ax.hist(err, bins=30, color="#12a48a", edgecolor="white")
        ax.axvline(0, color="k", lw=1)
        ax.axvline(err.median(), color="#e8432f", ls="--", label=f"median {err.median():+.0f} ms")
        ax.set_xlabel("Press − note time (ms): early ← 0 → late")
        ax.set_ylabel("Hits")
        ax.legend()
        fig.tight_layout()
        st.pyplot(fig)
        plt.close(fig)
    with b:
        st.markdown("**Progress across sessions**")
        bs = player.by_session(data)
        if len(bs) > 1:
            st.line_chart(bs.set_index("session_id")[["hit_rate", "perfect_rate"]])
        else:
            st.caption("Play more than one session to see progress.")
        st.dataframe(bs[["session_id", "song", "difficulty", "n_notes", "hit_rate",
                         "mean_error_ms", "sd_error_ms", "is_simulated"]],
                     width="stretch")

    st.markdown("**By lane**")
    st.dataframe(player.by_lane(data), width="stretch")
    if s["suggested_latency_adjust_ms"] is not None:
        st.info(f"Median press is {s['suggested_latency_adjust_ms']:+.0f} ms from the beat. If this "
                f"is *you* on *your* device, add {s['suggested_latency_adjust_ms']:+.0f} to "
                f"`--latency-ms` to recentre — it absorbs audio/input delay as well as your own habit.")
