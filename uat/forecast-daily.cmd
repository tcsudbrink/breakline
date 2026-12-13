@echo off
rem v322: the 1 AM Costa Rica picks (Los Suenos, 60 nm, no depth limit) saved for the day, to check against that day's reports
cd /d "%~dp0.."
node uat\nightly.mjs --mode=forecast >> qa\compare\forecast.log 2>&1
rem email the picture (the sender lives in qa\, which is not in the public repo)
for /f %%d in ('powershell -NoProfile -Command "(Get-Date).ToString('yyyy-MM-dd')"') do set DAY=%%d
if exist qa\compare\send_compare.py if exist qa\compare\%DAY%.json python qa\compare\send_compare.py qa\compare\%DAY%.json >> qa\compare\forecast.log 2>&1
