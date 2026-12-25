# Plan 80 A1 render proof: line 3. Checks today's newest run 1 and run 2 with the same rules as render.ps1
# (check.ps1), looking only at folders made in the last 3 hours; prints one summary, saves opaque view.png copies, and shows both pictures side by side.
# Windows PowerShell 5.1. ASCII only.
param(
    [string]$Root = 'C:\p80a',
    [string]$Gpu = 'A10G',
    [switch]$NoWindow
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'check.ps1')
Import-PixelCheck

$since = (Get-Date).AddHours(-3)
$lines = New-Object System.Collections.Generic.List[string]
function Out-Line([string]$s) { $lines.Add($s); Write-Host $s }
$views = @{}
$verdict = @{}

Out-Line ('RENDER PROOF SUMMARY  (this computer''s clock: ' + (Get-Date).ToString('o') + ')')
foreach ($kind in @('run1', 'run2')) {
    $dir = Get-ChildItem -LiteralPath $Root -Directory -Filter ('run-*-' + $kind) -ErrorAction SilentlyContinue | Where-Object { $_.CreationTime -ge $since } | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $dir) { Out-Line ($kind.ToUpper() + ': NOT FOUND'); $verdict[$kind] = 'NOT FOUND'; continue }
    $nonce = (Get-Content -LiteralPath (Join-Path $dir.FullName 'nonce.txt') -ErrorAction SilentlyContinue | Select-Object -First 1)
    $rl = Read-TimedLog (Join-Path $dir.FullName 'render.log')
    $hb = $rl | Where-Object { $_.Msg -like 'HEARTBEAT*' } | Select-Object -Last 1
    $end = $rl | Where-Object { $_.Msg -like 'RUN END*' } | Select-Object -Last 1
    Out-Line ($kind.ToUpper() + ' folder ' + $dir.Name)
    if ($hb) { Out-Line ('  last heartbeat ' + $hb.Time.ToString('o') + ' ' + $hb.Msg) } else { Out-Line '  no heartbeat lines' }
    if ($end) { Out-Line ('  render.log says ' + $end.Msg) } else { Out-Line '  render.log has no RUN END (the run did not finish)' }
    foreach ($m in ($rl | Where-Object { $_.Msg -match '^(NVIDIA-SMI|DISPLAY|SESSIONS|MODE|NETTIME|NETSENT|OLD) ' })) { Out-Line ('  ' + $m.Msg) }
    $attempts = @(Get-ChildItem -LiteralPath $dir.FullName -Directory -Filter 'a*' | Sort-Object Name)
    if ($attempts.Count -eq 0 -or -not $nonce) { Out-Line '  no attempts'; $verdict[$kind] = 'FAIL'; continue }
    $chosen = $null
    $res = $null
    foreach ($a in $attempts) {
        $r = Test-Attempt -Dir $a.FullName -Nonce $nonce -Gpu $Gpu
        $chosen = $a; $res = $r
        if ($r.Pass) { break }
    }
    Out-Line ('  attempt ' + $chosen.Name + ': ' + $(if ($res.Pass) { 'pictures and logs PASS' } else { 'FAIL' }))
    Out-Line ('    capture method ' + $(if ($res.Method) { $res.Method } else { 'unknown' }))
    foreach ($img in $res.Images) { Out-Line ('    main ' + $img.Name + ' ' + $img.Note) }
    foreach ($dg in $res.Diags) { Out-Line ('    ' + $dg.Role + ': ' + $dg.State + '; ' + $dg.ClearNote + '; ' + $dg.Note) }
    foreach ($x in (Get-Diagnosis $res)) { Out-Line ('    ' + $x) }
    foreach ($x in $res.Reasons) { Out-Line ('    problem: ' + $x) }
    $ok = $res.Pass
    if ($kind -eq 'run2') {
        $t = Test-Timing -RunDir $dir.FullName -DoneTime $res.DoneTime
        Out-Line ('  timing: ' + $t.Note + ' -> ' + $(if ($t.Pass) { 'PASS' } else { 'FAIL' }))
        if ($t.Seconds -ne 60) { Out-Line '  NOTE: shortened test minutes; not valid for a real run'; $ok = $false }
        $ok = $ok -and $t.Pass
    }
    if ($res.Best -and (Test-Path -LiteralPath $res.Best.Path)) {
        $v = Join-Path $dir.FullName 'view.png'
        [RenderProof.PixelCheck]::SaveOpaque($res.Best.Path, $v)
        $views[$kind] = $v
        Out-Line ('  shown: ' + $res.Best.Name + ' -> view.png')
    }
    $verdict[$kind] = $(if ($ok) { 'PASS' } else { 'FAIL' })
}
Out-Line ('RESULT  run 1: ' + $verdict['run1'] + '   run 2 (after you closed the tab): ' + $verdict['run2'])
$lines | Set-Content -LiteralPath (Join-Path $Root ('summary-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt')) -Encoding ASCII

if (-not $NoWindow) {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $f = New-Object System.Windows.Forms.Form
    $f.Text = 'Render proof: run 1 (left) and run 2 (right)'
    $f.Width = 1320; $f.Height = 700
    $x = 10
    foreach ($kind in @('run1', 'run2')) {
        $lab = New-Object System.Windows.Forms.Label
        $lab.Text = ($kind.ToUpper() + ': ' + $verdict[$kind])
        $lab.Left = $x; $lab.Top = 5; $lab.Width = 640; $lab.Height = 25
        $lab.Font = New-Object System.Drawing.Font('Segoe UI', 12, [System.Drawing.FontStyle]::Bold)
        $f.Controls.Add($lab)
        $pb = New-Object System.Windows.Forms.PictureBox
        $pb.Left = $x; $pb.Top = 35; $pb.Width = 640; $pb.Height = 360
        $pb.SizeMode = 'Zoom'
        $pb.BorderStyle = 'FixedSingle'
        if ($views[$kind]) { $pb.Image = [System.Drawing.Image]::FromFile($views[$kind]) }
        $f.Controls.Add($pb)
        $x += 650
    }
    $tb = New-Object System.Windows.Forms.TextBox
    $tb.Multiline = $true; $tb.ReadOnly = $true; $tb.ScrollBars = 'Vertical'
    $tb.Left = 10; $tb.Top = 405; $tb.Width = 1290; $tb.Height = 245
    $tb.Font = New-Object System.Drawing.Font('Consolas', 9)
    $tb.Text = ($lines -join "`r`n")
    $f.Controls.Add($tb)
    [void]$f.ShowDialog()
}
if ($verdict['run1'] -eq 'PASS' -and $verdict['run2'] -eq 'PASS') { exit 0 }
exit 1
