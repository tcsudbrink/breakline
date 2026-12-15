@echo off
rem v322: the Costa Rica picks (4 AM ET since 2026-12-14, was 1 AM) (Los Suenos, 60 nm, no depth limit) saved for the day, to check against that day's reports
cd /d "%~dp0.."
node uat\nightly.mjs --mode=forecast >> qa\compare\forecast.log 2>&1
rem email the picture (the sender lives in qa\, which is not in the public repo)
for /f %%d in ('powershell -NoProfile -Command "(Get-Date).ToString('yyyy-MM-dd')"') do set DAY=%%d
rem v343: that morning's 4 AM Outlook fishing score for each port, to set against the day's bites per boat
if exist qa\compare\%DAY%.json node uat\outlook_day.mjs qa\compare\%DAY%.json >> qa\compare\forecast.log 2>&1
if exist qa\compare\send_compare.py if exist qa\compare\%DAY%.json python qa\compare\send_compare.py qa\compare\%DAY%.json >> qa\compare\forecast.log 2>&1
