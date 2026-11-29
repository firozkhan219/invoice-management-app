@echo off
setlocal
title Installing Invoice Management __VERSION__
set "TARGET=%LOCALAPPDATA%\Programs\Invoice Management"
set "SRC=%~dp0"

echo.
echo   Installing Invoice Management __VERSION__ ...
echo   Program: %TARGET%
echo   Your data stays in: %LOCALAPPDATA%\Invoice Management\data
echo.

rem Close a running copy so its files can be replaced (data is kept separately).
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t=$env:LOCALAPPDATA+'\Programs\Invoice Management'; Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($t) } | Stop-Process -Force -ErrorAction SilentlyContinue" >nul 2>&1
"%SystemRoot%\System32\timeout.exe" /t 1 /nobreak >nul

if exist "%TARGET%" rmdir /s /q "%TARGET%"
mkdir "%TARGET%" || goto :failed
"%SystemRoot%\System32\tar.exe" -x -f "%SRC%app.zip" -C "%TARGET%" || goto :failed
if not exist "%TARGET%\Invoice Management.exe" goto :failed

rem Start menu and desktop shortcuts.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ^
  "$s=New-Object -ComObject WScript.Shell; $exe=$env:LOCALAPPDATA+'\Programs\Invoice Management\Invoice Management.exe';" ^
  "foreach($p in @(([Environment]::GetFolderPath('Desktop')+'\Invoice Management.lnk'), ([Environment]::GetFolderPath('Programs')+'\Invoice Management.lnk'))){ $l=$s.CreateShortcut($p); $l.TargetPath=$exe; $l.WorkingDirectory=Split-Path $exe; $l.IconLocation=$exe+',0'; $l.Description='Invoice Management'; $l.Save() };" ^
  "$r=$s.CreateShortcut([Environment]::GetFolderPath('Programs')+'\Reset Invoice Management Password.lnk'); $r.TargetPath=(Split-Path $exe)+'\runtime\node.exe'; $r.Arguments='reset-password.cjs'; $r.WorkingDirectory=Split-Path $exe; $r.IconLocation=$exe+',0'; $r.Description='Set a new password for an Invoice Management account'; $r.Save();" ^
  "$c=$s.CreateShortcut([Environment]::GetFolderPath('Programs')+'\Close Invoice Management.lnk'); $c.TargetPath=$exe; $c.Arguments='--stop'; $c.WorkingDirectory=Split-Path $exe; $c.IconLocation=$exe+',0'; $c.Description='Stop Invoice Management running in the background'; $c.Save()"

rem Add/Remove Programs entry (current user, no admin rights needed).
set "KEY=HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\InvoiceManagementOffline"
reg add "%KEY%" /v DisplayName /d "Invoice Management" /f >nul
reg add "%KEY%" /v DisplayVersion /d "__VERSION__" /f >nul
reg add "%KEY%" /v Publisher /d "Invoice Management" /f >nul
reg add "%KEY%" /v InstallLocation /d "%TARGET%" /f >nul
reg add "%KEY%" /v DisplayIcon /d "%TARGET%\Invoice Management.exe" /f >nul
reg add "%KEY%" /v UninstallString /d "\"%TARGET%\uninstall.cmd\"" /f >nul
reg add "%KEY%" /v NoModify /t REG_DWORD /d 1 /f >nul
reg add "%KEY%" /v NoRepair /t REG_DWORD /d 1 /f >nul

echo   Installed. Starting Invoice Management...
start "" "%TARGET%\Invoice Management.exe"
exit /b 0

:failed
echo.
echo   Installation failed. Close Invoice Management if it is open and run Setup again.
pause
exit /b 1
