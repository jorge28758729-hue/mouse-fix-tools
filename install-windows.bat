@echo off
title MOUSE FIX - Instalador para Windows
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-windows.ps1" %*
pause
