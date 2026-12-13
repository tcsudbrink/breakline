@echo off
rem v322: the 1 AM Costa Rica picks (Los Suenos, 60 nm, no depth limit) saved for the day, to check against that day's reports
cd /d "%~dp0.."
node uat\nightly.mjs --mode=forecast >> qa\compare\forecast.log 2>&1
