"""Limits, timings and error codes of the Online Battle protocol. All times are seconds unless the name says _MS."""
from dataclasses import dataclass, field, replace
from typing import Optional

PROTOCOL_VERSION = 1

ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # no 0/O/1/I: easy to read out loud
ROOM_CODE_LEN = 5
MAX_PLAYERS = 2
NAME_MAX = 16
DIFFICULTIES = ("easy", "normal", "hard")
MODES = ("half", "normal", "double")
CLIP_LEN = 90          # seconds: the length of a host-chosen "custom part" of the song (battle plays only that part)
CLIP_TAIL = 0.25       # no note within this long of the clip end (same rule as the single-player highlight chart)


@dataclass(frozen=True)
class MPConfig:
    reconnect_window: float = 15.0        # how long a dropped player can come back (spec: about 15 s)
    room_idle_ttl: float = 1800.0         # a lobby nobody touches for this long expires
    finished_ttl: float = 600.0           # a finished room stays this long for the results screen / rematch
    max_rooms: int = 200
    rooms_per_ip_per_min: int = 10
    start_lead: float = 5.0               # the match starts this long after both clients have verified the chart
    countdown: float = 3.0                # the visible 3-2-1 that ends exactly at the start
    prepare_timeout: float = 12.0         # clients must report their chart checksum within this
    ack_margin: float = 0.5               # both clients must confirm they scheduled the audio this long before the start
    miss_grace: float = 1.5               # a note nobody reported is counted as missed this long after its window closed
    early_slack: float = 0.35             # an event may not describe a moment later than the server's "now" by more than this
    late_slack: float = 20.0              # ... nor one older than this (covers a reconnect window of resent events)
    min_lane_spacing: float = 0.03        # two accepted hits in one lane can't be closer than this (key presses)
    max_strays: int = 400                 # stray key presses (no note) that still cost points; more are ignored
    finish_timeout: float = 12.0          # after the song's end a player who never reports "finished" is finished by the server
    max_events_per_batch: int = 64
    scoreboard_interval: float = 0.2      # opponent HUD updates at most 5 times a second
    tick: float = 0.1                     # how often the server timers run


class MPError(Exception):
    """A request the server refuses. `code` is stable and machine-readable; `message` is for people."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


ERRORS = {
    "bad_request": "The request was malformed.",
    "bad_code": "That is not a valid room code (5 letters or digits).",
    "room_not_found": "No room with that code. Check the code, or the room has expired.",
    "room_full": "That room already has two players.",
    "room_busy": "That match has already started.",
    "already_in_room": "You are already in a room.",
    "not_in_room": "You are not in a room.",
    "not_host": "Only the host can do that.",
    "wrong_state": "That is not possible right now.",
    "not_ready": "Both players must be ready, and both connected.",
    "bad_token": "That reconnect token is not valid for this room.",
    "reconnect_expired": "The reconnection window has passed.",
    "rate_limited": "Too many requests. Slow down.",
    "server_busy": "The server has too many open rooms. Try again later.",
    "version_mismatch": "This browser and the server use different versions of the chart generator. Reload the page.",
    "song_unavailable": "The shared battle song is not available on the server.",
    "bad_profile": "The player profile id is not valid. Reset your profile in Settings and try again.",
    "profile_in_room": "This device profile is already one of the two players in that room. Use a different device or browser for the second player.",
}
