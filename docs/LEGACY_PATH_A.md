# Samba Beatmaster — Data Science Lab

**Analyse the music → reveal the rhythm → play the rhythm.**

One audio-analysis pipeline feeds a **single-window desktop experience**
(Pygame) with Load → Analysis → Play → Results screens. The project also keeps
the optional Streamlit data-science dashboard and standalone game runner.
Everything is Python — no browser or internet is required for the desktop app.

```
audio file
   │
   ▼
analysis pipeline  (librosa · NumPy · pandas · scikit-learn)
   │   BPM · beat times · onset times · per-frame features · intensity (KMeans)
   ▼
one analysis result ──► Desktop app (Pygame): Load → Analysis → Play → Results
                      ├── waveform · beat markers · onset curve · band activity
                      ├── half / detected / double tempo-grid comparison
                      ├── beat-click check · intensity-reactive game · energy monitor
                      └── timing histogram · real player CSV session log
                   └──► Optional dashboard (Streamlit): EDA · validation · analytics
```

---

## What's new compared with the zip you sent

| Area | Change |
|---|---|
| **Sync bug fixed** | `preprocessing` trimmed leading silence but never told anyone how much, so every beat time was too early by that amount. The pipeline now adds the offset back (`song.trim_offset_sec`). Test: beat F1 vs known beats > 0.8; without the fix it is 0. |
| **Intensity implemented** | `analysis/intensity.py` was a stub. Now: KMeans (k=3) on 1 s-smoothed, standardised features → LOW / MEDIUM / HIGH, with a silhouette score. Refuses (says "unreliable") on essentially flat audio. |
| **Evaluation** | `evaluation/bpm_eval.py`: Acc1, Acc2 (octave-tolerant), error types (double/half/…), beat F-measure at ±70 ms. |
| **Dashboard** | `dashboard/app.py` — 5 pages (below). |
| **Game** | `game/core.py` (chart builder + judging, no graphics), `game/play.py` (standalone Pygame runner), `game/simulate.py` (scripted test/demo player). |
| **Desktop app** | `desktop/app.py` — one Pygame window for Load → Analysis → Play → Results, with beat-click checks, half/double grid comparison and timing results. |
| **Player analytics** | `analytics/player.py` — every press logged to CSV; hit rate, timing bias/consistency, per-lane stats, progress across sessions, suggested latency calibration. |
| **Synthetic test audio** | `synth/demo_audio.py` — percussion loops of *known* tempo, for testing only. |
| **Colab notebook** | `notebooks/colab_analysis.ipynb` — run the analysis from a phone/browser. |
| Untouched | The core audio analysis contract foundations and 18 original unit tests remain intact. |

Contract version is now `0.3.0-ds`. Added fields: `song.trim_offset_sec`, `intensity`.

---

## Quick start — one desktop app (recommended)

Install Python 3.10+ and the project dependencies. From the project root:

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
python -m pip install -r requirements-desktop.txt
python -m desktop.app
```

For the optional Streamlit dashboard and API tools too, install the full
`requirements.txt` instead. On Windows you can also launch `run_desktop.bat`
from the extracted project folder after installing the desktop requirements.

The app opens one Pygame window:

1. **Load** — browse for an audio file or drag it onto the window.
2. **Analysis** — view waveform, detected beat markers, onset strength,
   frequency-band activity and LOW/MEDIUM/HIGH intensity sections. Choose
   Easy/Normal/Hard and compare ½×, detected and 2× tempo grids.
3. **Play** — the song and generated chart run in the same window. The
   background pulses on the selected beat grid; its tint follows the current
   intensity section; the side panel scrolls through recent RMS energy.
4. **Results** — view score, accuracy, judgements and the hit-timing histogram.
   Real desktop sessions are written to `backend/data/sessions/`.

**Desktop controls:** A/S/D/F hit the four lanes; SPACE pauses/resumes; C toggles
the audible beat-click check; +/- changes latency compensation by 5 ms; ESC
returns to the previous screen. The tempo-grid choices are comparison candidates,
not an automatic correction: use the click track to listen for alignment.

The file picker uses Python's built-in Tkinter dialog where available. Drag and
drop is also supported. On Linux, install your distribution's Tk package if the
file picker is unavailable; drag-and-drop remains an option. If Pygame cannot
open an audio device, the app can still show the chart in silent mode, but the
beat-click sound check requires working audio output.

Optional: start analysis of a known file immediately:

```bash
python -m desktop.app --audio "path/to/song.mp3"
```

### Optional separate tools

```bash
# Streamlit dashboard (analysis + validation + chart + analytics)
python -m streamlit run dashboard/app.py

# Standalone rhythm game (uses an existing analysis JSON)
python -m game.play --audio data/audio/demo_synthetic_100bpm.wav \
    --analysis data/analysis/demo_synthetic_100bpm.json --difficulty normal

# Tests
python -m pytest tests -q
```

### Dashboard pages
1. **Song & tempo** — duration, BPM, beats, onsets; waveform with beat lines, mel spectrogram, onset-novelty curve; zoomable.
2. **Features & EDA** — pandas feature table, `describe()`, band energies, correlation heatmap, KMeans intensity timeline + silhouette.
3. **Validation** — BPM accuracy tables and plots (synthetic now; real songs once you add them).
4. **Game chart** — the chart the game will use, per difficulty; a simulated player to show how the timing windows work.
5. **Player analytics** — timing-error histogram, hit rate, consistency, progress across sessions, per-lane stats.

### No laptop?
- **Colab:** upload the project archive to Google Colab and run `notebooks/colab_analysis.ipynb` — it analyses a song and downloads the JSON. (The code cells were verified outside Colab; the Colab-specific upload/download cells were not.)
- **The Pygame game needs a computer** (Windows/macOS/Linux). It does not run on phones.
- The dashboard could be deployed to Streamlit Community Cloud so it opens on a phone — not tested here.

---

## How the game uses the analysis (and what it does not claim)

- Each **detected beat** becomes a note (Easy = every 2nd beat, Normal = every beat, Hard = beats + detected onsets, ≥ 150 ms apart). No notes in the first 1.5 s.
- **Lane = brightness quartile.** Each note's spectral centroid is ranked among all notes; darkest quarter → A, brightest → F. This keeps the four lanes balanced and is a pure data-driven rule. It is **not** instrument recognition: the analysis does not know which drum played.
  (A first attempt, "strongest frequency band", put every note in the low lane because a bass drum lands on nearly every beat of the test audio — hence the change.)
- **Judging:** PERFECT ±50 ms, GOOD ±100 ms, OK ±150 ms; wrong key or no note in window = STRAY (−5 points, breaks combo). Hit timing uses a normal clock, so expect ~10 ms of input jitter.
- **Latency:** browsers/sound cards delay audio by tens of ms. If you consistently hit late or early, add the dashboard's "suggested latency adjust" to `--latency-ms`.
- If no reliable beats are found, the game **refuses** to build a chart rather than inventing one.

---

## What has been verified (and what has not)

- Backend unit & integration tests live in `backend/tests/` (note: `test_dashboard.py` and `test_game_headless.py` are skipped unless `streamlit` and `pygame` are installed). The actual Pygame window, audio-device playback, and Streamlit pages should be launch-tested locally after installing `backend/requirements.txt`.

**Synthetic validation** (`data/reference/synthetic_validation.csv`; 8 generated loops, 80–135 BPM, 1.5 s leading silence):
- Acc1 = 87.5 %, Acc2 = 100 %, median tempo error ≈ 1.3 %.
- One loop (80 BPM) was reported at **double** tempo (161 BPM) — an octave error.
- Four loops have **beat F1 = 0** despite a "right" BPM: the beats came out a steady half-beat away from the true ones (phase error). A BPM number alone would hide this.
- These are generated, dense-8th-note loops. They show the code runs and reveal failure modes; they say **nothing** about accuracy on real samba recordings.

**NOT verified — you still need to do this:**
1. **Real songs.** No real music was available here. Put 5–10 songs you have the right to use in `data/audio/`, write their true BPM (e.g. by tap-tempo) in `data/reference/bpm_reference.csv`, then run `python -m scripts.evaluate_bpm`. The Validation page will show the result. This is the single most important missing result.
2. **Real play-testing.** The headless test uses a scripted bot, and the bundled `simulated_*` sessions are fake data (labelled as such everywhere). No human has played this version, and no phone/real audio device was tried.
3. **Intensity labels** are unsupervised and relative to each song; they have not been compared with listeners' judgements.
4. The "confidence" number is a beat-regularity heuristic, **not** a probability.

---

## Project layout

```
backend/
  analysis/    loader · preprocessing (+offset) · features · beat_tracking · onset_detection
               · timeline · intensity (KMeans) · pipeline (one entry point: analyze_song)
  analytics/   eda.py (song EDA) · player.py (session analytics)
  evaluation/  bpm_eval.py
  game/        core.py (chart + judging) · play.py (standalone Pygame) · simulate.py
  desktop/     app.py (one-window Load → Analysis → Play → Results app)
  dashboard/   app.py (optional Streamlit dashboard)
  api/         app.py (FastAPI upload endpoint, from the original project)
  scripts/     batch_analyze · evaluate_bpm · synthetic_validation · make_demo_data
  synth/       demo_audio.py (SYNTHETIC test audio)
  data/        audio/ analysis/ reference/ sessions/   (bundled files are synthetic/simulated)
  tests/
notebooks/colab_analysis.ipynb
```

Regenerate the bundled demo files any time: `python -m scripts.make_demo_data`.

## Suggested next steps (in order)
1. Real-song validation (above) — report Acc1/Acc2/beat F1 honestly, including failures.
2. If half/double-tempo errors show up on real songs, try a finer beat-tracking hop length or a tempo prior, and re-measure.
3. Let 5–10 people play; use the player-analytics page on *their* logs.
4. Only then consider anything model-based (e.g. supervised intensity) — and evaluate it before claiming it.
