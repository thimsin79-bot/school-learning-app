@echo off
rem Double-click to save the live site data (Neon main) into the folder "backups" beside this project.
rem It only reads the database. The files hold the details of students: keep them private.
title School backup
cd /d "%~dp0.."
node scripts\backup.mjs main
pause
