@echo off
rem Double-click to build, check and open the dashboard.
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" run_dashboard.py %*
) else (
    python run_dashboard.py %*
)
if errorlevel 1 pause
