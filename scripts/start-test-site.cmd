@echo off
rem Double-click to open the test site (dev-data, not the live site).
title School test site
cd /d "%~dp0.."
start "" http://localhost:8080
node scripts\dev-server.mjs
pause
