@echo off
cd /d "%~dp0\..\.."
node --env-file=work/runtime.env work/run-live.mjs
pause
