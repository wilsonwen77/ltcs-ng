# 🔵 LTCS-NG DEMO 後端啟動器（本機、記憶體 FHIR、純假資料）
# 於 repo 根目錄執行：  .\demo\start-backend.ps1
# 需求：Node >=20、backend/node_modules 已安裝（repo 已裝）。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location (Join-Path $root 'backend')

# 每次啟動產生臨時欄位級加密金鑰（demo 資料為記憶體、重啟即清，金鑰不需持久化、不入版）。
function New-B64Key { [Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 })) }
$env:LTCS_FIELD_KEK = New-B64Key
$env:LTCS_FIELD_BLIND_INDEX_KEY = New-B64Key

# 🔵 DEMO 環境旗標
$env:NODE_ENV = 'development'          # 啟用 /auth/dev-token（僅 loopback 來源可達）
$env:DEID_ENABLED = 'false'            # demo 假資料；關閉自由文字去識別的 fail-closed 需求
$env:SESSION_COOKIE_SECURE = 'false'   # 本機 http：cookie 不要求 HTTPS
$env:PORT = '3011'                     # 與 start-frontend.ps1 的 proxy target 對齊
$env:TS_NODE_TRANSPILE_ONLY = '1'

Write-Host '🔵 啟動 LTCS-NG DEMO 後端 (http://localhost:3011) …' -ForegroundColor Cyan
npx ts-node --project tsconfig.demo.json demo/main-demo.ts
