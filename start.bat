@echo off
chcp 65001 >nul
where node >nul 2>nul || (echo Hay cai Node.js tai https://nodejs.org roi chay lai file nay. & pause & exit /b)
if not exist node_modules (echo Dang cai dat lan dau... & call npm install --omit=dev)
echo Game chay tai http://localhost:3000  (dong cua so nay de tat game)
node server.js
pause
