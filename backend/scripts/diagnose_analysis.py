"""
Why does song analysis fail on this computer?  Run diagnose_analysis.bat (Windows) and send diagnose_report.txt.

1. Lists EVERY native file (.pyd/.dll/ffmpeg) that Windows Application Control / Smart App Control refuses to load, in one go
   (instead of discovering them one failed upload at a time).
2. Imports the audio stack step by step and shows the first real error.
3. Runs a short synthetic analysis exactly like the app does and prints the full traceback if it fails.
"""
import importlib
import os
import platform
import subprocess
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
REPORT = os.path.join(HERE, "..", "..", "diagnose_report.txt")
_lines = []


def say(msg=""):
    print(msg, flush=True)
    _lines.append(str(msg))


def is_blocked(e: BaseException) -> bool:
    return getattr(e, "winerror", None) == 4551 or "Application Control" in str(e) or "blocked this file" in str(e)


def scan_native_files():
    say("== 1. Native files Windows refuses to load ==")
    if sys.platform != "win32":
        say("(not Windows: skipped)")
        return
    import ctypes
    pkgs = ["numpy", "scipy", "sklearn", "pandas", "numba", "llvmlite", "soundfile", "_soundfile_data", "soxr", "librosa",
            "imageio_ffmpeg", "numpy.libs", "scipy.libs", "scikit_learn.libs", "pandas.libs"]
    roots = []
    for p in sys.path:
        for name in pkgs:
            d = os.path.join(p, name)
            if os.path.isdir(d) and d not in roots:
                roots.append(d)
    blocked, tried = [], 0
    for root in roots:
        for dirpath, _dirs, files in os.walk(root):
            for f in files:
                if not f.lower().endswith((".pyd", ".dll")):
                    continue
                path = os.path.join(dirpath, f)
                tried += 1
                try:
                    ctypes.WinDLL(path)
                except OSError as e:
                    if is_blocked(e):
                        blocked.append(path)
                except Exception:
                    pass
    say(f"checked {tried} native files")
    if blocked:
        say(f"BLOCKED ({len(blocked)}):")
        for b in blocked:
            say("   " + b)
    else:
        say("none blocked")
    try:
        import imageio_ffmpeg
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        subprocess.run([exe, "-version"], capture_output=True, timeout=20, check=True)
        say("ffmpeg (bundled): runs fine")
    except Exception as e:
        say(f"ffmpeg (bundled): CANNOT RUN: {e}")


def import_chain():
    say("\n== 2. Import chain ==")
    import_ok = True
    for name in ["numpy", "scipy", "analysis", "scipy.signal", "scipy.fft", "scipy.ndimage", "sklearn", "pandas", "numba",
                 "soundfile", "soxr", "librosa", "librosa.core", "librosa.feature", "librosa.onset", "librosa.beat", "librosa.effects"]:
        try:
            importlib.import_module(name)
            say(f"ok      {name}")
        except BaseException as e:
            import_ok = False
            say(f"FAILED  {name}: {type(e).__name__}: {e}")
    return import_ok


def run_analysis():
    say("\n== 3. Synthetic analysis (same code path as an upload) ==")
    try:
        from analysis.warmup import warm_up
        t = time.time()
        warm_up()
        say(f"OK: analysis works ({time.time() - t:.1f} s)")
    except BaseException:
        say("FAILED:\n" + traceback.format_exc())


def main():
    say(f"Python {sys.version.split()[0]} on {platform.platform()}")
    scan_native_files()
    import_chain()
    run_analysis()
    say("\nA line starting 'Windows Application Control blocked ...' printed above means a SciPy file was blocked and a built-in replacement was used.")
    try:
        with open(REPORT, "w", encoding="utf-8") as fh:
            fh.write("\n".join(_lines))
        print(f"\nReport saved: {os.path.abspath(REPORT)}")
    except OSError:
        pass


if __name__ == "__main__":
    main()
