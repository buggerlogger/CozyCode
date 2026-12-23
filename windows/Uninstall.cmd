@echo off
setlocal
pushd "%SystemRoot%" || exit /b 1
(
  "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Setup.ps1" -Mode Uninstall
  if errorlevel 1 (
    echo CozyCode uninstall failed. Read the error above.
    popd
    pause
    exit /b 1
  )
  popd
  pause
  exit /b 0
)
