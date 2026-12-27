@echo off
title MKHpharma Portal Server
cd /d "%~dp0"
echo Starting MKHpharma Portal...
echo Opening http://localhost:3000 in your browser...
start "" http://localhost:3000
node server.js
pause
