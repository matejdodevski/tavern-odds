@echo off
cd /d "%~dp0"

rem Relaunch minimized so nothing sits in front of the game.
rem F9 skips a fight by closing Hearthstone's connection to the game server, which needs administrator rights.
rem This window asks for them after the app is already starting, so the prompt never holds it up, and while
rem this window is still in front, so Windows shows the prompt instead of flashing it on the taskbar.
rem Saying no only turns F9 off. The helper that holds the rights stops by itself when Tavern Odds does.
if not "%~1"=="run" (
  start "Tavern Odds" /min cmd /c ""%~f0" run"
  if exist overlay\dist\TavernOdds.Overlay.exe powershell -NoProfile -Command "try { $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value; Start-Process -FilePath '%~dp0overlay\dist\TavernOdds.Overlay.exe' -ArgumentList ('--net-helper', ('--client=' + $sid)) -Verb RunAs -WindowStyle Hidden } catch { Write-Host 'F9 (skip a fight) is off for this session.' }"
  exit /b
)

title Tavern Odds
where node >nul 2>nul
if errorlevel 1 (
  echo Tavern Odds needs Node.js 20 or newer: https://nodejs.org
  pause
  exit /b 1
)

if not exist overlay\dist\TavernOdds.Overlay.exe (
  where dotnet >nul 2>nul
  if errorlevel 1 (
    echo Building the overlay needs the .NET 10 SDK: https://dotnet.microsoft.com/download
    pause
    exit /b 1
  )
  echo Building the overlay. This only happens once.
  dotnet build overlay -c Release -o overlay\dist -v quiet --nologo
  if errorlevel 1 (
    echo The overlay could not be built.
    pause
    exit /b 1
  )
)

echo Tavern Odds is running. Close this window to stop it.
node src\server.js --overlay
pause
