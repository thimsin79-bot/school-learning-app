@echo off
rem Double-click to set or reset the password of the admin account.
title Set admin password
cd /d "%~dp0.."
echo Set the password for user: admin
echo Use at least 10 characters. Nothing shows while you type.
echo.
node scripts\set-password.mjs admin
echo.
pause
