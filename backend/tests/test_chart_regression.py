"""
V7.1 chart-density regression tests (Python reference implementation, bit-exact with the browser: see test_mp_chart.py).

The fixtures in tests/fixtures/regression are the REAL analysis pipeline's output for six synthetic songs with a known energy plan
(backend/synth/regression_songs.py, rebuilt by scripts/make_regression_fixtures.py). Nothing in the generator knows about any song:
the same code has to follow the music in all of them. The thresholds below are relative (a climax has to be clearly denser than the
calm part of the SAME song), not tuned absolute numbers, so a different but sensible tuning still passes and a regression fails.

Scenarios (the six of the V7.1 brief): gradual fade-out, energetic late climax, sustained vocal passage, sudden instrumental burst,
alternating quiet/loud, consistent energy. Plus: the position in the song must not matter.
"""
import json
import os

import pytest

from multiplayer.chart import START_AFTER, SUBDIV_MIN_GAP, chart_beats, plan_chart, uses_onset_grid

HERE = os.path.dirname(os.path.abspath(__file__))
FIX = os.path.join(HERE, "fixtures", "regression")
NAMES = ["fade_out", "late_climax", "early_climax", "sustained_vocal", "sudden_burst", "alternating", "consistent"]
DIFFS = ["easy", "normal", "hard"]


@pytest.fixture(scope="module")
def songs():
    out = {}
    for n in NAMES:
        with open(os.path.join(FIX, n + ".json"), encoding="utf-8") as f:
            out[n] = json.load(f)
    return out


def sec(a, name):
    s = next(s for s in a["regression"]["sections"] if s["name"] == name)
    return s["start"], s["end"]


def density(notes, lo, hi):
    return sum(1 for n in notes if lo <= n["time"] < hi) / (hi - lo)


def chart(a, diff="normal"):
    return plan_chart(a, diff, "normal", None)


# ------------------------------------------------------------------------------------------------ the six scenarios

def test_late_energetic_climax_is_not_thinned_out(songs):
    """The climax is at ~80 % of the song. Its density has to be at least that of the loudest earlier part, and clearly above the quiet part."""
    a = songs["late_climax"]
    n = chart(a)
    climax, chorus, verse, brk = (density(n, *sec(a, s)) for s in ("climax", "chorus", "verse", "break"))
    assert climax >= chorus - 0.05
    assert climax > 1.5 * brk and climax > 1.5 * verse
    assert climax >= 3.0                                   # normal difficulty: a beat plus the eighth-note fills (about two beats a second at 108 BPM)


def test_position_in_the_song_does_not_matter(songs):
    """The same climax at 80 % and at 20 % of the song gets the same density: the generator never assumes the song is ending."""
    late = density(chart(songs["late_climax"]), *sec(songs["late_climax"], "climax"))
    early = density(chart(songs["early_climax"]), *sec(songs["early_climax"], "climax"))
    assert abs(late - early) <= 0.25 * max(late, early)


def test_sustained_vocal_climax_gets_more_notes_than_the_calm_part(songs):
    """A held, high-energy vocal passage with almost no onsets is denser than the same song's calm vocal passage (the V7.1 bug)."""
    a = songs["sustained_vocal"]
    for diff in ("easy", "normal"):
        n = chart(a, diff)
        held, calm = density(n, *sec(a, "held_climax")), density(n, *sec(a, "calm_vocal"))
        assert held >= 1.3 * calm, (diff, held, calm)
    n = chart(a, "hard")
    assert density(n, *sec(a, "held_climax")) > density(n, *sec(a, "calm_vocal"))
    # and it falls back afterwards (the passage ends, it is not "the end of the song")
    n = chart(a)
    assert density(n, sec(a, "calm_again")[0] + 5, sec(a, "calm_again")[1]) < 0.75 * density(n, *sec(a, "held_climax"))


def test_the_sustained_climax_is_dense_with_few_onsets(songs):
    """Proof that the density does NOT come from the onset detector: the held passage has far fewer onsets per second than the groove."""
    a = songs["sustained_vocal"]
    on = a["onsets"]["times"]
    held = sum(1 for t in on if sec(a, "held_climax")[0] <= t < sec(a, "held_climax")[1]) / 30.0
    groove = sum(1 for t in on if sec(a, "groove")[0] <= t < sec(a, "groove")[1]) / 30.0
    assert held < 0.6 * groove


def test_a_short_instrumental_burst_is_followed_and_then_forgotten(songs):
    a = songs["sudden_burst"]
    n = chart(a)
    before = density(n, 10, 40)
    burst = density(n, 40, 43)
    after = density(n, 49, 90)                              # 6 s after the burst: back to the groove's density
    assert burst >= 1.5 * before                            # a 3 s section is not merged away
    assert abs(after - before) <= 0.25 * before             # and it leaves nothing behind


def test_alternating_quiet_and_loud_follows_every_change(songs):
    a = songs["alternating"]
    n = chart(a)
    loud = [density(n, *sec(a, s)) for s in ("loud1", "loud2", "loud3")]
    quiet = [density(n, *sec(a, s)) for s in ("quiet1", "quiet2", "quiet3")]
    assert min(loud) > 2.0 * max(quiet)                     # every loud part is clearly denser than every quiet part
    assert max(loud) - min(loud) < 0.3 * max(loud)          # the three loud parts are treated alike, and so are the quiet ones
    assert max(quiet) - min(quiet) < 0.5


def test_gradual_fade_out_thins_the_chart_gradually(songs):
    a = songs["fade_out"]
    n = chart(a)
    start, end = sec(a, "fade")
    third = (end - start) / 3
    d = [density(n, start + i * third, start + (i + 1) * third) for i in range(3)]
    chorus = density(n, *sec(a, "chorus"))
    assert d[0] >= d[1] >= d[2]                             # never denser while the music gets quieter
    assert d[2] < 0.6 * chorus                              # the end is clearly sparser
    assert d[1] > 0 and d[2] > 0                            # no cliff: the chart does not simply stop
    assert max(d[0] - d[1], d[1] - d[2]) < 0.75 * chorus    # no single jump from full density to nothing


def test_consistent_energy_gives_a_consistent_chart(songs):
    a = songs["consistent"]
    n = chart(a)
    parts = [density(n, 10 + 20 * i, 30 + 20 * i) for i in range(4)]
    assert max(parts) - min(parts) < 0.3                    # no flicker between tiers on a flat song
    beat_rate = 108.0 / 60.0
    assert abs(parts[0] - beat_rate) < 0.25 * beat_rate     # normal difficulty on a flat song = about one note per beat


@pytest.mark.parametrize("name", ["fade_out", "late_climax", "sustained_vocal", "sudden_burst", "alternating"])
def test_difficulty_is_configurable_and_ordered(songs, name):
    a = songs[name]
    counts = [len(chart(a, d)) for d in DIFFS]
    assert counts[0] < counts[1] < counts[2]


# ------------------------------------------------------------------------------------------------ rules for every chart

@pytest.mark.parametrize("name", NAMES)
@pytest.mark.parametrize("diff", DIFFS)
def test_chart_rules_hold_for_every_song_and_difficulty(songs, name, diff):
    a = songs[name]
    n = chart(a, diff)
    times = [x["time"] for x in n]
    assert times == sorted(times)
    gaps = [b - c for c, b in zip(times, times[1:])]
    assert min(gaps) >= SUBDIV_MIN_GAP[diff] - 1e-9         # reasonable minimum spacing: no two notes closer than the difficulty allows
    assert all(g > 0.05 for g in gaps)                      # never simultaneous
    assert min(times) >= START_AFTER
    beats = chart_beats(a, "normal")
    for x in n:
        if x["kind"] == "beat":                             # every beat note is exactly on a detected beat
            assert any(abs(x["time"] - b) < 1e-9 for b in beats)
    if not uses_onset_grid(a):
        mids = [(b1 + b2) / 2 for b1, b2 in zip(beats, beats[1:])]
        for x in n:
            if x["kind"] == "onset" and x["tier"] == 3:     # Intense eighth notes sit exactly between two beats (selective, on the grid)
                assert any(abs(x["time"] - m) < 1e-9 for m in mids)


@pytest.mark.parametrize("name", NAMES)
def test_eighth_notes_are_selective(songs, name):
    """Even on Hard the chart never becomes a wall of notes: at most about 4 notes per second on average at 108 BPM."""
    a = songs[name]
    n = chart(a, "hard")
    assert len(n) / a["song"]["duration"] < 4.0


@pytest.mark.parametrize("name", NAMES)
def test_charts_are_deterministic(songs, name):
    a = songs[name]
    assert chart(a) == chart(a)
    assert plan_chart(a, "normal", "normal", 4821) == plan_chart(a, "normal", "normal", 4821)


def test_no_notes_in_real_silence():
    """The generator must not invent notes where the music is silent (the old silence rule is kept)."""
    import copy
    with open(os.path.join(FIX, "consistent.json"), encoding="utf-8") as f:
        a = json.load(f)
    quiet = copy.deepcopy(a)
    for r in quiet["timeline"]:
        if 30 < r["timestamp"] < 50:
            for k in ("energy", "low_energy", "low_mid_energy", "high_mid_energy", "high_energy", "onset_strength"):
                r[k] = 0.0
    n = chart(quiet)
    assert not [x for x in n if 31 < x["time"] < 49]


def test_transient_layer_lifts_the_curve_briefly_and_decays():
    """The MICRO signal on its own: a 1 s spike in onset strength with NO change in loudness (a drum fill on a flat song) raises
    the intensity curve for a moment and leaves nothing behind. This isolates the layer that the section-level tests cannot see."""
    import copy
    from multiplayer.chart import curve_at, intensity_curve
    with open(os.path.join(FIX, "consistent.json"), encoding="utf-8") as f:
        a = json.load(f)
    spiked = copy.deepcopy(a)
    for r in spiked["timeline"]:
        if 40.0 <= r["timestamp"] < 41.0:
            r["onset_strength"] = r["onset_strength"] * 8.0 + 1.0
    c0, c1 = intensity_curve(a), intensity_curve(spiked)
    assert max(curve_at(c1, t) - curve_at(c0, t) for t in (40.2, 40.5, 40.9, 41.3)) >= 0.08      # it reacts, within the spike
    assert abs(curve_at(c1, 36.0) - curve_at(c0, 36.0)) < 1e-9                                      # nothing before it
    assert abs(curve_at(c1, 46.0) - curve_at(c0, 46.0)) < 0.01                                      # and nothing 5 s after it
    assert c1["macro"] == c0["macro"]                                                              # the sustained envelope is untouched
