@echo off
rem Close Session Hub: dung tien trinh node ghi trong .server.json (chi khi dung la node).
rem Mat .server.json: tim tien trinh node dang nghe 127.0.0.1:4747 VA tra loi dung /api/office cua Session Hub roi moi dung.
cd /d "%~dp0"
powershell -NoProfile -Command "$id = $null; if (Test-Path '.server.json') { try { $id = (Get-Content -Raw '.server.json' | ConvertFrom-Json).pid } catch {} }; $p = if ($id) { Get-Process -Id $id -ErrorAction SilentlyContinue }; if (-not ($p -and $p.ProcessName -eq 'node')) { $p = $null; $c = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 4747 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $q = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue; $ok = $false; try { $ok = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 'http://127.0.0.1:4747/api/office').Content -match '\"thresholds\"' } catch {}; if ($q -and $q.ProcessName -eq 'node' -and $ok) { $p = $q } } }; if ($p) { try { Stop-Process -Id $p.Id -Force -ErrorAction Stop; Start-Sleep -Milliseconds 800; if (Get-Process -Id $p.Id -ErrorAction SilentlyContinue) { 'CHUA TAT DUOC pid ' + $p.Id + ' (van con chay).'; exit 2 } else { 'Da tat Session Hub (pid ' + $p.Id + ').' } } catch { 'LOI khi tat pid ' + $p.Id + ': ' + $_.Exception.Message; 'Thu: chuot phai file nay > Run as administrator, hoac Task Manager > Details > node.exe pid ' + $p.Id + ' > End task.'; exit 2 } } else { 'Session Hub khong chay.' }; Remove-Item '.server.json' -ErrorAction SilentlyContinue"
if errorlevel 2 (
  pause
  exit /b 2
)
ping -n 3 127.0.0.1 >nul
