@echo off
setlocal
cd /d "%~dp0..\.."
if not exist "logs" mkdir "logs"
set "PORT="
if exist "%~dp0port.txt" set /p PORT=<"%~dp0port.txt"
if not defined PORT set PORT=3000
node server.js >> "logs\server.log" 2>&1
