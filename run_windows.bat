@echo off
cd /d "%~dp0"
python -m pip install --quiet pdfplumber
python gas_pr.py %*
pause
