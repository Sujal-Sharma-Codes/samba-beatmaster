"""
Online Battle (1v1) server, an addition to the existing FastAPI service.

Layers, each testable without the others:
    chart.py     the server's copy of the chart generator (verified against the browser's)
    protocol.py  limits, timings and the error codes
    rooms.py     room and player model, room codes, reconnect tokens
    match.py     one match: authoritative score, event validation, results
    hub.py       the orchestrator: rooms + matches + timers. Pure logic, no sockets, injectable clock
    server.py    Socket.IO glue (thin): validates payload shapes, rate-limits, forwards to the hub, emits its effects
    songs.py     which songs can be battled (the bundled demo) and where their analysis comes from
    asgi.py      the ASGI apps: combined (REST + Socket.IO on one port) and standalone (Socket.IO only)

The REST API (api/app.py) is not modified and does not import this package.
"""
