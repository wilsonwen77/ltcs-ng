# LTCS-NG DEMO single-origin LAN launcher (local, in-memory FHIR, pure fake data).
# Serves the frontend production build AND the backend API from ONE origin, bound to
# 0.0.0.0 so same-LAN machines can open it in a browser. NOT a public/internet deploy:
# no Cloudflare, no DNS, no TLS cert, no external service. Fake data only.
#
# Run from the repo root:  .\demo\start-demo-serve.ps1  [-Port 4173] [-Build] [-Watchdog]
#   -Build    : force a fresh demo frontend build before serving (otherwise builds only
#               when frontend/dist is missing).
#   -Watchdog : do NOT serve in this process; instead check whether the port is already
#               listening and, if not, (re)launch this script detached + hidden, then
#               exit. Used by the LTCS-NG-Demo-Serve scheduled task (AtLogOn + repeat)
#               so the demo returns after a reboot/login and self-heals if it dies.
#               Local/LAN only; no public exposure.
#
# NOTE: ASCII-only on purpose. Windows PowerShell 5.1 reads a script file using the
#       system ANSI codepage; non-ASCII bytes (emoji / CJK) inside a string can break
#       the string terminator and abort parsing. Keep this file ASCII-only.
param(
  [int]$Port = 4173,
  [switch]$Build,
  [switch]$Watchdog
)
$ErrorActionPreference = 'Stop'

# Watchdog mode: used by the scheduled task. Never serve in-process here; just ensure a
# server is up. If the port is already listening, do nothing; otherwise relaunch this
# script (serve mode) hidden + detached and return immediately.
if ($Watchdog) {
  $listening = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
  if ($listening) {
    Write-Output ("OK: demo already listening on port {0}." -f $Port)
    exit 0
  }
  Write-Output ("START: port {0} not listening; launching demo serve (hidden, detached)." -f $Port)
  Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath, '-Port', "$Port"
  )
  exit 0
}

$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'frontend/dist'

# 1) Frontend production build (demo flavour: EN default + DEMO banner, non-PROD so the
#    dev-token login path is enabled). Build when forced or when dist is absent.
if ($Build -or -not (Test-Path (Join-Path $dist 'index.html'))) {
  Write-Host 'Building demo frontend (EN default, DEMO banner, non-PROD) ...' -ForegroundColor Cyan
  Push-Location (Join-Path $root 'frontend')
  try {
    $env:NODE_ENV = 'development'
    $env:VITE_DEMO_BANNER = '1'
    $env:VITE_DEFAULT_LANG = 'en'
    npx vite build --mode development
  } finally {
    Pop-Location
  }
}

# 2) Build the CORS allowed-origin list: localhost + loopback + every real LAN IPv4.
#    The session endpoint rejects any Origin not on this list (CSRF defense), so the
#    browser origin the user opens MUST be here.
$hosts = @('localhost', '127.0.0.1')
Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
  ForEach-Object { $hosts += $_.IPAddress }
$hosts = $hosts | Select-Object -Unique
$origins = ($hosts | ForEach-Object { "http://${_}:$Port" }) -join ','

# 3) Ephemeral field-level encryption keys (in-memory demo; not persisted/committed).
function New-B64Key { [Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 })) }

Set-Location (Join-Path $root 'backend')
$env:NODE_ENV = 'development'            # enable /auth/dev-token (loopback/LAN dev login)
$env:DEID_ENABLED = 'false'              # pure fake data; skip free-text de-id fail-closed
$env:SESSION_COOKIE_SECURE = 'false'     # LAN http: cookie not restricted to HTTPS
$env:PORT = "$Port"
$env:TS_NODE_TRANSPILE_ONLY = '1'
$env:DEMO_SERVE_DIST = (Join-Path $root 'frontend/dist')
$env:DEMO_BIND_HOST = '0.0.0.0'          # listen on all interfaces (LAN reachable)
$env:CORS_ALLOWED_ORIGINS = $origins
$env:LTCS_FIELD_KEK = New-B64Key
$env:LTCS_FIELD_BLIND_INDEX_KEY = New-B64Key

Write-Host 'Starting LTCS-NG DEMO (single-origin SPA + API, LAN reachable) ...' -ForegroundColor Cyan
Write-Host '  Open in a browser on this or any same-LAN machine:' -ForegroundColor DarkCyan
foreach ($h in $hosts) { Write-Host ("    http://{0}:{1}/" -f $h, $Port) -ForegroundColor Yellow }
Write-Host ("  Health check: http://127.0.0.1:{0}/api/health" -f $Port) -ForegroundColor DarkCyan
Write-Host '  (Other machines may also need a Windows Firewall inbound allow for this port.)' -ForegroundColor DarkGray

npx ts-node --project tsconfig.demo.json demo/main-demo.ts
