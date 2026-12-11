@echo off
setlocal
cd /d "%~dp0backend"
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" -m desktop.app %*
) else (
  python -m desktop.app %*
)
if errorlevel 1 (
  echo.
  echo Samba Beatmaster could not start. Install dependencies with:
  echo   cd backend ^&^& python -m pip install -r requirements-desktop.txt
  pause
)
endlocal
