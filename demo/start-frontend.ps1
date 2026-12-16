# 🔵 LTCS-NG DEMO 前端啟動器（Vite dev，mock-first）
# 於 repo 根目錄執行：  .\demo\start-frontend.ps1
# 先確認後端已起（.\demo\start-backend.ps1），本機登入才會成功。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location (Join-Path $root 'frontend')

# /api 代理到 DEMO 後端（埠 3011）。後端未起時前端部分頁仍有 mock fallback，但登入需後端。
$env:VITE_PROXY_TARGET = 'http://localhost:3011'

Write-Host '🔵 啟動 LTCS-NG DEMO 前端 (http://localhost:5173) …' -ForegroundColor Cyan
Write-Host '   瀏覽器開 http://localhost:5173 → 選租戶 tenant-A → 登入 → 點核心流程' -ForegroundColor DarkCyan
npx vite --port 5173 --strictPort
