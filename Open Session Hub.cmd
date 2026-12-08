@echo off
rem Open Session Hub: chay server ngam (neu chua chay) roi mo trinh duyet.
cd /d "%~dp0"
set PORT=4747

netstat -ano | findstr /R /C:"127.0.0.1:%PORT% .*LISTENING" >nul
if not errorlevel 1 goto open

rem Chay node server.js an, khong de lai cua so
powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath 'node' -ArgumentList 'server.js' -WorkingDirectory (Get-Location) -WindowStyle Hidden"

rem Cho server san sang (toi da khoang 5 giay)
for /L %%i in (1,1,10) do (
  netstat -ano | findstr /R /C:"127.0.0.1:%PORT% .*LISTENING" >nul && goto open
  ping -n 1 -w 500 127.0.0.1 >nul
)
echo Khong khoi dong duoc server. Thu chay tay: node server.js
pause
exit /b 1

:open
start "" "http://localhost:%PORT%/"
exit /b 0
