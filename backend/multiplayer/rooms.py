"""The room and player model. No sockets, no timers: plain data plus the helpers that make codes and tokens."""
import hmac
import re
import secrets
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from .protocol import CLIP_LEN, MPError, NAME_MAX, ROOM_CODE_ALPHABET, ROOM_CODE_LEN

_CODE_RE = re.compile(rf"^[{ROOM_CODE_ALPHABET}]{{{ROOM_CODE_LEN}}}$")


def new_room_code(taken) -> str:
    """A fresh unique room code from a cryptographic generator (32^5 = 33 million possibilities)."""
    for _ in range(50):
        code = "".join(secrets.choice(ROOM_CODE_ALPHABET) for _ in range(ROOM_CODE_LEN))
        if code not in taken:
            return code
    raise MPError("server_busy", "Could not allocate a room code.")


def normalise_code(raw: Any) -> str:
    if not isinstance(raw, str):
        raise MPError("bad_code", "That is not a valid room code (5 letters or digits).")
    code = raw.strip().upper().replace(" ", "").replace("-", "")
    if not _CODE_RE.match(code):
        raise MPError("bad_code", "That is not a valid room code (5 letters or digits).")
    return code


def clean_name(raw: Any, fallback: str) -> str:
    """A display name: printable characters only, at most 16. Nothing else about a person is kept."""
    if not isinstance(raw, str):
        return fallback
    s = "".join(ch for ch in raw if ch.isprintable() and ch not in "<>&\"'`").strip()
    return s[:NAME_MAX] or fallback


_PROFILE_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")


def clean_profile_id(raw: Any) -> Optional[str]:
    """The id a browser made for its local profile. Optional (older clients send none); a malformed one is an error, not ignored."""
    if raw is None or raw == "":
        return None
    if not isinstance(raw, str) or not _PROFILE_RE.match(raw):
        raise MPError("bad_profile", "The player profile id is not valid. Reset your profile in Settings and try again.")
    return raw


def unique_name(name: str, taken: List[str]) -> str:
    """Two players may choose the same display name. The second one is shown as "Name (2)" so nobody is confused about who is who."""
    low = {t.lower() for t in taken}
    if name.lower() not in low:
        return name
    base = name[: NAME_MAX - 4].rstrip()
    n = 2
    while f"{base} ({n})".lower() in low:
        n += 1
    return f"{base} ({n})"


def new_player_id() -> str:
    return secrets.token_hex(6)


def new_token() -> str:
    return secrets.token_urlsafe(24)


def token_ok(expected: str, given: Any) -> bool:
    return isinstance(given, str) and hmac.compare_digest(expected.encode(), given.encode())


@dataclass
class Player:
    id: str
    name: str
    token: str                       # secret: never put in a room state or broadcast
    sid: Optional[str]               # the current socket, None while disconnected
    ip: str = ""
    ready: bool = False
    connected: bool = True
    disconnected_at: Optional[float] = None
    reconnect_deadline: Optional[float] = None
    joined_at: float = 0.0
    profile_id: Optional[str] = None  # the device profile this player presented when joining (a label, not authentication)


@dataclass
class Room:
    code: str
    created_at: float
    last_activity: float
    host_id: str
    players: Dict[str, Player] = field(default_factory=dict)      # insertion order: host first
    state: str = "lobby"             # lobby | preparing | countdown | playing | finished
    difficulty: str = "normal"
    mode: str = "normal"
    song_id: str = "demo"
    clip_start: Optional[int] = None   # whole second at which the shared CLIP_LEN-second part begins; None = the full song
    match: Any = None                # match.Match or None
    finished_at: Optional[float] = None
    last_board: float = 0.0          # when the scoreboard was last broadcast
    result: Any = None               # the finished match's result dict, kept for reconnects and the results screen
    rev: int = 1                     # grows with every change of what both players see, so a client can tell a stale or missed update
    rematch_votes: set = field(default_factory=set)   # player ids that asked for a rematch on the results screen

    def status(self) -> str:
        """One plain word for "where is this room", decided here so both players read the same thing."""
        ps = list(self.players.values())
        if self.state == "finished":
            return "completed"
        if self.state in ("preparing", "countdown"):
            return "starting"
        if self.state == "playing":
            return "player_disconnected" if any(not p.connected for p in ps) else "in_progress"
        if len(ps) < 2:
            return "waiting_opponent"
        if any(not p.connected for p in ps):
            return "player_disconnected"
        n = sum(1 for p in ps if p.ready)
        return "both_ready" if n == len(ps) else "one_not_ready" if n else "both_connected"

    def other(self, pid: str) -> Optional[Player]:
        return next((p for p in self.players.values() if p.id != pid), None)

    def public(self, song: Dict[str, Any]) -> Dict[str, Any]:
        """What both players may see. Never contains tokens or socket ids."""
        return {
            "code": self.code,
            "state": self.state,
            "status": self.status(),
            "rev": self.rev,
            "host_id": self.host_id,
            "config": {"song_id": self.song_id, "song_name": song["name"], "duration": song["duration"],
                       "difficulty": self.difficulty, "mode": self.mode, "analysis_id": song["analysis_id"],
                       "clip_start": self.clip_start, "clip_end": None if self.clip_start is None else self.clip_start + CLIP_LEN},
            "players": [{"id": p.id, "name": p.name, "role": "host" if p.id == self.host_id else "guest",
                         "ready": p.ready, "connected": p.connected, "rematch": p.id in self.rematch_votes,
                         "reconnect_deadline_ms": None if p.reconnect_deadline is None else int(p.reconnect_deadline * 1000)}
                        for p in self.players.values()],
            "match_id": self.match.id if self.match else None,
        }
