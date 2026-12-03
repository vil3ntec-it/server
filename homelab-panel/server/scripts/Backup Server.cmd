@echo off
chcp 65001 >nul
setlocal
if exist "%~dp0runtime\node.exe" (
  set "PATH=%~dp0runtime;%PATH%"
)
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 is required on the source computer.
  pause
  exit /b 1
)
node.exe "%~dp0offline-kit.mjs" create "%~1"
pause
