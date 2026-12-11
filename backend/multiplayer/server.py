"""
multiplayer/server.py: the Socket.IO layer. Deliberately thin: it checks the shape of every message, rate-limits it,
hands it to the Hub (which holds every rule) and sends back whatever the Hub says must be sent.

Security measures here: origin allow-list (localhost by default; private-network origins only when SAMBA_MP_LAN=1;
extra exact origins from SAMBA_MP_ORIGINS), a cap on total and per-address connections, a 64 KB message limit,
per-connection rate limits (a connection that keeps exceeding them is disconnected), and every payload is type-checked
before it reaches the Hub. Reconnect tokens are only ever sent to their owner.
"""
import asyncio
import ipaddress
import logging
import os
import re
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import urlparse

import socketio

from .hub import Effect, Hub
from .protocol import MPConfig, MPError, PROTOCOL_VERSION
from .rate_limit import RateLimiter

log = logging.getLogger("samba.mp")

DEFAULT_ORIGINS = ("http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173")
MAX_CONNECTIONS = 400
MAX_CONNECTIONS_PER_IP = 20
STRIKES_BEFORE_KICK = 60
_PRIVATE_V4 = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8")]


def origin_allowed(origin: Optional[str], extra: List[str], lan: bool) -> bool:
    """Browsers always send Origin; a missing one means a non-browser client (tests, scripts), which CORS cannot restrict."""
    if not origin:
        return True
    if origin in DEFAULT_ORIGINS or origin in extra:
        return True
    if not lan:
        return False
    try:
        host = urlparse(origin).hostname or ""
    except ValueError:
        return False
    if host == "localhost" or host.endswith(".local") or (host and "." not in host and ":" not in host):
        return True                                                      # also a bare computer name such as http://MY-PC:5173 (no dots: never a public site)
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return ip.version == 4 and any(ip in n for n in _PRIVATE_V4)         # the same ranges the REST API's SAMBA_MP_LAN switch allows


def _s(d: Dict[str, Any], key: str, limit: int = 64) -> Any:
    v = d.get(key)
    return v[:limit] if isinstance(v, str) else v


class MultiplayerServer:
    def __init__(self, hub: Optional[Hub] = None, cfg: Optional[MPConfig] = None, lan: Optional[bool] = None,
                 extra_origins: Optional[List[str]] = None, clock: Callable[[], float] = None):
        import time
        self.hub = hub or Hub(cfg or MPConfig())
        self.lan = bool(int(os.environ.get("SAMBA_MP_LAN", "0"))) if lan is None else lan
        env = [o.strip() for o in os.environ.get("SAMBA_MP_ORIGINS", "").split(",") if o.strip()]
        self.extra = (extra_origins or []) + env
        mono = clock or time.monotonic
        self.sio = socketio.AsyncServer(
            async_mode="asgi", cors_allowed_origins=lambda origin, environ=None: origin_allowed(origin, self.extra, self.lan),
            max_http_buffer_size=64 * 1024, ping_interval=4, ping_timeout=6, logger=False, engineio_logger=False)
        self.limits = {"events": RateLimiter(20, 40, mono), "ping": RateLimiter(10, 20, mono), "control": RateLimiter(6, 12, mono)}
        self.strikes: Dict[str, int] = {}
        self.ips: Dict[str, str] = {}
        self._ticker: Optional[asyncio.Task] = None
        self._register()

    # ---------------- plumbing ----------------
    async def _emit(self, effects: List[Effect]) -> None:
        for sid, event, data in effects:
            try:
                await self.sio.emit(event, data, to=sid)
            except Exception:                                    # a socket that vanished must not stop the others getting theirs
                log.debug("emit to %s failed", sid)

    def _ensure_ticker(self) -> None:
        if self._ticker is None or self._ticker.done():
            self._ticker = asyncio.get_running_loop().create_task(self._tick_loop())

    async def _tick_loop(self) -> None:
        while True:
            try:
                await self._emit(self.hub.tick())
            except Exception:
                log.exception("multiplayer tick failed")           # keep ticking: one bad room must not stop the server
            await asyncio.sleep(self.hub.cfg.tick)

    async def stop(self) -> None:
        if self._ticker:
            self._ticker.cancel()

    def _ip(self, environ: Dict[str, Any]) -> str:
        return str(environ.get("REMOTE_ADDR") or "unknown")

    async def _guard(self, sid: str, bucket: str, data: Any, need_dict: bool = True) -> Optional[Dict[str, Any]]:
        """Returns an error reply if the message must not be processed, else None."""
        if not self.limits[bucket].allow(sid):
            self.strikes[sid] = self.strikes.get(sid, 0) + 1
            if self.strikes[sid] >= STRIKES_BEFORE_KICK:
                await self.sio.disconnect(sid)
            return {"ok": False, "error": "rate_limited", "message": "Too many requests. Slow down."}
        if need_dict and not isinstance(data, dict):
            return {"ok": False, "error": "bad_request", "message": "The request was malformed."}
        return None

    async def _run(self, sid: str, bucket: str, data: Any, fn: Callable[[Dict[str, Any]], Any], need_dict: bool = True) -> Dict[str, Any]:
        bad = await self._guard(sid, bucket, data, need_dict)
        if bad:
            return bad
        try:
            reply, effects = fn(data if isinstance(data, dict) else {})
        except MPError as e:
            return {"ok": False, "error": e.code, "message": e.message}
        except Exception:
            log.exception("multiplayer handler failed")
            return {"ok": False, "error": "bad_request", "message": "The server could not process that."}
        await self._emit(effects)
        return {"ok": True, **reply}

    # ---------------- events ----------------
    def _register(self) -> None:
        sio, hub = self.sio, self.hub

        @sio.event
        async def connect(sid, environ, auth=None):
            ip = self._ip(environ)
            if len(self.ips) >= MAX_CONNECTIONS or sum(1 for v in self.ips.values() if v == ip) >= MAX_CONNECTIONS_PER_IP:
                return False
            self.ips[sid] = ip
            self._ensure_ticker()
            await sio.emit("hello", {"protocol": PROTOCOL_VERSION, "server_time_ms": hub.clock() * 1000.0}, to=sid)

        @sio.event
        async def disconnect(sid, *_):
            for b in self.limits.values():
                b.forget(sid)
            self.strikes.pop(sid, None)
            self.ips.pop(sid, None)
            await self._emit(hub.disconnect(sid))

        @sio.on("ping_t")
        async def ping_t(sid, data=None):
            bad = await self._guard(sid, "ping", data)
            return bad or {"ok": True, **hub.ping(data.get("t0"), sid)}

        @sio.on("create_room")
        async def create_room(sid, data=None):
            ip = self.ips.get(sid, "unknown")
            return await self._run(sid, "control", data, lambda d: hub.create_room(sid, ip, _s(d, "name"), _s(d, "profile_id", 80), _s(d, "song_id", 32)))

        @sio.on("join_room")
        async def join_room(sid, data=None):
            ip = self.ips.get(sid, "unknown")
            return await self._run(sid, "control", data, lambda d: hub.join_room(sid, ip, _s(d, "code", 16), _s(d, "name"), _s(d, "profile_id", 80)))

        @sio.on("reconnect_room")
        async def reconnect_room(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.reconnect(sid, _s(d, "code", 16), _s(d, "player_id", 32), _s(d, "token", 64), _s(d, "profile_id", 80)))

        @sio.on("leave_room")
        async def leave_room(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.leave_room(sid), need_dict=False)

        @sio.on("set_ready")
        async def set_ready(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.set_ready(sid, d.get("ready")))

        @sio.on("set_config")
        async def set_config(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.set_config(sid, d.get("difficulty"), d.get("mode"), _s(d, "song_id", 32), d.get("clip_start"), d.get("clip_full") is True))

        @sio.on("send_reaction")
        async def send_reaction(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.send_reaction(sid, _s(d, "reaction", 16)))

        @sio.on("start_battle")
        async def start_battle(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.start_battle(sid), need_dict=False)

        @sio.on("chart_report")
        async def chart_report(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.chart_report(sid, d.get("match_id"), d.get("checksum"), d.get("version")))

        @sio.on("schedule_ack")
        async def schedule_ack(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.schedule_ack(sid, d.get("match_id"), d.get("ok"), d.get("reason"), d.get("margin_ms")))

        @sio.on("events")
        async def events(sid, data=None):
            return await self._run(sid, "events", data, lambda d: hub.submit_events(sid, d.get("match_id"), d.get("events")))

        @sio.on("finish")
        async def finish(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.finish(sid, d.get("match_id"), d.get("q")))

        @sio.on("rematch")
        async def rematch(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.rematch(sid), need_dict=False)

        @sio.on("rematch_vote")
        async def rematch_vote(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.rematch_vote(sid, d.get("want", True)))

        @sio.on("room_sync")
        async def room_sync(sid, data=None):
            return await self._run(sid, "control", data, lambda d: hub.room_sync(sid), need_dict=False)
