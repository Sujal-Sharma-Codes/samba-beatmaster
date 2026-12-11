"""
multiplayer/asgi.py: the ASGI applications.

    multiplayer.asgi:app       Socket.IO only (plus /health). Run it as its OWN process, next to the REST API:
                                   uvicorn multiplayer.asgi:app --port 8001
                               A long audio analysis in the REST process (it blocks that process's event loop) then cannot
                               delay a battle, because the two never share a process. This is what run_web.sh starts.

    multiplayer.asgi:combined  The existing FastAPI app and Socket.IO on ONE port:
                                   uvicorn multiplayer.asgi:combined --port 8000
                               Convenient (one command, one origin), but they now share an event loop, so a custom-song upload
                               being analysed stalls the battle's messages until it finishes. Fine for the demo song alone.

Neither mode changes api/app.py: the REST application is mounted as is.
"""
import json
import os
import time

import socketio

from .server import MultiplayerServer

server = MultiplayerServer()
_BOOT = {"pid": os.getpid(), "started": int(time.time())}


async def _health(scope, receive, send):
    """Everything that is not Socket.IO: a tiny health endpoint so scripts can wait for the server to be up."""
    if scope["type"] != "http":
        return
    ok = scope.get("path") == "/health"
    body = json.dumps({"status": "ok", "service": "samba-multiplayer", "rooms": len(server.hub.rooms), **_BOOT} if ok else {"detail": "Not found"}).encode()
    await send({"type": "http.response.start", "status": 200 if ok else 404,
                "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
    await send({"type": "http.response.body", "body": body})


app = socketio.ASGIApp(server.sio, other_asgi_app=_health, socketio_path="socket.io")


def _combined():
    from api.app import app as rest          # imported only when this mode is used: the standalone server never loads the analysis stack
    return socketio.ASGIApp(server.sio, other_asgi_app=rest, socketio_path="socket.io")


def __getattr__(name):
    if name == "combined":
        globals()["combined"] = _combined()
        return globals()["combined"]
    raise AttributeError(name)
