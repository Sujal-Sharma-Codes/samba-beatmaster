"""
library.py: a small on-disk library of analysed tracks, so a song can be
re-opened and re-played without uploading it again.

Layout (all local, under backend/data/library by default):
    <id>/audio.<ext>      the audio file as uploaded
    <id>/analysis.json    the analysis contract + visuals
    <id>/meta.json        name, bpm, duration, analysed_at, best score, tap BPM

<id> is the first 16 hex characters of the SHA-256 of the audio bytes, so
the same file is never stored (or analysed) twice. The built-in synthetic
demo has the id "demo" and cannot be deleted.

PRIVACY: unlike the first Path B build, audio IS kept here (on this
computer only) so tracks can be replayed. Delete a track, or clear the
library, from the Library page or Settings.
"""

import json
import os
import re
import shutil
import time
from typing import Any, Dict, List, Optional

ID_RE = re.compile(r"^(demo|[0-9a-f]{16})$")


class LibraryError(Exception):
    pass


class Library:
    def __init__(self, root: str):
        self.root = root
        os.makedirs(root, exist_ok=True)

    # ---- paths ---------------------------------------------------------
    def _dir(self, item_id: str) -> str:
        if not ID_RE.match(item_id):
            raise LibraryError("Invalid library id.")
        return os.path.join(self.root, item_id)

    def exists(self, item_id: str) -> bool:
        return ID_RE.match(item_id) is not None and os.path.exists(os.path.join(self._dir(item_id), "meta.json"))

    def audio_path(self, item_id: str) -> Optional[str]:
        d = self._dir(item_id)
        if not os.path.isdir(d):
            return None
        for f in os.listdir(d):
            if f.startswith("audio."):
                return os.path.join(d, f)
        return None

    def audio_filename(self, item_id: str) -> Optional[str]:
        p = self.audio_path(item_id)
        return f"{item_id}/{os.path.basename(p)}" if p else None

    # ---- read ----------------------------------------------------------
    def meta(self, item_id: str) -> Dict[str, Any]:
        with open(os.path.join(self._dir(item_id), "meta.json"), encoding="utf-8") as f:
            return json.load(f)

    def analysis(self, item_id: str) -> Dict[str, Any]:
        with open(os.path.join(self._dir(item_id), "analysis.json"), encoding="utf-8") as f:
            return json.load(f)

    def list(self) -> List[Dict[str, Any]]:
        out = []
        for name in os.listdir(self.root):
            if ID_RE.match(name) and self.exists(name):
                try:
                    out.append(self.meta(name))
                except Exception:
                    continue
        out.sort(key=lambda m: (not m.get("builtin", False), -m.get("analysed_at_epoch", 0)))
        return out

    def size_bytes(self) -> int:
        total = 0
        for base, _dirs, files in os.walk(self.root):
            for f in files:
                total += os.path.getsize(os.path.join(base, f))
        return total

    # ---- write ---------------------------------------------------------
    def begin(self, item_id: str, raw: bytes, ext: str) -> str:
        """Create the item folder and write the audio. Returns the audio path."""
        d = self._dir(item_id)
        os.makedirs(d, exist_ok=True)
        ext = re.sub(r"[^a-z0-9]", "", ext.lower())[:5] or "audio"
        path = os.path.join(d, f"audio.{ext}")
        with open(path, "wb") as f:
            f.write(raw)
        return path

    def keep_only_audio(self, item_id: str, keep_path: str) -> None:
        """After a re-upload or a conversion: remove any other audio.* file of the item so audio_path() is unambiguous."""
        d = self._dir(item_id)
        for f in os.listdir(d):
            if f.startswith("audio.") and os.path.join(d, f) != keep_path:
                os.remove(os.path.join(d, f))

    def abort(self, item_id: str) -> None:
        d = self._dir(item_id)
        if os.path.isdir(d) and not os.path.exists(os.path.join(d, "meta.json")):
            shutil.rmtree(d, ignore_errors=True)

    def commit(self, item_id: str, analysis: Dict[str, Any], builtin: bool = False) -> Dict[str, Any]:
        d = self._dir(item_id)
        with open(os.path.join(d, "analysis.json"), "w", encoding="utf-8") as f:
            json.dump(analysis, f)
        meta = {
            "id": item_id,
            "name": analysis["song"]["name"],
            "bpm": analysis["tempo"]["bpm"],
            "duration": analysis["song"]["duration"],
            "beats": len(analysis.get("beats", [])),
            "analysed_at": time.strftime("%Y-%m-%d"),
            "analysed_at_epoch": int(time.time()),
            "builtin": builtin,
            "best_score": None,
            "best_accuracy": None,
            "best_grade": None,
            "tap_bpm": None,
        }
        with open(os.path.join(d, "meta.json"), "w", encoding="utf-8") as f:
            json.dump(meta, f)
        return meta

    def update_meta(self, item_id: str, **fields: Any) -> Dict[str, Any]:
        meta = self.meta(item_id)
        meta.update(fields)
        with open(os.path.join(self._dir(item_id), "meta.json"), "w", encoding="utf-8") as f:
            json.dump(meta, f)
        return meta

    def delete(self, item_id: str) -> None:
        if self.exists(item_id) and self.meta(item_id).get("builtin"):
            raise LibraryError("The built-in demo cannot be deleted.")
        shutil.rmtree(self._dir(item_id), ignore_errors=True)

    def clear(self) -> int:
        n = 0
        for m in self.list():
            if not m.get("builtin"):
                shutil.rmtree(self._dir(m["id"]), ignore_errors=True)
                n += 1
        return n
