@echo off
chcp 65001 >nul
setlocal
set "NODE_OPTIONS="
set "NODE_PATH="
title 隐形战争 - 异地开局
if not exist "%~dp0runtime\node.exe" (
  echo 缺少包内运行环境。请先完整解压压缩包，再双击启动。
  pause
  exit /b 1
)
"%~dp0runtime\node.exe" --disable-warning=ExperimentalWarning "%~dp0app\launcher.cjs" public
set "GAME_EXIT_CODE=%ERRORLEVEL%"
echo.
pause
exit /b %GAME_EXIT_CODE%
