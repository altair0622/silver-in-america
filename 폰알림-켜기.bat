@echo off
title phone alert server - close this window to stop
cd /d "%~dp0"
node server\push-server.js
pause
