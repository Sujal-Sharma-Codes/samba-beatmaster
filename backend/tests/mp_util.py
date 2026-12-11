"""Shared helpers for the multiplayer tests."""
from multiplayer.hub import Hub
from multiplayer.protocol import MPConfig
from multiplayer.chart import CHART_GENERATOR_VERSION


class FakeClock:
    def __init__(self, t=1_000_000.0):
        self.t = t

    def __call__(self):
        return self.t

    def advance(self, s):
        self.t += s


def make_hub(**cfg):
    clock = FakeClock()
    return Hub(MPConfig(**cfg), clock=clock), clock


def fx_for(effects, sid, event=None):
    return [(e, d) for s, e, d in effects if s == sid and (event is None or e == event)]


def room_with_two(hub, ready=True):
    """A lobby with host sid 'A' and guest sid 'B'. Returns (code, host_id, guest_id, host_token, guest_token)."""
    r, _ = hub.create_room("A", "1.1.1.1", "Host")
    code = r["room"]["code"]
    g, _ = hub.join_room("B", "2.2.2.2", code, "Guest")
    if ready:
        hub.set_ready("A", True)
        hub.set_ready("B", True)
    return code, r["player_id"], g["player_id"], r["token"], g["token"]


def start_playing(hub, clock, **kw):
    """Take a two-player room all the way to the 'playing' state. Returns (room, match, host_id, guest_id)."""
    code, hid, gid, ht, gt = room_with_two(hub)
    hub.start_battle("A")
    room = hub.rooms[code]
    m = room.match
    for sid in ("A", "B"):
        hub.chart_report(sid, m.id, m.checksum, CHART_GENERATOR_VERSION)
    for sid in ("A", "B"):
        hub.schedule_ack(sid, m.id, True)
    clock.t = m.start_at + 0.01
    hub.tick()
    assert room.state == "playing"
    return room, m, hid, gid


def honest_events(m, pid, q0=0, offset_ms=0.0, skip=()):
    """What a faithful client would report: a hit at `offset_ms` for every note (except `skip`, which are misses)."""
    ev, q = [], q0
    for i, n in enumerate(m.notes):
        q += 1
        if i in skip:
            ev.append({"q": q, "k": "m", "n": n["id"]})
        else:
            ev.append({"q": q, "k": "h", "n": n["id"], "l": n["lane"], "o": offset_ms})
    return ev
