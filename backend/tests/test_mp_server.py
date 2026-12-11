"""
Real Socket.IO integration: a uvicorn server in a thread and genuine python-socketio clients over WebSocket.
Time is scaled (SCALE x faster) so a whole 31.5 s match takes a few seconds; the server logic is identical, only the clock differs.
"""
import asyncio
import socket
import threading
import time

import pytest
import socketio
import uvicorn

from multiplayer.chart import CHART_GENERATOR_VERSION, chart_checksum, plan_chart
from multiplayer.hub import Hub
from multiplayer.protocol import MPConfig
from multiplayer.server import MultiplayerServer, origin_allowed

SCALE = 8.0


class ScaledClock:
    def __init__(self, scale=SCALE):
        self.scale, self.r0, self.base = scale, time.time(), time.time()

    def __call__(self):
        return self.base + (time.time() - self.r0) * self.scale


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


class Running:
    def __init__(self, app, port):
        self.server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", lifespan="off"))
        self.port = port
        self.thread = threading.Thread(target=self.server.run, daemon=True)

    def __enter__(self):
        self.thread.start()
        for _ in range(100):
            if self.server.started:
                return self
            time.sleep(0.05)
        raise RuntimeError("server did not start")

    def __exit__(self, *a):
        self.server.should_exit = True
        self.thread.join(5)

    @property
    def url(self):
        return f"http://127.0.0.1:{self.port}"


def make_server(**cfg_over):
    cfg = dict(start_lead=1.5, countdown=1.0, ack_margin=0.3, reconnect_window=15.0, finish_timeout=12.0, miss_grace=1.5)
    cfg.update(cfg_over)
    clock = ScaledClock()
    srv = MultiplayerServer(hub=Hub(MPConfig(**cfg), clock=clock), lan=False)
    return srv, clock


@pytest.fixture()
def live():
    srv, clock = make_server()
    app = socketio.ASGIApp(srv.sio)
    with Running(app, free_port()) as run:
        run.srv, run.clock = srv, clock
        yield run


class Client:
    """A scripted player: the same messages the browser sends."""

    def __init__(self, url, name):
        self.url, self.name = url, name
        self.sio = socketio.AsyncClient(reconnection=False)
        self.events = []
        self.player_id = self.token = self.code = None
        for ev in ("room_state", "match_prepare", "match_start", "match_playing", "scoreboard", "match_result", "match_aborted", "room_closed", "replaced", "hello"):
            self.sio.on(ev, self._rec(ev))

    def _rec(self, ev):
        async def h(data=None):
            self.events.append((ev, data))
        return h

    async def connect(self, headers=None):
        await self.sio.connect(self.url, transports=["websocket"], headers=headers or {}, wait_timeout=5)

    async def call(self, ev, data=None):
        return await self.sio.call(ev, data, timeout=5)

    def got(self, ev):
        return [d for e, d in self.events if e == ev]

    async def wait(self, ev, n=1, timeout=8):
        end = time.time() + timeout
        while time.time() < end:
            if len(self.got(ev)) >= n:
                return self.got(ev)[n - 1]
            await asyncio.sleep(0.02)
        raise AssertionError(f"{self.name}: no {ev} #{n} (got {[e for e, _ in self.events]})")

    async def create(self):
        r = await self.call("create_room", {"name": self.name})
        assert r["ok"], r
        self.player_id, self.token, self.code = r["player_id"], r["token"], r["room"]["code"]
        return r

    async def join(self, code):
        r = await self.call("join_room", {"name": self.name, "code": code})
        if r["ok"]:
            self.player_id, self.token, self.code = r["player_id"], r["token"], r["room"]["code"]
        return r


async def lobby(live, ready=True):
    a, b = Client(live.url, "Alice"), Client(live.url, "Bob")
    await a.connect(); await b.connect()
    await a.create(); assert (await b.join(a.code))["ok"]
    if ready:
        assert (await a.call("set_ready", {"ready": True}))["ok"]
        assert (await b.call("set_ready", {"ready": True}))["ok"]
    return a, b


def my_chart(prep):
    from multiplayer.songs import SongCatalog
    notes = plan_chart(SongCatalog().get(prep["song_id"])["analysis"], prep["difficulty"], prep["mode"], prep["seed"])
    return notes, chart_checksum(notes, prep["difficulty"], prep["mode"], prep["seed"])


async def start_match(live, a, b):
    r = await a.call("start_battle", {})
    assert r["ok"], r
    pa, pb = await a.wait("match_prepare"), await b.wait("match_prepare")
    assert pa["match_id"] == pb["match_id"]
    notes, cs = my_chart(pa)
    for c in (a, b):
        r = await c.call("chart_report", {"match_id": pa["match_id"], "checksum": cs, "version": CHART_GENERATOR_VERSION})
        assert r["ok"], r
    sa, sb = await a.wait("match_start"), await b.wait("match_start")
    assert sa["start_at_ms"] == sb["start_at_ms"]
    for c in (a, b):
        assert (await c.call("schedule_ack", {"match_id": pa["match_id"], "ok": True}))["ok"]
    return pa, notes, sa["start_at_ms"] / 1000.0


async def play(live, client, match_id, notes, start_at, offset_ms=0.0, until=None, q0=0):
    """Send honest hits in step with the (scaled) clock. Returns the last q sent."""
    clock = live.clock
    q, batch = q0, []
    for n in notes[q0:until]:
        wait = (start_at + n["time"] + offset_ms / 1000 - clock()) / SCALE
        if wait > 0:
            await asyncio.sleep(wait)
        q += 1
        batch.append({"q": q, "k": "h", "n": n["id"], "l": n["lane"], "o": offset_ms})
        if len(batch) >= 1:                       # flush at once: the browser flushes every 100 ms, which at SCALE x is much longer
            r = await client.call("events", {"match_id": match_id, "events": batch}); assert r["ok"], r
            batch = []
    if batch:
        r = await client.call("events", {"match_id": match_id, "events": batch}); assert r["ok"], r
    return q


def run(coro):
    return asyncio.run(coro)


# ---------------------------------------------------------------------------
def test_full_battle_over_real_sockets(live):
    async def go():
        a, b = await lobby(live)
        prep, notes, start_at = await start_match(live, a, b)
        mid = prep["match_id"]
        await a.wait("match_playing"); await b.wait("match_playing")
        qa, qb = await asyncio.gather(play(live, a, mid, notes, start_at, 0.0), play(live, b, mid, notes, start_at, 60.0))
        # live scoreboard reached the opponent while playing
        sb = b.got("scoreboard")
        assert sb and any(x["boards"][a.player_id]["score"] > 0 for x in sb)
        assert all("token" not in str(x) for x in sb)
        ra = await a.call("finish", {"match_id": mid, "q": qa}); assert ra["ok"], ra
        res_a = await a.wait("match_result", timeout=1) if False else None
        rb = await b.call("finish", {"match_id": mid, "q": qb}); assert rb["ok"], rb
        resA, resB = await a.wait("match_result"), await b.wait("match_result")
        assert resA == resB
        assert resA["winner"] == a.player_id and resA["reason"] == "completed"
        pa, pb = resA["players"][a.player_id], resA["players"][b.player_id]
        assert pa["accuracy"] == 100.0 and pa["max_combo"] == len(notes) and pa["score"] > pb["score"] > 0
        assert pb["accuracy"] < 100.0                                      # 60 ms late = PERFECT/GREAT mix
        for c in (a, b): await c.sio.disconnect()
    run(go())


def test_identity_lobby_results_and_rematch_over_real_sockets(live):
    """V5.1: two device profiles, identical room data on both sockets, ready / host-only start, identical results, a two-sided rematch."""
    async def go():
        a, b = Client(live.url, "Sujal"), Client(live.url, "Sujal")           # the same display name on purpose
        await a.connect(); await b.connect()
        r = await a.call("create_room", {"name": "Sujal", "profile_id": "profile-aaaaaaaa-1111"})
        assert r["ok"]; a.player_id, a.token, a.code = r["player_id"], r["token"], r["room"]["code"]
        # one device profile cannot take the second seat; a malformed one is refused
        c = Client(live.url, "Sujal"); await c.connect()
        assert (await c.call("join_room", {"name": "Sujal", "code": a.code, "profile_id": "profile-aaaaaaaa-1111"}))["error"] == "profile_in_room"
        assert (await c.call("join_room", {"name": "Sujal", "code": a.code, "profile_id": "no good!"}))["error"] == "bad_profile"
        await c.sio.disconnect()
        r = await b.call("join_room", {"name": "Sujal", "code": a.code, "profile_id": "profile-bbbbbbbb-2222"})
        assert r["ok"]; b.player_id, b.token, b.code = r["player_id"], r["token"], r["room"]["code"]
        # both sockets are sent the very same room, and the names are told apart
        ra, rb = (await a.wait("room_state", 1)), (await b.wait("room_state", 1))
        for _ in range(100):
            if a.got("room_state")[-1] == b.got("room_state")[-1] and len(a.got("room_state")[-1]["players"]) == 2:
                break
            await asyncio.sleep(0.02)
        assert a.got("room_state")[-1] == b.got("room_state")[-1] == r["room"]
        assert [p["name"] for p in r["room"]["players"]] == ["Sujal", "Sujal (2)"] and r["room"]["status"] == "both_connected"
        # a guest cannot start, the host cannot start before both are ready, a joined room never starts by itself
        assert (await b.call("start_battle", {}))["error"] == "not_host"
        assert (await a.call("start_battle", {}))["error"] == "not_ready"
        await a.call("set_ready", {"ready": True})
        assert (await a.call("start_battle", {}))["error"] == "not_ready"
        await b.call("set_ready", {"ready": True})
        for _ in range(100):
            if a.got("room_state")[-1]["status"] == b.got("room_state")[-1]["status"] == "both_ready":
                break
            await asyncio.sleep(0.02)
        assert a.got("room_state")[-1] == b.got("room_state")[-1] and a.got("room_state")[-1]["status"] == "both_ready"
        prep, notes, start_at = await start_match(live, a, b)
        assert (await a.call("start_battle", {}))["error"] == "wrong_state"          # a second start is refused
        mid = prep["match_id"]
        await a.wait("match_playing"); await b.wait("match_playing")
        qa, qb = await asyncio.gather(play(live, a, mid, notes, start_at, 0.0), play(live, b, mid, notes, start_at, 80.0))
        assert (await a.call("finish", {"match_id": mid, "q": qa}))["ok"] and (await b.call("finish", {"match_id": mid, "q": qb}))["ok"]
        res_a, res_b = await a.wait("match_result"), await b.wait("match_result")
        assert res_a == res_b                                                         # the identical result object on both sockets
        assert res_a["winner"] == a.player_id and res_a["names"] == {a.player_id: "Sujal", b.player_id: "Sujal (2)"}
        for row in res_a["players"].values():
            assert row["score"] == row["base_points"] + row["combo_bonus"] - row["stray_penalty"]
        # rematch: one player asking does not move the other; both asking returns the room to the lobby, un-readied
        assert (await a.call("rematch_vote", {"want": True}))["agreed"] is False
        for _ in range(100):
            if b.got("room_state")[-1]["players"][0]["rematch"]:
                break
            await asyncio.sleep(0.02)
        assert b.got("room_state")[-1]["state"] == "finished" and b.got("room_state")[-1]["players"][0]["rematch"] is True
        assert (await b.call("rematch_vote", {"want": True}))["agreed"] is True
        for _ in range(100):
            if a.got("room_state")[-1]["state"] == b.got("room_state")[-1]["state"] == "lobby":
                break
            await asyncio.sleep(0.02)
        la, lb = a.got("room_state")[-1], b.got("room_state")[-1]
        assert la == lb and la["state"] == "lobby" and not any(p["ready"] for p in la["players"])
        assert (await a.call("start_battle", {}))["error"] == "not_ready"
        # a client that suspects it missed an update can ask for the room
        synced = await b.call("room_sync", {})
        assert synced["ok"] and synced["room"] == lb
        for cl in (a, b): await cl.sio.disconnect()
    run(go())


def test_malformed_events_over_the_socket_are_rejected_without_hurting_the_match(live):
    """V5.1: a hit or stray whose lane is a float, bool, string, out of range or null is refused with a structured reply, the acknowledgement
    still moves on (so the client's outbox never gets stuck), and the player's honest events afterwards still score in full."""
    async def go():
        a, b = await lobby(live)
        prep, notes, start_at = await start_match(live, a, b)
        mid = prep["match_id"]
        await a.wait("match_playing"); await b.wait("match_playing")
        q = await play(live, a, mid, notes, start_at, 0.0, until=5)                 # five honest hits first
        assert q == 5
        nid, lane = notes[5]["id"], notes[5]["lane"]
        bad = [
            {"k": "h", "n": nid, "l": float(lane), "o": 0.0},                         # 1.0 is not the integer 1
            {"k": "h", "n": nid, "l": str(lane), "o": 0.0},                           # "1"
            {"k": "h", "n": nid, "l": bool(lane) if lane in (0, 1) else lane + 0.5, "o": 0.0},   # True/False are not lanes
            {"k": "h", "n": nid, "l": None, "o": 0.0},
            {"k": "h", "n": float(nid), "l": lane, "o": 0.0},                         # a float note id
            {"k": "s", "l": 1.0, "t": 1.0}, {"k": "s", "l": True, "t": 1.0}, {"k": "s", "l": "2", "t": 1.0},
            {"k": "s", "l": 4, "t": 1.0}, {"k": "s", "l": -1, "t": 1.0}, {"k": "s", "l": None, "t": 1.0},
            "not even a dict", {"k": "zzz"},
        ]
        batch = [dict(ev, q=q + 1 + i) if isinstance(ev, dict) else ev for i, ev in enumerate(bad)]
        # a non-dict entry cannot carry a q; it is replaced by a dict with a nonsense kind so the sequence numbers stay consecutive
        batch = [ev if isinstance(ev, dict) else {"k": 5, "q": q + 1 + i} for i, ev in enumerate(batch)]
        r = await a.call("events", {"match_id": mid, "events": batch})
        assert r["ok"], r
        assert r["ack"] == q + len(batch), r                                          # the acknowledgement moved past every bad event
        assert r["rejected"] == len(batch) and r["applied"] == 0, r
        q += len(batch)
        # now the honest play carries on from note 5 (B plays alongside, in step with the clock) and still scores in full:
        # nothing was wrongly counted and nothing is blocked
        clock = live.clock

        async def rest_of_a(q):
            for n in notes[5:]:
                wait = (start_at + n["time"] - clock()) / SCALE
                if wait > 0:
                    await asyncio.sleep(wait)
                q += 1
                r = await a.call("events", {"match_id": mid, "events": [{"q": q, "k": "h", "n": n["id"], "l": n["lane"], "o": 0.0}]})
                assert r["ok"] and r["ack"] == q and r["applied"] == 1 and r["rejected"] == 0, r
            return q
        q, qb = await asyncio.gather(rest_of_a(q), play(live, b, mid, notes, start_at, 0.0))
        assert (await a.call("finish", {"match_id": mid, "q": q}))["ok"]
        assert (await b.call("finish", {"match_id": mid, "q": qb}))["ok"]
        res = await a.wait("match_result")
        pa = res["players"][a.player_id]
        assert pa["accuracy"] == 100.0 and pa["max_combo"] == len(notes) and pa["misses"] == 0, pa
        for c in (a, b): await c.sio.disconnect()
    run(go())


def test_checksum_mismatch_refuses_to_start(live):
    async def go():
        a, b = await lobby(live)
        await a.call("start_battle", {})
        p = await a.wait("match_prepare"); await b.wait("match_prepare")
        _, cs = my_chart(p)
        assert (await a.call("chart_report", {"match_id": p["match_id"], "checksum": cs, "version": CHART_GENERATOR_VERSION}))["ok"]
        r = await b.call("chart_report", {"match_id": p["match_id"], "checksum": "0" * 16, "version": CHART_GENERATOR_VERSION})
        assert r["ok"] is False or r.get("ok") is False
        for c in (a, b):
            ab = await c.wait("match_aborted")
            assert ab["reason"] == "checksum_mismatch" and "identical" in ab["message"]
            assert not c.got("match_start")
        await a.sio.disconnect(); await b.sio.disconnect()
    run(go())


def test_room_errors_over_sockets(live):
    async def go():
        a, b = await lobby(live, ready=False)
        c = Client(live.url, "Carol"); await c.connect()
        assert (await c.join(a.code))["error"] == "room_full"
        assert (await c.join("ZZZZZ"))["error"] == "room_not_found"
        assert (await c.join("12"))["error"] == "bad_code"
        assert (await c.call("create_room", "not a dict"))["error"] == "bad_request"
        assert (await c.call("events", {"match_id": "x", "events": []}))["error"] == "not_in_room"
        assert (await a.call("start_battle", {}))["error"] == "not_ready"
        assert (await b.call("set_config", {"difficulty": "hard"}))["error"] == "not_host"
        for x in (a, b, c): await x.sio.disconnect()
    run(go())


def test_disconnect_then_reconnect_mid_match_keeps_score_and_resumes(live):
    async def go():
        a, b = await lobby(live)
        prep, notes, start_at = await start_match(live, a, b)
        mid = prep["match_id"]
        await a.wait("match_playing")
        half = len(notes) // 2
        qa, qb = await asyncio.gather(play(live, a, mid, notes, start_at, 0.0, until=half), play(live, b, mid, notes, start_at, 0.0, until=half))
        a_rest = asyncio.ensure_future(play(live, a, mid, notes, start_at, 0.0, q0=half))      # Alice keeps playing meanwhile
        await b.sio.disconnect()
        await asyncio.sleep(0.4)
        last = a.got("room_state")[-1]
        opp = [p for p in last["players"] if p["id"] == b.player_id][0]
        assert opp["connected"] is False and opp["reconnect_deadline_ms"]
        # Bob comes back on a NEW socket with his token
        b2 = Client(live.url, "Bob"); await b2.connect()
        r = await b2.call("reconnect_room", {"code": a.code, "player_id": b.player_id, "token": b.token})
        assert r["ok"] and r["you"]["ack"] == half and r["match"]["match_id"] == mid and r["room"]["state"] == "playing"
        assert r["you"]["board"]["score"] > 0
        # resumes at once (the outbox must be flushed within the server's 1.5 s grace): finishes the song from where it was
        qb2 = await play(live, b2, mid, notes, start_at, 0.0, q0=r["you"]["ack"])
        assert [p for p in a.got("room_state")[-1]["players"] if p["id"] == b.player_id][0]["connected"] is True
        qa = await a_rest
        assert (await a.call("finish", {"match_id": mid, "q": qa}))["ok"]
        assert (await b2.call("finish", {"match_id": mid, "q": qb2}))["ok"]
        res = await a.wait("match_result")
        assert res["reason"] == "completed" and res["draw"] is True              # both played perfectly: a draw, not a tie-break
        assert res["players"][b.player_id]["max_combo"] == len(notes)
        for x in (a, b2): await x.sio.disconnect()
    run(go())


def test_reconnect_window_expiry_is_a_clear_forfeit(live):
    live.srv.hub.cfg = MPConfig(**{**live.srv.hub.cfg.__dict__, "reconnect_window": 6.0})    # 6 scaled seconds
    async def go():
        a, b = await lobby(live)
        prep, notes, start_at = await start_match(live, a, b)
        await a.wait("match_playing")
        await b.sio.disconnect()
        res = await a.wait("match_result", timeout=6)
        assert res["reason"] == "disconnected" and res["winner"] == a.player_id and res["forfeiter"] == b.player_id
        b2 = Client(live.url, "Bob"); await b2.connect()
        r = await b2.call("reconnect_room", {"code": a.code, "player_id": b.player_id, "token": b.token})
        assert r["ok"] and r["result"]["forfeiter"] == b.player_id                # told plainly what happened
        await a.sio.disconnect(); await b2.sio.disconnect()
    run(go())


def test_duplicate_connection_replaces_the_old_one(live):
    async def go():
        a, b = await lobby(live, ready=False)
        b2 = Client(live.url, "Bob-tab2"); await b2.connect()
        r = await b2.call("reconnect_room", {"code": a.code, "player_id": b.player_id, "token": b.token})
        assert r["ok"]
        await b.wait("replaced")
        assert (await b.call("set_ready", {"ready": True}))["error"] == "not_in_room"     # the old tab is no longer the player
        assert (await b2.call("set_ready", {"ready": True}))["ok"]
        for x in (a, b, b2): await x.sio.disconnect()
    run(go())


def test_wrong_token_cannot_reconnect(live):
    async def go():
        a, b = await lobby(live, ready=False)
        x = Client(live.url, "Mallory"); await x.connect()
        assert (await x.call("reconnect_room", {"code": a.code, "player_id": b.player_id, "token": "guess"}))["error"] == "bad_token"
        assert (await x.call("reconnect_room", {"code": a.code, "player_id": b.player_id}))["error"] == "bad_token"
        for c in (a, b, x): await c.sio.disconnect()
    run(go())


def test_disallowed_origin_is_refused_but_local_and_no_origin_work(live):
    async def go():
        bad = Client(live.url, "evil")
        with pytest.raises(Exception):
            await bad.connect(headers={"Origin": "https://evil.example"})
        ok = Client(live.url, "local")
        await ok.connect(headers={"Origin": "http://localhost:5173"})
        await ok.sio.disconnect()
        lan = Client(live.url, "lan")
        with pytest.raises(Exception):                                               # LAN origins are off unless SAMBA_MP_LAN=1
            await lan.connect(headers={"Origin": "http://192.168.1.20:5173"})
    run(go())


def test_origin_rules():
    assert origin_allowed("http://localhost:5173", [], False)
    assert origin_allowed(None, [], False)
    assert not origin_allowed("http://192.168.1.20:5173", [], False)
    assert origin_allowed("http://192.168.1.20:5173", [], True)
    assert origin_allowed("http://10.0.0.7:4173", [], True) and origin_allowed("http://phone.local:5173", [], True)
    assert not origin_allowed("https://evil.example", [], True)                      # public hosts never pass by LAN mode
    assert not origin_allowed("http://8.8.8.8:5173", [], True)
    assert not origin_allowed("http://192.0.2.2:5173", [], True) and not origin_allowed("http://172.40.1.1:5173", [], True)   # documentation / non-private ranges
    assert origin_allowed("http://172.31.255.1:5173", [], True) and not origin_allowed("http://[::1]:5173", [], False)
    assert origin_allowed("https://battle.example.org", ["https://battle.example.org"], False)


def test_flooding_is_rate_limited_and_server_stays_healthy(live):
    async def go():
        a = Client(live.url, "spam"); await a.connect()
        replies = await asyncio.gather(*[a.call("ping_t", {"t0": i}) for i in range(60)])
        assert any(r.get("error") == "rate_limited" for r in replies) and any(r.get("ok") for r in replies)
        ctl = await asyncio.gather(*[a.call("create_room", {"name": "x"}) for _ in range(30)])
        assert any(r.get("error") == "rate_limited" for r in ctl)
        b = Client(live.url, "normal"); await b.connect()
        assert (await b.create())["ok"]                                              # other clients are unaffected
        for x in (a, b): await x.sio.disconnect()
    run(go())


def test_oversized_and_malformed_messages_do_not_hurt_the_server(live):
    async def go():
        a = Client(live.url, "fuzz"); await a.connect()
        for junk in (None, 5, [1, 2], "x" * 100, {"name": {"x": 1}}, {"name": "a" * 5000}):
            r = await a.call("create_room", junk)
            assert r["ok"] in (True, False)
        try:
            await a.sio.emit("events", {"match_id": "m", "events": ["x" * 200000]})
        except Exception:
            pass
        await asyncio.sleep(0.3)
        b = Client(live.url, "after"); await b.connect()
        assert (await b.create())["ok"]
        await b.sio.disconnect()
    run(go())


def test_clock_ping_pong_returns_server_time(live):
    async def go():
        a = Client(live.url, "p"); await a.connect()
        t0 = time.perf_counter() * 1000
        r = await a.call("ping_t", {"t0": t0})
        assert r["ok"] and r["t0"] == t0 and abs(r["ts"] - live.clock() * 1000) < 2000 * SCALE
        await a.sio.disconnect()
    run(go())


def test_combined_app_keeps_rest_working_next_to_socketio():
    """The existing FastAPI app and Socket.IO share one port, and REST behaves exactly as before."""
    import httpx
    from api.app import app as rest
    srv, clock = make_server()
    app = socketio.ASGIApp(srv.sio, other_asgi_app=rest, socketio_path="socket.io")
    with Running(app, free_port()) as run_:
        assert httpx.get(run_.url + "/health").json()["status"] == "ok"
        assert httpx.get(run_.url + "/api/library").status_code == 200
        assert httpx.get(run_.url + "/nope").status_code == 404
        async def go():
            c = Client(run_.url, "x"); await c.connect()
            assert (await c.create())["ok"]
            await c.sio.disconnect()
        asyncio.run(go())


def test_standalone_app_health_and_import_stays_light():
    import subprocess, sys, os
    code = "import sys, multiplayer.asgi; assert 'librosa' not in sys.modules and 'api.app' not in sys.modules; print('light')"
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    assert out.stdout.strip() == "light", out.stderr
