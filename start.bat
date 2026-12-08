@echo off
title Video Studio
cd /d "%~dp0"
if not exist "node_modules" call npm install
if not exist ".next\BUILD_ID" call npm run build
start "" http://127.0.0.1:3000
node "node_modules\next\dist\bin\next" start --hostname 127.0.0.1 --port 3000
