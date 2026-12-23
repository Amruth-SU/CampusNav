@echo off
cd /d "%~dp0"
set "PORT=3199"
echo Starting CampusNav. Keep this window open while using the app.
node --import tsx launch-campus.mjs
if errorlevel 1 pause
