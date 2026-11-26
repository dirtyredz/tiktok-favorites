<#
.SYNOPSIS
  Owner-run step: prepare box for the captionless-fallback reader (folders, uv, ffmpeg, reader scripts, models).

.DESCRIPTION
  Run from local-pc, from any directory. Needs `ssh box` (key auth, BatchMode). Touches only
  G:\tiktok-favorites-ci and C:\Tools\tiktok-favorites-ci on box. Idempotent. Steps: ssh check, create the
  remote folder, copy scripts/box/*.ps1 + reader/*.py + README, run provision.ps1 (uv + ffmpeg), then
  read.ps1 -Warm (downloads the Whisper models, ~2 min). -DryRun only checks ssh and lists the steps.

  Each run writes <repo>\.tmp\owner-runs\box-setup-<stamp>-<pid>.log and ends with "OK (exit 0) log: <path>"
  or "FAILED (exit N) log: <path>". Exit codes: 0 done, 1 prerequisite missing, 2 a step failed.

.PARAMETER DryRun
  Change nothing on box; check ssh and print what would happen.
.PARAMETER AnuHost
  ssh host alias (default box; fallback box-byname).
#>
[CmdletBinding()]
param(
  [switch]$DryRun,
  [string]$AnuHost = 'box'
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\owner\owner-run.ps1')
Initialize-OwnerRun 'box-setup'
$mode = if ($DryRun) { 'dry run' } else { 'execute' }
Write-Log "box setup for tiktok-favorites ($mode), host $AnuHost. Repo: $script:RepoRoot"

$ssh = Find-Tool 'ssh'
$scp = Find-Tool 'scp'
if (-not $ssh -or -not $scp) { Complete-OwnerRun 1 'ssh/scp not found on PATH.' }
$sshOpts = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'LogLevel=ERROR')
$remote = 'G:/tiktok-favorites-ci'

$code = Invoke-Native $ssh ($sshOpts + @($AnuHost, 'hostname')) $script:RepoRoot
if ($code -ne 0) { Complete-OwnerRun 1 "ssh $AnuHost is not reachable (exit $code)." }
if ($DryRun) {
  Write-Log "DRY RUN: would create $remote, copy scripts/box/*.ps1, reader/*.py and README, run provision.ps1 (installs uv + ffmpeg under C:\Tools\tiktok-favorites-ci), then read.ps1 -Warm."
  Complete-OwnerRun 0
}

# Relative paths with the script folder as cwd: Git's scp reads `C:` as a host name.
$steps = @(
  @{ Name = 'create remote folders'; Exe = $ssh; Args = $sshOpts + @($AnuHost, "New-Item -ItemType Directory -Force -Path G:\tiktok-favorites-ci\reader | Out-Null") },
  @{ Name = 'copy scripts'; Exe = $scp; Args = $sshOpts + @('read.ps1', 'provision.ps1', "${AnuHost}:$remote/") },
  @{ Name = 'copy README'; Exe = $scp; Args = $sshOpts + @('readme-box.md', "${AnuHost}:$remote/README.md") },
  @{ Name = 'copy reader'; Exe = $scp; Args = $sshOpts + @('reader/watch.py', 'reader/transcript.py', 'reader/frames.py', 'reader/warm.py', "${AnuHost}:$remote/reader/") },
  @{ Name = 'provision uv + ffmpeg'; Exe = $ssh; Args = $sshOpts + @($AnuHost, "powershell -NoProfile -File G:\tiktok-favorites-ci\provision.ps1") },
  @{ Name = 'warm Whisper models'; Exe = $ssh; Args = $sshOpts + @($AnuHost, "powershell -NoProfile -File G:\tiktok-favorites-ci\read.ps1 -Warm") }
)
foreach ($step in $steps) {
  Write-Log "STEP: $($step.Name)"
  $code = Invoke-Native $step.Exe $step.Args $PSScriptRoot
  if ($code -ne 0) { Complete-OwnerRun 2 "$($step.Name) failed (exit $code)." }
}
Complete-OwnerRun 0
