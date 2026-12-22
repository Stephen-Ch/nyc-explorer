# Plan 80 A1 render proof: one run (run1 = no delay, run2 = 8-minute delay so Stephen can close the Vagon tab).
# Started by start.ps1. The visible window only shows the log; the work runs in a separate minimized
# PowerShell (so a click in the visible window, which pauses PowerShell, cannot stop the job).
# Windows PowerShell 5.1. ASCII only.
param(
    [Parameter(Mandatory = $true)][string]$Root,
    [Parameter(Mandatory = $true)][ValidateSet('run1', 'run2')][string]$Kind,
    [Parameter(Mandatory = $true)][string]$Editor,
    [Parameter(Mandatory = $true)][string]$UProject,
    [int]$MinuteSeconds = 60,
    [int]$KillMinutes = 10,
    [string]$Gpu = 'A10G',
    [string]$Worker = '',
    [string]$RunDir = '',
    [switch]$NoOpen
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'  # a new powershell.exe does not inherit this; internet time needs it
. (Join-Path $PSScriptRoot 'check.ps1')
$WaitMinutes = 8

if (-not $Worker) {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $run = Join-Path $Root ('run-' + $stamp + '-' + $Kind)
    New-Item -ItemType Directory -Path $run | Out-Null
    $argLine = ('-NoProfile -ExecutionPolicy Bypass -File "{0}" -Worker yes -RunDir "{1}" -Root "{2}" -Kind {3} -Editor "{4}" -UProject "{5}" -MinuteSeconds {6} -KillMinutes {7} -Gpu {8}' -f `
        $PSCommandPath, $run, $Root, $Kind, $Editor, $UProject, $MinuteSeconds, $KillMinutes, $Gpu)
    $p = Start-Process -FilePath 'powershell.exe' -ArgumentList $argLine -WindowStyle Minimized -PassThru
    Write-Host ('Started ' + $Kind + '. Log: ' + $run + '\render.log')
    Write-Host 'This window only shows the log. Times are this computer''s clock.'
    $log = Join-Path $run 'render.log'
    $shown = 0
    $endLine = $null
    $exitSeen = 0
    while ($true) {
        Start-Sleep -Seconds 2
        if (Test-Path -LiteralPath $log) {
            $lines = @(Get-Content -LiteralPath $log)
            for ($i = $shown; $i -lt $lines.Count; $i++) {
                $l = $lines[$i]
                $c = 'Gray'
                if ($l -match 'WAITING') { $c = 'Yellow' }
                elseif ($l -match 'PASS') { $c = 'Green' }
                elseif ($l -match 'FAIL|ERROR|KILL') { $c = 'Red' }
                Write-Host $l -ForegroundColor $c
                if ($l -match 'RUN END (PASS|FAIL)') { $endLine = $l }
            }
            $shown = $lines.Count
        }
        if ($endLine) { break }
        if ($p.HasExited) {
            $exitSeen++
            if ($exitSeen -ge 3) { Write-Host 'RUN END FAIL: the worker stopped without finishing.' -ForegroundColor Red; exit 1 }
        }
    }
    # Fix 1, P3: after run 1, show the main picture so the screenshot Stephen sends includes it.
    $view = Join-Path $run 'view.png'
    if ($Kind -eq 'run1' -and (Test-Path -LiteralPath $view)) {
        Write-Host ('PICTURE ' + $view + ' sha256 ' + (Get-FileHash -Algorithm SHA256 -LiteralPath $view).Hash.ToLowerInvariant())
        if (-not $NoOpen) {
            try { Start-Process -FilePath 'mspaint.exe' -ArgumentList ('"' + $view + '"') -ErrorAction Stop }
            catch { try { Start-Process -FilePath $view -ErrorAction Stop } catch { Write-Host 'Could not open the picture; that is fine.' } }
        }
    }
    if ($endLine -match 'RUN END PASS') {
        Write-Host ('RENDER PASS (' + $Kind + ')') -ForegroundColor Green
        if ($Kind -eq 'run1') { Write-Host 'Send Claude a screenshot of this window.' }
        exit 0
    }
    Write-Host ('RENDER FAIL (' + $Kind + ')') -ForegroundColor Red
    Write-Host 'Click "Stop Computer" on app.vagon.io, check it says the computer is off, and tell Claude.'
    exit 1
}

# ---------------- worker ----------------
$log = Join-Path $RunDir 'render.log'
function L([string]$m) {
    $line = (Get-Date).ToString('o') + ' ' + $m
    for ($k = 1; $k -le 10; $k++) {
        try { Add-Content -LiteralPath $log -Value $line -Encoding ASCII -ErrorAction Stop; return }
        catch { Start-Sleep -Milliseconds 200 }
    }
}
# Internet time (Date header), so a paused machine whose clock did not move cannot fake run 2 timing.
# The fetching rules live in check.ps1 (Get-NetTime) so the tests can reach them.
$script:lastNet = $null
function L-NetTime([string]$Tag) {
    $r = Get-NetTime -Urls @('https://github.com/', 'https://www.microsoft.com/', 'https://github.com/') -Last $script:lastNet
    foreach ($x in $r.Notes) { L ('NETTIME ' + $x) }
    if ($r.Time) { $script:lastNet = $r.Time; L ('NETTIME ' + $Tag + ' ' + $r.Time.ToUniversalTime().ToString('o')) }
    else { L ('NETTIME ' + $Tag + ' not available') }
}
# Bytes this machine has sent: the Vagon video stream should drop a lot once the tab is closed (shown, not judged).
function L-NetSent([string]$Tag) {
    try {
        $sum = 0; foreach ($a in (Get-NetAdapterStatistics -ErrorAction Stop)) { $sum += [int64]$a.SentBytes }
        L ('NETSENT ' + $Tag + ' ' + $sum)
    } catch { L ('NETSENT ' + $Tag + ' not available') }
}
function Stop-Tree($proc) {
    try { & taskkill.exe /T /F /PID $proc.Id 2>&1 | Out-Null } catch { }
    $null = $proc.WaitForExit(30000)
    if (-not $proc.HasExited) { try { $proc.Kill() } catch { }; $null = $proc.WaitForExit(10000) }
}
function New-Nonce {
    $b = New-Object byte[] 16
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    -join ($b | ForEach-Object { $_.ToString('x2') })
}

function Invoke-Attempt([string]$Dir, [string]$Mode, [string]$Method, [string]$Nonce, [int]$N) {
    New-Item -ItemType Directory -Path $Dir | Out-Null
    $py = (Join-Path $PSScriptRoot 'render.py') -replace '\\', '/'
    $d = $Dir -replace '\\', '/'
    $up = $UProject -replace '\\', '/'
    $a = ('"{0}" -ExecutePythonScript="{1} --dir {2} --name out --nonce {3} --method {4}" -unattended -nosplash -stdout -ABSLOG="{2}/engine.log"' -f $up, $py, $d, $Nonce, $Method)
    if ($Mode -eq 'offscreen') { $a += ' -RenderOffscreen' }
    L ('ATTEMPT ' + $N + ' ' + $Mode + ' START')
    L ('COMMAND "' + $Editor + '" ' + $a)
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Editor
    $psi.Arguments = $a
    $psi.UseShellExecute = $false
    $psi.WorkingDirectory = $Dir
    $proc = [System.Diagnostics.Process]::Start($psi)
    $killed = $false
    $pyLog = Join-Path $Dir 'py.log'
    $doneSeen = $null
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $beat = 0
    while (-not $proc.WaitForExit(2000)) {
        $el = $sw.Elapsed.TotalSeconds
        if ([int][Math]::Floor($el / $MinuteSeconds) -gt $beat) {
            $beat++
            L ('HEARTBEAT unreal minute ' + $beat)
            L-NetSent ('unreal minute ' + $beat)
        }
        if (-not $doneSeen -and (Test-Path -LiteralPath $pyLog)) {
            try { if (Select-String -LiteralPath $pyLog -SimpleMatch -Pattern ('RENDER DONE ' + $Nonce) -Quiet) { $doneSeen = $el } } catch { }
        }
        if ($doneSeen -and ($el - $doneSeen) -ge 20) {
            L 'CLOSE editor still open 20 s after RENDER DONE'
            Stop-Tree $proc
            $killed = $true
            break
        }
        if ($el -ge $KillMinutes * $MinuteSeconds) {
            L ('KILL time limit ' + $KillMinutes + ' minutes')
            Stop-Tree $proc
            $killed = $true
            break
        }
    }
    $code = 'unknown'
    if ($proc.HasExited) { $code = $proc.ExitCode }
    L ('EDITOR EXIT ' + $code + $(if ($killed) { ' (killed)' } else { '' }))
    $r = Test-Attempt -Dir $Dir -Nonce $Nonce -Gpu $Gpu
    L ('METHOD ' + $(if ($r.Method) { $r.Method } else { 'unknown' }))
    foreach ($img in $r.Images) { L ('IMAGE ' + $img.Role + ' ' + $img.Name + ' ' + $img.Note) }
    foreach ($dg in $r.Diags) { L ('DIAG ' + $dg.Role + ' ' + $dg.State + '; ' + $dg.ClearNote + '; ' + $dg.Note) }
    foreach ($x in (Get-Diagnosis $r)) { L $x }
    foreach ($x in $r.Reasons) { L ('CHECK ' + $x) }
    L ('ATTEMPT ' + $N + ' ' + $Mode + ' ' + $(if ($r.Pass) { 'PASS' } else { 'FAIL' }))
    return $r
}

try {
    Import-PixelCheck
    $nonce = New-Nonce
    Set-Content -LiteralPath (Join-Path $RunDir 'nonce.txt') -Value $nonce -Encoding ASCII
    L ('RUN ' + $Kind + ' nonce ' + $nonce)
    L ('MINUTE ' + $MinuteSeconds + ' s')
    $modes = @('offscreen', 'onscreen')
    $method = 'auto'
    if ($Kind -eq 'run1') {
        # Fix 1, C5: print the evidence of the newest earlier run 1 still on disk (free, about a second).
        try {
            $old = Get-ChildItem -LiteralPath $Root -Directory -Filter 'run-*-run1' | Where-Object { $_.FullName -ne $RunDir } | Sort-Object Name -Descending | Select-Object -First 1
            if ($old) {
                $oa = Join-Path $old.FullName 'a1'
                $opy = Join-Path $oa 'py.log'
                if (Test-Path -LiteralPath $opy) {
                    $hs = @(Get-Content -LiteralPath $opy | Where-Object { $_ -match ' FILE \S+ ([0-9a-f]{64})' } | ForEach-Object { $Matches[1] })
                    L ('OLD ' + $old.Name + ' FILE lines ' + $hs.Count + ', distinct hashes ' + @($hs | Sort-Object -Unique).Count)
                }
                $oeng = Join-Path $oa 'engine.log'
                if (Test-Path -LiteralPath $oeng) {
                    foreach ($pat in @('SceneCapture', 'Exposure', 'LogPython: Error')) {
                        foreach ($x in @(Select-String -LiteralPath $oeng -Pattern $pat | Select-Object -First 5)) { L ('OLD engine.log ' + $x.Line.Trim()) }
                    }
                }
                foreach ($nm in @('out_0.png', 'cap\main.png')) {
                    $op = Join-Path $oa $nm
                    if (Test-Path -LiteralPath $op) { L ('OLD ' + $nm + ' ' + ([RenderProof.PixelCheck]::Check($op)).ToString()); break }
                }
            }
        } catch { L ('OLD evidence not readable: ' + $_.Exception.Message) }
    }
    if ($Kind -eq 'run2') {
        $since = (Get-Date).AddHours(-3)
        $r1 = Get-ChildItem -LiteralPath $Root -Directory -Filter 'run-*-run1' | Where-Object { $_.CreationTime -ge $since } | Sort-Object Name -Descending | Select-Object -First 1
        if (-not $r1) { L 'NO RUN 1 FOLDER FROM THE LAST 3 HOURS'; L 'RUN END FAIL'; exit 1 }
        $mf = Join-Path $r1.FullName 'mode.txt'
        if (-not (Test-Path -LiteralPath $mf)) { L ('NEWEST RUN 1 HAS NO mode.txt (it did not pass): ' + $r1.Name); L 'RUN END FAIL'; exit 1 }
        $mt = Get-Content -LiteralPath $mf
        $mode = ($mt | Where-Object { $_ -like 'mode=*' } | Select-Object -First 1) -replace '^mode=', ''
        $method = ($mt | Where-Object { $_ -like 'method=*' } | Select-Object -First 1) -replace '^method=', ''
        if ($mode -notin @('offscreen', 'onscreen') -or $method -notin @('capture', 'every')) { L ('BAD mode.txt in ' + $r1.Name); L 'RUN END FAIL'; exit 1 }
        L ('MODE ' + $mode + ' method ' + $method + ' from ' + $r1.Name)
        $modes = @($mode)
        L-NetSent 'before waiting'
        L ('WAITING ' + $WaitMinutes + ' minutes. Close the Vagon tab now.')
        L-NetTime 'waiting'
        for ($i = 1; $i -le $WaitMinutes; $i++) { Start-Sleep -Seconds $MinuteSeconds; L ('HEARTBEAT waiting minute ' + $i); L-NetSent ('waiting minute ' + $i) }
    }
    L 'START'
    if ($Kind -eq 'run2') { L-NetTime 'start' }
    try {
        $smiExe = 'nvidia-smi.exe'
        if (-not (Get-Command $smiExe -ErrorAction SilentlyContinue)) { $smiExe = 'C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe' }
        $smi = & $smiExe --query-gpu=name,driver_version,display_mode,display_active,utilization.gpu --format=csv,noheader 2>&1
        L ('NVIDIA-SMI ' + (($smi | Out-String).Trim() -replace '\s+', ' '))
    } catch { L 'NVIDIA-SMI not available' }
    try {
        foreach ($v in (Get-CimInstance Win32_VideoController)) {
            L ('DISPLAY ' + $v.Name + ' ' + $v.CurrentHorizontalResolution + 'x' + $v.CurrentVerticalResolution + ' status=' + $v.Status)
        }
    } catch { L 'DISPLAY list not available' }
    try { L ('SESSIONS ' + ((& query.exe user 2>&1 | Out-String).Trim() -replace '\s+', ' ')) } catch { L 'SESSIONS not available' }
    if (-not (Test-Path -LiteralPath $UProject)) { L ('NO PROJECT ' + $UProject); L 'RUN END FAIL'; exit 1 }
    if (-not (Test-Path -LiteralPath $Editor)) { L ('NO EDITOR ' + $Editor); L 'RUN END FAIL'; exit 1 }
    $n = 0
    $passed = $null
    $last = $null
    foreach ($m in $modes) {
        $n++
        $last = Invoke-Attempt -Dir (Join-Path $RunDir ('a' + $n)) -Mode $m -Method $method -Nonce $nonce -N $n
        if ($last.Pass) { $passed = $m; break }
    }
    if ($last -and $last.Best -and (Test-Path -LiteralPath $last.Best.Path)) {
        try { [RenderProof.PixelCheck]::SaveOpaque($last.Best.Path, (Join-Path $RunDir 'view.png')); L ('VIEW ' + $last.Best.Name + ' -> view.png') }
        catch { L ('VIEW not saved: ' + $_.Exception.Message) }
    }
    if ($passed -and $Kind -eq 'run1') {
        Set-Content -LiteralPath (Join-Path $RunDir 'mode.txt') -Value @(('nonce=' + $nonce), ('mode=' + $passed), ('method=' + $last.Method)) -Encoding ASCII
        L ('MODE SAVED ' + $passed + ' method ' + $last.Method)
    }
    if ($Kind -eq 'run2') { L-NetTime 'end' }
    if ($passed) { L 'RUN END PASS' } else { L 'RUN END FAIL' }
} catch {
    L ('ERROR ' + $_.Exception.Message)
    L 'RUN END FAIL'
    exit 1
}
