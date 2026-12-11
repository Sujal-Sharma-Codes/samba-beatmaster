"""V5.1 final multiplayer upgrade: player identity, the two-player lobby, ready / host-only start, rematch voting,
result consistency and the score breakdown (multiplayer/hub.py, rooms.py, match.py).  No sockets: the hub is driven directly."""
import pytest

from multiplayer.chart import CHART_GENERATOR_VERSION, POINTS
from multiplayer.protocol import MPError
from mp_util import fx_for, honest_events, make_hub, room_with_two, start_playing

PID_A = "profile-aaaaaaaa-1111"
PID_B = "profile-bbbbbbbb-2222"


def err(fn, *a, **k):
    with pytest.raises(MPError) as ei:
        fn(*a, **k)
    return ei.value.code


def finish_both(hub, clock, room, m, hid, gid, skip_guest=(), offset_guest=0.0):
    """Both players play the whole chart in song time (events are only valid close to when they happen), then both report finished."""
    evs = {"A": honest_events(m, hid), "B": honest_events(m, gid, offset_ms=offset_guest, skip=skip_guest)}
    for i, n in enumerate(m.notes):
        clock.t = m.start_at + n["time"] + 0.01
        for sid in ("A", "B"):
            r, _ = hub.submit_events(sid, m.id, [evs[sid][i]])
            assert r["rejected"] == 0, (sid, i, r)
    clock.t = m.start_at + m.duration + 1.0
    for sid, pid in (("A", hid), ("B", gid)):
        r, _ = hub.finish(sid, m.id, m.players[pid].last_q)
        assert r["ok"], r
    assert room.state == "finished"


# ---------------- identity ----------------
def test_two_distinct_identities_in_one_room():
    hub, _ = make_hub()
    r, _ = hub.create_room("A", "1", "Sujal", PID_A)
    g, _ = hub.join_room("B", "2", r["room"]["code"], "Riya", PID_B)
    pl = g["room"]["players"]
    assert [p["name"] for p in pl] == ["Sujal", "Riya"] and [p["role"] for p in pl] == ["host", "guest"]
    assert r["player_id"] != g["player_id"] and r["token"] != g["token"]
    assert PID_A not in str(g["room"]) and PID_B not in str(g["room"])         # profile ids are not shown to the other player


def test_duplicate_display_names_are_told_apart():
    hub, _ = make_hub()
    r, _ = hub.create_room("A", "1", "Sujal", PID_A)
    g, _ = hub.join_room("B", "2", r["room"]["code"], "sujal", PID_B)
    names = [p["name"] for p in g["room"]["players"]]
    assert names == ["Sujal", "sujal (2)"] and len({n.lower() for n in names}) == 2


def test_long_duplicate_name_still_fits():
    hub, _ = make_hub()
    r, _ = hub.create_room("A", "1", "X" * 16, PID_A)
    g, _ = hub.join_room("B", "2", r["room"]["code"], "X" * 16, PID_B)
    assert len(g["room"]["players"][1]["name"]) <= 16 and g["room"]["players"][1]["name"].endswith("(2)")


def test_same_profile_cannot_be_both_players():
    hub, _ = make_hub()
    r, _ = hub.create_room("A", "1", "Sujal", PID_A)
    assert err(hub.join_room, "B", "2", r["room"]["code"], "Sujal", PID_A) == "profile_in_room"
    assert len(hub.rooms[r["room"]["code"]].players) == 1


@pytest.mark.parametrize("bad", ["short", "has space in it!!", "x" * 90, 12345, ["a"]])
def test_malformed_profile_id_is_refused(bad):
    hub, _ = make_hub()
    assert err(hub.create_room, "A", "1", "Sujal", bad) == "bad_profile"


def test_profile_id_is_optional_for_older_clients():
    hub, _ = make_hub()
    r, _ = hub.create_room("A", "1", "Sujal")
    hub.join_room("B", "2", r["room"]["code"], "Riya")
    assert len(hub.rooms[r["room"]["code"]].players) == 2


def test_reconnect_must_present_the_same_profile():
    hub, clock = make_hub()
    r, _ = hub.create_room("A", "1", "Sujal", PID_A)
    code = r["room"]["code"]
    hub.join_room("B", "2", code, "Riya", PID_B)
    hub.disconnect("A")
    assert err(hub.reconnect, "A2", code, r["player_id"], r["token"], PID_B) == "bad_token"      # right token, wrong profile
    ok, _ = hub.reconnect("A2", code, r["player_id"], r["token"], PID_A)
    assert ok["player_id"] == r["player_id"]


# ---------------- both clients get the same room ----------------
def test_join_sends_the_identical_room_to_both_players():
    hub, _ = make_hub()
    r, _ = hub.create_room("A", "1", "Sujal", PID_A)
    g, fx = hub.join_room("B", "2", r["room"]["code"], "Riya", PID_B)
    to_host, to_guest = fx_for(fx, "A", "room_state")[0][1], fx_for(fx, "B", "room_state")[0][1]
    assert to_host == to_guest == g["room"]                      # exactly the same data, including rev and status
    assert to_host["status"] == "both_connected"


def test_room_status_words_follow_the_room():
    hub, clock = make_hub()
    r, _ = hub.create_room("A", "1", "Sujal", PID_A)
    code = r["room"]["code"]
    room = hub.rooms[code]
    assert room.status() == "waiting_opponent"
    hub.join_room("B", "2", code, "Riya", PID_B)
    assert room.status() == "both_connected"
    hub.set_ready("B", True)
    assert room.status() == "one_not_ready"
    hub.set_ready("A", True)
    assert room.status() == "both_ready"
    hub.disconnect("B")
    assert room.status() == "player_disconnected"
    hub.reconnect("B2", code, *[p for p in (next(iter(room.players)),)], "x") if False else None


def test_every_change_raises_rev_and_replies_carry_the_current_rev():
    hub, _ = make_hub()
    r, _ = hub.create_room("A", "1", "S", PID_A)
    revs = [r["room"]["rev"]]
    g, fx = hub.join_room("B", "2", r["room"]["code"], "R", PID_B)
    revs.append(g["room"]["rev"])
    for sid, ready in (("A", True), ("B", True), ("B", False)):
        _, fx = hub.set_ready(sid, ready)
        revs.append(fx_for(fx, "A", "room_state")[0][1]["rev"])
    assert revs == sorted(set(revs)) and len(revs) == 5


def test_ping_reports_the_room_rev_and_room_sync_heals_a_missed_update():
    hub, _ = make_hub()
    r, _ = hub.create_room("A", "1", "S", PID_A)
    code = r["room"]["code"]
    hub.join_room("B", "2", code, "R", PID_B)                    # pretend the host never received this broadcast
    p = hub.ping(1.0, "A")
    assert p["room_rev"] == hub.rooms[code].rev > r["room"]["rev"]
    assert "room_rev" not in hub.ping(1.0, "nobody")
    synced, fx = hub.room_sync("A")
    assert [x["name"] for x in synced["room"]["players"]] == ["S", "R"] and not fx


# ---------------- ready and start ----------------
def test_joining_never_starts_a_match():
    hub, _ = make_hub()
    code, *_ = room_with_two(hub, ready=False)
    assert hub.rooms[code].state == "lobby" and hub.rooms[code].match is None


def test_start_needs_both_ready_and_only_the_host_may_start():
    hub, _ = make_hub()
    code, *_ = room_with_two(hub, ready=False)
    assert err(hub.start_battle, "A") == "not_ready"             # nobody ready
    hub.set_ready("A", True)
    assert err(hub.start_battle, "A") == "not_ready"             # host only
    hub.set_ready("B", True)
    assert err(hub.start_battle, "B") == "not_host"              # the guest cannot start
    hub.start_battle("A")
    assert hub.rooms[code].state == "preparing"


def test_start_with_a_disconnected_guest_is_refused_and_ready_is_cleared():
    hub, _ = make_hub()
    code, hid, gid, *_ = room_with_two(hub)
    hub.disconnect("B")
    assert not hub.rooms[code].players[gid].ready                # coming back means confirming again
    assert err(hub.start_battle, "A") == "not_ready"


def test_duplicate_start_requests_make_one_match_and_one_countdown():
    hub, clock = make_hub()
    code, *_ = room_with_two(hub)
    r1, fx1 = hub.start_battle("A")
    first = hub.rooms[code].match
    assert err(hub.start_battle, "A") == "wrong_state"
    assert hub.rooms[code].match is first and len(fx_for(fx1, "A", "match_prepare")) == 1


def test_readiness_cannot_change_once_the_match_is_starting_or_playing():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    assert err(hub.set_ready, "A", False) == "wrong_state" and err(hub.set_ready, "B", False) == "wrong_state"
    assert err(hub.set_config, "A", "hard", None) == "wrong_state"


def test_both_clients_get_the_same_match_start_instruction():
    hub, clock = make_hub()
    code, *_ = room_with_two(hub)
    _, fx = hub.start_battle("A")
    pa, pb = fx_for(fx, "A", "match_prepare")[0][1], fx_for(fx, "B", "match_prepare")[0][1]
    assert pa == pb
    m = hub.rooms[code].match
    hub.chart_report("A", m.id, m.checksum, CHART_GENERATOR_VERSION)
    _, fx = hub.chart_report("B", m.id, m.checksum, CHART_GENERATOR_VERSION)
    sa, sb = fx_for(fx, "A", "match_start")[0][1], fx_for(fx, "B", "match_start")[0][1]
    assert sa == sb and sa["start_at_ms"] == int(m.start_at * 1000)      # one start time, fixed by the server, the same for both
    assert sa["start_at_ms"] / 1000 - clock.t == pytest.approx(hub.cfg.start_lead)


def test_a_disconnect_during_the_countdown_cancels_it_for_both():
    hub, clock = make_hub()
    code, *_ = room_with_two(hub)
    hub.start_battle("A")
    m = hub.rooms[code].match
    hub.chart_report("A", m.id, m.checksum, CHART_GENERATOR_VERSION)
    hub.chart_report("B", m.id, m.checksum, CHART_GENERATOR_VERSION)
    assert hub.rooms[code].state == "countdown"
    fx = hub.disconnect("B")
    room = hub.rooms[code]
    assert room.state == "lobby" and room.match is None and not any(p.ready for p in room.players.values())
    assert fx_for(fx, "A", "match_aborted")
    clock.t += 60
    hub.tick()
    assert room.state == "lobby"                                  # nothing starts later by itself


def test_a_disconnect_in_the_lobby_is_visible_to_the_other_player_and_expires():
    hub, clock = make_hub()
    code, hid, gid, *_ = room_with_two(hub, ready=False)
    fx = hub.disconnect("B")
    st = fx_for(fx, "A", "room_state")[0][1]
    assert st["status"] == "player_disconnected" and [p["connected"] for p in st["players"]] == [True, False]
    clock.t += hub.cfg.reconnect_window + 1
    fx = hub.tick()
    assert len(hub.rooms[code].players) == 1 and fx_for(fx, "A", "room_state")[-1][1]["status"] == "waiting_opponent"


def test_host_leaving_the_lobby_does_not_strand_the_guest():
    hub, clock = make_hub()
    code, *_ = room_with_two(hub, ready=False)
    fx = hub.disconnect("A")
    clock.t += hub.cfg.reconnect_window + 1
    fx = hub.tick()
    closed = fx_for(fx, "B", "room_closed")
    assert closed and code not in hub.rooms                       # the guest is told, and is free to make a new room


def test_a_player_who_reconnects_in_the_lobby_returns_not_ready():
    hub, clock = make_hub()
    code, hid, gid, ht, gt = room_with_two(hub)
    hub.disconnect("B")
    hub.reconnect("B2", code, gid, gt)
    room = hub.rooms[code]
    assert room.players[gid].connected and not room.players[gid].ready and room.status() == "one_not_ready"


# ---------------- results, rematch ----------------
def test_both_clients_receive_the_identical_result_with_names():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    finish_both(hub, clock, room, m, hid, gid, skip_guest=(1, 2, 3))
    res = room.result
    rec, _ = hub.reconnect("A", room.code, hid, room.players[hid].token)     # a player who comes back later is shown the same result
    assert rec["result"] == res
    assert res["winner"] == hid and not res["draw"]
    assert res["names"] == {hid: "Host", gid: "Guest"}
    assert res["players"][hid]["score"] > res["players"][gid]["score"] > 0
    assert res["players"][gid]["misses"] == 3 and res["players"][hid]["misses"] == 0


def test_score_is_exactly_base_plus_combo_bonus_minus_strays():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    # the guest plays with some misses, loose timing (GREAT/GOOD range) and stray presses; the host plays perfectly
    evs_g = honest_events(m, gid, offset_ms=70.0, skip=(0, 5, 6, 7))
    evs_h = honest_events(m, hid)
    qg = 0
    for i, n in enumerate(m.notes):
        clock.t = m.start_at + n["time"] + 0.01
        hub.submit_events("A", m.id, [evs_h[i]])
        if i in (3, 9):                                           # a stray key press just before these notes
            qg += 1
            r, _ = hub.submit_events("B", m.id, [{"q": qg, "k": "s", "l": 2, "t": n["time"] - 0.05}])
            assert r["applied"] == 1
        ev = dict(evs_g[i]); ev["q"] = qg + 1
        qg += 1
        r, _ = hub.submit_events("B", m.id, [ev])
    clock.t = m.start_at + m.duration + 1
    for sid, pid in (("A", hid), ("B", gid)):
        hub.finish(sid, m.id, m.players[pid].last_q)
    res = room.result
    for pid, row in res["players"].items():
        assert row["score"] == row["base_points"] + row["combo_bonus"] - row["stray_penalty"]
        assert row["base_points"] == sum(POINTS[g] * c for g, c in row["counts"].items() if g in POINTS)
        assert row["history"][0] == [0.0, 0] and row["history"][-1][1] == row["score"]
        assert [t for t, _ in row["history"]] == sorted(t for t, _ in row["history"])
    g = res["players"][gid]
    assert g["counts"]["MISS"] >= 4 and g["strays"] == 2 and g["stray_penalty"] == 10      # two strays, each took 5 real points
    assert res["players"][hid]["stray_penalty"] == 0 and res["players"][hid]["strays"] == 0
    assert res["points"] == POINTS and res["combo_bonus_cap"] == 30 and res["stray_cost"] == 5


def test_stray_penalty_records_what_was_really_taken():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    clock.t = m.start_at + m.notes[0]["time"]
    hub.submit_events("A", m.id, [{"q": 1, "k": "h", "n": m.notes[0]["id"], "l": m.notes[0]["lane"], "o": 0.0},
                                  {"q": 2, "k": "s", "l": 1, "t": m.notes[0]["time"]}])
    ps = m.players[hid]
    assert ps.stray_penalty == 5 and ps.score == ps.base_points + ps.combo_bonus - 5
    assert ps.history[-1] == (m.notes[0]["time"], ps.score)


def test_equal_scores_are_a_draw():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    finish_both(hub, clock, room, m, hid, gid)
    a, b = (r["score"] for r in room.result["players"].values())
    assert a == b > 0 and room.result["draw"] and room.result["winner"] is None


def test_rematch_needs_both_players_and_then_the_lobby_must_be_confirmed_again():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    finish_both(hub, clock, room, m, hid, gid)
    r, fx = hub.rematch_vote("A", True)
    assert r["agreed"] is False and room.state == "finished"          # one vote does not move anyone
    st = fx_for(fx, "B", "room_state")[0][1]
    assert [p["rematch"] for p in st["players"]] == [True, False]     # the other player sees the request
    r, fx = hub.rematch_vote("B", True)
    assert r["agreed"] is True and room.state == "lobby" and room.match is None and room.result is None
    assert not any(p.ready for p in room.players.values()) and room.status() == "both_connected"
    assert err(hub.start_battle, "A") == "not_ready"                  # nothing starts by itself
    hub.set_ready("A", True); hub.set_ready("B", True)
    hub.start_battle("A")
    assert room.state == "preparing"


def test_a_rematch_request_can_be_withdrawn_and_needs_an_opponent():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    finish_both(hub, clock, room, m, hid, gid)
    hub.rematch_vote("A", True)
    hub.rematch_vote("A", False)
    assert not room.rematch_votes
    assert err(hub.rematch_vote, "A", "yes") == "bad_request"
    hub.disconnect("B")
    assert err(hub.rematch_vote, "A", True) == "wrong_state"


def test_rematch_vote_outside_the_results_screen_is_refused():
    hub, _ = make_hub()
    room_with_two(hub, ready=False)
    assert err(hub.rematch_vote, "A", True) == "wrong_state"


def test_return_to_lobby_still_works_and_clears_votes():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    finish_both(hub, clock, room, m, hid, gid)
    hub.rematch_vote("A", True)
    hub.rematch("B")                                                  # RETURN TO LOBBY (unchanged V5.0 behaviour)
    assert room.state == "lobby" and not room.rematch_votes and not any(p.ready for p in room.players.values())


def test_a_disconnect_during_play_forfeits_and_the_result_says_so_to_the_other_player():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    hub.disconnect("B")
    clock.t += hub.cfg.reconnect_window + 1
    fx = hub.tick()
    res = fx_for(fx, "A", "match_result")[0][1]
    assert res["winner"] == hid and res["reason"] == "disconnected" and res["forfeiter"] == gid
    assert room.state == "finished" and room.status() == "completed"
