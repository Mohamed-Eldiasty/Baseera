@echo off
REM Edit the three values below, then double-click this file.
set TRACCAR_URL=http://localhost:8082
set TRACCAR_TOKEN=PUT_YOUR_TRACCAR_TOKEN_HERE
set DASHBOARD_KEY=PUT_A_LONG_SECRET_HERE
start "" http://localhost:3000/
node local-server.mjs
pause
