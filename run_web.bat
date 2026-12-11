@echo off
rem  Starts the REST API (8000), the Online Battle server (8001, a separate process) and the web app (5173).
rem  Two-device battle (same Wi-Fi) is ON by default: both devices open the http://<this-computer-ip>:5173 address printed below.
rem  To keep the game private to this computer only:   set LAN=0   before running this file.
setlocal
cd /d "%~dp0"
if not exist "backend\requirements-web.txt" (
  echo.
  echo  The game files are not next to this script. You are probably running it from inside the ZIP.
  echo  Close this window, right-click the ZIP, choose "Extract All", wait until it finishes,
  echo  then open the extracted folder and run this file from THERE.
  echo.
  pause
  exit /b 1
)
if not exist ".venv\Scripts\python.exe" (
  echo Creating Python environment...
  py -3 -m venv .venv
  if errorlevel 1 python -m venv .venv
)
if not exist ".venv\Scripts\python.exe" (echo Could not create the Python environment.& pause & exit /b 1)
echo Installing / checking Python API dependencies...
".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install -r backend\requirements-web.txt
if errorlevel 1 (echo Python dependency installation failed.& pause & exit /b 1)
echo.
echo Preparing the analysis engine. The FIRST time this can take a few minutes on an older laptop; after that it takes a few seconds.
".venv\Scripts\python.exe" backend\scripts\warm_cache.py
rem --- LAN mode. Default ON. Any stray space in the value ("set LAN=1 & run_web.bat" stores "1 ") is trimmed. ---
if not defined LAN set LAN=1
for /f "tokens=1" %%a in ("%LAN%") do set LAN=%%a
set HOST=127.0.0.1
set DEV=dev
set LANIP=
if "%LAN%"=="0" goto :lan_done
set HOST=0.0.0.0
set SAMBA_MP_LAN=1
set DEV=dev:lan
rem Find this computer's Wi-Fi/LAN address (the adapter that has a default gateway, so VirtualBox/WSL/Hyper-V adapters are skipped).
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -ne $null -and $_.IPv4Address } | Select-Object -First 1).IPv4Address.IPAddress"`) do set LANIP=%%i
rem Windows Firewall blocks incoming connections from other devices by default. Add one rule for the three ports (asks for Administrator once).
netsh advfirewall firewall show rule name="Samba Beatmaster LAN" >nul 2>&1
if errorlevel 1 (
  echo Allowing ports 5173, 8000, 8001 through Windows Firewall ^(a permission window may appear; click Yes^)...
  powershell -NoProfile -Command "Start-Process netsh -Verb RunAs -Wait -ArgumentList 'advfirewall firewall add rule name=\"Samba Beatmaster LAN\" dir=in action=allow protocol=TCP localport=5173,8000,8001 profile=any'"
)
:lan_done
if "%LAN%"=="0" (
  echo MODE: this computer only. Other devices cannot join.
) else if defined LANIP (
  echo.
  echo  ============================================================
  echo   TWO-DEVICE MODE.  On BOTH devices, open exactly this:
  echo        http://%LANIP%:5173
  echo   ^(do not use "localhost" on the host if you want invite links to work^)
  echo  ============================================================
) else (
  echo WARNING: could not find this computer's Wi-Fi address. Connect to the Wi-Fi/hotspot, then run again.
)
rem Close any old copy still holding the ports (a stale server is what splits two devices into different rooms).
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 8000,8001,5173 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"
start "Samba Beatmaster API" /D "%~dp0backend" "%~dp0.venv\Scripts\python.exe" -m uvicorn api.app:app --host %HOST% --port 8000
start "Samba Beatmaster Battle Server" /D "%~dp0backend" "%~dp0.venv\Scripts\python.exe" -m uvicorn multiplayer.asgi:app --host %HOST% --port 8001
echo.
echo Starting Samba Beatmaster web interface...
echo THE GAME IS AT  http://127.0.0.1:5173   (ports 8000 and 8001 are background servers, not pages)
echo A browser window opens by itself when it is ready.
cd frontend
call npm install
if errorlevel 1 (echo Frontend dependency installation failed.& pause & exit /b 1)
call npm run %DEV%
