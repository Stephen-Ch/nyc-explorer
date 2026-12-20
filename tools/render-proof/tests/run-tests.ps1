# Plan 80 A1 R0 tests. Runs on GitHub Actions windows-2025 in Windows PowerShell 5.1.
# The run-day path is tested from the real download: bootline.txt -> start.ps1 -> the other files, all
# fetched from raw.githubusercontent.com at the pushed commit (not from the checked-out copy).
param([Parameter(Mandatory = $true)][string]$Commit)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$rp = Split-Path $here -Parent
$T = Join-Path $(if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }) ('rp-' + (Get-Random))
New-Item -ItemType Directory -Path $T | Out-Null
$script:pass = 0; $script:fail = 0
function Check([bool]$ok, [string]$name) {
    if ($ok) { $script:pass++; Write-Host ('ok   ' + $name) -ForegroundColor Green }
    else { $script:fail++; Write-Host ('FAIL ' + $name) -ForegroundColor Red }
}
Write-Host ('PowerShell ' + $PSVersionTable.PSVersion + ', commit ' + $Commit + ', temp ' + $T)
Check ($PSVersionTable.PSVersion.Major -eq 5) 'runs in Windows PowerShell 5.1'

# ---- static checks ----
$bad = @()
foreach ($f in Get-ChildItem -LiteralPath $rp -Recurse -File) {
    $bytes = [IO.File]::ReadAllBytes($f.FullName)
    if ($bytes | Where-Object { $_ -gt 127 } | Select-Object -First 1) { $bad += $f.Name }
    if ($f.Extension -in @('.ps1', '.py', '.cs', '.txt', '.md', '.yml') -and ($bytes -contains 13)) { $bad += ($f.Name + ' (CRLF)') }
}
Check ($bad.Count -eq 0) ('all files ASCII with LF endings ' + ($bad -join ', '))
$py = Get-Command python -ErrorAction SilentlyContinue
if ($py) {
    & python -c "import ast,sys; ast.parse(open(sys.argv[1]).read())" (Join-Path $rp 'render.py')
    Check ($LASTEXITCODE -eq 0) 'render.py parses'
}

# ---- fake editor and project ----
New-Item -ItemType Directory -Path (Join-Path $T 'Epic Games') | Out-Null
$fake = Join-Path $T 'Epic Games\FakeEditor.exe'
Add-Type -TypeDefinition (Get-Content -Raw -LiteralPath (Join-Path $here 'FakeEditor.cs')) -ReferencedAssemblies System.Drawing -OutputAssembly $fake -OutputType ConsoleApplication
New-Item -ItemType Directory -Path (Join-Path $T 'proj') | Out-Null
$uproject = Join-Path $T 'proj\Plan78.uproject'
Set-Content -LiteralPath $uproject -Value '{}' -Encoding ASCII
$boot = (Get-Content -Raw -LiteralPath (Join-Path $rp 'bootline.txt')).Trim()

function Boot([string]$Root, [string]$Action, [string]$Extra, [string]$Sha = $Commit) {
    $line = $boot.Replace('{SHA}', $Sha).Replace('{ROOT}', $Root).Replace('{ACTION}', $Action).Replace('{EXTRA}', $Extra)
    $out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -Command $line 2>&1 | Out-String
    Write-Host $out
    return $out
}
function Extra([string]$Root, [int]$Kill = 2, [int]$Sec = 2) {
    ' -Root ' + $Root + ' -Editor ''' + $fake + ''' -UProject ' + $uproject + ' -NoShutdown -NoWindow -MinuteSeconds ' + $Sec + ' -KillMinutes ' + $Kill
}
function RunDir([string]$Root, [string]$Kind) { Get-ChildItem -LiteralPath $Root -Directory -Filter ('run-*-' + $Kind) | Sort-Object Name -Descending | Select-Object -First 1 }

# T1 good run 1 through the real download
$R1 = Join-Path $T 'r1'
$env:FAKE_MODE = 'good'
$o = Boot $R1 'run1' (Extra $R1)
Check ($o -match 'DOWNLOAD OK') 'T1 download from the pinned commit'
Check ($o -match 'RENDER PASS \(run1\)') 'T1 run 1 PASS'
$d1 = RunDir $R1 'run1'
$cl = Get-Content -Raw -LiteralPath (Join-Path $d1.FullName 'a1\fake-cmdline.txt')
Check ($cl -match '-ExecutePythonScript="[^"]*/get-[^"/]*/render\.py --dir [^"]*/a1 --name out --nonce [0-9a-f]{32}"') 'T1 raw command line: quote right after =, dir and nonce inside, script from the new get folder'
Check ($cl -match '-ABSLOG="[^"]*/a1/engine\.log"') 'T1 raw command line: -ABSLOG into the attempt folder'
Check ($cl -match '-RenderOffscreen') 'T1 first attempt uses -RenderOffscreen'
$mode = Get-Content -LiteralPath (Join-Path $d1.FullName 'mode.txt')
Check (($mode -contains 'mode=offscreen') -and (($mode | Where-Object { $_ -like 'nonce=*' }) -eq ('nonce=' + (Get-Content (Join-Path $d1.FullName 'nonce.txt'))))) 'T1 mode.txt written with run 1 nonce'

# T2 run 2 after it, shortened minutes
$o = Boot $R1 'run2' (Extra $R1)
Check ($o -match 'RENDER PASS \(run2\)') 'T2 run 2 PASS'
$d2 = RunDir $R1 'run2'
$rl = Get-Content -LiteralPath (Join-Path $d2.FullName 'render.log')
Check (@($rl | Where-Object { $_ -match 'HEARTBEAT waiting minute' }).Count -eq 8) 'T2 eight waiting heartbeats'
Check ((@($rl | Where-Object { $_ -match ' WAITING 8 minutes' }).Count -eq 1) -and (@($rl | Where-Object { $_ -match '^\S+ START$' }).Count -eq 1)) 'T2 WAITING then START logged'
Check (@($rl | Where-Object { $_ -match 'MODE offscreen from run-' }).Count -eq 1) 'T2 run 2 reuses run 1 mode'
Check (-not (Test-Path (Join-Path $d2.FullName 'a2'))) 'T2 run 2 makes no retry'
Check ((@($rl | Where-Object { $_ -match ' NETTIME (waiting|start|end) \d' }).Count -eq 3) -and (@($rl | Where-Object { $_ -match ' NETSENT waiting minute 8 \d+$' }).Count -eq 1)) 'T2 internet time and sent bytes logged'

# T3 summary on that folder (no window)
$o = Boot $R1 'summary' (' -Root ' + $R1 + ' -NoWindow -NoShutdown')
Check ($o -match 'RESULT  run 1: PASS') 'T3 summary run 1 PASS'
Check (($o -match 'shortened test minutes') -and ($o -match 'run 2 \(after you closed the tab\): FAIL')) 'T3 summary refuses shortened minutes for run 2'
Check (Test-Path (Join-Path $d1.FullName 'view.png')) 'T3 opaque view.png saved'
Check ($o -match 'internet time: START') 'T3 run 2 timing also checked against internet time'

# T4 retry without -RenderOffscreen
$R2 = Join-Path $T 'r2'
$env:FAKE_MODE = 'black_offscreen'
$o = Boot $R2 'run1' (Extra $R2)
$d = RunDir $R2 'run1'
Check ($o -match 'RENDER PASS \(run1\)') 'T4 run 1 PASS after retry'
Check ((Get-Content (Join-Path $d.FullName 'mode.txt')) -contains 'mode=onscreen') 'T4 mode.txt says onscreen'
Check (-not ((Get-Content -Raw (Join-Path $d.FullName 'a2\fake-cmdline.txt')) -match '-RenderOffscreen')) 'T4 retry has no -RenderOffscreen'

# T5 both attempts fail
$R3 = Join-Path $T 'r3'
$env:FAKE_MODE = 'black'
$o = Boot $R3 'run1' (Extra $R3)
Check ($o -match 'RENDER FAIL \(run1\)') 'T5 all-black run 1 FAIL'
Check (-not (Test-Path (Join-Path (RunDir $R3 'run1').FullName 'mode.txt'))) 'T5 no mode.txt after a failed run 1'

# T6 run 2 when the newest run 1 failed
$env:FAKE_MODE = 'good'
$o = Boot $R3 'run2' (Extra $R3)
Check (($o -match 'RENDER FAIL \(run2\)') -and ($o -match 'NO mode.txt')) 'T6 run 2 refuses when run 1 did not pass'

# T7 run 2 with no run 1 at all
$R4 = Join-Path $T 'r4'
$o = Boot $R4 'run2' (Extra $R4)
Check (($o -match 'RENDER FAIL \(run2\)') -and ($o -match 'NO RUN 1 FOLDER')) 'T7 run 2 refuses with no run 1'

# T8 hang: time limit kills the editor
$R5 = Join-Path $T 'r5'
$env:FAKE_MODE = 'hang'
$o = Boot $R5 'run1' (Extra $R5 1 5)
Check ($o -match 'RENDER FAIL \(run1\)') 'T8 hung editor gives FAIL'
Check ((Get-Content -Raw (Join-Path (RunDir $R5 'run1').FullName 'render.log')) -match 'KILL time limit') 'T8 time limit kill logged'
Start-Sleep -Seconds 2
Check (-not (Get-Process -Name FakeEditor -ErrorAction SilentlyContinue)) 'T8 no editor process left'

# T8b editor stuck after RENDER DONE: closed 20 s later, child process too, run still passes
$R7 = Join-Path $T 'r7'
$env:FAKE_MODE = 'linger'
$sw = [Diagnostics.Stopwatch]::StartNew()
$o = Boot $R7 'run1' (Extra $R7 5 20)
$sw.Stop()
Check ($o -match 'RENDER PASS \(run1\)') 'T8b lingering editor: run 1 PASS'
Check (((Get-Content -Raw (Join-Path (RunDir $R7 'run1').FullName 'render.log')) -match 'CLOSE editor still open 20 s after RENDER DONE') -and $sw.Elapsed.TotalSeconds -lt 75) 'T8b editor closed about 20 s after RENDER DONE, not at the time limit'
Start-Sleep -Seconds 2
Check (-not (Get-Process -Name FakeEditor, PING -ErrorAction SilentlyContinue)) 'T8b no editor or child process left'
$env:FAKE_MODE = 'good'

# T9 download failures never run anything
$R6 = Join-Path $T 'r6'
$env:FAKE_MODE = 'good'
$o = Boot $R6 'run1' (Extra $R6) ('0' * 40)
Check (($o -match 'DOWNLOAD FAILED') -and -not (Get-ChildItem -LiteralPath $R6 -Directory -Filter 'run-*' -ErrorAction SilentlyContinue)) 'T9 bad commit in the line: nothing runs'
$o = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $rp 'start.ps1') -Commit ('f' * 40) -Action run1 -Root $R6 -Editor $fake -UProject $uproject -NoShutdown 2>&1 | Out-String
Check (($o -match 'DOWNLOAD FAILED') -and -not (Get-ChildItem -LiteralPath $R6 -Directory -Filter 'run-*' -ErrorAction SilentlyContinue)) 'T9 start.ps1 with missing files: nothing runs'

# ---- R3 rule cases (check.ps1 from this commit's checkout; the same file the download fetched) ----
. (Join-Path $rp 'check.ps1')
Import-PixelCheck
Add-Type -AssemblyName System.Drawing
$nonce = 'abcdef0123456789abcdef0123456789'
function Pic([string]$Path, [string]$Kind) {
    $w = 1280; $h = 720
    if ($Kind -eq 'tiny') { $w = 1; $h = 1 }
    $b = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($b)
    $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
    $rnd = New-Object System.Random(3)
    for ($y = 0; $y -lt $h; $y += 8) {
        for ($x = 0; $x -lt $w; $x += 8) {
            switch ($Kind) {
                'black' { $c = [System.Drawing.Color]::FromArgb(255, 0, 0, 0) }
                'flat' { $c = [System.Drawing.Color]::FromArgb(255, 128, 128, 128) }
                default { $v = $rnd.Next(40, 230); $c = [System.Drawing.Color]::FromArgb(255, $v, [int]($v * 0.9), [int]($x * 200 / $w) + 20) }
            }
            $br = New-Object System.Drawing.SolidBrush($c)
            $g.FillRectangle($br, $x, $y, 8, 8)
            $br.Dispose()
        }
    }
    $g.Dispose()
    $b.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png); $b.Dispose()
    if ($Kind -eq 'alpha0') {
        # GDI+ drops the colour of alpha-0 pixels, so the alpha-0 picture is written with our own PNG writer.
        $pw = 0; $ph = 0
        $px = [RenderProof.PixelCheck]::Load($Path, [ref]$pw, [ref]$ph)
        [RenderProof.Png]::SetAlpha($px, 0)
        [RenderProof.Png]::WriteBgra($Path, $px, $pw, $ph, $true)
    }
}
function Case([string]$Name, [string]$Kind, [string]$DoneNonce = $nonce, [switch]$NoDone, [switch]$Tamper, [string]$Engine = 'a10g') {
    $d = Join-Path $T ('case-' + $Name); New-Item -ItemType Directory -Path $d | Out-Null
    $p = Join-Path $d 'out_0.png'; Pic $p $Kind
    $sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $p).Hash.ToLowerInvariant()
    if ($Tamper) { Pic $p 'good2'; Add-Content -LiteralPath $p -Value 'x' }
    $now = (Get-Date).ToString('o')
    $l = @("$now KEEPALIVE OK", "$now BLOCKS 610", "$now SETTINGS OK", "$now FILE out_0.png $sha bias=0")
    if (-not $NoDone) { $l += "$now RENDER DONE $DoneNonce" }
    Set-Content -LiteralPath (Join-Path $d 'py.log') -Value $l -Encoding ASCII
    $e = 'LogD3D12RHI: Found D3D12 adapter 0: NVIDIA A10G (VendorId: 10de)', 'LogD3D12RHI: Chosen D3D12 Adapter Id = 0'
    if ($Engine -eq 'basic') { $e = 'LogD3D12RHI: Found D3D12 adapter 0: Microsoft Basic Render Driver', 'LogD3D12RHI: Chosen D3D12 Adapter Id = 0' }
    if ($Engine -eq 'null') { $e = 'LogRHI: Using NullRHI' }
    if ($Engine -ne 'none') { Set-Content -LiteralPath (Join-Path $d 'engine.log') -Value $e -Encoding ASCII }
    return (Test-Attempt -Dir $d -Nonce $nonce)
}
Check ((Case 'good' 'good').Pass) 'R3 good picture PASS'
Check ((Case 'alpha0' 'alpha0').Pass) 'R3 alpha 0 with good colour PASS (alpha ignored)'
$ap = Join-Path $T 'case-alpha0\out_0.png'; $pw = 0; $ph = 0
$apx = [RenderProof.PixelCheck]::Load($ap, [ref]$pw, [ref]$ph)
Check (($apx[3] -eq 0) -and ($apx[$apx.Length - 1] -eq 0)) 'R3 alpha-0 test picture really has alpha 0'
$vp = Join-Path $T 'case-alpha0\view.png'
[RenderProof.PixelCheck]::SaveOpaque($ap, $vp)
$gb = New-Object System.Drawing.Bitmap($vp)
Check ((([RenderProof.PixelCheck]::Check($vp)).Pass) -and ($gb.Width -eq 1280)) 'R3 opaque view of alpha-0 picture keeps colour and opens in GDI+'
$gb.Dispose()
Check (-not (Case 'black' 'black').Pass) 'R3 all black FAIL'
Check (-not (Case 'flat' 'flat').Pass) 'R3 flat grey FAIL'
Check (-not (Case 'tiny' 'tiny').Pass) 'R3 1x1 FAIL'
Check (-not (Case 'nonce' 'good' -DoneNonce '1111').Pass) 'R3 wrong nonce FAIL'
Check (-not (Case 'hash' 'good' -Tamper).Pass) 'R3 picture whose hash does not match py.log FAIL'
Check (-not (Case 'nodone' 'good' -NoDone).Pass) 'R3 no RENDER DONE FAIL'
Check (-not (Case 'basic' 'good' -Engine 'basic').Pass) 'R3 selected adapter not the A10G FAIL'
Check (-not (Case 'null' 'good' -Engine 'null').Pass) 'R3 NullRHI FAIL'
Check (-not (Case 'noeng' 'good' -Engine 'none').Pass) 'R3 no engine.log FAIL'

# ---- R2 timing cases (real 60-second minutes) ----
function Timing([string]$Name, [int]$StartMin, [int]$DoneMin, [int]$GapAt = 0, [int]$NetEnd = -1) {
    $d = Join-Path $T ('timing-' + $Name); New-Item -ItemType Directory -Path $d | Out-Null
    $t0 = [DateTimeOffset]::Now
    $l = @(($t0.ToString('o') + ' MINUTE 60 s'), ($t0.ToString('o') + ' WAITING 8 minutes. Close the Vagon tab now.'))
    $l += ($t0.ToString('o') + ' NETTIME waiting ' + $t0.ToUniversalTime().ToString('o'))
    $m = 0
    for ($i = 1; $i -le 8; $i++) { $m++; if ($i -eq $GapAt) { $m += 3 }; $l += ($t0.AddMinutes($m).ToString('o') + ' HEARTBEAT waiting minute ' + $i) }
    $l += ($t0.AddMinutes($StartMin).ToString('o') + ' START')
    $l += ($t0.ToString('o') + ' NETTIME start ' + $t0.AddMinutes($StartMin).ToUniversalTime().ToString('o'))
    $ne = $(if ($NetEnd -ge 0) { $NetEnd } else { $DoneMin })
    $l += ($t0.ToString('o') + ' NETTIME end ' + $t0.AddMinutes($ne).ToUniversalTime().ToString('o'))
    Set-Content -LiteralPath (Join-Path $d 'render.log') -Encoding ASCII -Value $l
    return (Test-Timing -RunDir $d -DoneTime $t0.AddMinutes($DoneMin))
}
Check ((Timing 'ok' 8 12).Pass) 'R2 START at 8, DONE at 12: PASS'
Check (-not (Timing 'late' 8 21).Pass) 'R2 RENDER DONE after the 20-minute deadline: FAIL'
Check (-not (Timing 'early' 5 9).Pass) 'R2 START before 8 minutes: FAIL'
Check (-not (Timing 'gap' 11 13 -GapAt 4).Pass) 'R2 heartbeat gap of 4 minutes: FAIL'
Check (-not (Timing 'paused' 8 12 -NetEnd 35).Pass) 'R2 machine clock says 12 min but internet time says 35 (paused machine): FAIL'
Check (-not (Test-Timing -RunDir (Join-Path $T 'timing-ok') -DoneTime $null).Pass) 'R2 no RENDER DONE: FAIL'

Write-Host ('R0: ' + $script:pass + ' passed, ' + $script:fail + ' failed')
if ($script:fail -gt 0) { exit 1 }
exit 0
