@echo off
cd /d "%~dp0web"
start "" http://localhost:5173
npm run dev
