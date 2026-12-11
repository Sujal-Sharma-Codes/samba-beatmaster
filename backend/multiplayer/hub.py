"""
multiplayer/hub.py: rooms, matches and timers, with no sockets in it.

Every public method takes the caller's socket id and returns (reply, effects). `effects` is a list of
(sid, event, data): messages the Socket.IO layer must send. A method raises MPError for a request it refuses.
The clock is injected, so the whole life of a room (creation, countdown, disconnects, expiry) is tested without sleeping.

Room states:  lobby -> preparing -> countdown -> playing -> finished -> (rematch) lobby
    preparing: the match exists; both clients are computing the chart and reporting its checksum
    countdown: both checksums matched; the server has fixed a start time in the future; clients schedule their audio for it
    playing:   song time is running; events are accepted
    finished:  a result exists
"""
import secrets
import time
from collections import deque
from typing import Any, Callable, Deque, Dict, List, Optional, Tuple

from .chart import CHART_GENERATOR_VERSION, chart_checksum, clip_chart, plan_chart
from .match import Match
from .protocol import CLIP_LEN, DIFFICULTIES, ERRORS, MODES, MPConfig, MPError, MAX_PLAYERS
from .rooms import Player, Room, clean_name, clean_profile_id, new_player_id, new_room_code, new_token, normalise_code, token_ok, unique_name
from .songs import SongCatalog

Effect = Tuple[str, str, Dict[str, Any]]


def err(code: str, message: Optional[str] = None) -> MPError:
    return MPError(code, message or ERRORS.get(code, code))


class Hub:
    def __init__(self, cfg: Optional[MPConfig] = None, songs: Optional[SongCatalog] = None,
                 clock: Callable[[], float] = time.time):
        self.cfg = cfg or MPConfig()
        self.songs = songs or SongCatalog()
        self.clock = clock
        self.rooms: Dict[str, Room] = {}
        self.by_sid: Dict[str, Tuple[str, str]] = {}                   # sid -> (room code, player id)
        self._creations: Dict[str, Deque[float]] = {}                  # ip -> times of recent room creations

    # ---------------- helpers ----------------
    def _lookup(self, sid: str) -> Tuple[Room, Player]:
        ref = self.by_sid.get(sid)
        if not ref or ref[0] not in self.rooms:
            raise err("not_in_room")
        room = self.rooms[ref[0]]
        return room, room.players[ref[1]]

    def _public(self, room: Room) -> Dict[str, Any]:
        return room.public(self.songs.public(room.song_id))

    def _to_room(self, room: Room, event: str, data: Dict[str, Any], skip: Optional[str] = None) -> List[Effect]:
        return [(p.sid, event, data) for p in room.players.values() if p.connected and p.sid and p.id != skip]

    def _state_effects(self, room: Room) -> List[Effect]:
        return self._to_room(room, "room_state", self._public(room))

    def _touch(self, room: Room) -> None:
        room.last_activity = self.clock()
        room.rev += 1                                  # every change that both players must see goes through here

    def _both_present(self, room: Room) -> bool:
        return len(room.players) == MAX_PLAYERS and all(p.connected for p in room.players.values())

    def _match_info(self, room: Room) -> Optional[Dict[str, Any]]:
        m = room.match
        if m is None:
            return None
        return {"match_id": m.id, "song_id": m.config["song_id"], "analysis_id": m.config["analysis_id"],
                "difficulty": m.config["difficulty"], "mode": m.config["mode"], "seed": m.config["seed"],
                "generator_version": m.config["generator_version"], "duration": m.duration,
                "clip_start": m.config.get("clip_start"), "clip_end": m.config.get("clip_end"),
                "start_at_ms": None if m.start_at is None else int(m.start_at * 1000),
                "countdown": self.cfg.countdown, "notes": len(m.notes)}

    def _close(self, room: Room, reason: str, message: str) -> List[Effect]:
        fx = self._to_room(room, "room_closed", {"reason": reason, "message": message})
        for p in room.players.values():
            if p.sid:
                self.by_sid.pop(p.sid, None)
        self.rooms.pop(room.code, None)
        return fx

    def _abort_match(self, room: Room, reason: str, message: str) -> List[Effect]:
        """Back to the lobby, with both players un-readied, and a clear reason. Never a silent restart."""
        room.match = None
        room.state = "lobby"
        for p in room.players.values():
            p.ready = False
        self._touch(room)
        return self._to_room(room, "match_aborted", {"reason": reason, "message": message}) + self._state_effects(room)

    # ---------------- rooms ----------------
    def _check_creation_rate(self, ip: str) -> None:
        now = self.clock()
        q = self._creations.setdefault(ip, deque())
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= self.cfg.rooms_per_ip_per_min:
            raise err("rate_limited")
        q.append(now)

    def create_room(self, sid: str, ip: str, name: Any, profile_id: Any = None, song_id: Any = None) -> Tuple[Dict[str, Any], List[Effect]]:
        if sid in self.by_sid:
            raise err("already_in_room")
        profile = clean_profile_id(profile_id)
        chosen_song = "demo" if song_id is None else song_id
        if not isinstance(chosen_song, str) or not self.songs.get(chosen_song):
            raise err("song_unavailable", "The selected battle song is not available on the server.")
        if len(self.rooms) >= self.cfg.max_rooms:
            raise err("server_busy")
        self._check_creation_rate(ip)
        now = self.clock()
        code = new_room_code(self.rooms)
        p = Player(id=new_player_id(), name=clean_name(name, "Player 1"), token=new_token(), sid=sid, ip=ip, joined_at=now, profile_id=profile)
        room = Room(code=code, created_at=now, last_activity=now, host_id=p.id, song_id=chosen_song, players={p.id: p})
        self.rooms[code] = room
        self.by_sid[sid] = (code, p.id)
        return {"room": self._public(room), "player_id": p.id, "token": p.token}, []

    def join_room(self, sid: str, ip: str, code: Any, name: Any, profile_id: Any = None) -> Tuple[Dict[str, Any], List[Effect]]:
        if sid in self.by_sid:
            raise err("already_in_room")
        profile = clean_profile_id(profile_id)
        code = normalise_code(code)
        room = self.rooms.get(code)
        if room is None:
            raise err("room_not_found")
        if len(room.players) >= MAX_PLAYERS:
            raise err("room_full")
        if room.state != "lobby":
            raise err("room_busy")
        if profile is not None and any(q.profile_id == profile for q in room.players.values()):
            raise err("profile_in_room")               # one device profile cannot be both players
        shown = unique_name(clean_name(name, "Player 2"), [q.name for q in room.players.values()])
        p = Player(id=new_player_id(), name=shown, token=new_token(), sid=sid, ip=ip, joined_at=self.clock(), profile_id=profile)
        room.players[p.id] = p
        self.by_sid[sid] = (code, p.id)
        self._touch(room)
        return {"room": self._public(room), "player_id": p.id, "token": p.token}, self._state_effects(room)

    def leave_room(self, sid: str) -> Tuple[Dict[str, Any], List[Effect]]:
        room, p = self._lookup(sid)
        self.by_sid.pop(sid, None)
        return {"left": True}, self._remove_player(room, p, voluntary=True)

    def _remove_player(self, room: Room, p: Player, voluntary: bool) -> List[Effect]:
        """The player is gone for good (left, or their reconnection window ran out)."""
        fx: List[Effect] = []
        if p.sid:
            self.by_sid.pop(p.sid, None)
        p.sid, p.connected = None, False
        if room.state in ("preparing", "countdown"):
            fx += self._abort_match(room, "opponent_left", f"{p.name} left before the battle started.")
        if room.state == "playing":
            ps = room.match.players[p.id]
            if not ps.finished:
                return fx + self._finish_match(room, forfeiter=p.id, reason="left" if voluntary else "disconnected")
            self._touch(room)                          # they had finished: their score stands and the other player carries on
            return fx + self._state_effects(room)
        if room.state == "finished":
            if p.id == room.host_id or len(room.players) <= 1:
                return fx + self._close(room, "host_left", f"{p.name} left the room.")
        elif p.id == room.host_id:
            return fx + self._close(room, "host_left", f"{p.name} (the host) left the room.")
        room.players.pop(p.id, None)
        if not room.players:
            self.rooms.pop(room.code, None)
            return fx
        self._touch(room)
        return fx + self._state_effects(room)

    # ---------------- connection loss and return ----------------
    def disconnect(self, sid: str) -> List[Effect]:
        ref = self.by_sid.pop(sid, None)
        if not ref or ref[0] not in self.rooms:
            return []
        room = self.rooms[ref[0]]
        p = room.players.get(ref[1])
        if p is None or p.sid != sid:
            return []
        now = self.clock()
        p.sid, p.connected = None, False
        p.disconnected_at = now
        p.reconnect_deadline = now + self.cfg.reconnect_window
        fx: List[Effect] = []
        if room.state in ("preparing", "countdown"):
            fx += self._abort_match(room, "opponent_disconnected", f"{p.name} lost their connection, so the battle did not start.")
            return fx
        if room.state == "lobby":
            p.ready = False                            # coming back means confirming again: a host can never start with a player who is not there
        self._touch(room)
        return fx + self._state_effects(room)

    def reconnect(self, sid: str, code: Any, player_id: Any, token: Any, profile_id: Any = None) -> Tuple[Dict[str, Any], List[Effect]]:
        code = normalise_code(code)
        room = self.rooms.get(code)
        p = room.players.get(player_id) if room and isinstance(player_id, str) else None
        if room is None or p is None or not token_ok(p.token, token) or (p.profile_id and profile_id is not None and profile_id != p.profile_id):
            # one message for "no such room", "no such player" and "wrong token": a token cannot be used to probe other rooms
            raise err("bad_token")
        now = self.clock()
        ps_done = room.match is not None and p.id in room.match.players and room.match.players[p.id].finished
        if (not p.connected and p.reconnect_deadline is not None and now > p.reconnect_deadline
                and room.state != "finished" and not ps_done):
            # (a finished match can always be looked at again: a forfeiter then reads plainly that the match was lost)
            raise err("reconnect_expired")
        # Validate EVERYTHING first; only then change any state. (Before V5.1 the old connection was unmapped before this
        # check, so a rejected reconnect from a socket that already belonged to another room silently dropped the valid player.)
        if sid in self.by_sid and self.by_sid[sid] != (code, p.id):
            raise err("already_in_room")
        fx: List[Effect] = []
        if p.sid and p.sid != sid:                      # the same player is still connected elsewhere: the newer connection wins
            fx.append((p.sid, "replaced", {"message": "This player joined from another tab or device."}))
            if self.by_sid.get(p.sid) == (code, p.id):
                del self.by_sid[p.sid]
        p.sid, p.connected = sid, True
        p.disconnected_at = p.reconnect_deadline = None
        self.by_sid[sid] = (code, p.id)
        self._touch(room)
        reply: Dict[str, Any] = {"room": self._public(room), "player_id": p.id, "match": self._match_info(room),
                                 "server_time_ms": int(now * 1000), "result": room.result if room.state == "finished" else None}
        if room.match is not None and room.state in ("playing", "countdown", "finished"):
            ps = room.match.players[p.id]
            ps.resume_at = now
            reply["you"] = room.match.snapshot(p.id)
            other = room.other(p.id)
            if other:
                reply["opponent"] = room.match.board(other.id)
        return reply, fx + self._state_effects(room)

    # ---------------- lobby ----------------
    def set_ready(self, sid: str, ready: Any) -> Tuple[Dict[str, Any], List[Effect]]:
        room, p = self._lookup(sid)
        if room.state != "lobby":
            raise err("wrong_state")
        if not isinstance(ready, bool):
            raise err("bad_request")
        p.ready = ready
        self._touch(room)
        return {"ready": ready}, self._state_effects(room)

    def _clip_fits(self, song_id: str, start: int) -> bool:
        s = self.songs.get(song_id)
        return bool(s) and 0 <= start <= int(s["duration"]) - CLIP_LEN - 1

    def set_config(self, sid: str, difficulty: Any = None, mode: Any = None, song_id: Any = None,
                   clip_start: Any = None, clip_full: Any = False) -> Tuple[Dict[str, Any], List[Effect]]:
        room, p = self._lookup(sid)
        if p.id != room.host_id:
            raise err("not_host")
        if room.state != "lobby":
            raise err("wrong_state")
        if difficulty is not None and difficulty not in DIFFICULTIES:
            raise err("bad_request", "Unknown difficulty.")
        if mode is not None and mode not in MODES:
            raise err("bad_request", "Unknown chart mode.")
        if song_id is not None:
            if not isinstance(song_id, str) or not self.songs.get(song_id):
                raise err("song_unavailable", "The selected battle song is not available on the server.")
        new_clip = room.clip_start
        if song_id is not None and song_id != room.song_id:
            new_clip = None                            # a different song: the old part no longer means anything
        if clip_full is True:
            new_clip = None
        if clip_start is not None:
            if isinstance(clip_start, bool) or not isinstance(clip_start, (int, float)) or clip_start != clip_start:
                raise err("bad_request", "The custom part start is not a number.")
            cs = int(round(clip_start))
            if not self._clip_fits(song_id if song_id is not None else room.song_id, cs):
                raise err("bad_request", f"A custom part needs a song longer than {CLIP_LEN + 1} s and must start inside it.")
            new_clip = cs
        changed = (
            (difficulty not in (None, room.difficulty))
            or (mode not in (None, room.mode))
            or (song_id not in (None, room.song_id))
            or new_clip != room.clip_start
        )
        room.clip_start = new_clip
        room.difficulty = difficulty or room.difficulty
        room.mode = mode or room.mode
        if song_id is not None:
            room.song_id = song_id
        if changed:                                    # the guest agreed to a different battle: both must confirm again
            for q in room.players.values():
                q.ready = False
        self._touch(room)
        return {"ok": True}, self._state_effects(room)

    def send_reaction(self, sid: str, reaction: Any) -> Tuple[Dict[str, Any], List[Effect]]:
        room, p = self._lookup(sid)
        if not isinstance(reaction, str) or reaction not in ("fire", "music", "spark", "clap", "love", "gg"):
            raise err("bad_request", "Unknown reaction.")
        room.last_activity = self.clock()
        fx = self._to_room(room, "room_reaction", {
            "player_id": p.id, "name": p.name, "reaction": reaction, "at_ms": int(self.clock() * 1000),
        })
        return {"ok": True}, fx

    def start_battle(self, sid: str) -> Tuple[Dict[str, Any], List[Effect]]:
        room, p = self._lookup(sid)
        if p.id != room.host_id:
            raise err("not_host")
        if room.state != "lobby":
            raise err("wrong_state")
        if not self._both_present(room) or not all(q.ready for q in room.players.values()):
            raise err("not_ready")
        song = self.songs.get(room.song_id)
        if not song:
            raise err("song_unavailable")
        seed = secrets.randbelow(999_999) + 1
        notes = plan_chart(song["analysis"], room.difficulty, room.mode, seed)
        clip_start = room.clip_start if room.clip_start is not None and self._clip_fits(room.song_id, room.clip_start) else None
        duration = song["duration"]
        if clip_start is not None:                     # a host-chosen part: plan on the whole song, keep and rebase the part
            notes = clip_chart(notes, clip_start, clip_start + CLIP_LEN)
            duration = float(CLIP_LEN)
        if not notes:
            raise err("wrong_state", "This chart has no notes.")
        checksum = chart_checksum(notes, room.difficulty, room.mode, seed)
        config = {"song_id": room.song_id, "analysis_id": song["analysis_id"], "difficulty": room.difficulty, "mode": room.mode,
                  "seed": seed, "generator_version": CHART_GENERATOR_VERSION, "duration": duration,
                  "clip_start": clip_start, "clip_end": None if clip_start is None else clip_start + CLIP_LEN}
        now = self.clock()
        m = Match(secrets.token_hex(6), notes, checksum, config, list(room.players), self.cfg)
        m.created = now
        room.match, room.state, room.result = m, "preparing", None
        room.rematch_votes = set()
        self._touch(room)
        fx = self._to_room(room, "match_prepare", {**self._match_info(room), "timeout": self.cfg.prepare_timeout})
        return {"match_id": m.id}, fx + self._state_effects(room)

    # ---------------- match start ----------------
    def _match_of(self, room: Room, match_id: Any) -> Match:
        if room.match is None or match_id != room.match.id:
            raise err("wrong_state", "That battle is no longer the current one.")
        return room.match

    def chart_report(self, sid: str, match_id: Any, checksum: Any, version: Any) -> Tuple[Dict[str, Any], List[Effect]]:
        room, p = self._lookup(sid)
        m = self._match_of(room, match_id)
        if room.state != "preparing":
            raise err("wrong_state")
        if version != CHART_GENERATOR_VERSION:
            fx = self._abort_match(room, "version_mismatch", f"{p.name}'s browser uses chart generator '{version}', the server uses '{CHART_GENERATOR_VERSION}'. Reload the page and try again.")
            return {"ok": False}, fx
        if checksum != m.checksum:
            fx = self._abort_match(room, "checksum_mismatch",
                                   f"The two players' charts would not be identical ({p.name}'s checksum does not match the server's), so the battle was not started. Reload both browsers and try again.")
            return {"ok": False}, fx
        m.players[p.id].chart_ok = True
        fx: List[Effect] = []
        if all(ps.chart_ok for ps in m.players.values()):
            now = self.clock()
            m.start_at = now + self.cfg.start_lead
            room.state = "countdown"
            self._touch(room)
            fx = self._to_room(room, "match_start", {**self._match_info(room), "server_time_ms": int(now * 1000)}) + self._state_effects(room)
        return {"ok": True}, fx

    def schedule_ack(self, sid: str, match_id: Any, ok: Any, reason: Any = None, margin_ms: Any = None) -> Tuple[Dict[str, Any], List[Effect]]:
        room, p = self._lookup(sid)
        m = self._match_of(room, match_id)
        if room.state != "countdown":
            raise err("wrong_state")
        if ok is True:
            m.players[p.id].scheduled = True
            return {"ok": True}, []
        why = reason if isinstance(reason, str) else "unknown"
        return {"ok": True}, self._abort_match(room, "sync_failed", f"{p.name}'s browser could not schedule the song reliably ({why[:120]}). The battle was not started.")

    # ---------------- gameplay ----------------
    def submit_events(self, sid: str, match_id: Any, events: Any) -> Tuple[Dict[str, Any], List[Effect]]:
        room, p = self._lookup(sid)
        m = self._match_of(room, match_id)
        if room.state != "playing":
            raise err("wrong_state")
        if not isinstance(events, list):
            raise err("bad_request")
        return m.submit(p.id, events, self.clock()), []

    def finish(self, sid: str, match_id: Any, q_last: Any) -> Tuple[Dict[str, Any], List[Effect]]:
        room, p = self._lookup(sid)
        m = self._match_of(room, match_id)
        if room.state not in ("playing", "finished"):
            raise err("wrong_state")
        ok, why = m.finish(p.id, q_last, self.clock())
        fx: List[Effect] = []
        if ok and room.state == "playing":
            fx = self._maybe_complete(room)
            fx += self._scoreboard(room, force=True)
        return {"ok": ok, "why": why, "ack": m.players[p.id].last_q}, fx

    def _maybe_complete(self, room: Room) -> List[Effect]:
        m = room.match
        if m and m.result is None and all(ps.finished for ps in m.players.values()):
            return self._finish_match(room, forfeiter=None, reason="completed")
        return []

    def _finish_match(self, room: Room, forfeiter: Optional[str], reason: str) -> List[Effect]:
        m = room.match
        res = m.result_for(forfeiter, reason)
        m.result = res
        room.result = res
        room.state = "finished"
        room.rematch_votes = set()
        room.finished_at = self.clock()
        for p in room.players.values():
            p.ready = False
        self._touch(room)
        names = {p.id: p.name for p in room.players.values()}
        res["names"] = names
        return self._to_room(room, "match_result", res) + self._state_effects(room)

    def rematch(self, sid: str) -> Tuple[Dict[str, Any], List[Effect]]:
        room, p = self._lookup(sid)
        if room.state != "finished":
            raise err("wrong_state")
        if not self._both_present(room):
            raise err("wrong_state", "Your opponent has left or is disconnected, so there is nobody to rematch.")
        return {"ok": True}, self._to_lobby(room)

    def _to_lobby(self, room: Room) -> List[Effect]:
        room.state, room.match, room.result = "lobby", None, None
        room.rematch_votes = set()
        for q in room.players.values():
            q.ready = False                            # the ready / start flow is always run again: nothing restarts by itself
        self._touch(room)
        return self._state_effects(room)

    def rematch_vote(self, sid: str, want: Any = True) -> Tuple[Dict[str, Any], List[Effect]]:
        """REMATCH needs both players. The first request is shown to the other player; when both have asked, the room goes back to the
        lobby (everyone un-readied) and the normal Ready / Start Battle flow decides when the next match begins."""
        room, p = self._lookup(sid)
        if room.state != "finished":
            raise err("wrong_state")
        if not isinstance(want, bool):
            raise err("bad_request")
        if not self._both_present(room):
            raise err("wrong_state", "Your opponent has left or is disconnected, so there is nobody to rematch.")
        (room.rematch_votes.add if want else room.rematch_votes.discard)(p.id)
        if len(room.rematch_votes) == len(room.players):
            return {"ok": True, "agreed": True}, self._to_lobby(room)
        self._touch(room)
        return {"ok": True, "agreed": False}, self._state_effects(room)

    def room_sync(self, sid: str) -> Tuple[Dict[str, Any], List[Effect]]:
        """The caller's current room, straight from the server. A client that suspects it missed an update asks for this."""
        room, p = self._lookup(sid)
        return {"room": self._public(room), "result": room.result if room.state == "finished" else None, "match": self._match_info(room)}, []

    def ping(self, t0: Any, sid: Optional[str] = None) -> Dict[str, Any]:
        out: Dict[str, Any] = {"t0": t0, "ts": self.clock() * 1000.0}
        ref = self.by_sid.get(sid) if sid else None
        if ref and ref[0] in self.rooms:
            out["room_rev"] = self.rooms[ref[0]].rev      # lets a client notice, within seconds, that it missed a room update
        return out

    # ---------------- timers ----------------
    def _scoreboard(self, room: Room, force: bool = False) -> List[Effect]:
        m = room.match
        if m is None or room.state != "playing":
            return []
        now = self.clock()
        if not any(ps.dirty for ps in m.players.values()):
            return []
        if not force and now - room.last_board < self.cfg.scoreboard_interval:
            return []
        room.last_board = now
        boards = {}
        for pid, ps in m.players.items():
            boards[pid] = {**m.board(pid), "connected": room.players[pid].connected if pid in room.players else False}
            ps.dirty = False
        return self._to_room(room, "scoreboard", {"match_id": m.id, "boards": boards, "song_time": round(m.song_time(now), 3)})

    def tick(self) -> List[Effect]:
        now = self.clock()
        fx: List[Effect] = []
        for room in list(self.rooms.values()):
            if room.code not in self.rooms:
                continue
            m = room.match
            # players whose reconnection window has run out
            for p in list(room.players.values()):
                if not p.connected and p.reconnect_deadline is not None and now > p.reconnect_deadline:
                    ps = m.players.get(p.id) if m else None
                    if room.state == "finished" or (room.state == "playing" and ps is not None and ps.finished):
                        p.reconnect_deadline = None            # nothing left to forfeit: their result stands
                        continue
                    fx += self._remove_player(room, p, voluntary=False)
                    if room.code not in self.rooms:
                        break
            if room.code not in self.rooms:
                continue
            if room.state == "preparing" and m and now - m.created > self.cfg.prepare_timeout:
                waiting = [room.players[pid].name for pid, ps in m.players.items() if not ps.chart_ok]
                fx += self._abort_match(room, "prepare_timeout", f"{' and '.join(waiting) or 'A player'} did not confirm the chart in time.")
            elif room.state == "countdown" and m and m.start_at is not None:
                if now >= m.start_at - self.cfg.ack_margin and not all(ps.scheduled for ps in m.players.values()):
                    waiting = [room.players[pid].name for pid, ps in m.players.items() if not ps.scheduled]
                    fx += self._abort_match(room, "sync_failed", f"{' and '.join(waiting)} did not confirm the synchronized start in time.")
                elif now >= m.start_at:
                    room.state = "playing"
                    self._touch(room)
                    for ps in m.players.values():
                        ps.resume_at = now
                    fx += self._to_room(room, "match_playing", {"match_id": m.id}) + self._state_effects(room)
            elif room.state == "playing" and m:
                for pid in m.players:
                    conn = pid in room.players and room.players[pid].connected
                    m.auto_miss(pid, now, conn)
                    m.finish_due(pid, now, conn)
                fx += self._maybe_complete(room)
                fx += self._scoreboard(room)
            # expiry
            idle = now - room.last_activity
            if room.state == "finished" and idle > self.cfg.finished_ttl or room.state == "lobby" and idle > self.cfg.room_idle_ttl:
                fx += self._close(room, "expired", "This room expired.")
        return fx
