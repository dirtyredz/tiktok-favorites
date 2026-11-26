<#
.SYNOPSIS
  Runs ON box (copied there by setup.ps1): creates the tiktok-favorites folders and installs uv + ffmpeg.

.DESCRIPTION
  Touches only G:\tiktok-favorites-ci and C:\Tools\tiktok-favorites-ci. Idempotent: existing tools are kept.
  Never edits the machine PATH. Ends with "OK (exit 0)" or "FAILED (exit N)".
#>
[CmdletBinding()]
param([switch]$DryRun)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$work = 'G:\tiktok-favorites-ci'
$tools = 'C:\Tools\tiktok-favorites-ci'
$bin = Join-Path $tools 'bin'
$UvUrl = 'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip'
$FfmpegUrl = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'

function Finish([int]$Code, [string]$Reason) {
  if ($Reason) { Write-Host "STOPPED: $Reason" }
  if ($Code -eq 0) { Write-Host 'OK (exit 0)' } else { Write-Host "FAILED (exit $Code)" }
  exit $Code
}

function Install-Zip([string]$Url, [string]$Name, [string[]]$Exes) {
  if (@($Exes | Where-Object { -not (Test-Path (Join-Path $bin $_)) }).Count -eq 0) { Write-Host "$Name present"; return }
  if ($DryRun) { Write-Host "DRY RUN: would download $Url and extract $($Exes -join ', ') to $bin"; return }
  $tmp = Join-Path $work "dl-$Name"
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Path $tmp | Out-Null
  Write-Host "downloading $Name"
  Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile (Join-Path $tmp 'pkg.zip')
  Expand-Archive -LiteralPath (Join-Path $tmp 'pkg.zip') -DestinationPath (Join-Path $tmp 'x') -Force
  foreach ($exe in $Exes) {
    $found = Get-ChildItem -Recurse -Path (Join-Path $tmp 'x') -Filter $exe | Select-Object -First 1
    if (-not $found) { throw "$exe not found in $Name archive" }
    Copy-Item -LiteralPath $found.FullName -Destination (Join-Path $bin $exe) -Force
  }
  Remove-Item -Recurse -Force $tmp
}

try {
  foreach ($dir in @($bin) + @('reader', 'hf', 'runs', 'logs', 'uv-cache', 'uv-python', 'uv-tools' | ForEach-Object { Join-Path $work $_ })) {
    if ($DryRun) { Write-Host "DRY RUN: would ensure $dir"; continue }
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }
  Install-Zip $UvUrl 'uv' @('uv.exe', 'uvx.exe')
  Install-Zip $FfmpegUrl 'ffmpeg' @('ffmpeg.exe', 'ffprobe.exe')
  if (-not $DryRun) {
    foreach ($exe in 'uv', 'ffmpeg', 'ffprobe') { & (Join-Path $bin "$exe.exe") ($(if ($exe -eq 'uv') { '--version' } else { '-version' })) | Select-Object -First 1 }
  }
  Finish 0
} catch {
  Finish 2 $_.Exception.Message
}
