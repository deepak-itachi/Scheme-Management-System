@echo off
title Scheme Records
set "ELECTRON_RUN_AS_NODE=1"
if not defined SCHEME_RECORDS_HOME set "SCHEME_RECORDS_HOME=%LOCALAPPDATA%\SchemeRecords"
echo Sets a new password for someone who is locked out.
echo.
set "ANSWER="
set /p "ANSWER=Username: "
if defined ANSWER set "ANSWER=%ANSWER:"=%"
echo.
"%~dp0Scheme Records.exe" --disable-warning=ExperimentalWarning "%~dp0resources\app\tools\reset-password.js" "%ANSWER%" <nul >"%TEMP%\scheme-records-answer.txt" 2>&1
type "%TEMP%\scheme-records-answer.txt"
del "%TEMP%\scheme-records-answer.txt"
echo.
pause
