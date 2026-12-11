# Samba Beatmaster desktop app (Windows, portable, offline)

A normal program window around the same game: no browser, no terminal windows, no internet. It is a **folder** you can copy to a pen drive.

## Build it (once, on the Windows laptop, needs internet this one time)

1. Extract the project ZIP completely.
2. Double-click `build_desktop.bat` (or: `cd desktop`, `npm install`, `npm run build`).
3. Wait. It downloads Electron, copies the Python already installed on the laptop (3.10 - 3.13, 64-bit; not the Microsoft Store one) and installs the backend packages into it (about 150 MB download, 500 MB installed; 5-15 minutes the first time).
4. The app is in `desktop\out\SambaBeatmaster-win32-x64\`. Double-click `SambaBeatmaster.exe`.

Copy that whole folder anywhere (desktop, pen drive, another Windows 10/11 64-bit laptop) and run it there. Nothing is installed, no admin rights needed.

## What is inside

| Part | What it is |
|---|---|
| `SambaBeatmaster.exe` + Electron files | the window (Chromium, the same engine the 3D worlds were tested on) |
| `resources\python` | its own copy of Python with the analysis engine (librosa, numba, ffmpeg) |
| `resources\backend` | the Python server: web app + analysis API + Online Battle on ONE local port (18771) |
| `resources\web` | the built game |
| `data\` | **your** library, scores, name, settings, logs. Moves with the folder |

## How it behaves

* Start: a small progress window shows "Preparing the analysis engine" until the first song would be fast, then the game opens. After the first start it takes seconds.
* The first start in a **new location** (new folder, other drive letter) compiles the analysis code again (numba keeps its compiled code per path). Do that once before the demo, not at the stall.
* Close the window and the server stops. If the window is killed (Task Manager, crash), the server notices within about two seconds and exits too.
* One copy at a time. The page always lives at the same local address, so your name, settings and scores are remembered.
* F11 toggles full screen.
* LAN battle: start `Samba Beatmaster (LAN battle).bat`; the window title shows an address such as `http://192.168.1.20:18771`. Other devices on the same Wi-Fi open it in a browser and join. Windows asks once about the firewall: allow on private networks.
* All song formats work without converting (MP3, MPEG, WAV, FLAC, OGG, M4A, AAC, MP4, ...).

## What was tested, and what was not

Tested in an earlier Linux container (Electron 33 under a virtual display, same codebase): window -> splash -> game flow, packaged folder layout, data kept next to the executable, settings and library surviving a restart, clean shutdown on window close, SIGTERM and kill -9 (no leftover server), MPEG upload through the single-address server, the two-player battle tests against that server (see `TEST_RESULTS.md`), and resolving Windows wheels for Python 3.12/3.13 via `pip download --platform win_amd64`.

**NOT tested (I have no Windows machine here):** running the Windows build itself: the Python download and pip install on Windows, `SambaBeatmaster.exe` starting, the Windows process-exit watcher (`ctypes`), the firewall prompt for LAN mode, the .exe icon, antivirus behaviour. Expect that the first Windows build may need one or two fixes; the build prints what failed, and `data\logs\backend.log` has the server side.

The build uses the installed Python by default. To download the official embeddable Python 3.12 instead: `build_desktop.bat --download-python`. The build prints BUILD COMPLETE only after checking the exe, Python and the packages exist (the window program is assembled by build.js itself, no packager); otherwise it prints BUILD FAILED or BUILD STOPPED with the step name. Not yet run on Windows by the author.

## Size and limits

About 500-600 MB for the whole folder (the science libraries are most of it). 64-bit Windows 10/11 only (Electron 33). If the very first start says VCRUNTIME140.dll / MSVCP140.dll is missing, install Microsoft's free Visual C++ Redistributable (x64).
