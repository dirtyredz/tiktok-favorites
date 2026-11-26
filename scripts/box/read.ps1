<#
.SYNOPSIS
  Runs ON box (called over ssh by src/box-reader.mjs): the captionless-fallback reader.

.DESCRIPTION
  Modes (exactly one):
    -Url <u> -RunId <id>   run watch.py (yt-dlp + ffmpeg + faster-whisper) into runs\<id>; the last stdout line is
                           watch.py's JSON summary. No cookies are ever passed.
    -Check                 verify uv, ffmpeg, the cached Whisper model and the offline uv environment.
    -Warm                  online, once: resolve the uv environment and download the Whisper models.
    -Cleanup <id>          stop leftover processes of run <id> and delete runs\<id>.
  Everything runs BelowNormal, with PATH/UV/HF variables set per process only (the machine PATH is never edited).
  Logs go to G:\tiktok-favorites-ci\logs. Runs older than one day are pruned. Exit 0 = OK, nonzero = FAILED.
#>
[CmdletBinding()]
param(
  [string]$Url,
  [string]$RunId,
  [switch]$Check,
  [switch]$Warm,
  [string]$Cleanup
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Continue'
$work = 'G:\tiktok-favorites-ci'
$bin = 'C:\Tools\tiktok-favorites-ci\bin'
$env:PATH = "$bin;$env:PATH"
$env:UV_CACHE_DIR = "$work\uv-cache"
$env:UV_PYTHON_INSTALL_DIR = "$work\uv-python"
$env:UV_TOOL_DIR = "$work\uv-tools"
$env:HF_HOME = "$work\hf"
$env:HF_HUB_CACHE = "$work\hf\hub"
$env:PYTHONIOENCODING = 'utf-8'
[System.Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal'
$runs = "$work\runs"
$modelDir = "$work\hf\hub\models--mobiuslabsgmbh--faster-whisper-large-v3-turbo"

function Fail([string]$Message) { [Console]::Error.WriteLine("FAILED: $Message"); exit 2 }

if ($Cleanup) {
  if ($Cleanup -notmatch '^[A-Za-z0-9_-]{4,64}$') { Fail 'bad run id' }
  $target = Join-Path $runs $Cleanup
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($target) } |
    ForEach-Object { taskkill /pid $_.ProcessId /T /F | Out-Null }
  Remove-Item -Recurse -Force $target -ErrorAction SilentlyContinue
  exit 0
}

if ($Check) {
  foreach ($exe in 'uv', 'ffmpeg', 'ffprobe') {
    if (-not (Test-Path "$bin\$exe.exe")) { Fail "$exe is missing on box; run scripts/box/setup.ps1" }
  }
  if (-not (Test-Path $modelDir)) { Fail 'Whisper model missing on box; run `cli warm-fallback`' }
  & uv run --offline --script "$work\reader\watch.py" --help | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail "offline uv environment cannot start (exit $LASTEXITCODE); run `cli warm-fallback`" }
  exit 0
}

if ($Warm) {
  & uv run --script "$work\reader\warm.py"
  exit $LASTEXITCODE
}

if (-not $Url -or $Url -notmatch '^https://[A-Za-z0-9./_?=&%@~+-]+$') { Fail 'a safe -Url is required' }
if ($RunId -notmatch '^[A-Za-z0-9_-]{4,64}$') { Fail 'a safe -RunId is required' }
Get-ChildItem $runs -Directory -ErrorAction SilentlyContinue |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-1) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
$out = Join-Path $runs $RunId
New-Item -ItemType Directory -Path $out -Force | Out-Null
$log = "$work\logs\read-$RunId.log"
Add-Content $log "$(Get-Date -Format s) start $Url"
& uv run --offline --script "$work\reader\watch.py" $Url --output-root $out
$code = $LASTEXITCODE
Add-Content $log "$(Get-Date -Format s) exit $code"
exit $code
