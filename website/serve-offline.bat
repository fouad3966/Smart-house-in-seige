@echo off
REM Backup plan: serve the presentation WITHOUT Docker. The page switches to SIMULATION
REM mode automatically (same scenario, same alerts, replayed in the browser).
cd /d "%~dp0"
start "" http://localhost:8000
python -m http.server 8000
