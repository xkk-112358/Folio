@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
if not exist "%~dp0.libretranslate\Scripts\libretranslate.exe" (
  echo 本地翻译环境尚未安装完成。
  pause
  exit /b 1
)
set "ARGOS_PACKAGES_DIR=%~dp0.libretranslate\models"
echo 正在启动本机 LibreTranslate，地址 http://127.0.0.1:5000
 echo 首次启动需要下载中英文模型，请保留此窗口。
"%~dp0.libretranslate\Scripts\libretranslate.exe" --host 127.0.0.1 --port 5000 --load-only en,zh
if errorlevel 1 pause
