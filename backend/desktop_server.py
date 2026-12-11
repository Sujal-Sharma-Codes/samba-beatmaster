"""
desktop_server.py: the one process behind the desktop app.

Serves the web app (frontend build), the REST/analysis API and the Online Battle server (Socket.IO) on ONE port, so the app window,
the API and a battle share a single address. Started by the Electron shell (desktop/main.js); can also be run by hand:

    python desktop_server.py --port 8000 --web ../frontend/dist --data ./data-folder [--lan]

Environment set here before anything is imported: SAMBA_STATIC_DIR (web app), SAMBA_LIBRARY_DIR and NUMBA_CACHE_DIR (under --data).
--lan listens on all network interfaces and lets other devices on the same private network join a battle (the web app is then also
reachable from them at http://<this computer's address>:<port>/). Without it the server only answers this computer.
"""
import argparse
import os
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def _pid_alive(pid: int) -> bool:
    if os.name == "nt":
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x1000, False, pid)                        # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        code = ctypes.c_ulong()
        ok = k.GetExitCodeProcess(h, ctypes.byref(code))
        k.CloseHandle(h)
        return bool(ok) and code.value == 259                        # STILL_ACTIVE
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def _exit_with_parent(pid: int) -> None:
    """The app window starts this server. If the window goes away without a clean shutdown (Task Manager, crash, power-off of the session),
    do not stay behind holding the port, the audio libraries and the player's library files: exit as well."""
    def watch():
        while True:
            time.sleep(1.5)
            if not _pid_alive(pid):
                print("The app window is gone; shutting the server down.", flush=True)
                os._exit(0)
    threading.Thread(target=watch, name="parent-watch", daemon=True).start()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--web", default=os.path.join(HERE, "..", "frontend", "dist"))
    ap.add_argument("--data", default=os.path.join(HERE, "data"))
    ap.add_argument("--lan", action="store_true")
    ap.add_argument("--parent-pid", type=int, default=0, help="exit when this process (the app window) is no longer running")
    a = ap.parse_args()

    web = os.path.abspath(a.web)
    if not os.path.isfile(os.path.join(web, "index.html")):
        print(f"The web app was not found at {web} (index.html missing).", file=sys.stderr)
        return 2
    data = os.path.abspath(a.data)
    os.makedirs(os.path.join(data, "library"), exist_ok=True)
    os.environ["SAMBA_STATIC_DIR"] = web
    os.environ.setdefault("SAMBA_LIBRARY_DIR", os.path.join(data, "library"))
    os.environ.setdefault("NUMBA_CACHE_DIR", os.path.join(data, "numba_cache"))
    if a.lan:
        os.environ["SAMBA_MP_LAN"] = "1"

    if a.parent_pid:
        _exit_with_parent(a.parent_pid)

    import uvicorn
    from api.app import start_warm_up
    from multiplayer.asgi import combined

    start_warm_up()                                                  # the combined ASGI wrapper does not forward lifespan events
    host = "0.0.0.0" if a.lan else "127.0.0.1"
    print(f"Samba Beatmaster server on http://{host}:{a.port}/  (web {web}, data {data})", flush=True)
    uvicorn.run(combined, host=host, port=a.port, log_level="info")
    return 0


if __name__ == "__main__":
    sys.exit(main())
