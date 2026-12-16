# LTCS-NG DEMO backend launcher (local, in-memory FHIR, pure fake data).
# Run from the repo root:  .\demo\start-backend.ps1
# Requires: Node >=20, backend/node_modules installed (already present in repo).
# NOTE: ASCII-only on purpose. Windows PowerShell 5.1 reads a script file using the
#       system ANSI codepage, so non-ASCII bytes (emoji / CJK) inside a string can
#       break the string terminator and abort parsing. Keep this file ASCII-only.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location (Join-Path $root 'backend')

# Generate ephemeral field-level encryption keys on each start. Demo data is
# in-memory and cleared on restart, so the keys need not persist or be committed.
function New-B64Key { [Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 })) }
$env:LTCS_FIELD_KEK = New-B64Key
$env:LTCS_FIELD_BLIND_INDEX_KEY = New-B64Key

# DEMO environment flags.
$env:NODE_ENV = 'development'          # enable /auth/dev-token (loopback-only origin)
$env:DEID_ENABLED = 'false'            # demo fake data; disable the free-text de-id fail-closed requirement
$env:SESSION_COOKIE_SECURE = 'false'   # local http: cookie does not require HTTPS
$env:PORT = '3011'                     # aligns with start-frontend.ps1 proxy target
$env:TS_NODE_TRANSPILE_ONLY = '1'

Write-Host 'Starting LTCS-NG DEMO backend (http://localhost:3011) ...' -ForegroundColor Cyan
npx ts-node --project tsconfig.demo.json demo/main-demo.ts
