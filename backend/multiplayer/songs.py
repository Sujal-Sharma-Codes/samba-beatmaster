"""Which songs can be battled: any analysed track in the local library (plus the bundled demo track).

The audio itself is served by the existing REST endpoint /api/library/<id>/audio, and the analysis the chart
is built from lives at <library_dir>/<id>/analysis.json (with a fallback to backend/data/analysis/demo_synthetic_100bpm.json
for "demo"). `analysis_id` identifies exactly which analysis the chart came from: a hash of the file, so a changed
file changes the id.

IMPORTANT: This module intentionally uses only Python standard-library imports so `multiplayer.asgi` stays fast
and light without importing `api.app` or `librosa`.
"""
import hashlib
import json
import os
import re
from typing import Any, Dict, List, Optional, Tuple

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_DEMO_JSON = os.path.join(BACKEND_DIR, "data", "analysis", "demo_synthetic_100bpm.json")
_DEFAULT_LIBRARY_DIR = os.path.join(BACKEND_DIR, "data", "library")
ID_RE = re.compile(r"^(demo|[0-9a-f]{16})$")


class SongCatalog:
    def __init__(self, demo_json: str = _DEMO_JSON, library_dir: Optional[str] = None):
        self._path = demo_json
        self._lib_dir = library_dir
        # Cache keyed by song_id -> (mtime_ns, size, payload) so newly analysed songs appear without restarting :8001.
        self._cache: Dict[str, Tuple[int, int, Dict[str, Any]]] = {}

    def _library_root(self) -> str:
        return self._lib_dir if self._lib_dir is not None else os.environ.get("SAMBA_LIBRARY_DIR", _DEFAULT_LIBRARY_DIR)

    def _analysis_path(self, song_id: str) -> Optional[str]:
        if not isinstance(song_id, str) or not ID_RE.match(song_id):
            return None
        lib_candidate = os.path.join(self._library_root(), song_id, "analysis.json")
        if os.path.exists(lib_candidate):
            return lib_candidate
        if song_id == "demo" and os.path.exists(self._path):
            return self._path
        return None

    def ids(self) -> List[str]:
        found: List[str] = []
        lib_root = self._library_root()
        if os.path.isdir(lib_root):
            for entry in sorted(os.listdir(lib_root)):
                if ID_RE.match(entry) and os.path.exists(os.path.join(lib_root, entry, "analysis.json")):
                    found.append(entry)
        if "demo" not in found and os.path.exists(self._path):
            found.insert(0, "demo")
        return found

    def get(self, song_id: str) -> Optional[Dict[str, Any]]:
        """{id, name, duration, analysis_id, analysis} or None when the song is unavailable."""
        path = self._analysis_path(song_id)
        if not path:
            return None
        try:
            st = os.stat(path)
            sig = (int(st.st_mtime_ns), int(st.st_size))
        except OSError:
            return None
        cached = self._cache.get(song_id)
        if cached and cached[0] == sig[0] and cached[1] == sig[1]:
            return cached[2]
        try:
            with open(path, "rb") as f:
                raw = f.read()
            a = json.loads(raw)
        except Exception:
            return None
        entry = {
            "id": song_id,
            "name": a["song"]["name"],
            "duration": float(a["song"]["duration"]),
            "analysis_id": hashlib.sha256(raw).hexdigest()[:12],
            "analysis": a,
        }
        self._cache[song_id] = (sig[0], sig[1], entry)
        return entry

    def public(self, song_id: str) -> Dict[str, Any]:
        s = self.get(song_id)
        return {"name": s["name"], "duration": s["duration"], "analysis_id": s["analysis_id"]} if s else \
               {"name": "unavailable", "duration": 0.0, "analysis_id": ""}
