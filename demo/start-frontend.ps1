# LTCS-NG DEMO frontend launcher (Vite dev, mock-first).
# Run from the repo root:  .\demo\start-frontend.ps1
# Start the backend first (.\demo\start-backend.ps1); login needs it.
# NOTE: ASCII-only on purpose (see start-backend.ps1 for why).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location (Join-Path $root 'frontend')

# Proxy /api to the DEMO backend (port 3011). Without the backend some pages still
# have a mock fallback, but login requires the backend. Must NOT fall back to 3000.
$env:VITE_PROXY_TARGET = 'http://localhost:3011'

Write-Host 'Starting LTCS-NG DEMO frontend (http://localhost:5173) ...' -ForegroundColor Cyan
Write-Host '  Open http://localhost:5173 -> pick tenant-A -> log in -> click the core flows' -ForegroundColor DarkCyan
Write-Host '  Proxy target: ' -NoNewline; Write-Host $env:VITE_PROXY_TARGET -ForegroundColor Yellow
npx vite --port 5173 --strictPort
