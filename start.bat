@echo off
cd /d "%~dp0"
if not exist frontend\dist\index.html (
  echo Building the frontend...
  pushd frontend
  call npm install
  call npm run build
  popd
)
start "" http://localhost:3000
".venv\Scripts\python.exe" backend\app.py
pause
