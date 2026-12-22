@echo off
title Rant Matrix
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is needed. Get it from https://nodejs.org & pause & exit /b 1)
if not exist node_modules call npm ci || (pause & exit /b 1)
call npx vite build --logLevel error || (pause & exit /b 1)
node --disable-warning=ExperimentalWarning --import tsx server/main.ts --open
if errorlevel 1 pause
