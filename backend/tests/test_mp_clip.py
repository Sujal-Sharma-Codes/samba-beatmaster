"""Battle 'custom part': the host picks a 90 s part of a long song; both players get the same rebased chart."""
import copy

import pytest

from multiplayer.chart import chart_checksum, clip_chart, plan_chart
from multiplayer.hub import Hub
from multiplayer.protocol import CLIP_LEN, MPConfig, MPError


def _hub():
    h = Hub(MPConfig())
    orig = h.songs.get

    def long_song(sid):                     # the demo analysis, announced as a 400 s song
        s = orig(sid)
        if not s:
            return s
        s = dict(s)
        a = copy.deepcopy(s["analysis"])
        a["song"]["duration"] = 400.0
        s.update(analysis=a, duration=400.0)
        return s
    h.songs.get = long_song
    r, _ = h.create_room("s1", "1.1.1.1", "A", "profile_aaaaaa1")
    code = (r.get("room") or r)["code"]
    h.join_room("s2", "2.2.2.2", code, "B", "profile_bbbbbb2")
    return h, h.rooms[code]


def test_clip_chart_is_rebased_and_matches_checksum():
    h, room = _hub()
    h.set_config("s1", clip_start=5)
    assert room.clip_start == 5
    cfg = room.public(h.songs.public("demo"))["config"]
    assert (cfg["clip_start"], cfg["clip_end"]) == (5, 5 + CLIP_LEN)
    h.set_ready("s1", True); h.set_ready("s2", True)
    h.start_battle("s1")
    m = room.match
    assert m.duration == CLIP_LEN and m.config["clip_start"] == 5
    assert [n["id"] for n in m.notes] == list(range(len(m.notes)))
    full = plan_chart(h.songs.get("demo")["analysis"], room.difficulty, room.mode, m.config["seed"])
    assert chart_checksum(clip_chart(full, 5, 5 + CLIP_LEN), room.difficulty, room.mode, m.config["seed"]) == m.checksum


@pytest.mark.parametrize("bad", [-1, 500, "x", True, 400])
def test_bad_clip_start_is_refused(bad):
    h, _ = _hub()
    with pytest.raises(MPError):
        h.set_config("s1", clip_start=bad)


def test_clip_change_unreadies_and_full_song_clears_it():
    h, room = _hub()
    h.set_ready("s1", True)
    h.set_config("s1", clip_start=10)
    assert not any(p.ready for p in room.players.values())
    h.set_config("s1", clip_full=True)
    assert room.clip_start is None


def test_default_is_full_song():
    h, room = _hub()
    h.set_ready("s1", True); h.set_ready("s2", True)
    h.start_battle("s1")
    assert room.match.config["clip_start"] is None and room.match.duration == 400.0
