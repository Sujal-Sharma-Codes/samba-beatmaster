@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (echo Run run_web.bat once first, so the Python environment exists.& pause & exit /b 1)
cd backend
..\.venv\Scripts\python.exe scripts\diagnose_analysis.py
echo.
echo Send the file diagnose_report.txt (in the main folder) or copy the text above.
pause
