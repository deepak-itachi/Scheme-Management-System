@echo off
rem Adds a shortcut to this user's Startup folder, so the program starts after signing in to Windows.
rem To undo it, press Windows+R, type shell:startup, and delete "Scheme Records".
cd /d "%~dp0"
set "SCHEME_FOLDER=%~dp0"
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\Scheme Records.lnk');$s.TargetPath=Join-Path $env:SCHEME_FOLDER 'Start Scheme Records.bat';$s.WorkingDirectory=$env:SCHEME_FOLDER;$s.WindowStyle=7;$s.Save()"
if errorlevel 1 (echo The shortcut could not be created.) else (echo Done. Scheme Records will start when you sign in to Windows.)
pause
