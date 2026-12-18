@echo off
setlocal enabledelayedexpansion
title Fix dsh-pet wide ACL (issue #476)

echo ============================================================
echo  dsh-pet standalone: fix wide ACL on config files
echo  ref: https://github.com/PC2005-cloud/dsh-pet/issues/476
echo ============================================================
echo.

set "DATA=D:\Programs\dshpet\data"

if not exist "%DATA%" (
  echo [ERROR] Data dir not found: %DATA%
  pause
  exit /b 1
)

for /f "tokens=2 delims=," %%a in ('C:\WINDOWS\System32\whoami.exe /user /fo csv /nh') do set "SID=%%~a"
echo Current user SID: %SID%
if "%SID%"=="" (
  echo [ERROR] Cannot get user SID. Aborting.
  pause
  exit /b 1
)
echo.

set "W1=*S-1-1-0"
set "W2=*S-1-5-11"
set "W3=*S-1-5-32-545"

echo [BEFORE] ACL of standalone-ai.json:
icacls "%DATA%\standalone-ai.json"
echo.

echo [FIX] Tightening all files in data dir...
for %%f in ("%DATA%\*") do (
  if exist "%%f" (
    echo   Processing: %%~nxf
    icacls "%%f" /inheritance:r /remove:g %W1% %W2% %W3% /grant:r "*%SID%:F" >nul 2>&1
  )
)

echo.
echo [AFTER] ACL of standalone-ai.json:
icacls "%DATA%\standalone-ai.json"
echo.
echo ============================================================
echo Done. Now double-click D:\Programs\dshpet\dsh-pet.exe to start.
echo If it still fails, send me a screenshot of the ACL above.
echo ============================================================
echo.
pause
