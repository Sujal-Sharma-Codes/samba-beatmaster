"""Leaderboard rules (no web server needed): validation, best-score saving, duplicates, fairness, persistence."""
import os
import sqlite3
import tempfile

import pytest

from leaderboard import store as lb


def sub(**kw):
    d = dict(player_id="player-aaaa-1111", display_name="Ana", run_id="run-00000001", song_id="song1", song_name="Gravity Parade",
             difficulty="normal", mode="normal", chart_version=lb.CHART_VERSION, section_type="full", seed=None,
             score=10000, accuracy=90.0, max_combo=100, notes=200, grade="A", completed=True, auto=False)
    d.update(kw)
    return d


@pytest.fixture
def db_path(tmp_path):
    return str(tmp_path / "lb.sqlite3")


@pytest.fixture
def s(db_path):
    return lb.LeaderboardStore(db_path)


def put(s, **kw):
    return s.submit(lb.validate_submission(sub(**kw)))


def test_incomplete_auto_and_impossible_runs_are_rejected():
    for bad in (dict(completed=False), dict(auto=True), dict(accuracy=101), dict(score=-1), dict(max_combo=999), dict(score=10**7),
                dict(notes=3), dict(difficulty="insane"), dict(player_id="x"), dict(display_name="<>"), dict(score=200 * 210 + 1),
                dict(section_type="highlight"), dict(score="9"), dict(accuracy=float("nan"))):
        with pytest.raises(lb.ValidationError):
            lb.validate_submission(sub(**bad))


def test_name_is_cleaned():
    r = lb.validate_submission(sub(display_name="  A<b>n   a'x  "))
    assert r["display_name"] == "Abn ax"


def test_score_saved_and_best_only_improves(s):
    assert put(s)["improved"] is True
    low = put(s, run_id="run-00000002", score=8000, accuracy=85.0)
    assert low["improved"] is False and low["personal_best"]["score"] == 10000
    hi = put(s, run_id="run-00000003", score=12000, accuracy=95.0, max_combo=150)
    assert hi["improved"] is True and hi["personal_best"]["score"] == 12000 and hi["personal_best"]["max_combo"] == 150
    assert s.status()["records"] == 1


def test_duplicate_run_id_is_not_counted_twice(s):
    put(s)
    dup = put(s, score=99999 % 40000)                  # same run_id, different numbers: ignored
    assert dup["duplicate"] is True and dup["improved"] is False
    assert s.board("song", song_id="song1", difficulty="normal")["entries"][0]["score"] == 10000


def test_rankings_update_and_tie_breaks(s):
    put(s, player_id="player-bbbb-2222", display_name="Ben", run_id="run-b0000001", score=9000)
    put(s)
    put(s, player_id="player-cccc-3333", display_name="Cy", run_id="run-c0000001", score=10000, accuracy=92.0)
    b = s.board("song", song_id="song1", difficulty="normal", player_id="player-bbbb-2222")
    assert [e["name"] for e in b["entries"]] == ["Cy", "Ana", "Ben"] and b["me"]["rank"] == 3
    put(s, player_id="player-bbbb-2222", display_name="Ben", run_id="run-b0000002", score=20000, accuracy=99.0, max_combo=180)
    b = s.board("song", song_id="song1", difficulty="normal", player_id="player-bbbb-2222")
    assert [e["name"] for e in b["entries"]][0] == "Ben" and b["me"]["rank"] == 1 and b["total_players"] == 3


def test_songs_difficulties_modes_and_versions_are_separated(s):
    put(s)
    put(s, run_id="run-00000010", song_id="song2", song_name="Other", score=50000 % 40000)
    put(s, run_id="run-00000011", difficulty="hard", score=15000)
    put(s, run_id="run-00000012", mode="double", score=15000)
    put(s, run_id="run-00000013", chart_version="planchart-9", score=15000)
    put(s, run_id="run-00000014", seed=77, score=15000)
    b = s.board("song", song_id="song1", difficulty="normal")
    assert b["total_players"] == 1 and b["entries"][0]["score"] == 10000
    assert s.board("song", song_id="song1", difficulty="hard")["entries"][0]["score"] == 15000
    assert s.board("difficulty", difficulty="hard")["total_players"] == 1
    assert s.board("song", song_id="song1", difficulty="normal", mode="double")["entries"][0]["score"] == 15000
    assert s.board("song", song_id="song1", difficulty="normal", chart_version="planchart-9")["entries"][0]["score"] == 15000
    assert s.board("song", song_id="song1", difficulty="normal", pattern="seed-77")["entries"][0]["score"] == 15000
    assert s.status()["records"] == 6


def test_highlight_and_full_song_never_mix(s):
    put(s, score=10000)
    put(s, run_id="run-00000020", section_type="highlight", highlight_start=30.04, highlight_end=100.0, score=4000, notes=80, max_combo=40)
    assert s.board("global")["entries"][0]["score"] == 10000 and s.board("global")["total_players"] == 1
    hl = s.board("global", section_type="highlight")
    assert hl["total_players"] == 1 and hl["entries"][0]["score"] == 4000
    sec = lb.section_key("highlight", 30.04, 100.0)
    assert s.board("song", song_id="song1", difficulty="normal", section_type="highlight", section=sec)["entries"][0]["score"] == 4000
    assert s.board("song", song_id="song1", difficulty="normal", section_type="highlight", section="hl-1.0-70.0")["entries"] == []
    with pytest.raises(lb.ValidationError):
        s.board("song", song_id="song1", difficulty="normal", section_type="highlight")


def test_global_rating_is_fair_across_songs(s):
    # Ana: 100% of the best on song1, Ben: 50% on song1 but the only player on song2 (hard to compare raw scores).
    put(s, score=20000, notes=200 + 0, max_combo=100)
    put(s, player_id="player-bbbb-2222", display_name="Ben", run_id="run-b0000001", score=10000)
    put(s, player_id="player-bbbb-2222", run_id="run-b0000002", display_name="Ben", song_id="song2", song_name="Tiny", score=500, notes=20, max_combo=10)
    g = s.board("global")
    names = [e["name"] for e in g["entries"]]
    assert names == ["Ben", "Ana"]                     # 50 + 100 = 150 > 100
    assert g["entries"][0]["rating"] == 150.0 and g["entries"][0]["boards"] == 2
    assert g["entries"][1]["song_name"] == "Gravity Parade" and g["entries"][1]["score"] == 20000


def test_top_100_limit_and_me_outside_top(s):
    for i in range(105):
        put(s, player_id=f"player-{i:04d}-xxxx", display_name=f"P{i}", run_id=f"run-{i:08d}", score=1000 + i * 10)
    b = s.board("song", song_id="song1", difficulty="normal", player_id="player-0000-xxxx", limit=500)
    assert len(b["entries"]) == 100 and b["total_players"] == 105 and b["me"]["rank"] == 105 and b["entries"][0]["score"] == 1000 + 104 * 10


def test_personal_records_have_ranks(s):
    put(s, player_id="player-bbbb-2222", run_id="run-b0000001", score=30000 % 40000)
    put(s)
    put(s, run_id="run-00000002", song_id="song2", song_name="Solo", score=777)
    p = s.personal("player-aaaa-1111")
    assert p["best"]["score"] == 10000 and p["best"]["rank"] == 2 and p["best"]["total"] == 2
    assert {r["song_id"]: r["rank"] for r in p["records"]} == {"song1": 2, "song2": 1}
    assert s.personal("player-nobody-0")["records"] == []


def test_scores_survive_a_restart(db_path):
    s1 = lb.LeaderboardStore(db_path)
    put(s1)
    del s1
    s2 = lb.LeaderboardStore(db_path)                  # a new process opening the same file
    assert s2.board("global")["entries"][0]["score"] == 10000
    assert put(s2, run_id="run-00000002", score=11000)["improved"] is True


def test_player_ids_are_not_exposed(s):
    put(s)
    assert "player-aaaa-1111" not in repr(s.board("global")) + repr(s.options())


def test_rename_updates_the_board(s):
    put(s)
    put(s, run_id="run-00000002", display_name="Ana2", score=1)
    assert s.board("global")["entries"][0]["name"] == "Ana2"
