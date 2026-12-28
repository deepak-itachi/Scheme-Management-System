@echo off
title Scheme Records
set "ELECTRON_RUN_AS_NODE=1"
if not defined SCHEME_RECORDS_HOME set "SCHEME_RECORDS_HOME=%LOCALAPPDATA%\SchemeRecords"
echo Puts a backup back. Close Scheme Records first. The present records are kept beside it.
echo.
set "ANSWER="
set /p "ANSWER=Backup file name, or drag the file here: "
if defined ANSWER set "ANSWER=%ANSWER:"=%"
echo.
"%~dp0Scheme Records.exe" --disable-warning=ExperimentalWarning "%~dp0resources\app\tools\restore-backup.js" "%ANSWER%" <nul >"%TEMP%\scheme-records-answer.txt" 2>&1
type "%TEMP%\scheme-records-answer.txt"
del "%TEMP%\scheme-records-answer.txt"
echo.
pause
