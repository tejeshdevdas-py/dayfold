#requires -Version 5.1
[CmdletBinding()]
param(
  [string] $SdkPath,
  [string] $Destination = (Join-Path $PSScriptRoot 'dist')
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$version = '1.0.4443.33'
$digest = 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw 'Install .NET Framework 4.8 (x64).' }
$dest = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
$temp = $null
try {
  if (-not $SdkPath) {
    $temp = [IO.Path]::GetTempFileName()
    $SdkPath = $temp
    $uri = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
    Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $temp
  }
  $sdk = (Resolve-Path -LiteralPath $SdkPath).Path
  if ((Get-FileHash -LiteralPath $sdk -Algorithm SHA256).Hash -ne $digest) {
    throw "WebView2 SDK does not match the pinned $version package."
  }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $files = @{
    'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
    'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
    'runtimes/win-x64/native/WebView2Loader.dll' = 'runtimes/win-x64/native/WebView2Loader.dll'
    'LICENSE.txt' = 'WebView2-LICENSE.txt'
    'NOTICE.txt' = 'WebView2-NOTICE.txt'
  }
  $archive = [IO.Compression.ZipFile]::OpenRead($sdk)
  try {
    foreach ($entry in $files.GetEnumerator()) {
      $file = Join-Path $dest $entry.Value
      [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
      [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($entry.Key), $file, $true)
    }
  } finally { $archive.Dispose() }
} finally {
  if ($temp) { Remove-Item -LiteralPath $temp -Force }
}

$core = Join-Path $dest 'Microsoft.Web.WebView2.Core.dll'
$forms = Join-Path $dest 'Microsoft.Web.WebView2.WinForms.dll'
$exe = Join-Path $dest 'Dayfold.exe'
# Render the Dayfold mark as a PNG-backed 64px Windows icon.
Add-Type -AssemblyName System.Drawing
$icon = Join-Path $dest 'Dayfold.ico'
$bitmap = [Drawing.Bitmap]::new(64,64)
$paint = [Drawing.Graphics]::FromImage($bitmap)
$blue = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(41,95,223))
$png = [IO.MemoryStream]::new()
try {
  $paint.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $paint.FillEllipse($blue, 1, 1, 62, 62)
  $paint.FillPolygon([Drawing.Brushes]::LightSteelBlue, [Drawing.Point[]]@(
    [Drawing.Point]::new(10,31), [Drawing.Point]::new(18,23),
    [Drawing.Point]::new(37,42), [Drawing.Point]::new(29,50)))
  $paint.FillPolygon([Drawing.Brushes]::White, [Drawing.Point[]]@(
    [Drawing.Point]::new(21,42), [Drawing.Point]::new(47,15),
    [Drawing.Point]::new(55,23), [Drawing.Point]::new(29,50)))
  $bitmap.Save($png, [Drawing.Imaging.ImageFormat]::Png)
  $writer = [IO.BinaryWriter]::new([IO.File]::Create($icon))
  try {
    $writer.Write([byte[]]@(0,0,1,0,1,0,64,64,0,0,1,0,32,0))
    $writer.Write([int]$png.Length)
    $writer.Write([int]22)
    $writer.Write($png.ToArray())
  } finally { $writer.Dispose() }
} finally {
  $png.Dispose()
  $blue.Dispose()
  $paint.Dispose()
  $bitmap.Dispose()
}
$options = @('/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/langversion:5', '/warnaserror+',
  '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
  "/reference:$core", "/reference:$forms", "/out:$exe", "/win32icon:$icon",
  "/win32manifest:$PSScriptRoot\app.manifest", "$PSScriptRoot\Dayfold.cs")
& $compiler @options
if ($LASTEXITCODE -ne 0) { throw 'Windows client compilation failed.' }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\..\LICENSE') -Destination (Join-Path $dest 'LICENSE.txt')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.md') -Destination $dest
$test = Start-Process -FilePath $exe -ArgumentList '--self-test' -WindowStyle Hidden -Wait -PassThru
if ($test.ExitCode -ne 0) { throw 'Navigation safety checks failed.' }
Write-Host "Built Dayfold x64 in $dest. Navigation safety checks passed."
