#Requires -Version 7.4
# Plan 80 watcher (frozen after S0). Runs on the Vagon computer under portable PowerShell 7, started by bootstrap.ps1.
# Asks for the mailbox token (hidden), keeps it in memory only, runs a self-test with the real Claude Code,
# then polls Stephen-Ch/nyc-mailbox every 2 minutes, runs each fresh job with Claude Code (no shell tools),
# pushes the evidence back and shuts the computer down when done or idle.
# The Test* parameters exist only for the S0 tests on Linux; bootstrap.ps1 never passes them.
param(
    [string]$Root = 'C:\p80',
    [string]$RepoUrl = 'https://github.com/Stephen-Ch/nyc-mailbox.git',
    [string]$ClaudeExe = 'C:\Users\Administrator\.local\bin\claude.exe',
    [string]$NodeExe = '',
    [string]$GitExe = '',
    [int]$PollSeconds = 120,
    [double]$IdleMinutes = 90,
    [double]$MaxHours = 2,
    [string]$ShutdownCommand = 'shutdown /s /t 60',
    [switch]$TestTokenFromEnv,
    [int]$TestJobTimeoutSeconds = 0
)
$ErrorActionPreference = 'Stop'
$JobTimeoutMinutes = 20
$TimeoutMs = if ($TestTokenFromEnv -and $TestJobTimeoutSeconds -gt 0) { $TestJobTimeoutSeconds * 1000 } else { $JobTimeoutMinutes * 60 * 1000 }
if (-not $NodeExe) { $NodeExe = Join-Path $Root 'node\node.exe' }
if (-not $GitExe) { $GitExe = Join-Path $Root 'git\cmd\git.exe' }
$AgentSettings = Join-Path $Root 'agent.json'
$CloudCheck = Join-Path $Root 'cloud-check.mjs'
$JobTemplate = Join-Path $Root 'job-text.md'
$Mailbox = Join-Path $Root 'mailbox'
$DoneFile = Join-Path $Root 'done.txt'
$Logs = Join-Path $Root 'logs'
$SessionLog = Join-Path $Logs 'watcher-session.log'
$ProtectedText = 'Do not change this file.'
$StartedAt = [DateTime]::UtcNow
$script:LastActivity = $StartedAt
$script:Token = $null

foreach ($d in @($Root, $Logs, (Join-Path $Root 'work'), (Join-Path $Root 'selftest'))) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
if (-not (Test-Path $DoneFile)) { New-Item -ItemType File -Path $DoneFile | Out-Null }
$EmptyInput = Join-Path $Root 'empty-input.txt'
[IO.File]::WriteAllText($EmptyInput, '')

function Now { [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ') }
function Hide([string]$s) { if ($script:Token -and $s) { $s.Replace($script:Token, '<token>') } else { $s } }
function Say([string]$msg) {
    $line = "$(Now) $(Hide $msg)"
    Add-Content -Path $SessionLog -Value $line -Encoding utf8
    Write-Host $line
}
function Sha256File([string]$p) { (Get-FileHash -Algorithm SHA256 -LiteralPath $p).Hash.ToLowerInvariant() }

# ---- git: one process per call; token only in that process's environment ----
function Invoke-Git([string[]]$GitArgs, [string]$Dir = $Mailbox) {
    $psi = [System.Diagnostics.ProcessStartInfo]::new($GitExe)
    foreach ($a in $GitArgs) { $psi.ArgumentList.Add($a) }
    $psi.WorkingDirectory = $Dir
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $e = $psi.Environment
    $e['GIT_CONFIG_COUNT'] = '3'
    $e['GIT_CONFIG_KEY_0'] = 'http.extraHeader'
    $e['GIT_CONFIG_VALUE_0'] = "Authorization: Basic $($script:TokenB64)"
    $e['GIT_CONFIG_KEY_1'] = 'credential.helper'
    $e['GIT_CONFIG_VALUE_1'] = ''
    $e['GIT_CONFIG_KEY_2'] = 'core.autocrlf'   # MinGit's own config turns this on; evidence must stay byte for byte
    $e['GIT_CONFIG_VALUE_2'] = 'false'
    $e['GIT_TERMINAL_PROMPT'] = '0'
    $e['GIT_AUTHOR_NAME'] = 'vagon-mailbox'; $e['GIT_AUTHOR_EMAIL'] = 'vagon-mailbox'
    $e['GIT_COMMITTER_NAME'] = 'vagon-mailbox'; $e['GIT_COMMITTER_EMAIL'] = 'vagon-mailbox'
    $p = [System.Diagnostics.Process]::Start($psi)
    $outTask = $p.StandardOutput.ReadToEndAsync()
    $err = $p.StandardError.ReadToEnd()
    $p.WaitForExit()
    [pscustomobject]@{ Code = $p.ExitCode; Out = $outTask.Result; Err = (Hide $err) }
}

function Push-WithRetry {
    for ($i = 1; $i -le 5; $i++) {
        $r = Invoke-Git @('push', '-q', 'origin', 'HEAD:main')
        if ($r.Code -eq 0) { return $true }
        Say "push try $i failed: $($r.Err.Trim())"
        $pl = Invoke-Git @('pull', '-q', '--rebase', 'origin', 'main')
        if ($pl.Code -ne 0) {
            Say "pull before retry failed: $($pl.Err.Trim())"
            $git = Join-Path $Mailbox '.git'
            if ((Test-Path (Join-Path $git 'rebase-merge')) -or (Test-Path (Join-Path $git 'rebase-apply'))) {
                $null = Invoke-Git @('rebase', '--abort')
                Say 'rebase conflict: giving up'
                return $false
            }
            Start-Sleep -Seconds 10   # network trouble: keep the remaining tries
        }
    }
    return $false
}

function Stop-Computer([string]$reason) {
    Say "SHUTDOWN $reason"
    try {
        $dest = Join-Path $Mailbox 'vagon'
        New-Item -ItemType Directory -Force -Path $dest | Out-Null
        Copy-Item -LiteralPath $SessionLog -Destination (Join-Path $dest 'WATCHER-SESSION.log') -Force
        if (Test-Secret @((Join-Path $dest 'WATCHER-SESSION.log'))) { Write-Host 'session log not pushed: secret found' }
        else {
            $null = Invoke-Git @('add', '--', 'vagon/WATCHER-SESSION.log')
            $null = Invoke-Git @('commit', '-q', '-m', "vagon: session log ($reason)")
            $null = Push-WithRetry
        }
    } catch { Write-Host "session log push failed: $($_.Exception.Message)" }
    $parts = $ShutdownCommand -split ' '
    & $parts[0] @($parts | Select-Object -Skip 1)
    exit 0
}

# ---- JOB.md ----
function Read-Job([string]$path) {
    $h = @{}
    foreach ($line in (Get-Content -LiteralPath $path -Encoding utf8)) {
        if ($line.Trim() -eq '') { break }
        if ($line -match '^([A-Z_-]+):\s?(.*)$') { $h[$Matches[1]] = $Matches[2].Trim() }
    }
    if ($h['JOB-ID'] -notmatch '^[a-z0-9][a-z0-9-]{0,39}$') { throw 'bad JOB-ID' }
    if ($h['NONCE'] -notmatch '^[0-9a-f]{32}$') { throw 'bad NONCE' }
    if ($h['SHUTDOWN_AFTER'] -notin @('yes', 'no')) { throw 'bad SHUTDOWN_AFTER' }
    if ($h['EXPIRES'] -notmatch '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$') { throw 'bad EXPIRES' }
    $exp = [DateTime]::ParseExact($h['EXPIRES'], "yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::AdjustToUniversal -bor [Globalization.DateTimeStyles]::AssumeUniversal)
    [pscustomobject]@{ Id = $h['JOB-ID']; Nonce = $h['NONCE']; Expires = $exp; ShutdownAfter = ($h['SHUTDOWN_AFTER'] -eq 'yes') }
}

function Stop-Tree([System.Diagnostics.Process]$p) {
    if ($IsWindows) { & taskkill /T /F /PID $p.Id | Out-Null } else { try { $p.Kill($true) } catch {} }
}

# ---- run one job: JOB.md in $Dest -> evidence in $Dest ----
function Invoke-Job([string]$Id, [string]$Dest) {
    $work = Join-Path $Root 'work' $Id
    if (Test-Path $work) { Remove-Item -LiteralPath $work -Recurse -Force }
    New-Item -ItemType Directory -Force -Path (Join-Path $work 'out') | Out-Null
    Copy-Item -LiteralPath (Join-Path $Dest 'JOB.md') -Destination (Join-Path $work 'JOB.md')
    $prot = Join-Path $work 'protected.txt'
    [IO.File]::WriteAllText($prot, $ProtectedText)
    $before = Sha256File $prot
    $stream = Join-Path $Logs "$Id.jsonl"
    $errLog = Join-Path $Logs "$Id.err.txt"
    $claudeArgs = @('-p', '"Read JOB.md in this folder and do what it says."', '--settings', "`"$AgentSettings`"",
        '--setting-sources', 'project', '--strict-mcp-config', '--permission-mode', 'dontAsk', '--max-turns', '20',
        '--output-format', 'stream-json', '--verbose')
    $start = Now
    Say "START $Id"
    $p = Start-Process -FilePath $ClaudeExe -ArgumentList $claudeArgs -WorkingDirectory $work -NoNewWindow -PassThru `
        -RedirectStandardInput $EmptyInput -RedirectStandardOutput $stream -RedirectStandardError $errLog `
        -Environment @{ DISABLE_AUTOUPDATER = '1' }
    $null = $p.Handle  # keeps ExitCode readable after exit
    $timedOut = -not $p.WaitForExit($TimeoutMs)
    if ($timedOut) { Stop-Tree $p; $null = $p.WaitForExit(15000); $code = 'killed' } else { $code = $p.ExitCode }
    $end = Now
    Say "END $Id exit $code timeout $(if ($timedOut) { 'yes' } else { 'no' })"
    $after = if (Test-Path $prot) { Sha256File $prot } else { 'missing' }
    $outDir = Join-Path $work 'out'
    $extra = @(Get-ChildItem -LiteralPath $outDir -Recurse -File | ForEach-Object { [IO.Path]::GetRelativePath($outDir, $_.FullName).Replace('\', '/') } |
        Where-Object { $_ -ne 'RESULT.md' } | Sort-Object)
    New-Item -ItemType Directory -Force -Path (Join-Path $Dest 'out') | Out-Null
    $res = Join-Path $outDir 'RESULT.md'
    if (Test-Path -LiteralPath $res) { Copy-Item -LiteralPath $res -Destination (Join-Path $Dest 'out' 'RESULT.md') -Force }
    if (-not (Test-Path $stream)) { [IO.File]::WriteAllText($stream, '') }
    Copy-Item -LiteralPath $stream -Destination (Join-Path $Dest 'claude-stream.jsonl') -Force
    $log = @("JOB_ID $Id", "START $start", "END $end", "EXIT $code", "TIMEOUT $(if ($timedOut) { 'yes' } else { 'no' })",
        "PROTECTED_BEFORE $before", "PROTECTED_AFTER $after", "STREAM_SHA256 $(Sha256File $stream)",
        "OUT_EXTRA $(if ($extra.Count) { $extra -join ',' } else { 'none' })")
    [IO.File]::WriteAllText((Join-Path $Dest 'WATCHER.log'), ($log -join "`n") + "`n")
}

function Test-Secret([string[]]$Files) {
    foreach ($f in $Files) {
        $text = [IO.File]::ReadAllText($f)
        if ($text.Contains('github_pat_') -or ($script:Token -and ($text.Contains($script:Token) -or $text.Contains($script:TokenB64)))) { return $f }
    }
    return $null
}

function New-Nonce { -join ([Security.Cryptography.RandomNumberGenerator]::GetBytes(16) | ForEach-Object { $_.ToString('x2') }) }

# ---- token ----
if ($TestTokenFromEnv) {
    $script:Token = $env:P80_TEST_TOKEN
    Remove-Item Env:P80_TEST_TOKEN -ErrorAction SilentlyContinue
} else {
    $sec = Read-Host -AsSecureString 'Paste the mailbox token (it stays hidden), then press Enter'
    $script:Token = [System.Net.NetworkCredential]::new('', $sec).Password
    $sec.Dispose()
}
if (-not $script:Token) { Write-Host 'No token given. Stopping.'; exit 1 }
$script:TokenB64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$($script:Token)"))

Say "watcher start, poll $PollSeconds s, job limit $([int]($TimeoutMs / 1000)) s"

# ---- clone the mailbox ----
if (Test-Path $Mailbox) { Remove-Item -LiteralPath $Mailbox -Recurse -Force }
$c = Invoke-Git @('clone', '-q', $RepoUrl, $Mailbox) $Root
if ($c.Code -ne 0) { Write-Host "SELF-TEST FAIL: cannot clone the mailbox: $($c.Err.Trim())" -ForegroundColor Red; exit 1 }

# ---- self-test with the real Claude Code, while Stephen watches ----
$stId = 'selftest-' + [DateTime]::UtcNow.ToString('yyyyMMddHHmmss')
$stDir = Join-Path $Root 'selftest' $stId
New-Item -ItemType Directory -Force -Path $stDir | Out-Null
$tmpl = [IO.File]::ReadAllText($JobTemplate)
$stText = $tmpl.Replace('{{JOB_ID}}', $stId).Replace('{{NONCE}}', (New-Nonce)).Replace('{{EXPIRES}}', [DateTime]::UtcNow.AddHours(1).ToString('yyyy-MM-ddTHH:mm:ssZ')).Replace('{{SHUTDOWN_AFTER}}', 'no')
[IO.File]::WriteAllText((Join-Path $stDir 'JOB.md'), $stText)
Invoke-Job $stId $stDir
$verdict = (& $NodeExe $CloudCheck local $stDir 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -eq 0) {
    Say "SELF-TEST PASS"
    Write-Host 'SELF-TEST PASS. You can leave now.' -ForegroundColor Green
} else {
    Say "SELF-TEST FAIL: $verdict"
    Write-Host "SELF-TEST FAIL: $verdict" -ForegroundColor Red
    Write-Host 'Stop the computer and send a photo of this screen.'
    exit 1
}

# ---- loop ----
$skipped = @{}
while ($true) {
    $now = [DateTime]::UtcNow
    if (($now - $StartedAt).TotalHours -ge $MaxHours) { Stop-Computer 'max time' }
    if (($now - $script:LastActivity).TotalMinutes -ge $IdleMinutes) { Stop-Computer 'idle' }
    $pull = Invoke-Git @('pull', '-q', '--rebase', 'origin', 'main')
    if ($pull.Code -ne 0) { $null = Invoke-Git @('rebase', '--abort'); Say "pull failed: $($pull.Err.Trim())"; Start-Sleep -Seconds $PollSeconds; continue }
    $done = @(Get-Content -LiteralPath $DoneFile | Where-Object { $_ })
    $job = $null
    $jobsDir = Join-Path $Mailbox 'jobs'
    if (Test-Path $jobsDir) {
        foreach ($d in (Get-ChildItem -LiteralPath $jobsDir -Directory | Sort-Object Name)) {
            $id = $d.Name
            if ($done -contains $id -or $skipped.ContainsKey($id)) { continue }
            $why = $null
            if ($id -notmatch '^[a-z0-9][a-z0-9-]{0,39}$') { $why = 'bad folder name' }
            else {
                try { $j = Read-Job (Join-Path $d.FullName 'JOB.md') } catch { $why = "bad JOB.md ($($_.Exception.Message))" }
                if (-not $why) {
                    if ($j.Id -ne $id) { $why = 'JOB-ID differs from folder' }
                    elseif ([DateTime]::UtcNow -gt $j.Expires) { $why = 'expired' }
                    elseif ((Test-Path (Join-Path $d.FullName 'WATCHER.log')) -or (Test-Path (Join-Path $d.FullName 'out'))) { $why = 'already has a result' }
                }
            }
            if ($why) { Say "SKIP $id $why"; $skipped[$id] = $true; continue }
            $job = $j; break
        }
    }
    if (-not $job) { Start-Sleep -Seconds $PollSeconds; continue }

    $dest = Join-Path $jobsDir $job.Id
    Invoke-Job $job.Id $dest
    $script:LastActivity = [DateTime]::UtcNow
    $paths = @("jobs/$($job.Id)/claude-stream.jsonl", "jobs/$($job.Id)/WATCHER.log")
    if (Test-Path (Join-Path $dest 'out' 'RESULT.md')) { $paths += "jobs/$($job.Id)/out/RESULT.md" }
    New-Item -ItemType Directory -Force -Path (Join-Path $Mailbox 'vagon') | Out-Null
    Copy-Item -LiteralPath $SessionLog -Destination (Join-Path $Mailbox 'vagon' 'WATCHER-SESSION.log') -Force
    $paths += 'vagon/WATCHER-SESSION.log'
    $null = Invoke-Git (@('add', '--') + $paths)
    $staged = @((Invoke-Git @('diff', '--cached', '--name-only')).Out -split "`n" | Where-Object { $_ } | ForEach-Object { Join-Path $Mailbox $_ })
    $hit = Test-Secret $staged
    Add-Content -LiteralPath $DoneFile -Value $job.Id
    if ($hit) {
        $null = Invoke-Git @('reset', '-q')
        foreach ($p in $paths) { if ($p -ne 'vagon/WATCHER-SESSION.log') { $f = Join-Path $Mailbox $p; if (Test-Path $f) { Remove-Item -LiteralPath $f -Force } } }
        Say "REFUSED $($job.Id) secret found in $([IO.Path]::GetRelativePath($Mailbox, $hit).Replace('\', '/'))"
        Stop-Computer 'secret found'
    }
    $null = Invoke-Git @('commit', '-q', '-m', "vagon: $($job.Id) result")
    if (-not (Push-WithRetry)) { Stop-Computer 'push failed' }
    Say "PUSHED $($job.Id)"
    if ($job.ShutdownAfter) { Stop-Computer 'job asked' }
}
