@echo off
rem v322: the Costa Rica picks (4 AM ET since 2026-12-14, was 1 AM) (Los Suenos, 60 nm, no depth limit) saved for the day, to check against that day's reports
cd /d "%~dp0.."
rem also runs at sign-in, for a morning when 4 AM was missed (restarted PC): once a day only, and only 4 AM to noon,
rem so a sign-in after midnight can't make them early and a late one can't make them after the boats are back
for /f %%d in ('powershell -NoProfile -Command "(Get-Date).ToString('yyyy-MM-dd')"') do set DAY=%%d
for /f %%h in ('powershell -NoProfile -Command "(Get-Date).AddMinutes(2).Hour"') do set HR=%%h
rem for testing: forecast-daily.cmd check [day] [hour] only says what it would do
if "%~1"=="check" if not "%~2"=="" set DAY=%~2
if "%~1"=="check" if not "%~3"=="" set HR=%~3
set GO=go
if %HR% LSS 4 set GO=skip-too-early
if %HR% GEQ 12 set GO=skip-too-late
if exist qa\compare\%DAY%.json set GO=skip-already-made
if "%~1"=="check" echo %DAY% hour %HR%: %GO%
if "%~1"=="check" exit /b 0
if not "%GO%"=="go" exit /b 0
node uat\nightly.mjs --mode=forecast >> qa\compare\forecast.log 2>&1
rem email the picture (the sender lives in qa\, which is not in the public repo)
rem v343: that morning's 4 AM Outlook fishing score for each port, to set against the day's bites per boat
if exist qa\compare\%DAY%.json node uat\outlook_day.mjs qa\compare\%DAY%.json >> qa\compare\forecast.log 2>&1
rem Tyler 2026-12-27: "spots from the trained model in the emails" (Los Suenos and Quepos only, de-biased model)
if exist qa\lschat\trained_picks.py if exist qa\compare\%DAY%.json python qa\lschat\trained_picks.py qa\compare\%DAY%.json >> qa\compare\forecast.log 2>&1
if exist qa\compare\send_compare.py if exist qa\compare\%DAY%.json python qa\compare\send_compare.py qa\compare\%DAY%.json >> qa\compare\forecast.log 2>&1
