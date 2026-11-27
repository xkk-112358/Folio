@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
if exist "%~dp0runtime\node.exe" (
  "%~dp0runtime\node.exe" "%~dp0launch.mjs"
) else (
  where node >nul 2>nul
  if errorlevel 1 (
    echo 未找到 Node.js。请使用包含 runtime 文件夹的完整体验包，或安装 Node.js 24。
    pause
    exit /b 1
  )
  node "%~dp0launch.mjs"
)
if errorlevel 1 pause
