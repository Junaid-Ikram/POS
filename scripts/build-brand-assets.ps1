param(
  [string]$SourceImage = "C:\Users\junai\.gemini\antigravity\brain\d0c71b64-95a8-4851-82dc-ce33a5e251ff\pos_logo_master_1796465936213.jpg"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$posBuildDir = Join-Path $root "apps\desktop-pos\build"
$posPublicDir = Join-Path $root "apps\desktop-pos\renderer\public"
$adminBuildDir = Join-Path $root "apps\license-authority\admin-app\build"
$adminPublicDir = Join-Path $root "apps\license-authority\admin-app\renderer\public"

foreach ($dir in @($posBuildDir, $posPublicDir, $adminBuildDir, $adminPublicDir)) {
  if (-not (Test-Path $dir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }
}

$srcFull = [System.Drawing.Bitmap]::FromFile($SourceImage)

# Crop central 74% region where the isometric POS terminal sits so the symbol fills ~85% of small icons (16x16, 32x32)
$cropMarginX = [int]($srcFull.Width * 0.13)
$cropMarginY = [int]($srcFull.Height * 0.13)
$cropW = $srcFull.Width - ($cropMarginX * 2)
$cropH = $srcFull.Height - ($cropMarginY * 2)
$cropRect = New-Object System.Drawing.Rectangle($cropMarginX, $cropMarginY, $cropW, $cropH)

function New-RoundedIconBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $radius = [Math]::Max(3, [int]($size * 0.22))
  $diam = $radius * 2
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc(0, 0, $diam, $diam, 180, 90)
  $path.AddArc($size - $diam, 0, $diam, $diam, 270, 90)
  $path.AddArc($size - $diam, $size - $diam, $diam, $diam, 0, 90)
  $path.AddArc(0, $size - $diam, $diam, $diam, 90, 90)
  $path.CloseFigure()

  $g.SetClip($path)
  $destRect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
  $g.DrawImage($srcFull, $destRect, $cropRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.ResetClip()

  # Subtle crisp border highlight for desktop & taskbar polish
  if ($size -ge 32) {
    $penWidth = [Math]::Max(1.0, [float]($size / 64.0))
    $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(95, 99, 102, 241), $penWidth)
    $inset = $penWidth / 2.0
    $bPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $bPath.AddArc($inset, $inset, $diam, $diam, 180, 90)
    $bPath.AddArc($size - $diam - $inset, $inset, $diam, $diam, 270, 90)
    $bPath.AddArc($size - $diam - $inset, $size - $diam - $inset, $diam, $diam, 0, 90)
    $bPath.AddArc($inset, $size - $diam - $inset, $diam, $diam, 90, 90)
    $bPath.CloseFigure()
    $g.DrawPath($pen, $bPath)
    $pen.Dispose()
    $bPath.Dispose()
  }

  $path.Dispose()
  $g.Dispose()
  return $bmp
}

function Write-MultiSizeIco([string]$outPath, [int[]]$sizes) {
  $pngPayloads = New-Object System.Collections.Generic.List[byte[]]
  foreach ($s in $sizes) {
    $b = New-RoundedIconBitmap $s
    $ms = New-Object System.IO.MemoryStream
    $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngPayloads.Add($ms.ToArray())
    $ms.Dispose()
    $b.Dispose()
  }

  $fs = [System.IO.File]::Open($outPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
  $bw = New-Object System.IO.BinaryWriter($fs)

  # ICONDIR header (6 bytes)
  $bw.Write([uint16]0)
  $bw.Write([uint16]1)
  $bw.Write([uint16]$sizes.Count)

  $offset = 6 + (16 * $sizes.Count)
  for ($i = 0; $i -lt $sizes.Count; $i++) {
    $sz = $sizes[$i]
    $data = $pngPayloads[$i]
    $dimByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
    $bw.Write($dimByte)        # width
    $bw.Write($dimByte)        # height
    $bw.Write([byte]0)         # color palette
    $bw.Write([byte]0)         # reserved
    $bw.Write([uint16]1)       # color planes
    $bw.Write([uint16]32)      # bits per pixel
    $bw.Write([uint32]$data.Length)
    $bw.Write([uint32]$offset)
    $offset += $data.Length
  }

  for ($i = 0; $i -lt $sizes.Count; $i++) {
    $bw.Write($pngPayloads[$i])
  }

  $bw.Flush()
  $bw.Dispose()
  $fs.Dispose()
}

# 1. Generate PNG sizes
foreach ($sz in @(512, 256, 128, 64, 48, 32, 16)) {
  $bmp = New-RoundedIconBitmap $sz
  $outFile = if ($sz -eq 512) { Join-Path $posBuildDir "icon.png" } else { Join-Path $posBuildDir "icon-$sz.png" }
  $bmp.Save($outFile, [System.Drawing.Imaging.ImageFormat]::Png)
  if ($sz -eq 256) {
    $bmp.Save((Join-Path $posPublicDir "logo.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Save((Join-Path $adminPublicDir "logo.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Save((Join-Path $adminBuildDir "icon.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  }
  if ($sz -eq 32) {
    $bmp.Save((Join-Path $posBuildDir "tray-icon.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  }
  $bmp.Dispose()
}

# 2. Generate Multi-Resolution Windows ICO files
$icoSizes = @(16, 24, 32, 48, 64, 128, 256)
Write-MultiSizeIco (Join-Path $posBuildDir "icon.ico") $icoSizes
Write-MultiSizeIco (Join-Path $posPublicDir "favicon.ico") @(16, 32, 48)
Write-MultiSizeIco (Join-Path $adminBuildDir "icon.ico") $icoSizes
Write-MultiSizeIco (Join-Path $adminPublicDir "favicon.ico") @(16, 32, 48)

# 3. Generate 24-bit BMP NSIS Installer Sidebar (164 x 314)
function Save-24BitBmp([System.Drawing.Bitmap]$source32, [string]$bmpPath) {
  $bmp24 = New-Object System.Drawing.Bitmap($source32.Width, $source32.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g24 = [System.Drawing.Graphics]::FromImage($bmp24)
  $g24.DrawImage($source32, 0, 0, $source32.Width, $source32.Height)
  $g24.Dispose()
  $bmp24.Save($bmpPath, [System.Drawing.Imaging.ImageFormat]::Bmp)
  $bmp24.Dispose()
}

$sidebarBmp = New-Object System.Drawing.Bitmap(164, 314, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$gs = [System.Drawing.Graphics]::FromImage($sidebarBmp)
$gs.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$gs.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$gs.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit

$bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  (New-Object System.Drawing.Point(0, 0)),
  (New-Object System.Drawing.Point(164, 314)),
  [System.Drawing.Color]::FromArgb(255, 8, 12, 24),
  [System.Drawing.Color]::FromArgb(255, 22, 27, 58)
)
$gs.FillRectangle($bgBrush, 0, 0, 164, 314)

$accentPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(120, 99, 102, 241), 2)
$gs.DrawLine($accentPen, 163, 0, 163, 314)

$logo104 = New-RoundedIconBitmap 104
$gs.DrawImage($logo104, 30, 44, 104, 104)
$logo104.Dispose()

$titleFont = New-Object System.Drawing.Font("Segoe UI", 12, [System.Drawing.FontStyle]::Bold)
$subFont = New-Object System.Drawing.Font("Segoe UI", 8, [System.Drawing.FontStyle]::Regular)
$verFont = New-Object System.Drawing.Font("Consolas", 8, [System.Drawing.FontStyle]::Bold)
$whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 248, 250, 252))
$mutedBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 148, 163, 184))
$cyanBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 56, 189, 248))
$sf = New-Object System.Drawing.StringFormat
$sf.Alignment = [System.Drawing.StringAlignment]::Center

$gs.DrawString("Billmate POS", $titleFont, $whiteBrush, (New-Object System.Drawing.RectangleF(6, 164, 152, 26)), $sf)
$gs.DrawString("Commercial Retail &`nHospitality Terminal", $subFont, $mutedBrush, (New-Object System.Drawing.RectangleF(8, 192, 148, 36)), $sf)
$gs.DrawString("EDITION v1.0.0", $verFont, $cyanBrush, (New-Object System.Drawing.RectangleF(8, 278, 148, 20)), $sf)

$bgBrush.Dispose(); $accentPen.Dispose(); $titleFont.Dispose(); $subFont.Dispose(); $verFont.Dispose()
$whiteBrush.Dispose(); $mutedBrush.Dispose(); $cyanBrush.Dispose(); $sf.Dispose(); $gs.Dispose()

Save-24BitBmp $sidebarBmp (Join-Path $posBuildDir "installerSidebar.bmp")
Save-24BitBmp $sidebarBmp (Join-Path $posBuildDir "uninstallerSidebar.bmp")
$sidebarBmp.Dispose()

# 4. Generate 24-bit BMP NSIS Header Banner (150 x 57)
$hdrBmp = New-Object System.Drawing.Bitmap(150, 57, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$gh = [System.Drawing.Graphics]::FromImage($hdrBmp)
$gh.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$gh.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$gh.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
$gh.Clear([System.Drawing.Color]::FromArgb(255, 255, 255, 255))

$logo40 = New-RoundedIconBitmap 40
$gh.DrawImage($logo40, 100, 8, 40, 40)
$logo40.Dispose()

$hdrFont = New-Object System.Drawing.Font("Segoe UI", 8.5, [System.Drawing.FontStyle]::Bold)
$hdrBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 15, 23, 42))
$gh.DrawString("Billmate POS", $hdrFont, $hdrBrush, 12, 20)

$hdrFont.Dispose(); $hdrBrush.Dispose(); $gh.Dispose()
Save-24BitBmp $hdrBmp (Join-Path $posBuildDir "installerHeader.bmp")
$hdrBmp.Dispose()

$srcFull.Dispose()
Write-Host "Successfully generated all ICO, PNG, and NSIS BMP brand assets."
