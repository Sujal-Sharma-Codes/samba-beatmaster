"""leaderboard/router.py: the HTTP side of the leaderboard (thin; all rules live in store.py)."""
from __future__ import annotations

import collections
import logging
import threading
import time
from typing import Any, Deque, Dict, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from . import store as lb

log = logging.getLogger("uvicorn.error")
router = APIRouter(prefix="/api/leaderboard", tags=["leaderboard"])

RATE_WINDOW_SEC = 60.0
RATE_MAX = 20                                   # submissions per player id and per client address per minute
_hits: Dict[str, Deque[float]] = {}
_hits_lock = threading.Lock()


def _limited(key: str, now: Optional[float] = None) -> bool:
    now = time.monotonic() if now is None else now
    with _hits_lock:
        if len(_hits) > 5000:                    # never grow without bound
            for k in [k for k, q in _hits.items() if not q or now - q[-1] > RATE_WINDOW_SEC]:
                _hits.pop(k, None)
        q = _hits.setdefault(key, collections.deque())
        while q and now - q[0] > RATE_WINDOW_SEC:
            q.popleft()
        if len(q) >= RATE_MAX:
            return True
        q.append(now)
        return False


class SubmitIn(BaseModel):
    player_id: str
    display_name: str
    run_id: str
    song_id: str
    song_name: str
    difficulty: str
    mode: str
    chart_version: str
    section_type: str
    highlight_start: Optional[float] = None
    highlight_end: Optional[float] = None
    seed: Optional[int] = None
    score: int
    accuracy: float
    max_combo: int
    notes: int
    grade: str = ""
    completed: bool = False
    auto: bool = False


def _store() -> lb.LeaderboardStore:
    try:
        return lb.get_store()
    except Exception as e:                      # database unreachable / misconfigured
        log.error("leaderboard database unavailable: %s", e)
        raise HTTPException(status_code=503, detail="The leaderboard database is unavailable.")


@router.post("/submit")
def submit(body: SubmitIn, request: Request) -> Dict[str, Any]:
    d = body.model_dump() if hasattr(body, "model_dump") else body.dict()
    try:
        rec = lb.validate_submission(d)
    except lb.ValidationError as e:
        raise HTTPException(status_code=422, detail=str(e))
    ip = request.client.host if request.client else "?"
    if _limited("p:" + rec["player_id"]) or _limited("ip:" + ip):
        raise HTTPException(status_code=429, detail="Too many score submissions. Try again in a minute.")
    try:
        return _store().submit(rec)
    except HTTPException:
        raise
    except Exception as e:
        log.error("leaderboard submit failed: %s", e)
        raise HTTPException(status_code=503, detail="The score could not be saved right now.")


@router.get("")
def board(kind: str = "global", section_type: str = "full", mode: str = "normal", pattern: str = Query("fixed", max_length=24),
          chart_version: str = Query(lb.CHART_VERSION, max_length=32), difficulty: Optional[str] = None,
          song_id: Optional[str] = Query(None, max_length=128), section: Optional[str] = Query(None, max_length=40),
          player_id: Optional[str] = Query(None, max_length=64), limit: int = Query(lb.TOP_LIMIT, ge=1, le=lb.TOP_LIMIT)) -> Dict[str, Any]:
    try:
        return _store().board(kind, section_type=section_type, mode=mode, pattern=pattern, chart_version=chart_version, difficulty=difficulty,
                              song_id=song_id, section=section, player_id=player_id, limit=limit)
    except lb.ValidationError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.get("/personal")
def personal(player_id: str = Query(..., min_length=8, max_length=64)) -> Dict[str, Any]:
    return _store().personal(player_id)


@router.get("/options")
def options() -> Dict[str, Any]:
    return _store().options()


@router.get("/status")
def status() -> Dict[str, Any]:
    return _store().status()
