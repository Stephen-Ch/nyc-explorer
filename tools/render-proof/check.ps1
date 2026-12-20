# Plan 80 A1 render proof: the R2 and R3 rules, dot-sourced by render.ps1 and summary.ps1 so they cannot disagree.
# Windows PowerShell 5.1. ASCII only.

function Import-PixelCheck {
    if (-not ('RenderProof.PixelCheck' -as [type])) {
        $src = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'pixelcheck.cs')
        Add-Type -TypeDefinition $src -ReferencedAssemblies System.Drawing
    }
}

function Get-Sha256([string]$Path) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
}

# Parses "<ISO time> <message>" lines into objects.
function Read-TimedLog([string]$Path) {
    $out = @()
    if (-not (Test-Path -LiteralPath $Path)) { return $out }
    foreach ($line in (Get-Content -LiteralPath $Path)) {
        $sp = $line.IndexOf(' ')
        if ($sp -lt 1) { continue }
        $t = [DateTimeOffset]::MinValue
        if ([DateTimeOffset]::TryParse($line.Substring(0, $sp), [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$t)) {
            $out += [pscustomobject]@{ Time = $t; Msg = $line.Substring($sp + 1) }
        }
    }
    return $out
}

# R3 GPU part: the adapter this Unreal process SELECTED must be the expected GPU; no null renderer.
function Test-Adapter([string]$EngineLog, [string]$Gpu = 'A10G') {
    if (-not (Test-Path -LiteralPath $EngineLog)) { return 'no engine.log' }
    $t = Get-Content -Raw -LiteralPath $EngineLog
    if ($t -match '(?i)nullrhi|NullDrv') { return 'engine.log mentions NullRHI' }
    $chosen = [regex]::Match($t, 'Chosen D3D12 Adapter Id = (\d+)')
    if ($chosen.Success) {
        $id = $chosen.Groups[1].Value
        $found = [regex]::Match($t, 'Found D3D12 adapter ' + $id + ': ([^\r\n]+)')
        if ($found.Success -and $found.Groups[1].Value -match [regex]::Escape($Gpu)) { return '' }
        return ('selected adapter ' + $id + ' is not ' + $Gpu)
    }
    # Fallback: the CSV profiler records the adapter name the RHI is using (seen in plan 78 logs).
    if ($t -match ('gpu="[^"]*' + [regex]::Escape($Gpu) + '[^"]*"')) { return '' }
    return ('no selected-adapter line naming ' + $Gpu)
}

# R3: one attempt folder. Pass if the logs are complete and at least one capture passes the picture rules.
function Test-Attempt([string]$Dir, [string]$Nonce, [string]$Gpu = 'A10G') {
    Import-PixelCheck
    $reasons = New-Object System.Collections.Generic.List[string]
    $images = @()
    $doneTime = $null
    $py = Read-TimedLog (Join-Path $Dir 'py.log')
    if ($py.Count -eq 0) {
        $reasons.Add('no py.log')
    } else {
        if (-not ($py | Where-Object { $_.Msg -eq 'KEEPALIVE OK' })) { $reasons.Add('no KEEPALIVE OK') }
        if (-not ($py | Where-Object { $_.Msg -eq 'SETTINGS OK' })) { $reasons.Add('no SETTINGS OK') }
        $b = $py | Where-Object { $_.Msg -match '^BLOCKS (\d+)$' } | Select-Object -First 1
        if (-not $b) { $reasons.Add('no BLOCKS line') }
        elseif ([int]($b.Msg -replace '^BLOCKS ', '') -lt 600) { $reasons.Add('fewer than 600 blocks: ' + $b.Msg) }
        $done = @($py | Where-Object { $_.Msg -match '^RENDER DONE ' })
        if ($done.Count -eq 0) { $reasons.Add('no RENDER DONE') }
        elseif ($done[-1].Msg -ne ('RENDER DONE ' + $Nonce)) { $reasons.Add('RENDER DONE has the wrong nonce') }
        else { $doneTime = $done[-1].Time }
        $files = @($py | Where-Object { $_.Msg -match '^FILE (\S+) ([0-9a-f]{64})' })
        if ($files.Count -eq 0) { $reasons.Add('no FILE lines') }
        foreach ($f in $files) {
            $null = $f.Msg -match '^FILE (\S+) ([0-9a-f]{64})'
            $name = $Matches[1]; $sha = $Matches[2]
            $p = Join-Path $Dir $name
            $img = [pscustomobject]@{ Name = $name; Path = $p; Pass = $false; Stats = $null; Note = '' }
            if (-not (Test-Path -LiteralPath $p)) { $img.Note = 'missing' }
            elseif ((Get-Sha256 $p) -ne $sha) { $img.Note = 'hash does not match py.log' }
            else {
                try { $img.Stats = [RenderProof.PixelCheck]::Check($p); $img.Pass = $img.Stats.Pass; $img.Note = $img.Stats.ToString() }
                catch { $img.Note = 'unreadable: ' + $_.Exception.Message }
            }
            $images += $img
        }
        if ($files.Count -gt 0 -and -not ($images | Where-Object { $_.Pass })) { $reasons.Add('no capture passes the picture rules') }
    }
    $a = Test-Adapter (Join-Path $Dir 'engine.log') $Gpu
    if ($a) { $reasons.Add($a) }
    $best = $images | Where-Object { $_.Pass } | Sort-Object { $_.Stats.StdDev } -Descending | Select-Object -First 1
    if (-not $best) { $best = $images | Where-Object { $_.Stats } | Sort-Object { $_.Stats.StdDev } -Descending | Select-Object -First 1 }
    [pscustomobject]@{ Pass = ($reasons.Count -eq 0); Reasons = $reasons; Images = $images; Best = $best; DoneTime = $doneTime }
}

# R2: run 2 timing, all in the machine's clock. START >= WAITING + 8 minutes; RENDER DONE <= WAITING + 20 minutes.
# render.log records the length of a "minute" (60 s on a real run; tests shorten it).
function Test-Timing([string]$RunDir, $DoneTime) {
    $r = Read-TimedLog (Join-Path $RunDir 'render.log')
    $m = $r | Where-Object { $_.Msg -match '^MINUTE (\d+) s$' } | Select-Object -First 1
    $sec = 60
    if ($m) { $sec = [int]($m.Msg -replace '^MINUTE (\d+) s$', '$1') }
    $w = $r | Where-Object { $_.Msg -like 'WAITING *' } | Select-Object -First 1
    $s = $r | Where-Object { $_.Msg -eq 'START' } | Select-Object -First 1
    if (-not $w) { return [pscustomobject]@{ Pass = $false; Note = 'no WAITING line'; Seconds = $sec } }
    if (-not $s) { return [pscustomobject]@{ Pass = $false; Note = 'no START line'; Seconds = $sec } }
    if (-not $DoneTime) { return [pscustomobject]@{ Pass = $false; Note = 'no RENDER DONE time'; Seconds = $sec } }
    $startAfter = ($s.Time - $w.Time).TotalSeconds / $sec
    $doneAfter = ($DoneTime - $w.Time).TotalSeconds / $sec
    $note = ('START {0:F1} min after WAITING, DONE {1:F1} min after WAITING (minute = {2} s)' -f $startAfter, $doneAfter, $sec)
    $ok = ($startAfter -ge 8) -and ($doneAfter -le 20)
    # Heartbeats during the wait must come about once a minute (a stalled or paused machine shows a gap).
    $hb = @($r | Where-Object { $_.Msg -like 'HEARTBEAT waiting minute *' })
    $prev = $w.Time
    $gap = 0
    foreach ($h in $hb) { $gap = [Math]::Max($gap, ($h.Time - $prev).TotalSeconds / $sec); $prev = $h.Time }
    if ($hb.Count -lt 8) { $ok = $false; $note += '; only ' + $hb.Count + ' waiting heartbeats' }
    elseif ($gap -gt 1.5) { $ok = $false; $note += ('; heartbeat gap {0:F1} min' -f $gap) }
    # Internet time: START at least 8 minutes after WAITING, and the run over within 21 minutes of WAITING.
    $nt = @{}
    foreach ($x in $r) {
        if ($x.Msg -match '^NETTIME (\w+) (\S+)$' -and $Matches[2] -ne 'not') {
            $nt[$Matches[1]] = [DateTimeOffset]::Parse($Matches[2], [Globalization.CultureInfo]::InvariantCulture)
        }
    }
    if ($nt['waiting'] -and $nt['start'] -and $nt['end']) {
        $ns = ($nt['start'] - $nt['waiting']).TotalSeconds / $sec
        $ne = ($nt['end'] - $nt['waiting']).TotalSeconds / $sec
        $note += ('; internet time: START {0:F1}, end {1:F1} min after WAITING' -f $ns, $ne)
        if ($ns -lt 7.5 -or $ne -gt 21) { $ok = $false; $note += ' (does not match the machine clock)' }
    } else {
        $note += '; internet time not available (timing taken from the machine clock only)'
    }
    [pscustomobject]@{ Pass = $ok; Note = $note; Seconds = $sec }
}
