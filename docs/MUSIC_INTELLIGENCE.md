# Music Intelligence & Chart Generation (`planchart-2`)

Samba Beatmaster builds note charts directly from each uploaded audio file using `backend/analysis/pipeline.py` (contract version `0.5.0-ds`) and the chart generator `planChart()` in `frontend/src/engine/game.ts` (with a bit-exact Python port in `backend/multiplayer/chart.py`).

## 1. Audio Analysis Pipeline (`backend/analysis/`)

1. **Decoding (`loader.py`):** Decodes mono `float32` audio at `22050 Hz` (`TARGET_SR`). Falls back to bundled `ffmpeg` (`imageio-ffmpeg`) when `librosa`/`soundfile` cannot decode container variants (such as `.m4a`, `.mpeg`, `.wma`). Uses strict MPEG Layer-III frame-chain validation (`looks_like_mp3`) so non-MP3 video/streams aren't misidentified. If server decoding fails (e.g. damaged audio or Windows Smart App Control blocking native decoders), the browser decodes locally via Web Audio (`frontend/src/engine/browserDecode.ts`) and uploads WAV.
2. **Preprocessing (`preprocessing.py`):** Trims leading/trailing silence while recording `song.trim_offset_sec` so beat timestamps stay aligned with the original audio file clock.
3. **Frame Features (`features.py`, `timeline.py`):** Extracts RMS energy, four energy bands (`low_energy`, `low_mid_energy`, `high_mid_energy`, `high_energy`), spectral centroid, spectral flux, and onset strength envelope at ~0.1 s timeline resolution.
4. **Beat Tracking & Pulse Strength (`beat_tracking.py`):** Runs `librosa.beat.beat_track(..., trim=False)` so trailing sustained vocal or ambient sections keep their beat grid (only true near-silent edges `< 2%` of the loudest 1 s window are dropped). Computes `pulse_strength` (`0..1`): when `< 0.15`, the song is treated as lacking a steady beat and gameplay charts fall back to the song's strongest detected onsets (`usesOnsetGrid`).
5. **Intensity Clustering (`intensity.py`):** 1 s-smoothed standardized features clustered with K-Means (`k = 3`) into `LOW`, `MEDIUM`, `HIGH` segments with silhouette validation (refuses flat tracks as `reliable: false`). Short `HIGH` bursts (`>= 0.75 s`, or `< 0.75 s` if smoothed energy `>= 1.3x` song median) are preserved rather than merged away.
6. **Visuals (`api/visuals.py`):** Generates a compressed log-frequency mel spectrogram and peak waveform using the already-decoded audio buffer (single-decode path).

## 2. Continuous Density Model (`chartIntensity.ts` / `multiplayer/chart.py`)

In v7.1 (`planchart-2`), note density switched from coarse K-Means segment labels to a continuous energy + transient curve using only arithmetic/square-root operations so TypeScript and Python produce bit-identical results:

- **Macro (sustained) layer:** Every `0.1 s`, combines `0.6 * sqrt(RMS / median_RMS)` and `0.4 * band_weighted_sqrt(min(4, band / median_band))` (weights `0.15, 0.35, 0.35, 0.15` favouring vocals/presence in `250 Hz - 6 kHz`), smoothed (`±6` steps), passed through an asymmetric envelope follower (`attack = 0.4 s`, `release = 2.0 s`, fast `drop_release = 0.6 s` on real drops), and normalized by the song's 10th–90th percentile spread (floor `0.5`).
- **Micro (transient) layer:** Onset-strength peaks above their local `~4 s` average boost the curve by up to `+0.16`, decaying with `tau = 1.2 s`.
- **Tiers & hysteresis:** Beats map to `Sparse`, `Steady`, `Dense`, and `Intense` at thresholds `0.28 / 0.64 / 0.82` with upward hold (`2` beats), downward hold (`4` beats, or `1` beat on a sharp drop), and instant step-up on sudden bursts (`> 0.25` rise). Difficulty shifts tier (`easy: -1`, `hard: +1`).
- **Notes per tier:**
  - `Sparse`: every 2nd beat
  - `Steady`: every beat (plus occasional variety bonuses)
  - `Dense`: every beat + strong detected onsets between beats
  - `Intense`: `Dense` + selective eighth-note midpoints after odd beats, bounded by minimum spacing (`SUBDIV_MIN_GAP`: `easy = 0.26 s`, `normal = 0.20 s`, `hard = 0.17 s`).
- **Silence rule:** Beats where smoothed energy falls below `5%` of the 95th percentile are omitted (`SILENCE_FRACTION = 0.05`), and no notes are placed in the first `1.5 s` (`START_AFTER = 1.5`).

## 3. Synthetic Regression Benchmarks

Measured in `backend/tests/test_chart_regression.py` and `frontend/scripts/regression_check.ts` against synthetic fixtures (`backend/tests/fixtures/regression/`):

| Song Fixture | Section | Easy (notes/s) | Normal (notes/s) | Hard (notes/s) |
|---|---|---:|---:|---:|
| `fade_out` | intro (0–12 s) | 0.83 | 0.83 | 1.58 |
| `fade_out` | chorus (36–60 s) | 1.79 | 3.54 | 3.58 |
| `fade_out` | fade (60–90 s) | 1.10 | 2.17 | 3.00 |
| `late_climax` | verse (16–40 s) | 0.92 | 1.79 | 3.58 |
| `late_climax` | climax (66–90 s) | 2.71 | 3.58 | 3.62 |
| `early_climax` | climax (16–40 s) | 2.75 | 3.50 | 3.58 |
| `sustained_vocal` | calm_vocal (30–50 s) | 1.00 | 1.85 | 2.05 |
| `sustained_vocal` | held_climax (50–80 s) | 1.83 | 3.00 | 3.03 |
| `sudden_burst` | burst (40–43 s) | 2.33 | 3.33 | 3.67 |
| `consistent` | flat (0–90 s) | 0.89 | 1.80 | 3.53 |

> **Honest caveat:** These fixtures are synthetic audio loops designed to verify envelope tracking and regression properties; they do not prove musical feel or ground-truth BPM accuracy across commercial recordings.

## 4. Highlight Mode & Custom Sections (`frontend/src/engine/highlight.ts`)

- **Auto Highlight (`findHighlight`):** Scores candidate `60–90 s` windows on `0.5 s` bins across six weighted dimensions (`energy`, `onset`, `variation`, `beat`, `playable`, `edges`) and rejects silent/unsteady candidates. Always plans notes on the **full song** first (`planHighlightChart`) so song-wide context is preserved, then slices and rebases note timestamps to `0`.
- **Custom Sections (`customSectionRange`):** In single-player Play, players can choose custom start/end bounds snapped to whole seconds (`15 s` minimum, `300 s` maximum, enforced identically by `backend/leaderboard/store.py`).

## 5. Known Limits

- No vocal F0 pitch tracking, stem separation, lyric alignment, or verse/chorus labeling.
- Half/double-time BPM octave errors remain a manual check via `0.5× / 1.0× / 2.0×` modes and tap-tempo (`T` key).
- Very soft intros (`< 2%` edge RMS or `< 5%` smoothed loudness) intentionally receive no notes.
- Real-song evaluation (`backend/scripts/evaluate_bpm.py`) requires adding local audio tracks and ground-truth BPM entries to `backend/data/reference/bpm_reference.csv`.
