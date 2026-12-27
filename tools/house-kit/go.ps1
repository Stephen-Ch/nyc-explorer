# One start line per session: powershell -executionpolicy bypass -file \kit\go.ps1 s1      (then s2, s3; s4 is the light test; s5 and s6 draw the 250; u1 draws one view of the whole square)
# First a separate Windows deadline that nothing cancels, read back; only then the typed timer is cleared; only then any work.
# Windows PowerShell 5.1, ASCII only.
param(
    [Parameter(Mandatory = $true, Position = 0)][ValidateSet('s1', 's2', 's3', 's4', 's5', 's6', 'u1')][string]$Stage,
    [int]$Limit = 0,                                  # minutes from power-on; 0 = the plan's own limit for this session
    [string]$DeadlineCommand = 'shutdown.exe',
    [string]$DeadlineArguments = '/s /f /t 0',
    [datetime]$PowerOn = [datetime]::MinValue
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'              # downloads are many times slower with the progress bar
$root = Split-Path -Parent $PSCommandPath
$log = Join-Path $root 'go.log'
function L($m) { $s = (Get-Date -Format 's') + ' ' + $m; Write-Host $s; Add-Content -LiteralPath $log -Value $s -Encoding ascii }
function Stop-Here($m) { L ('STOP: ' + $m + '. Nothing was run. The typed timer still stands.'); exit 1 }

if ($Limit -eq 0) { $Limit = @{ s1 = 25; s2 = 35; s3 = 75; s4 = 30; s5 = 72; s6 = 72; u1 = 60 }[$Stage] }
if ($Limit -gt 75) { Stop-Here 'the limit may not be over 75 minutes' }
$now = Get-Date
$boot = $PowerOn
if ($boot -eq [datetime]::MinValue) { $boot = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime }
$when = $boot.AddMinutes($Limit)
if ($boot -gt $now.AddMinutes(1)) { Stop-Here ('Windows says it was started in the future, ' + $boot.ToString('s')) }
if ($when -lt $now.AddMinutes(10)) { Stop-Here ('Windows has been on since ' + $boot.ToString('s') + ', under 10 minutes of the limit are left') }

# ---- the deadline: a scheduled task of its own, run by the system, not tied to any window
$name = 'kit-deadline'
$mark = 'power-on ' + $boot.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
try {
    # a second start line in the same power-on may bring the deadline forward, never push it back
    $old = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    if ($old -and $old.Description -match '^power-on (.+)$') {
        $oldBoot = [datetime]::Parse($Matches[1], [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
        $oldNext = (Get-ScheduledTaskInfo -TaskName $name).NextRunTime
        if ([math]::Abs(($oldBoot - $boot.ToUniversalTime()).TotalMinutes) -lt 3 -and $oldNext -and $oldNext -lt $when) { $when = $oldNext; L 'an earlier deadline from this power-on is kept' }
    }
    $act = New-ScheduledTaskAction -Execute $DeadlineCommand -Argument $DeadlineArguments
    $tri = New-ScheduledTaskTrigger -Once -At $when
    $tri.StartBoundary = $when.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    $who = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Priority 1
    Register-ScheduledTask -TaskName $name -Action $act -Trigger $tri -Principal $who -Settings $set -Description $mark -Force | Out-Null
    $task = Get-ScheduledTask -TaskName $name
    $next = (Get-ScheduledTaskInfo -TaskName $name).NextRunTime
} catch { Stop-Here ('the deadline could not be set: ' + $_.Exception.Message) }
if ($task.State -ne 'Ready' -or $null -eq $next -or [math]::Abs(($next - $when).TotalSeconds) -gt 5 -or $task.Actions[0].Execute -ne $DeadlineCommand) { Stop-Here 'the deadline did not read back' }
L ('DEADLINE OK: Windows shuts down at ' + $next.ToString('s') + ', ' + $Limit + ' minutes after power-on. Nothing cancels it.')
$ErrorActionPreference = 'Continue'
& shutdown.exe /a 2>$null
L ('typed timer cleared (code ' + $LASTEXITCODE + '; 1116 means there was none)')
$ErrorActionPreference = 'Stop'

# ---- Python and Blender's package, exact versions by hash, once
$code = 1
try {
$kit = Join-Path $root ((Get-Content -LiteralPath (Join-Path $root 'version.txt') -TotalCount 1).Trim())
$py = Join-Path $root 'python\tools\python.exe'
$ok = Join-Path $root 'python\ready.txt'
if (-not (Test-Path -LiteralPath $ok)) {
    $t = Get-Date
    $zip = Join-Path $root 'python.zip'
    Invoke-WebRequest -UseBasicParsing -Uri 'https://api.nuget.org/v3-flatcontainer/python/3.13.17/python.3.13.17.nupkg' -OutFile $zip
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne 'DCE409744B088F94C6E37BA41F8100C384C27E029E843237364C602D30D475E5') { throw 'Python has the wrong hash' }
    Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $root 'python') -Force
    $ErrorActionPreference = 'Continue'
    & $py -m ensurepip 2>&1 | Out-Null
    & $py -m pip install --no-cache-dir --disable-pip-version-check --only-binary=:all: --require-hashes -r (Join-Path $kit 'requirements-windows.txt') 2>&1 | ForEach-Object { '' + $_ } | Select-Object -Last 3 | ForEach-Object { L ('pip: ' + $_) }
    & $py -c "import bpy, PIL; print(bpy.app.version_string)" 2>&1 | ForEach-Object { '' + $_ } | Tee-Object -Variable seen | Out-Null
    $good = $LASTEXITCODE -eq 0
    $ErrorActionPreference = 'Stop'
    if (-not $good) { throw ('Blender does not load: ' + ($seen -join ' ')) }
    Set-Content -LiteralPath $ok -Value ($seen -join ' ') -Encoding ascii
    L ('PYTHON AND BLENDER ' + ($seen -join ' ') + ' ready in ' + [math]::Round(((Get-Date) - $t).TotalSeconds) + ' s')
}
$epoch = [math]::Round(($when.ToUniversalTime() - [datetime]'1970-01-01').TotalSeconds)
$ErrorActionPreference = 'Continue'
& $py (Join-Path $kit 'go.py') $Stage --deadline $epoch --root $root
$code = $LASTEXITCODE
} catch { L ('STOP: ' + $_.Exception.Message) }
L ('GO ' + $Stage + ' ended with ' + $code)
# go.py orders the shutdown itself; this is for the case that it never got that far. 1190 = already ordered.
if ($Stage -ne 's1') {
    $ErrorActionPreference = 'Continue'
    & shutdown.exe /s /f /t 60 2>$null
    L ('shutdown ordered (code ' + $LASTEXITCODE + '; 1190 means it was already)')
}
exit $code
