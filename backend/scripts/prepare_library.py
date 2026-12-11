"""
Analyse songs ahead of time so they open instantly (for a demo / exhibition).

    cd backend
    python scripts/prepare_library.py "C:\\Music\\song1.mp3" "C:\\Music\\song2.mp3"
    python scripts/prepare_library.py path\\to\\folder-with-songs

It goes through exactly the same code as an upload in the app (same analysis, same library folder), so the songs appear in the Library
tab with their analysis already done; opening one is a cache hit (about a second). Run it once on the computer that will be used; a
song only has to be prepared once (again only after an app update that changes the analysis, which the app says on upload).
Set SAMBA_LIBRARY_DIR to prepare into a different library.
"""
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.setdefault("SAMBA_NO_WARMUP", "1")

AUDIO_EXT = {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".wma", ".mp4"}


def main(args):
    if not args:
        print(__doc__)
        return 2
    files = []
    for a in args:
        if os.path.isdir(a):
            files += [os.path.join(a, f) for f in sorted(os.listdir(a)) if os.path.splitext(f)[1].lower() in AUDIO_EXT]
        else:
            files.append(a)
    if not files:
        print("No audio files found.")
        return 1
    from fastapi.testclient import TestClient
    from api.app import app
    client = TestClient(app)
    bad = 0
    for i, f in enumerate(files, 1):
        t = time.time()
        try:
            with open(f, "rb") as fh:
                r = client.post("/api/analyze/upload", files={"file": (os.path.basename(f), fh)})
        except OSError as e:
            print(f"[{i}/{len(files)}] {f}: cannot read ({e})")
            bad += 1
            continue
        if r.status_code != 200:
            print(f"[{i}/{len(files)}] {os.path.basename(f)}: FAILED ({r.status_code}) {r.text[:200]}")
            bad += 1
            continue
        j = r.json()
        how = "already prepared" if j.get("metadata", {}).get("cache_hit") else "analysed"
        bpm = (j.get("tempo") or {}).get("bpm")
        print(f"[{i}/{len(files)}] {os.path.basename(f)}: {how} in {time.time() - t:.1f} s ({j['song']['duration']:.0f} s long, BPM {bpm and round(bpm)})")
    print("Done." if not bad else f"Done, {bad} file(s) failed.")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
