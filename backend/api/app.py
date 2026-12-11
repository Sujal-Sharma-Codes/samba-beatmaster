"""
api/app.py — the live analysis service, used ONLY for custom uploads.
Built-in library songs never need this running (they load bundled JSON
instead — see frontend/js/api.js).

Calls analysis.pipeline.analyze_song() — the exact same function
batch_analyze.py uses. No analysis logic is duplicated here; this file
is deliberately thin: hashing, caching, validation, and HTTP plumbing
only.

Run with:
    uvicorn api.app:app --reload --port 8000
(from the backend/ directory)
"""

import hashlib
import json
import logging
import os
import tempfile
import threading
import time

from typing import Any, Dict, Optional

from fastapi import FastAPI, UploadFile, File, HTTPException, Request
from fastapi.responses import FileResponse, RedirectResponse
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware

from analysis.pipeline import analyze_song, AnalysisError, CONTRACT_VERSION
from analysis.loader import probe_duration, load_audio, looks_like_mp3, transcode_to_flac, BROWSER_SAFE_EXT
from api.library import Library, LibraryError
from api.visuals import build_visuals

MAX_ANALYSED_SEC = 600.0       # only the first 10 minutes are analysed (and charted)
MAX_FILE_SEC = 1800.0          # files longer than 30 minutes are rejected
MAX_UPLOAD_BYTES = 100 * 1024 * 1024
CACHE_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "data", "processed", "cache",
)
try:
    os.makedirs(CACHE_DIR, exist_ok=True)
except OSError:                                  # read-only install folder (desktop app): the cache dir is not needed to serve
    pass
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIBRARY_DIR = os.environ.get("SAMBA_LIBRARY_DIR", os.path.join(BACKEND_DIR, "data", "library"))
library = Library(LIBRARY_DIR)


app = FastAPI(title="Samba Beatmaster — Analysis Service")
log = logging.getLogger("uvicorn.error")        # shows in the API terminal window next to uvicorn's own lines


WARM = {"done": False}                           # reported by /health so the desktop app can show "preparing..." until uploads are fast


def _warm_up() -> None:
    """The first analysis on a computer compiles librosa's numba code (about 10 s here, far more on a slow laptop). run_web already did that
    once before starting the server; this repeats it in the background at every start so imports and the compiled-code cache are loaded
    before the first player uploads (a few seconds when the cache exists)."""
    try:
        from analysis.warmup import warm_up
        log.info("analysis engine warmed up in %.1f s; uploads are ready", warm_up())
    except Exception as e:                                           # a warm-up must never stop the server
        log.warning("warm-up skipped: %s", e)
    finally:
        WARM["done"] = True


_WARM_STARTED = []


def start_warm_up() -> None:
    """Start the background warm-up once (the startup event below, and desktop_server.py, which does not rely on lifespan events)."""
    if _WARM_STARTED:
        return
    _WARM_STARTED.append(True)
    if os.environ.get("SAMBA_NO_WARMUP") == "1" or "PYTEST_CURRENT_TEST" in os.environ:
        WARM["done"] = True
        return
    threading.Thread(target=_warm_up, name="analysis-warm-up", daemon=True).start()


@app.on_event("startup")
def _start_warm_up() -> None:
    start_warm_up()

# Wide open for local dev (the frontend is a local HTML file / localhost
# server). Tighten this once the frontend has a fixed origin.
# Additive, off by default: SAMBA_CORS_ORIGINS="http://host:port,..." allows more exact origins, and SAMBA_MP_LAN=1 also allows
# private-network origins (10.x, 172.16-31.x, 192.168.x) so a second device on the same Wi-Fi can open the app from this computer
# for an Online Battle. With neither set, the allowed origins are exactly the four above, as before.
_EXTRA_ORIGINS = [o.strip() for o in os.environ.get("SAMBA_CORS_ORIGINS", "").split(",") if o.strip()]
_LAN_ORIGIN_RE = (r"^http://([A-Za-z0-9-]+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$"
                  if os.environ.get("SAMBA_MP_LAN", "0") == "1" else None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"] + _EXTRA_ORIGINS,
    allow_origin_regex=_LAN_ORIGIN_RE,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Global leaderboard (persistent SQLite / PostgreSQL storage; see leaderboard/store.py). Additive: no existing route changes.
from leaderboard.router import router as _leaderboard_router
app.include_router(_leaderboard_router)


def _hash_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _cache_path(file_hash: str) -> str:
    return os.path.join(CACHE_DIR, f"{file_hash}.json")


STATIC_DIR = os.environ.get("SAMBA_STATIC_DIR", "")      # desktop app: the built web app is served from this same server


if not STATIC_DIR:
    @app.get("/", include_in_schema=False)
    def root(request: Request):
        """The API has no page of its own. Anyone who opens its address by mistake is sent to the game (web app on port 5173, same host)."""
        host = request.url.hostname or "127.0.0.1"
        return RedirectResponse(f"http://{'[' + host + ']' if ':' in host else host}:5173/", status_code=307)


@app.get("/health")
def health():
    return {"status": "ok", "warm": WARM["done"]}


@app.get("/api/demo/audio")
def demo_audio():
    """Serve the bundled synthetic WAV paired with the demo analysis."""
    audio_path = os.path.join(BACKEND_DIR, "data", "audio", "demo_synthetic_100bpm.wav")
    if not os.path.exists(audio_path):
        raise HTTPException(status_code=404, detail="Demo audio is unavailable.")
    return FileResponse(audio_path, media_type="audio/wav", filename="demo_synthetic_100bpm.wav")


@app.get("/api/demo")
def demo_analysis():
    """Return the bundled synthetic validation track for a no-upload preview."""
    demo_path = os.path.join(BACKEND_DIR, "data", "analysis", "demo_synthetic_100bpm.json")
    if not os.path.exists(demo_path):
        raise HTTPException(status_code=404, detail="Demo analysis is unavailable.")
    with open(demo_path, encoding="utf-8") as handle:
        return json.load(handle)


class ScoreIn(BaseModel):
    score: int
    accuracy: float
    grade: str


class TapIn(BaseModel):
    tap_bpm: Optional[float] = None


def _ensure_demo() -> None:
    """Register the bundled synthetic demo in the library (idempotent)."""
    if library.exists("demo"):
        return
    a = os.path.join(BACKEND_DIR, "data", "audio", "demo_synthetic_100bpm.wav")
    j = os.path.join(BACKEND_DIR, "data", "analysis", "demo_synthetic_100bpm.json")
    if not (os.path.exists(a) and os.path.exists(j)):
        return
    with open(a, "rb") as f:
        library.begin("demo", f.read(), "wav")
    with open(j, encoding="utf-8") as f:
        analysis = json.load(f)
    analysis["visuals"] = build_visuals(library.audio_path("demo"))
    library.commit("demo", analysis, builtin=True)


def _item_or_404(item_id: str) -> None:
    try:
        ok = library.exists(item_id)
    except LibraryError:
        ok = False
    if not ok:
        raise HTTPException(status_code=404, detail="Track not found in the library.")


@app.get("/api/library")
def library_list():
    _ensure_demo()
    return {"items": library.list(), "size_bytes": library.size_bytes()}


@app.get("/api/library/{item_id}")
def library_get(item_id: str):
    if item_id == "demo":
        _ensure_demo()
    _item_or_404(item_id)
    return {"meta": library.meta(item_id), "analysis": library.analysis(item_id)}


@app.get("/api/library/{item_id}/audio")
def library_audio(item_id: str):
    if item_id == "demo":
        _ensure_demo()
    _item_or_404(item_id)
    path = library.audio_path(item_id)
    if not path:
        raise HTTPException(status_code=404, detail="Audio file is missing.")
    return FileResponse(path)


@app.post("/api/library/{item_id}/score")
def library_score(item_id: str, body: ScoreIn):
    _item_or_404(item_id)
    meta = library.meta(item_id)
    if meta.get("best_score") is None or body.score > meta["best_score"]:
        meta = library.update_meta(item_id, best_score=body.score,
                                   best_accuracy=body.accuracy, best_grade=body.grade)
    return meta


@app.post("/api/library/{item_id}/tap")
def library_tap(item_id: str, body: TapIn):
    _item_or_404(item_id)
    return library.update_meta(item_id, tap_bpm=body.tap_bpm)


@app.delete("/api/library/{item_id}")
def library_delete(item_id: str):
    _item_or_404(item_id)
    try:
        library.delete(item_id)
    except LibraryError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"deleted": item_id}


@app.delete("/api/library")
def library_clear():
    return {"deleted": library.clear()}


@app.post("/api/analyze/upload")
async def analyze_upload(file: UploadFile = File(...)):
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Audio upload exceeds the 100 MB limit.")

    file_hash = _hash_bytes(raw)
    item_id = file_hash[:16]

    kept_meta: Dict[str, Any] = {}
    if library.exists(item_id):
        analysis = library.analysis(item_id)
        meta = library.meta(item_id)
        if analysis.get("contract_version") == CONTRACT_VERSION or meta.get("builtin"):
            analysis.setdefault("metadata", {})["cache_hit"] = True
            analysis["library_id"] = item_id
            return analysis
        # V7.1: the cached analysis comes from an older analysis contract (e.g. the old beat tracker cut off the trailing beats).
        # The audio is the same file, so analyse it again and keep the player's own data (best score, tapped tempo, name).
        kept_meta = {k: meta[k] for k in ("name", "best_score", "best_accuracy", "best_grade", "tap_bpm") if k in meta}

    suffix = os.path.splitext(file.filename or "")[1].lstrip(".").lower() or "audio"
    # Websites serve MP3 as "audio/mpeg": the file is called .mpeg / .mpga / .mp2 / nothing. The bytes decide, not the name.
    if suffix not in BROWSER_SAFE_EXT and looks_like_mp3(raw):
        suffix = "mp3"
    audio_path = library.begin(item_id, raw, suffix)
    library.keep_only_audio(item_id, audio_path)
    try:
        try:
            duration = probe_duration(audio_path)
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"Could not read audio file: {e}")
        if duration > MAX_FILE_SEC:
            raise HTTPException(
                status_code=400,
                detail=(f"This file is {duration / 60:.0f} minutes long. Files over "
                        f"{MAX_FILE_SEC / 60:.0f} minutes are not supported."),
            )
        song_name = os.path.splitext(file.filename or f"upload_{file_hash[:8]}")[0]
        try:
            t_req = time.time()
            # decode ONCE: the analysis and the picture data (spectrogram, waveform) read the same samples
            try:
                loaded = load_audio(audio_path, max_seconds=MAX_ANALYSED_SEC)
            except Exception as e:
                raise AnalysisError("load_audio", audio_path, e) from e
            result = analyze_song(audio_path, song_name=song_name,
                                  max_seconds=MAX_ANALYSED_SEC, full_duration=duration, loaded=loaded)
        except AnalysisError as e:
            raise HTTPException(
                status_code=500,
                detail=f"Could not analyze this file (failed at '{e.stage}': {str(e.original)[:120]}). "
                       f"It may be corrupt or in an unsupported format.",
            )
        result["metadata"]["cache_hit"] = False
        result["metadata"]["file_hash"] = file_hash
        t_vis = time.time()
        result["visuals"] = build_visuals(audio_path, max_seconds=MAX_ANALYSED_SEC, loaded=loaded)
        result["metadata"].setdefault("stage_sec", {})["visuals"] = round(time.time() - t_vis, 3)
        log.info("upload %s: %.1f s of audio, total %.1f s (decode+analysis+visuals), stages %s",
                 song_name, loaded.duration_sec, time.time() - t_req, result["metadata"]["stage_sec"])
        result["library_id"] = item_id
        if suffix not in BROWSER_SAFE_EXT:
            # MPEG video, MP2, WMA, AAC, ...: analysed fine above, but a browser may not play it. Keep a lossless FLAC copy instead of the original.
            flac_path = os.path.join(os.path.dirname(audio_path), "audio.flac")
            try:
                transcode_to_flac(audio_path, flac_path)
                library.keep_only_audio(item_id, flac_path)
            except Exception as e:
                log.warning("could not convert %s to FLAC, keeping the original: %s", song_name, e)
                if os.path.exists(flac_path):
                    os.remove(flac_path)
        library.commit(item_id, result)
        if kept_meta:
            library.update_meta(item_id, **kept_meta)
        return result
    except BaseException:
        library.abort(item_id)
        raise


# Desktop app: serve the built web app (frontend/dist) from this server too, so the game, the API and the battle server share one
# address and nothing needs a browser or a second process. Registered LAST so every API route above wins.
if STATIC_DIR:
    from fastapi.staticfiles import StaticFiles
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="web")
