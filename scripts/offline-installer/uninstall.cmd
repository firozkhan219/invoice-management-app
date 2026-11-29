@echo off
setlocal
rem Runs from a temporary copy so the program folder itself can be removed.
if /i not "%~1"=="--from-temp" (
  copy /y "%~f0" "%TEMP%\invoice-management-uninstall.cmd" >nul
  start "" cmd.exe /c ""%TEMP%\invoice-management-uninstall.cmd" --from-temp"
  exit /b 0
)
title Uninstall Invoice Management
set "TARGET=%LOCALAPPDATA%\Programs\Invoice Management"
set "DATA=%LOCALAPPDATA%\Invoice Management"

echo.
echo   This removes the Invoice Management program from this computer.
choice /C YN /M "  Continue"
if errorlevel 2 exit /b 0

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t=$env:LOCALAPPDATA+'\Programs\Invoice Management'; Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($t) } | Stop-Process -Force -ErrorAction SilentlyContinue" >nul 2>&1
"%SystemRoot%\System32\timeout.exe" /t 1 /nobreak >nul

del /f /q "%USERPROFILE%\Desktop\Invoice Management.lnk" 2>nul
powershell.exe -NoProfile -Command "Remove-Item -Force -ErrorAction SilentlyContinue ([Environment]::GetFolderPath('Desktop')+'\Invoice Management.lnk'), ([Environment]::GetFolderPath('Programs')+'\Invoice Management.lnk'), ([Environment]::GetFolderPath('Programs')+'\Reset Invoice Management Password.lnk'), ([Environment]::GetFolderPath('Programs')+'\Close Invoice Management.lnk')" >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\InvoiceManagementOffline" /f >nul 2>&1
rmdir /s /q "%TARGET%" 2>nul

echo.
echo   Program removed. Your invoices, products and licence are still saved in:
echo   %DATA%
echo.
choice /C NY /M "  Also DELETE all your data permanently (cannot be undone)"
if errorlevel 2 (
  rmdir /s /q "%DATA%" 2>nul
  echo   Data deleted.
) else (
  echo   Data kept. Reinstalling later will pick it up again.
)
echo.
pause
