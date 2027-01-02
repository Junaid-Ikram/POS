# ==============================================================================
# Packages ONLY the Central Licensing Authority Server, Prebuilt Web Admin Portal,
# and VPS Configs into a lightweight (~200 KB) tar.gz ready for Ubuntu VPS upload.
# Excludes all Desktop POS Electron installers, node_modules, and local databases.
# ==============================================================================
$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$stageDir = Join-Path $env:TEMP ("billmate_vps_stage_" + [Guid]::NewGuid().ToString("N"))
$outArchive = Join-Path $PSScriptRoot "billmate-authority-vps.tar.gz"

Write-Host "Building fresh License Authority Admin Portal (dist)..."
Push-Location $repoRoot
try {
  npm --prefix apps/license-authority/admin-app run build
  if ($LASTEXITCODE -ne 0) {
    throw "Admin Portal Vite build failed with exit code $LASTEXITCODE"
  }
} finally {
  Pop-Location
}

try {
  New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

  # Minimal standalone root package.json (only zod is needed at runtime on Ubuntu Node 24+)
  $minimalPkg = @{
    name = "billmate-license-authority-vps"
    version = "1.0.0"
    private = $true
    type = "module"
    scripts = @{
      start = "node --experimental-strip-types apps/license-authority/server/src/server.ts"
    }
    dependencies = @{
      zod = "^3.23.8"
    }
  } | ConvertTo-Json -Depth 5
  Set-Content -Path (Join-Path $stageDir "package.json") -Value $minimalPkg -Encoding UTF8

  # Copy required TypeScript sources & prebuilt Admin Portal dist
  $pathsToCopy = @(
    @{ Src = "packages\licensing-client\src"; Dest = "packages\licensing-client\src" },
    @{ Src = "packages\licensing-client\package.json"; Dest = "packages\licensing-client\package.json" },
    @{ Src = "packages\licensing-core\src"; Dest = "packages\licensing-core\src" },
    @{ Src = "packages\licensing-core\package.json"; Dest = "packages\licensing-core\package.json" },
    @{ Src = "apps\license-authority\server\src"; Dest = "apps\license-authority\server\src" },
    @{ Src = "apps\license-authority\server\package.json"; Dest = "apps\license-authority\server\package.json" },
    @{ Src = "apps\license-authority\admin-app\dist"; Dest = "apps\license-authority\admin-app\dist" },
    @{ Src = "deploy\vps"; Dest = "deploy\vps" }
  )

  foreach ($item in $pathsToCopy) {
    $srcFull = Join-Path $repoRoot $item.Src
    $destFull = Join-Path $stageDir $item.Dest
    $destParent = Split-Path -Parent $destFull
    if (-not (Test-Path $destParent)) {
      New-Item -ItemType Directory -Force -Path $destParent | Out-Null
    }
    Copy-Item -Path $srcFull -Destination $destFull -Recurse -Force
  }

  if (Test-Path $outArchive) {
    Remove-Item $outArchive -Force
  }

  tar.exe -czf $outArchive -C $stageDir .
  $sizeKb = [Math]::Round((Get-Item $outArchive).Length / 1KB, 1)
  Write-Host "Built standalone Ubuntu VPS bundle: $outArchive ($sizeKb KB)"
} finally {
  if (Test-Path $stageDir) {
    Remove-Item $stageDir -Recurse -Force
  }
}
