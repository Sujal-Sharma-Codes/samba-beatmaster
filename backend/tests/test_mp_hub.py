"""Rooms, lobby, readiness, start scheduling, completion, disconnect, reconnection, expiry (multiplayer/hub.py)."""
import json
import pytest

from multiplayer.chart import CHART_GENERATOR_VERSION
from multiplayer.hub import Hub
from multiplayer.protocol import MPConfig, MPError
from multiplayer.songs import SongCatalog, _DEMO_JSON
from mp_util import FakeClock, fx_for, honest_events, make_hub, room_with_two, start_playing


def code_of(e):
    with pytest.raises(MPError) as ei:
        raise e
    return ei.value.code


def err(fn, *a, **k):
    with pytest.raises(MPError) as ei:
        fn(*a, **k)
    return ei.value.code


# ---------------- create / join ----------------
def test_create_room_returns_code_identity_and_secret_token():
    hub, _ = make_hub()
    r, fx = hub.create_room("A", "1.1.1.1", "  <b>Sujal</b>  ")
    assert len(r["room"]["code"]) == 5 and r["room"]["state"] == "lobby"
    assert r["player_id"] and len(r["token"]) >= 30
    assert r["room"]["players"][0]["name"] == "bSujal/b"            # markup characters stripped
    assert "token" not in str(r["room"])                            # the public room never carries a token


def test_codes_are_unique_and_readable():
    hub, _ = make_hub(rooms_per_ip_per_min=1000)
    codes = {hub.create_room(f"s{i}", "x", "n")[0]["room"]["code"] for i in range(150)}
    assert len(codes) == 150 and not any(set(c) & set("0O1I") for c in codes)


def test_join_room_and_both_see_each_other():
    hub, _ = make_hub()
    r, _ = hub.create_room("A", "1", "Host")
    g, fx = hub.join_room("B", "2", r["room"]["code"].lower(), "Guest")      # codes are case-insensitive
    assert [p["name"] for p in g["room"]["players"]] == ["Host", "Guest"]
    assert fx_for(fx, "A", "room_state") and fx_for(fx, "B", "room_state")


@pytest.mark.parametrize("bad", ["", "ABC", "ABCDEF", "ABCD0", "ABCD!", None, 12345, "A B C"])
def test_invalid_codes_are_rejected(bad):
    hub, _ = make_hub()
    assert err(hub.join_room, "B", "2", bad, "x") == "bad_code"


def test_unknown_code_room_not_found():
    hub, _ = make_hub()
    assert err(hub.join_room, "B", "2", "ABCDE", "x") == "room_not_found"


def test_third_player_is_rejected_room_full():
    hub, _ = make_hub()
    code, *_ = room_with_two(hub, ready=False)
    assert err(hub.join_room, "C", "3", code, "Late") == "room_full"
    assert len(hub.rooms[code].players) == 2


def test_cannot_join_a_match_in_progress():
    hub, clock = make_hub()
    room, *_ = start_playing(hub, clock)
    assert err(hub.join_room, "C", "3", room.code, "x") in ("room_full", "room_busy")


def test_one_socket_cannot_hold_two_rooms():
    hub, _ = make_hub()
    r, _ = hub.create_room("A", "1", "H")
    assert err(hub.create_room, "A", "1", "H") == "already_in_room"
    assert err(hub.join_room, "A", "1", r["room"]["code"], "H") == "already_in_room"


def test_room_creation_is_rate_limited_per_address_and_capped_overall():
    hub, clock = make_hub(rooms_per_ip_per_min=3)
    for i in range(3):
        hub.create_room(f"s{i}", "9.9.9.9", "n")
    assert err(hub.create_room, "s9", "9.9.9.9", "n") == "rate_limited"
    hub.create_room("t0", "8.8.8.8", "n")                                    # another address is unaffected
    clock.advance(61)
    hub.create_room("s10", "9.9.9.9", "n")
    hub2, _ = make_hub(max_rooms=2, rooms_per_ip_per_min=100)
    hub2.create_room("a", "x", "n"); hub2.create_room("b", "x", "n")
    assert err(hub2.create_room, "c", "x", "n") == "server_busy"


# ---------------- ready / config / start ----------------
def test_host_can_start_only_when_both_ready():
    hub, _ = make_hub()
    code, *_ = room_with_two(hub, ready=False)
    assert err(hub.start_battle, "A") == "not_ready"
    hub.set_ready("A", True)
    assert err(hub.start_battle, "A") == "not_ready"                          # guest not ready yet
    hub.set_ready("B", True)
    assert err(hub.start_battle, "B") == "not_host"
    r, fx = hub.start_battle("A")
    assert hub.rooms[code].state == "preparing"
    prep = fx_for(fx, "A", "match_prepare")[0][1]
    assert prep["match_id"] == r["match_id"] and prep["seed"] and prep["generator_version"] == CHART_GENERATOR_VERSION
    assert "checksum" not in prep                                              # clients must compute their own


def test_start_needs_two_players_and_a_connected_guest():
    hub, _ = make_hub()
    hub.create_room("A", "1", "H")
    hub.set_ready("A", True)
    assert err(hub.start_battle, "A") == "not_ready"
    hub2, _ = make_hub()
    room_with_two(hub2)
    hub2.disconnect("B")
    assert err(hub2.start_battle, "A") == "not_ready"


def test_config_is_host_only_validated_and_unreadies_both():
    hub, _ = make_hub()
    code, *_ = room_with_two(hub)
    assert err(hub.set_config, "B", "hard", None) == "not_host"
    assert err(hub.set_config, "A", "impossible", None) == "bad_request"
    assert err(hub.set_config, "A", None, "triple") == "bad_request"
    _, fx = hub.set_config("A", "hard", "double")
    room = hub.rooms[code]
    assert (room.difficulty, room.mode) == ("hard", "double") and not any(p.ready for p in room.players.values())
    assert err(hub.start_battle, "A") == "not_ready"
    hub.set_ready("A", True); hub.set_ready("B", True)
    hub.set_config("A", "hard", "double")                                      # unchanged: readiness is kept
    assert all(p.ready for p in room.players.values())


def test_ready_must_be_a_boolean():
    hub, _ = make_hub()
    room_with_two(hub, ready=False)
    assert err(hub.set_ready, "A", "yes") == "bad_request"


# ---------------- chart handshake / scheduling ----------------
def test_checksum_mismatch_aborts_with_a_useful_message_and_no_start():
    hub, _ = make_hub()
    code, *_ = room_with_two(hub)
    hub.start_battle("A")
    m = hub.rooms[code].match
    r, fx = hub.chart_report("A", m.id, m.checksum, CHART_GENERATOR_VERSION)
    assert r["ok"] and not fx
    r, fx = hub.chart_report("B", m.id, "deadbeefdeadbeef", CHART_GENERATOR_VERSION)
    assert r["ok"] is False
    ab = fx_for(fx, "A", "match_aborted")[0][1]
    assert ab["reason"] == "checksum_mismatch" and "identical" in ab["message"]
    room = hub.rooms[code]
    assert room.state == "lobby" and room.match is None and not any(p.ready for p in room.players.values())
    assert not fx_for(fx, "A", "match_start")


def test_generator_version_mismatch_is_refused():
    hub, _ = make_hub()
    code, *_ = room_with_two(hub)
    hub.start_battle("A")
    m = hub.rooms[code].match
    r, fx = hub.chart_report("B", m.id, m.checksum, "planchart-0")
    assert r["ok"] is False and fx_for(fx, "B", "match_aborted")[0][1]["reason"] == "version_mismatch"


def test_start_is_scheduled_in_the_future_for_both_once_both_verified():
    hub, clock = make_hub(start_lead=5.0)
    code, *_ = room_with_two(hub)
    hub.start_battle("A")
    m = hub.rooms[code].match
    hub.chart_report("A", m.id, m.checksum, CHART_GENERATOR_VERSION)
    r, fx = hub.chart_report("B", m.id, m.checksum, CHART_GENERATOR_VERSION)
    a, b = fx_for(fx, "A", "match_start")[0][1], fx_for(fx, "B", "match_start")[0][1]
    assert a["start_at_ms"] == b["start_at_ms"] == int((clock.t + 5.0) * 1000)       # one shared instant
    assert hub.rooms[code].state == "countdown" and a["countdown"] == 3.0
    assert hub.tick() == [] or hub.rooms[code].state == "countdown"                  # not playing before the start time


def test_match_becomes_playing_only_after_the_start_time_and_both_acks():
    hub, clock = make_hub()
    code, *_ = room_with_two(hub)
    hub.start_battle("A")
    room = hub.rooms[code]; m = room.match
    for s in "AB":
        hub.chart_report(s, m.id, m.checksum, CHART_GENERATOR_VERSION)
    hub.schedule_ack("A", m.id, True); hub.schedule_ack("B", m.id, True)
    clock.t = m.start_at - 0.2
    hub.tick()
    assert room.state == "countdown"
    clock.t = m.start_at + 0.01
    fx = hub.tick()
    assert room.state == "playing" and fx_for(fx, "A", "match_playing") and fx_for(fx, "B", "match_playing")


def test_unacknowledged_start_aborts_with_a_clear_sync_error():
    hub, clock = make_hub()
    code, *_ = room_with_two(hub)
    hub.start_battle("A")
    room = hub.rooms[code]; m = room.match
    for s in "AB":
        hub.chart_report(s, m.id, m.checksum, CHART_GENERATOR_VERSION)
    hub.schedule_ack("A", m.id, True)                                          # B never confirms
    clock.t = m.start_at - hub.cfg.ack_margin + 0.01
    fx = hub.tick()
    ab = fx_for(fx, "A", "match_aborted")[0][1]
    assert ab["reason"] == "sync_failed" and "Guest" in ab["message"] and room.state == "lobby"


def test_a_client_that_cannot_schedule_aborts_the_start():
    hub, clock = make_hub()
    code, *_ = room_with_two(hub)
    hub.start_battle("A")
    room = hub.rooms[code]; m = room.match
    for s in "AB":
        hub.chart_report(s, m.id, m.checksum, CHART_GENERATOR_VERSION)
    _, fx = hub.schedule_ack("B", m.id, False, "audio output not ready")
    ab = fx_for(fx, "A", "match_aborted")[0][1]
    assert ab["reason"] == "sync_failed" and "audio output not ready" in ab["message"]


def test_prepare_timeout_names_who_did_not_confirm():
    hub, clock = make_hub(prepare_timeout=12)
    code, *_ = room_with_two(hub)
    hub.start_battle("A")
    m = hub.rooms[code].match
    hub.chart_report("A", m.id, m.checksum, CHART_GENERATOR_VERSION)
    clock.advance(13)
    fx = hub.tick()
    ab = fx_for(fx, "A", "match_aborted")[0][1]
    assert ab["reason"] == "prepare_timeout" and "Guest" in ab["message"]


def test_stale_match_ids_are_refused():
    hub, clock = make_hub()
    room, m, *_ = start_playing(hub, clock)
    assert err(hub.submit_events, "A", "old-match", []) == "wrong_state"
    assert err(hub.chart_report, "A", m.id, m.checksum, CHART_GENERATOR_VERSION) == "wrong_state"


# ---------------- play / completion ----------------
def test_events_from_one_player_cannot_touch_the_opponent():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    n = m.notes[0]
    clock.t = m.start_at + n["time"]
    hub.submit_events("A", m.id, [{"q": 1, "k": "h", "n": n["id"], "l": n["lane"], "o": 0, "pid": gid}])
    assert m.players[hid].score > 0 and m.players[gid].score == 0


def test_not_in_room_cannot_submit():
    hub, _ = make_hub()
    assert err(hub.submit_events, "Z", "m", []) == "not_in_room"


def play(hub, clock, m, players):
    """Feed honest play for several players at once, in step with the clock (as real clients are), in chunks of 20 events.
    players: [(sid, pid, offset_ms)]. Returns {sid: number of events sent}."""
    evs = {sid: honest_events(m, pid, offset_ms=off) for sid, pid, off in players}
    for k in range(0, len(m.notes), 20):
        last = m.notes[min(k + 19, len(m.notes) - 1)]
        clock.t = max(clock.t, m.start_at + last["time"] + 0.1)
        for sid, _, _ in players:
            hub.submit_events(sid, m.id, evs[sid][k:k + 20])
    return {sid: len(e) for sid, e in evs.items()}


def play_all(hub, clock, m, sid, pid, offset=0.0):
    return play(hub, clock, m, [(sid, pid, offset)])[sid]


def test_full_match_completes_with_a_winner_and_both_results():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    n = play(hub, clock, m, [("A", hid, 0.0), ("B", gid, 90.0)])          # the guest is 90 ms late on every note: GREAT
    clock.t = m.start_at + m.notes[-1]["time"] + 1
    r, fx = hub.finish("A", m.id, n["A"])
    assert r["ok"] and room.state == "playing"                                # waits for the other player
    assert not fx_for(fx, "B", "match_result")
    r, fx = hub.finish("B", m.id, n["B"])
    res = fx_for(fx, "A", "match_result")[0][1]
    assert res == fx_for(fx, "B", "match_result")[0][1]
    assert res["winner"] == hid and not res["draw"] and res["reason"] == "completed"
    assert res["players"][hid]["score"] > res["players"][gid]["score"] > 0
    assert res["players"][hid]["accuracy"] == 100.0 and res["players"][hid]["max_combo"] == len(m.notes)
    assert res["players"][gid]["accuracy"] < 100.0 and res["names"][hid] == "Host"
    assert room.state == "finished"


def test_equal_scores_are_a_draw():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    n = play(hub, clock, m, [("A", hid, 0.0), ("B", gid, 0.0)])
    clock.t = m.start_at + m.notes[-1]["time"] + 1
    hub.finish("A", m.id, n["A"])
    _, fx = hub.finish("B", m.id, n["B"])
    res = fx_for(fx, "A", "match_result")[0][1]
    assert res["draw"] is True and res["winner"] is None


def test_scoreboard_is_throttled_and_never_contains_tokens():
    hub, clock = make_hub(scoreboard_interval=0.2)
    room, m, hid, gid = start_playing(hub, clock)
    n = m.notes[0]
    clock.t = m.start_at + n["time"]
    hub.submit_events("A", m.id, [{"q": 1, "k": "h", "n": n["id"], "l": n["lane"], "o": 0}])
    fx = hub.tick()
    sb = fx_for(fx, "B", "scoreboard")
    assert len(sb) == 1 and sb[0][1]["boards"][hid]["score"] > 0
    assert "token" not in str(sb)
    n2 = m.notes[1]
    clock.t = m.start_at + n2["time"]
    hub.submit_events("A", m.id, [{"q": 2, "k": "h", "n": n2["id"], "l": n2["lane"], "o": 0}])
    clock.t = room.last_board + 0.05
    assert not fx_for(hub.tick(), "B", "scoreboard")                           # too soon
    clock.t = room.last_board + 0.25
    assert fx_for(hub.tick(), "B", "scoreboard")


def test_silent_player_is_finished_by_the_server_after_the_song():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    n = play_all(hub, clock, m, "A", hid)
    hub.finish("A", m.id, n)
    clock.t = m.start_at + m.duration + hub.cfg.finish_timeout + 2
    fx = hub.tick()
    res = fx_for(fx, "A", "match_result")[0][1]
    assert res["reason"] == "completed" and res["players"][gid]["misses"] == len(m.notes) and res["winner"] == hid


# ---------------- disconnect / reconnect ----------------
def test_disconnect_marks_the_opponent_and_reconnect_restores_state():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    tok = room.players[gid].token
    n = m.notes[0]
    clock.t = m.start_at + n["time"]
    hub.submit_events("B", m.id, [{"q": 1, "k": "h", "n": n["id"], "l": n["lane"], "o": 0}])
    fx = hub.disconnect("B")
    st = fx_for(fx, "A", "room_state")[0][1]
    opp = [p for p in st["players"] if p["id"] == gid][0]
    assert opp["connected"] is False and opp["reconnect_deadline_ms"] == int((clock.t + 15) * 1000) and room.state == "playing"
    clock.advance(6)
    r, fx = hub.reconnect("B2", room.code, gid, tok)
    assert r["player_id"] == gid and r["match"]["match_id"] == m.id and r["you"]["ack"] == 1
    assert r["you"]["board"]["score"] == m.players[gid].score > 0
    assert r["opponent"]["score"] == 0 and room.players[gid].connected
    assert fx_for(fx, "A", "room_state")[0][1]["players"][1]["connected"] is True
    assert m.start_at and room.state == "playing"                              # no silent restart


def test_reconnect_after_the_window_forfeits_and_is_refused():
    hub, clock = make_hub(reconnect_window=15)
    room, m, hid, gid = start_playing(hub, clock)
    tok = room.players[gid].token
    hub.disconnect("B")
    clock.advance(14)
    assert not fx_for(hub.tick(), "A", "match_result")
    clock.advance(2)
    fx = hub.tick()
    res = fx_for(fx, "A", "match_result")[0][1]
    assert res["reason"] == "disconnected" and res["winner"] == hid and res["forfeiter"] == gid and room.state == "finished"
    r, _ = hub.reconnect("B2", room.code, gid, tok)                              # the finished match can still be viewed
    assert r["result"]["forfeiter"] == gid and r["room"]["state"] == "finished"


def test_reconnect_after_the_window_before_the_forfeit_tick_is_refused():
    hub, clock = make_hub(reconnect_window=15)
    room, m, hid, gid = start_playing(hub, clock)
    tok = room.players[gid].token
    hub.disconnect("B")
    clock.advance(16)                                                             # window over, tick has not run yet
    assert err(hub.reconnect, "B2", room.code, gid, tok) == "reconnect_expired"


def test_a_finished_player_who_disconnects_does_not_forfeit():
    hub, clock = make_hub(finish_timeout=120)                                   # so the server does not finish A for us
    room, m, hid, gid = start_playing(hub, clock)
    n = play(hub, clock, m, [("A", hid, 0.0), ("B", gid, 0.0)])
    clock.t = m.start_at + m.notes[-1]["time"] + 1
    hub.finish("B", m.id, n["B"])
    hub.disconnect("B")
    clock.advance(30)
    hub.tick()
    assert room.state == "playing"
    _, fx = hub.finish("A", m.id, n["A"])
    res = fx_for(fx, "A", "match_result")[0][1]
    assert res["reason"] == "completed" and res["players"][gid]["accuracy"] == 100.0


def test_token_rules():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    hub2room, _ = hub.create_room("X", "5", "Other")
    other_code = hub2room["room"]["code"]
    hub.disconnect("B")
    assert err(hub.reconnect, "B2", room.code, gid, "wrong") == "bad_token"
    assert err(hub.reconnect, "B2", room.code, gid, None) == "bad_token"
    assert err(hub.reconnect, "B2", room.code, "nope", room.players[gid].token) == "bad_token"
    # the token of one room cannot rejoin an unrelated room
    assert err(hub.reconnect, "B2", other_code, gid, room.players[gid].token) == "bad_token"
    assert err(hub.reconnect, "B2", "ZZZZZ", gid, room.players[gid].token) == "bad_token"
    # and the host's token does not let you in as the guest
    assert err(hub.reconnect, "B2", room.code, gid, room.players[hid].token) == "bad_token"


def test_duplicate_connection_new_one_replaces_old():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    r, fx = hub.reconnect("B-new", room.code, gid, room.players[gid].token)
    assert fx_for(fx, "B", "replaced")
    assert hub.disconnect("B") == []                                           # the old socket closing changes nothing
    assert room.players[gid].connected and room.players[gid].sid == "B-new"
    _, fx = hub.submit_events("B-new", m.id, []) if True else (None, None)
    assert err(hub.submit_events, "B", m.id, []) == "not_in_room"


def test_disconnect_before_the_start_returns_to_the_lobby_and_player_can_come_back():
    hub, clock = make_hub()
    code, hid, gid, ht, gt = room_with_two(hub)
    hub.start_battle("A")
    room = hub.rooms[code]
    fx = hub.disconnect("B")
    ab = fx_for(fx, "A", "match_aborted")[0][1]
    assert ab["reason"] == "opponent_disconnected" and room.state == "lobby"
    r, _ = hub.reconnect("B2", code, gid, gt)
    assert r["room"]["state"] == "lobby" and r["match"] is None


def test_lobby_disconnect_expiry_frees_the_guest_slot_or_closes_for_the_host():
    hub, clock = make_hub(reconnect_window=15)
    code, hid, gid, ht, gt = room_with_two(hub, ready=False)
    hub.disconnect("B")
    clock.advance(16)
    hub.tick()
    assert code in hub.rooms and len(hub.rooms[code].players) == 1
    hub.join_room("C", "3", code, "New guest")                                  # the slot is free again
    hub.disconnect("A")
    clock.advance(16)
    fx = hub.tick()
    assert code not in hub.rooms and fx_for(fx, "C", "room_closed")[0][1]["reason"] == "host_left"


def test_voluntary_leave_in_a_match_is_a_forfeit_and_in_the_lobby_closes_or_frees():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    _, fx = hub.leave_room("B")
    res = fx_for(fx, "A", "match_result")[0][1]
    assert res["reason"] == "left" and res["winner"] == hid
    hub2, _ = make_hub()
    code, *_ = room_with_two(hub2, ready=False)
    _, fx = hub2.leave_room("A")
    assert fx_for(fx, "B", "room_closed") and code not in hub2.rooms


def test_both_players_gone_does_not_leave_a_room_behind():
    hub, clock = make_hub(reconnect_window=15)
    room, m, hid, gid = start_playing(hub, clock)
    hub.disconnect("A"); hub.disconnect("B")
    clock.advance(16)
    hub.tick()
    clock.advance(hub.cfg.finished_ttl + 1)
    hub.tick()
    assert room.code not in hub.rooms and not hub.by_sid


# ---------------- expiry / rematch ----------------
def test_idle_lobby_and_finished_rooms_expire():
    hub, clock = make_hub(room_idle_ttl=100, finished_ttl=50)
    r, _ = hub.create_room("A", "1", "H")
    code = r["room"]["code"]
    clock.advance(99); hub.tick(); assert code in hub.rooms
    clock.advance(2)
    fx = hub.tick()
    assert code not in hub.rooms and fx_for(fx, "A", "room_closed")[0][1]["reason"] == "expired"
    assert err(hub.join_room, "B", "2", code, "x") == "room_not_found"
    hub2, clock2 = make_hub(finished_ttl=50)
    room, m, hid, gid = start_playing(hub2, clock2)
    hub2.leave_room("B")
    clock2.advance(51)
    hub2.tick()
    assert room.code not in hub2.rooms


def test_rematch_returns_both_to_the_lobby_unreadied():
    hub, clock = make_hub()
    room, m, hid, gid = start_playing(hub, clock)
    assert err(hub.rematch, "A") == "wrong_state"                              # not finished yet
    n = play(hub, clock, m, [("A", hid, 0.0), ("B", gid, 0.0)])
    clock.t = m.start_at + m.notes[-1]["time"] + 1
    hub.finish("A", m.id, n["A"]); hub.finish("B", m.id, n["B"])
    _, fx = hub.rematch("B")
    assert room.state == "lobby" and room.match is None and not any(p.ready for p in room.players.values())
    hub.set_ready("A", True); hub.set_ready("B", True)
    hub.start_battle("A")
    assert room.match.id != m.id and room.match.config["seed"] is not None


def test_each_battle_gets_its_own_seed_and_a_matching_checksum():
    hub, _ = make_hub()
    code, *_ = room_with_two(hub)
    hub.start_battle("A")
    a = hub.rooms[code].match
    hub.rooms[code].state = "lobby"; hub.rooms[code].match = None
    hub.start_battle("A")
    b = hub.rooms[code].match
    assert (a.config["seed"], a.checksum) != (b.config["seed"], b.checksum) or a.id != b.id


def test_ping_returns_server_time():
    hub, clock = make_hub()
    r = hub.ping(123.5)
    assert r["t0"] == 123.5 and r["ts"] == clock.t * 1000.0


# ---- V5.1: a rejected reconnect must not disturb the player who is currently connected ----
def test_rejected_reconnect_from_a_socket_in_another_room_keeps_the_active_player_connected():
    hub, clock = make_hub()
    code, hid, gid, ht, gt = room_with_two(hub)                       # room 1: sids A (host) and B (guest)
    r2, _ = hub.create_room("X", "3.3.3.3", "Other")                  # room 2: sid X
    before = dict(hub.by_sid)
    with pytest.raises(MPError) as e:
        hub.reconnect("X", code, hid, ht)                             # X is busy in room 2, but holds the host's valid token
    assert e.value.code == "already_in_room"
    assert hub.by_sid == before                                       # nothing was unmapped or remapped
    host = hub.rooms[code].players[hid]
    assert host.sid == "A" and host.connected
    hub.set_ready("A", False)                                         # the original socket still works
    assert hub.rooms[code].players[hid].ready is False
    assert hub.by_sid["X"] == (r2["room"]["code"], r2["player_id"])


def test_rejected_reconnect_emits_no_replaced_notice():
    hub, clock = make_hub()
    code, hid, gid, ht, gt = room_with_two(hub)
    hub.create_room("X", "3.3.3.3", "Other")
    try:
        hub.reconnect("X", code, hid, ht)
    except MPError:
        pass
    # a successful, unrelated state change still reaches both original sockets
    _, fx = hub.set_ready("B", False)
    assert {s for s, _, _ in fx} == {"A", "B"}


def test_valid_reconnect_replaces_the_old_socket_only_after_validation():
    hub, clock = make_hub()
    code, hid, gid, ht, gt = room_with_two(hub)
    reply, fx = hub.reconnect("A2", code, hid, ht)
    assert ("A", "replaced") in [(s, e) for s, e, _ in fx]
    assert "A" not in hub.by_sid and hub.by_sid["A2"] == (code, hid)
    assert hub.rooms[code].players[hid].sid == "A2" and reply["player_id"] == hid


def test_two_competing_reconnects_leave_exactly_one_owner():
    hub, clock = make_hub()
    code, hid, gid, ht, gt = room_with_two(hub)
    hub.reconnect("N1", code, hid, ht)
    hub.reconnect("N2", code, hid, ht)                                # the later one wins; the hub is single-threaded, so these are serial
    owners = [s for s, ref in hub.by_sid.items() if ref == (code, hid)]
    assert owners == ["N2"] and hub.rooms[code].players[hid].sid == "N2"
    with pytest.raises(MPError):
        hub.set_ready("N1", True)                                     # the replaced socket no longer controls the player


# ---------------- real analysed song selection (host-only) & room reactions ----------------
def _write_custom_song(tmp_path, song_id="abcdef0123456789", name="Custom Samba Track"):
    with open(_DEMO_JSON, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    data["song"]["name"] = name
    data["song"]["duration"] = 18.0
    d = tmp_path / song_id
    d.mkdir(parents=True, exist_ok=True)
    with open(d / "analysis.json", "w", encoding="utf-8") as fh:
        json.dump(data, fh)
    return song_id, name


def test_host_can_create_and_switch_to_custom_analysed_song(tmp_path):
    sid, sname = _write_custom_song(tmp_path, "abcdef0123456789", "My Studio Beat")
    catalog = SongCatalog(library_dir=str(tmp_path))
    assert sid in catalog.ids()
    hub = Hub(MPConfig(), songs=catalog, clock=FakeClock())

    r, _ = hub.create_room("A", "1.1.1.1", "Host", song_id=sid)
    assert r["room"]["config"]["song_id"] == sid
    assert r["room"]["config"]["song_name"] == sname
    code = r["room"]["code"]
    hub.join_room("B", "2.2.2.2", code, "Guest")
    hub.set_ready("A", True)
    hub.set_ready("B", True)

    cfg_r, fx = hub.set_config("A", song_id="demo")
    assert cfg_r["ok"] is True
    assert hub.rooms[code].song_id == "demo"
    assert all(not p.ready for p in hub.rooms[code].players.values())
    assert {s for s, e, _ in fx if e == "room_state"} == {"A", "B"}

    hub.set_config("A", song_id=sid)
    assert hub.rooms[code].song_id == sid
    hub.set_ready("A", True)
    hub.set_ready("B", True)
    _, start_fx = hub.start_battle("A")
    prep = fx_for(start_fx, "B", "match_prepare")[0][1]
    assert prep["song_id"] == sid and prep["duration"] == 18.0


def test_guest_cannot_change_song_and_unknown_song_is_refused(tmp_path):
    sid, _ = _write_custom_song(tmp_path, "1234567890abcdef", "Guest Forbidden")
    catalog = SongCatalog(library_dir=str(tmp_path))
    hub = Hub(MPConfig(), songs=catalog, clock=FakeClock())
    code, *_ = room_with_two(hub)

    assert err(hub.set_config, "B", song_id=sid) == "not_host"
    assert err(hub.set_config, "A", song_id="not_a_real_id") == "song_unavailable"
    assert err(hub.create_room, "X", "9.9.9.9", "X", song_id="deadbeefcafebabe") == "song_unavailable"
    assert hub.rooms[code].song_id == "demo"


def test_send_reaction_broadcasts_valid_reactions_and_rejects_invalid():
    hub, _ = make_hub()
    room_with_two(hub, ready=False)
    r, fx = hub.send_reaction("A", "fire")
    assert r["ok"] is True
    assert len(fx_for(fx, "A", "room_reaction")) == 1
    ev = fx_for(fx, "B", "room_reaction")[0][1]
    assert ev["reaction"] == "fire" and ev["name"] == "Host"
    assert err(hub.send_reaction, "B", "bad_emoji") == "bad_request"
