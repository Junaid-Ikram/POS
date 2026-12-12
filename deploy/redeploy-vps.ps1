# ==============================================================================
# 1-Command Safe Redeploy Script for BillMate Central Licensing Authority VPS
# Target: Ubuntu VPS (default 161.97.163.157 on port 4000 — zero conflict with port 80/443!)
# Preserves: /opt/billmate/.env, /home/billmate/.billmate-authority (all licenses, keys & data)
# ==============================================================================
param(
  [string]$VpsHost = "161.97.163.157",
  [string]$VpsUser = "root",
  [int]$Port = 4000,
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$adminAppDir = Join-Path $repoRoot "apps\license-authority\admin-app"
$bundleScript = Join-Path $PSScriptRoot "build-vps-bundle.ps1"
$archivePath = Join-Path $PSScriptRoot "billmate-authority-vps.tar.gz"

if (-not $SkipBuild) {
  Write-Host "[1/4] Building latest Authority Admin Portal UI..." -ForegroundColor Cyan
  Push-Location $adminAppDir
  try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "Admin Portal UI build failed." }
  } finally {
    Pop-Location
  }

  Write-Host "[2/4] Packaging lightweight VPS bundle (billmate-authority-vps.tar.gz)..." -ForegroundColor Cyan
  & powershell.exe -ExecutionPolicy Bypass -File $bundleScript
  if ($LASTEXITCODE -ne 0) { throw "VPS bundle packaging failed." }
} else {
  Write-Host "[1-2/4] Skipping local build (-SkipBuild); using existing $archivePath..." -ForegroundColor Yellow
}

if (-not (Test-Path $archivePath)) {
  throw "Archive not found at $archivePath"
}

Write-Host "[3/4] Uploading bundle to ${VpsUser}@${VpsHost}:/tmp/billmate-authority-vps.tar.gz ..." -ForegroundColor Cyan
Write-Host "      (Enter your VPS SSH password when prompted)" -ForegroundColor DarkGray
& scp $archivePath "${VpsUser}@${VpsHost}:/tmp/billmate-authority-vps.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "SCP upload failed." }

Write-Host "[4/4] Backing up live Authority data, extracting code update, and restarting billmate-authority on port $Port ..." -ForegroundColor Cyan
$remoteCmd = "set -e; " +
  "mkdir -p /opt/billmate; " +
  "tar -czf /root/billmate-pre-redeploy-`$(date +%F_%H%M%S).tar.gz /home/billmate/.billmate-authority /opt/billmate/.env 2>/dev/null || true; " +
  "rm -rf /opt/billmate/apps/license-authority/admin-app/dist; " +
  "tar -xzf /tmp/billmate-authority-vps.tar.gz -C /opt/billmate; " +
  "rm -f /tmp/billmate-authority-vps.tar.gz; " +
  "chown -R billmate:billmate /opt/billmate /home/billmate; " +
  "chmod 600 /opt/billmate/.env 2>/dev/null || true; " +
  "systemctl restart billmate-authority; " +
  "sleep 2; " +
  "curl -fsS http://127.0.0.1:${Port}/health && echo ''"

& ssh "${VpsUser}@${VpsHost}" $remoteCmd
if ($LASTEXITCODE -ne 0) { throw "Remote VPS restart or health check failed." }

Write-Host ""
Write-Host "Redeployment complete!" -ForegroundColor Green
Write-Host "  POS License & Sync URL : http://${VpsHost}:${Port}" -ForegroundColor Green
Write-Host "  Super Admin Portal URL : http://${VpsHost}:${Port}/portal/" -ForegroundColor Green
