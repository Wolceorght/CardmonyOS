@echo off
setlocal
set "PS1=%~dp0scripts\start-all.ps1"
if not exist "%PS1%" set "PS1=D:\projects\Card Generator\scripts\start-all.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
set "CODE=%ERRORLEVEL%"
if not "%CODE%"=="0" (
  echo.
  echo Launcher failed with exit code %CODE%.
  pause
) else (
  echo.
  echo Done. This window will close in 5 seconds.
  timeout /t 5 >nul
)
endlocal
