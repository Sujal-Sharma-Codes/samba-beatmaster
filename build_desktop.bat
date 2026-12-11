@echo off
rem  Builds the portable desktop app:  desktop\out\SambaBeatmaster-win32-x64\SambaBeatmaster.exe
rem  Needs Node.js (already installed if run_web.bat works) and internet ONCE. The result runs offline.
setlocal
cd /d "%~dp0"
if not exist "desktop\build.js" (
  echo.
  echo  The game files are not next to this script. You are probably running it from inside the ZIP.
  echo  Close this window, right-click the ZIP, choose "Extract All", wait until it finishes,
  echo  then open the extracted folder and run this file from THERE.
  echo.
  pause
  exit /b 1
)
cd /d "%~dp0desktop"
echo Building in: %cd%
call npm install
if errorlevel 1 (echo npm install failed.& pause & exit /b 1)
call node build.js %*
if errorlevel 1 (echo.& echo BUILD DID NOT FINISH. Read the message above, then send me a photo of it.& pause & exit /b 1)
if not exist "out\SambaBeatmaster-win32-x64\SambaBeatmaster.exe" (echo.& echo BUILD DID NOT FINISH: the program file was not created.& pause & exit /b 1)
if not exist "out\SambaBeatmaster-win32-x64\resources\python\python.exe" (echo.& echo BUILD DID NOT FINISH: Python was not added.& pause & exit /b 1)
echo.
echo DONE. The app is here:
echo   %cd%\out\SambaBeatmaster-win32-x64
echo Open that folder and double-click SambaBeatmaster.exe
start "" explorer "%cd%\out\SambaBeatmaster-win32-x64"
pause
