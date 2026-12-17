@echo off
title phone alert server - close this window to stop
cd /d "%~dp0"
rem 12-17: separate Tailscale node (silver-bills) so phone alerts are not grouped with Cairen. Skip if already running.
"C:\Program Files\Tailscale\tailscale.exe" --socket=\\.\pipe\silver-tailscaled status >nul 2>&1
if errorlevel 1 (
  start "silver tailscale - keep open" /min "C:\Program Files\Tailscale\tailscaled.exe" --windows-mode=dev --tun=userspace-networking --statedir="%~dp0server\.data\ts-silver" --socket=\\.\pipe\silver-tailscaled --port=41642 --no-logs-no-support
  timeout /t 5 >nul
  "C:\Program Files\Tailscale\tailscale.exe" --socket=\\.\pipe\silver-tailscaled up --hostname=silver-bills --unattended --timeout=60s
)
node server\push-server.js
pause
