@echo off
cd /d "%~dp0"
if not exist node_modules\electron\dist\electron.exe call npm install
if not exist dist\main.cjs node build.mjs
start "" node_modules\electron\dist\electron.exe . %*
