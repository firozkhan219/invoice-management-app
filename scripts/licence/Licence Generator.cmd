@echo off
title Invoice Management - Licence Generator
cd /d "%~dp0..\.."
node scripts\licence\issue-licence.mjs
echo.
pause
