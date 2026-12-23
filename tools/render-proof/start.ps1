# Plan 80 A1 render proof: what each run-day line runs. Downloads the other scripts from ONE pinned commit
# into a new empty folder, stops on any download problem (never uses older copies), then does one action.
# Windows PowerShell 5.1. ASCII only.
param(
    [Parameter(Mandatory = $true)][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit,
    [Parameter(Mandatory = $true)][ValidateSet('run1', 'run2', 'summary')][string]$Action,
    [string]$Root = 'C:\p80a',
    [string]$Editor = 'C:\Users\Administrator\Epic Games\UE_5.9\Engine\Binaries\Win64\UnrealEditor-Cmd.exe',
    [string]$UProject = 'C:/p78/nyc-explorer-main/tools/unreal/Plan78/Plan78.uproject',
    [string]$Gpu = 'A10G',
    [int]$MinuteSeconds = 60,
    [int]$KillMinutes = 10,
    [switch]$NoShutdown,
    [switch]$NoWindow
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$files = @('render.ps1', 'render.py', 'check.ps1', 'pixelcheck.cs', 'summary.ps1')
$base = 'https://raw.githubusercontent.com/Stephen-Ch/nyc-explorer/' + $Commit + '/tools/render-proof/'
$get = Join-Path $Root ('get-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + (Get-Random -Minimum 10000 -Maximum 99999))
try {
    New-Item -ItemType Directory -Path $get | Out-Null
    foreach ($f in $files) {
        $dst = Join-Path $get $f
        Invoke-WebRequest -UseBasicParsing -Uri ($base + $f) -OutFile $dst -ErrorAction Stop
        if (-not (Test-Path -LiteralPath $dst) -or (Get-Item -LiteralPath $dst).Length -eq 0) { throw ('empty download: ' + $f) }
    }
} catch {
    Write-Host ('DOWNLOAD FAILED: ' + $_.Exception.Message + '. Nothing was run.') -ForegroundColor Red
    Write-Host 'Click "Stop Computer" on app.vagon.io, check it says the computer is off, and tell Claude.'
    exit 2
}
Write-Host ('DOWNLOAD OK: commit ' + $Commit + ' into ' + $get) -ForegroundColor Green

# Backstop: Windows shuts itself down even if nobody clicks Stop Computer.
# 1190 means a shutdown is already scheduled (line pasted again, or line 3 before the run 1 timer fires): fine.
if (-not $NoShutdown) {
    if ($Action -eq 'summary') { $t = 900; $what = '15 minutes' } else { $t = 4200; $what = '70 minutes' }
    if ($Action -ne 'run2') {
        & shutdown.exe /s /t $t /c ('Render proof backstop: Windows shuts down ' + $what + ' after this line.')
        if ($LASTEXITCODE -eq 1190) { Write-Host 'SHUTDOWN TIMER OK (one was already set).' -ForegroundColor Green }
        elseif ($LASTEXITCODE -ne 0) {
            Write-Host ('SHUTDOWN TIMER FAILED (code ' + $LASTEXITCODE + '). Nothing was run.') -ForegroundColor Red
            Write-Host 'Click "Stop Computer" on app.vagon.io, check it says the computer is off, and tell Claude.'
            exit 3
        }
        else { Write-Host ('SHUTDOWN TIMER OK (Windows shuts down ' + $what + ' from now).') -ForegroundColor Green }
    }
}

$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if ($Action -eq 'summary') {
    $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $get 'summary.ps1'), '-Root', $Root, '-Gpu', $Gpu)
    if ($NoWindow) { $a += '-NoWindow' }
} else {
    $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $get 'render.ps1'), '-Root', $Root, '-Kind', $Action,
        '-Editor', $Editor, '-UProject', $UProject, '-Gpu', $Gpu, '-MinuteSeconds', $MinuteSeconds, '-KillMinutes', $KillMinutes)
    if ($NoWindow) { $a += '-NoOpen' }
}
& $ps @a
exit $LASTEXITCODE
