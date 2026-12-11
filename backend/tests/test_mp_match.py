"""Score computation and event validation in one match (multiplayer/match.py)."""
import pytest

from multiplayer.chart import POINTS, plan_chart
from multiplayer.match import Match
from multiplayer.protocol import MPConfig
import json, os

DEMO = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "analysis", "demo_synthetic_100bpm.json")
NOTES = plan_chart(json.load(open(DEMO)), "normal", "normal", 4821)
START = 5000.0


def mk(difficulty="normal", **cfg):
    config = {"song_id": "demo", "analysis_id": "x", "difficulty": difficulty, "mode": "normal", "seed": 4821,
              "generator_version": "planchart-2", "duration": 31.5}
    m = Match("m1", NOTES, "cs", config, ["a", "b"], MPConfig(**cfg))
    m.start_at = START
    return m


def at(note, off_ms=0.0):          # the wall time at which a press at `off_ms` from `note` happens
    return START + note["time"] + off_ms / 1000.0


def hit(q, n, off=0.0):
    return {"q": q, "k": "h", "n": n["id"], "l": n["lane"], "o": off}


def test_score_matches_the_single_player_formula():
    m = mk()
    q, score, combo = 0, 0, 0
    for n in NOTES[:10]:
        q += 1
        r = m.submit("a", [hit(q, n, 0.0)], at(n))
        combo += 1
        score += POINTS["ANOMALY"] + min(30, combo // 2)
    assert m.players["a"].score == score and m.players["a"].combo == 10 and r["applied"] == 1


def test_grade_comes_from_the_offset_not_from_the_client():
    m = mk()
    n = NOTES[0]
    m.submit("a", [hit(1, n, 40.0)], at(n, 40))                  # 40 ms: PERFECT window
    assert m.players["a"].counts["PERFECT"] == 1 and m.players["a"].score == POINTS["PERFECT"] + 0


def test_miss_resets_combo_and_stray_costs_five():
    m = mk()
    m.submit("a", [hit(1, NOTES[0]), hit(2, NOTES[1])], at(NOTES[1]))
    assert m.players["a"].combo == 2
    m.submit("a", [{"q": 3, "k": "m", "n": NOTES[2]["id"]}], at(NOTES[2], 200))
    assert m.players["a"].combo == 0 and m.players["a"].counts["MISS"] == 1
    before = m.players["a"].score
    m.submit("a", [{"q": 4, "k": "s", "l": 2, "t": NOTES[2]["time"] + 0.3}], at(NOTES[2], 300))
    assert m.players["a"].score == before - 5
    m.players["b"].score = 3
    m.apply_event("b", {"k": "s", "l": 0, "t": 1.0}, START + 1.0)
    assert m.players["b"].score == 0                                  # never below zero


def test_duplicate_event_changes_nothing():
    m = mk()
    n = NOTES[0]
    m.submit("a", [hit(1, n)], at(n))
    snap = m.board("a")
    m.submit("a", [hit(1, n)], at(n))                                 # same q resent
    assert m.board("a") == snap
    assert m.apply_event("a", hit(9, n), at(n)) == "dup"             # same note again under a new q
    assert m.board("a") == snap


def test_sequence_gap_stops_the_batch_and_ack_tells_where():
    m = mk()
    r = m.submit("a", [hit(1, NOTES[0]), hit(3, NOTES[2])], at(NOTES[2]))
    assert r["ack"] == 1 and m.players["a"].counts["ANOMALY"] == 1
    r = m.submit("a", [hit(2, NOTES[1]), hit(3, NOTES[2])], at(NOTES[2]))   # resend from ack + 1
    assert r["ack"] == 3


@pytest.mark.parametrize("ev,why", [
    ({"k": "h", "n": 99999, "l": 0, "o": 0}, "note"),
    ({"k": "h", "n": 0, "l": 3 if NOTES[0]["lane"] != 3 else 2, "o": 0}, "lane"),
    ({"k": "h", "n": 0, "l": NOTES[0]["lane"], "o": 500}, "window"),
    ({"k": "h", "n": 0, "l": NOTES[0]["lane"], "o": float("nan")}, "shape"),
    ({"k": "h", "n": 0, "l": NOTES[0]["lane"], "o": "0"}, "shape"),
    ({"k": "h", "n": True, "l": NOTES[0]["lane"], "o": 0}, "note"),
    ({"k": "x"}, "kind"),
    ("hit", "shape"),
])
def test_invalid_events_are_rejected_and_counted(ev, why):
    m = mk()
    r = m.apply_event("a", ev, at(NOTES[0]))
    assert r == "rejected:" + why and m.players["a"].rejected == 1 and m.players["a"].score == 0


def test_a_hit_from_the_future_is_rejected():
    m = mk()
    n = NOTES[20]
    assert m.apply_event("a", hit(1, n), START + 1.0) == "rejected:future"       # note 20 happens much later
    assert m.players["a"].score == 0


def test_a_stale_hit_is_rejected():
    m = mk()
    n = NOTES[0]
    assert m.apply_event("a", hit(1, n), at(n) + 60) == "rejected:stale"


def test_two_hits_in_one_lane_cannot_be_impossibly_close():
    m = mk()
    lane0 = [n for n in NOTES if n["lane"] == NOTES[0]["lane"]]
    a, b = lane0[0], lane0[1]
    assert m.apply_event("a", hit(1, a), at(a)) == "ok"
    # claim the second note was hit 5 ms after the first (only possible if the notes are that close, which they never are)
    fake = dict(b, time=a["time"] + 0.005)
    m.notes[m.index[b["id"]]] = fake
    assert m.apply_event("a", hit(2, fake), at(fake)) == "rejected:spacing"
    m.notes[m.index[b["id"]]] = b


def test_late_hit_after_server_counted_it_missed_is_rejected():
    m = mk()
    n = NOTES[0]
    m.auto_miss("a", START + n["time"] + m.good + m.cfg.miss_grace + 0.2, connected=True)
    assert m.players["a"].counts["MISS"] >= 1
    assert m.apply_event("a", hit(1, n), at(n)) == "rejected:late"


def test_skipping_misses_cannot_keep_a_combo_alive():
    m = mk()
    m.submit("a", [hit(1, NOTES[0]), hit(2, NOTES[1])], at(NOTES[1]))
    assert m.players["a"].combo == 2
    # the client never reports notes 2..5, then reports note 6 as a hit: everything between was missed first
    m.submit("a", [hit(3, NOTES[6])], at(NOTES[6]))
    p = m.players["a"]
    assert p.counts["MISS"] >= 3 and p.combo == 1 and p.max_combo == 2


def test_server_counts_unreported_notes_as_missed_after_grace():
    m = mk()
    t = START + NOTES[3]["time"] + m.good + m.cfg.miss_grace + 0.1
    assert m.auto_miss("a", t, connected=True)
    assert m.players["a"].counts["MISS"] == 4
    assert not m.auto_miss("a", t + 5, connected=False)              # nothing happens to a disconnected player


def test_auto_miss_waits_after_a_reconnect():
    m = mk()
    m.players["a"].resume_at = START + 20
    assert not m.auto_miss("a", START + 20.5, connected=True)       # grace restarts at the reconnect
    assert m.auto_miss("a", START + 20 + m.cfg.miss_grace + 0.01, connected=True)


def test_finish_needs_every_event_and_counts_the_rest_as_misses():
    m = mk()
    m.submit("a", [hit(1, NOTES[0]), hit(2, NOTES[1])], at(NOTES[1]))
    now = START + NOTES[-1]["time"] + 1
    assert m.finish("a", 5, now) == (False, "resend")               # client says it numbered 5 events, server has 2
    assert m.finish("a", 2, now) == (True, "ok")
    p = m.players["a"]
    assert p.finished and p.counts["MISS"] == len(NOTES) - 2 and p.judged == len(NOTES)
    assert m.finish("a", 2, now) == (True, "ok")                    # idempotent
    assert m.submit("a", [hit(3, NOTES[2])], now)["applied"] == 0    # nothing accepted after finishing


def test_finish_cannot_come_before_the_song_has_played():
    m = mk()
    assert m.finish("a", 0, START + 2.0) == (False, "early")


def test_finish_due_after_the_song_for_a_silent_connected_player():
    m = mk()
    assert not m.finish_due("a", START + 10, True)
    assert m.finish_due("a", START + 31.5 + m.cfg.finish_timeout + 0.1, True)
    assert m.players["a"].finished and m.players["a"].counts["MISS"] == len(NOTES)


def test_events_before_the_start_or_after_the_result_are_ignored():
    m = mk()
    m.start_at = START + 100
    r = m.submit("a", [hit(1, NOTES[0])], START)
    assert r["applied"] == 0 and r["rejected"] == 1 and m.players["a"].score == 0     # the song has not started: that moment is in the future
    m = mk()
    m.result = {"done": True}
    assert m.submit("a", [hit(1, NOTES[0])], at(NOTES[0]))["applied"] == 0


def test_stray_presses_are_capped():
    m = mk(max_strays=3)
    m.players["a"].score = 100
    for i in range(10):
        m.apply_event("a", {"k": "s", "l": 1, "t": 1.0}, START + 1.0)
    assert m.players["a"].score == 85 and m.players["a"].strays == 3


def test_result_winner_draw_and_forfeit():
    m = mk()
    m.players["a"].score, m.players["b"].score = 500, 400
    assert m.result_for(None, "completed")["winner"] == "a"
    m.players["b"].score = 500
    r = m.result_for(None, "completed")
    assert r["winner"] is None and r["draw"] is True                  # a tie is a draw: no hidden tie-break
    r = m.result_for("a", "disconnected")
    assert r["winner"] == "b" and r["forfeiter"] == "a" and not r["draw"]


def test_accuracy_and_grade():
    m = mk()
    for i, n in enumerate(NOTES):
        m.submit("a", [hit(i + 1, n, 0.0)], at(n))
    r = m.result_for(None, "completed")["players"]["a"]
    assert r["accuracy"] == 100.0 and r["grade"] == "S" and r["max_combo"] == len(NOTES) and r["misses"] == 0


# ---- V5.1: strict lane values (an integral float such as 1.0 used to pass the equality check and then be used as an index) ----
def _lane_variants(good):
    return [(1.0 if good == 1 else float(good), "float"), (True, "bool"), (str(good), "string"), (None, "null"),
            (4, "out-of-range"), (-1, "negative"), ([good], "list")]


def test_valid_integer_lane_is_accepted():
    m = mk()
    n = NOTES[0]
    assert m.apply_event("a", {"k": "h", "n": n["id"], "l": n["lane"], "o": 0.0}, at(n)) == "ok"
    assert m.players["a"].lane_last[n["lane"]] == pytest.approx(n["time"])


@pytest.mark.parametrize("variant", range(7))
def test_malformed_hit_lane_is_a_structured_rejection_never_an_exception(variant):
    m = mk()
    n = NOTES[0]
    bad, label = _lane_variants(n["lane"])[variant]
    r = m.apply_event("a", {"k": "h", "n": n["id"], "l": bad, "o": 0.0}, at(n))
    assert r.startswith("rejected:"), label
    assert m.players["a"].score == 0 and m.players["a"].status[0] == 0


@pytest.mark.parametrize("variant", range(7))
def test_malformed_stray_lane_is_a_structured_rejection_never_an_exception(variant):
    m = mk()
    bad, label = _lane_variants(1)[variant]
    r = m.apply_event("a", {"k": "s", "l": bad, "t": 1.0}, START + 1.0)
    assert r.startswith("rejected:"), label
    assert m.players["a"].strays == 0


def test_integral_float_lane_does_not_crash_and_does_not_score():
    """The exact reported case: lane 1.0 on a lane-1 note (and a stray on lane 1.0)."""
    m = mk()
    n = next(x for x in NOTES if x["lane"] == 1)
    assert m.apply_event("a", {"k": "h", "n": n["id"], "l": 1.0, "o": 0.0}, at(n)) == "rejected:lane"
    assert m.apply_event("a", {"k": "s", "l": 1.0, "t": 1.0}, START + 1.0) == "rejected:shape"


def test_invalid_event_then_valid_event_in_one_batch_and_ack_advances():
    m = mk()
    n0, n1 = NOTES[0], NOTES[1]
    batch = [{"q": 1, "k": "h", "n": n0["id"], "l": 1.5, "o": 0.0},          # malformed lane
             {"q": 2, "k": "s", "l": "x", "t": 0.1},                           # malformed stray
             hit(3, n0, 0.0)]                                                    # a good press of the first note
    r = m.submit("a", batch, at(n0))
    assert r == {"ack": 3, "applied": 1, "rejected": 2}
    assert m.players["a"].status[0] == 1
    # the outbox is not stuck: the next sequence number is accepted
    assert m.submit("a", [hit(4, n1, 0.0)], at(n1))["ack"] == 4


def test_sequence_ack_recovers_after_a_gap_and_a_resend():
    m = mk()
    n0, n1 = NOTES[0], NOTES[1]
    assert m.submit("a", [hit(2, n1, 0.0)], at(n1))["ack"] == 0            # gap: q=1 is missing, nothing applied
    r = m.submit("a", [hit(1, n0, 0.0), hit(2, n1, 0.0)], at(n1))           # the client resends from ack+1
    assert r["ack"] == 2 and r["applied"] == 2


def test_an_unexpected_internal_error_is_contained_and_still_advances_the_ack(monkeypatch):
    m = mk()
    n0 = NOTES[0]
    boom = {"n": 0}
    real = m.apply_event

    def flaky(pid, ev, now):
        boom["n"] += 1
        if boom["n"] == 1:
            raise RuntimeError("simulated bug")
        return real(pid, ev, now)

    monkeypatch.setattr(m, "apply_event", flaky)
    r = m.submit("a", [hit(1, n0, 0.0), hit(2, NOTES[1], 0.0)], at(NOTES[1]))
    assert r["ack"] == 2 and r["rejected"] == 1 and r["applied"] == 1
    assert m.players["a"].reject_reasons.get("internal") == 1
