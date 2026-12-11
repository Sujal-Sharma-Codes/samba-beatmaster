"""The server's Python planChart must equal the browser's TypeScript planChart, note for note."""
import copy
import json
import os

import pytest

from multiplayer.chart import (CHART_GENERATOR_VERSION, chart_checksum, grade_for, letter_grade, mulberry32,
                               plan_chart, js_round)

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
DEMO = os.path.join(BACKEND, "data", "analysis", "demo_synthetic_100bpm.json")
GOLDEN = os.path.join(HERE, "fixtures", "chart_golden.json")

# the same controlled changes as VARIANTS in frontend/scripts/gen_chart_golden.ts
def _mut(a, variant):
    if variant == "onset_grid":
        a["tempo"]["reliable"] = False
    elif variant == "pulse_low":
        a["tempo"]["pulse_strength"] = 0.05
    elif variant == "flat_intensity":
        a["intensity"]["reliable"] = False
    elif variant == "silence_gap":
        for r in a["timeline"]:
            if 12 < r["timestamp"] < 17:
                r["energy"] = 0
    elif variant == "no_segments":
        a["intensity"]["segments"] = []
    return a


@pytest.fixture(scope="module")
def golden():
    with open(GOLDEN) as f:
        return json.load(f)


@pytest.fixture(scope="module")
def demo():
    with open(DEMO, encoding="utf-8") as f:
        return json.load(f)


def test_generator_version_matches_the_golden_files(golden):
    assert golden["generator"] == CHART_GENERATOR_VERSION


def test_python_chart_equals_typescript_chart_for_every_golden_case(golden, demo):
    """162 cases: 6 analysis variants x 3 difficulties x 3 tempo modes x 3 seeds (none, 1000, 4821)."""
    assert len(golden["cases"]) >= 150
    bad = []
    for c in golden["cases"]:
        a = _mut(copy.deepcopy(demo), c["variant"])
        notes = plan_chart(a, c["difficulty"], c["mode"], c["seed"])
        got = [[n["time"], n["lane"], n["kind"], n["tier"]] for n in notes]
        if got != c["notes"]:
            bad.append((c["variant"], c["difficulty"], c["mode"], c["seed"], len(got), len(c["notes"])))
        elif chart_checksum(notes, c["difficulty"], c["mode"], c["seed"]) != c["checksum"]:
            bad.append(("checksum", c["variant"], c["difficulty"], c["mode"], c["seed"]))
    assert not bad, bad[:5]


def test_golden_cases_exercise_the_hard_parts(golden):
    kinds = {n[2] for c in golden["cases"] for n in c["notes"]}
    assert kinds == {"beat", "onset"}
    # 6 analysis variants make only 3 different charts (pulse_low = onset_grid, no_segments = flat_intensity), so 81 distinct
    assert len({c["checksum"] for c in golden["cases"]}) >= 80          # the cases really differ
    assert all(len(c["notes"]) > 5 for c in golden["cases"])


JS_MULBERRY = {   # printed by the real mulberry32 in frontend/src/engine/game.ts (node), first five values per seed
    1000: [0.7951949068810791, 0.8276879135519266, 0.6915161057841033, 0.8805752142798156, 0.017807392636314034],
    4821: [0.19585301843471825, 0.02031775563955307, 0.7633985111024231, 0.33450381737202406, 0.22924383194185793],
    0: [0.26642920868471265, 0.0003297457005828619, 0.2232720274478197, 0.1462021479383111, 0.46732782293111086],
    4294967295: [0.8964226141106337, 0.189478256739676, 0.7156526781618595, 0.9440599093213677, 0.8452364315744489],
    123456789: [0.2577907438389957, 0.9707721115555614, 0.7853280142880976, 0.20616457983851433, 0.30307188746519387],
}


@pytest.mark.parametrize("seed", sorted(JS_MULBERRY))
def test_mulberry32_is_bit_exact_with_the_browsers_generator(seed):
    r = mulberry32(seed)
    assert [r() for _ in range(5)] == JS_MULBERRY[seed]          # exact float equality, not approximate


def test_js_round_rounds_halves_up_not_to_even():
    assert [js_round(x) for x in (0.5, 1.5, 2.5, -0.5, 2.4999)] == [1, 2, 3, 0, 2]


def test_checksum_changes_with_any_note_setting_or_seed(demo):
    n = plan_chart(demo, "normal", "normal", 4821)
    base = chart_checksum(n, "normal", "normal", 4821)
    assert base == chart_checksum(copy.deepcopy(n), "normal", "normal", 4821)
    n2 = copy.deepcopy(n); n2[5]["lane"] = (n2[5]["lane"] + 1) % 4
    n3 = copy.deepcopy(n); n3[5]["time"] += 0.002
    assert len({base, chart_checksum(n2, "normal", "normal", 4821), chart_checksum(n3, "normal", "normal", 4821),
                chart_checksum(n, "hard", "normal", 4821), chart_checksum(n, "normal", "half", 4821),
                chart_checksum(n, "normal", "normal", 4822), chart_checksum(n[:-1], "normal", "normal", 4821)}) == 7


def test_grades_and_letters_match_game_ts():
    assert [grade_for(x, "normal") for x in (0, 4, 5, 15, 16, 50, 51, 100, 101, 150, 151)] == [
        "ANOMALY", "ANOMALY", "EXCEPTIONAL", "EXCEPTIONAL", "PERFECT", "PERFECT", "GREAT", "GREAT", "GOOD", "GOOD", "MISS"]
    assert grade_for(121, "hard") == "MISS" and grade_for(180, "easy") == "GOOD"
    assert [letter_grade(x) for x in (100, 95, 94.9, 88, 75, 60, 59.9)] == ["S", "S", "A", "A", "B", "C", "D"]


REGRESSION = os.path.join(HERE, "fixtures", "regression")


def test_python_chart_equals_typescript_chart_on_the_regression_songs(golden):
    """V7.1: the six synthetic songs (known energy plan) also have to give the same notes in both implementations."""
    assert {c["song"] for c in golden["regression"]} == {
        "alternating", "consistent", "early_climax", "fade_out", "late_climax", "sudden_burst", "sustained_vocal"}
    bad = []
    for c in golden["regression"]:
        with open(os.path.join(REGRESSION, c["song"] + ".json"), encoding="utf-8") as f:
            a = json.load(f)
        notes = plan_chart(a, c["difficulty"], "normal", None)
        got = [[n["time"], n["lane"], n["kind"], n["tier"]] for n in notes]
        if got != c["notes"] or chart_checksum(notes, c["difficulty"], "normal", None) != c["checksum"]:
            bad.append((c["song"], c["difficulty"], len(got), len(c["notes"])))
    assert not bad, bad
