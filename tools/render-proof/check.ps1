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

# R3 (fix 1): one attempt folder. Only the main picture of the capture method that was used is judged.
# It must pass the picture rules, be at most 1% magenta, and have a valid clear proof taken just before it
# (>= 99% magenta, 1280x720, SHA-256 as logged). The three diagnostics are reported, never judged.
function Get-Kv([string]$Msg, [string]$Key) { if ($Msg -match ('\b' + $Key + '=(\S+)')) { return $Matches[1] } return '' }
function Test-File($py, [string]$Dir, [string]$Kind, [string]$Role, [string]$Method) {
    $l = @($py | Where-Object { $_.Msg -match ('^' + $Kind + ' (\S+) ([0-9a-f]{64})') -and (Get-Kv $_.Msg 'role') -eq $Role -and (Get-Kv $_.Msg 'method') -eq $Method }) | Select-Object -Last 1
    $o = [pscustomobject]@{ Role = $Role; Name = ''; Path = ''; Ok = $false; Stats = $null; Note = '' }
    if (-not $l) { $o.Note = 'not in py.log'; return $o }
    $null = $l.Msg -match ('^' + $Kind + ' (\S+) ([0-9a-f]{64})')
    $o.Name = $Matches[1]; $sha = $Matches[2]
    $o.Path = Join-Path $Dir ($o.Name -replace '/', '\')
    if (-not (Test-Path -LiteralPath $o.Path)) { $o.Note = 'missing'; return $o }
    if ((Get-Sha256 $o.Path) -ne $sha) { $o.Note = 'hash does not match py.log'; return $o }
    try { $o.Stats = [RenderProof.PixelCheck]::Check($o.Path); $o.Ok = $true; $o.Note = $o.Stats.ToString() }
    catch { $o.Note = 'unreadable: ' + $_.Exception.Message }
    return $o
}
function Test-Clear($c) {
    if (-not $c.Ok) { return ('clear proof ' + $c.Note) }
    if ($c.Stats.Width -ne 1280 -or $c.Stats.Height -ne 720) { return 'clear proof is not 1280x720' }
    if ($c.Stats.Magenta -lt 0.99) { return ('clear proof only {0:P1} magenta' -f $c.Stats.Magenta) }
    return ''
}
function Test-Attempt([string]$Dir, [string]$Nonce, [string]$Gpu = 'A10G') {
    Import-PixelCheck
    $reasons = New-Object System.Collections.Generic.List[string]
    $images = @()
    $diags = @()
    $doneTime = $null
    $method = ''
    $best = $null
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
        $mu = $py | Where-Object { $_.Msg -match '^METHOD USED (capture|every)$' } | Select-Object -Last 1
        if (-not $mu) { $reasons.Add('no METHOD USED line') }
        else {
            $method = $mu.Msg -replace '^METHOD USED ', ''
            $baseOk = @($py | Where-Object { $_.Msg -like 'BASELINE OK main *' }).Count -gt 0
            if (-not $baseOk) { $reasons.Add('no BASELINE OK for main') }
            $m = Test-File $py $Dir 'FILE' 'main' $method
            $c = Test-File $py $Dir 'CLEARFILE' 'main' $method
            $images += $m
            $why = ''
            if (-not $m.Ok) { $why = 'main picture ' + $m.Note }
            elseif ($m.Stats.Magenta -gt 0.01) { $why = ('main picture is {0:P1} magenta (capture did not fully draw)' -f $m.Stats.Magenta) }
            elseif (-not $m.Stats.Pass) { $why = 'main picture fails the picture rules (' + $m.Stats.Note + ')' }
            if ($why) { $reasons.Add($why) }
            $cw = Test-Clear $c
            if ($cw) { $reasons.Add('main ' + $cw) }
            if ($m.Ok) { $best = $m }
            foreach ($role in @('diag_exp', 'diag_plane', 'diag_nofill')) {
                $d = Test-File $py $Dir 'FILE' $role $method
                $dc = Test-File $py $Dir 'CLEARFILE' $role $method
                $state = 'unreadable'
                $bl = @($py | Where-Object { $_.Msg -like ('BASELINE OK ' + $role + ' *') }).Count -gt 0
                if (-not $bl) { $state = 'baseline BAD' }
                elseif ($d.Ok) {
                    if ($d.Stats.Magenta -gt 0.01) { $state = 'magenta' }
                    elseif ($m.Ok -and $d.Stats.RgbHash -eq $m.Stats.RgbHash) { $state = 'same RGB as main' }
                    else { $state = 'changed' }
                }
                $cn = Test-Clear $dc
                $d | Add-Member -NotePropertyName State -NotePropertyValue $state
                $d | Add-Member -NotePropertyName ClearNote -NotePropertyValue $(if ($cn) { $cn } else { 'clear OK' })
                $diags += $d
            }
        }
    }
    $a = Test-Adapter (Join-Path $Dir 'engine.log') $Gpu
    if ($a) { $reasons.Add($a) }
    [pscustomobject]@{ Pass = ($reasons.Count -eq 0); Reasons = $reasons; Images = $images; Diags = $diags; Best = $best; DoneTime = $doneTime; Method = $method }
}

# Diagnostics in words (not judged). Observed outcomes and possible explanations, or INCONCLUSIVE.
function Get-Diagnosis($Res) {
    $out = @()
    $m = $Res.Best
    if (-not $m -or -not $m.Stats) { return @('DIAGNOSIS INCONCLUSIVE: no readable main picture') }
    if ($m.Stats.Magenta -gt 0.01) { $out += 'DIAGNOSIS main still magenta: the capture did not draw' }
    foreach ($d in $Res.Diags) {
        if (-not $d.Stats -or $d.State -eq 'baseline BAD') { $out += ('DIAGNOSIS ' + $d.Role + ' INCONCLUSIVE (' + $d.State + ')'); continue }
        if ($d.Role -eq 'diag_exp') {
            if ($d.State -eq 'same RGB as main') { $out += 'DIAGNOSIS exposure change had no effect: exposure ignored or capture not redrawn' }
            elseif ($d.Stats.Mean -lt $m.Stats.Mean - 5) { $out += 'DIAGNOSIS exposure works (bias -2 is darker)' }
        }
        if ($d.Role -eq 'diag_plane' -and ($d.Stats.BlackTop - $m.Stats.BlackTop) -gt 0.05) { $out += 'DIAGNOSIS black at the top comes from looking past the small ground (D2)' }
        if ($d.Role -eq 'diag_nofill' -and ($d.Stats.BlackRest - $m.Stats.BlackRest) -gt 0.02) { $out += 'DIAGNOSIS the fill light removes shadow black (D3)' }
    }
    if ($out.Count -eq 0) { $out += 'DIAGNOSIS INCONCLUSIVE' }
    return $out
}

# Internet time: up to one try per URL (15 s timeout each, cache-busting). A Date header that is missing,
# unparsable or earlier than the last accepted one is rejected and the next URL is tried.
function Get-NetTime([string[]]$Urls, $Last = $null) {
    $notes = @()
    foreach ($u in $Urls) {
        try {
            $q = $u + '?nocache=' + (Get-Random)
            $h = Invoke-WebRequest -UseBasicParsing -Method Head -Uri $q -TimeoutSec 15 -Headers @{ 'Cache-Control' = 'no-cache' } -ErrorAction Stop
            $raw = $h.Headers['Date']
            if (-not $raw) { $notes += ('rejected no Date from ' + $u); continue }
            $t = [DateTimeOffset]::Parse($raw, [Globalization.CultureInfo]::InvariantCulture)
            if ($Last -and $t -lt $Last) { $notes += ('rejected backwards ' + $raw + ' from ' + $u); continue }
            return [pscustomobject]@{ Time = $t; Notes = $notes }
        } catch { $notes += ('failed ' + $u) }
    }
    [pscustomobject]@{ Time = $null; Notes = $notes }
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
        if ($x.Msg -match '^NETTIME (waiting|start|end) (\d\S+)$') {
            $nt[$Matches[1]] = [DateTimeOffset]::Parse($Matches[2], [Globalization.CultureInfo]::InvariantCulture)
        }
    }
    if ($nt['waiting'] -and $nt['start'] -and $nt['end']) {
        $ns = ($nt['start'] - $nt['waiting']).TotalSeconds / $sec
        $ne = ($nt['end'] - $nt['waiting']).TotalSeconds / $sec
        $note += ('; internet time: START {0:F1}, end {1:F1} min after WAITING' -f $ns, $ne)
        if ($ns -lt 7.5 -or $ne -gt 21) { $ok = $false; $note += ' (does not match the machine clock)' }
    } else {
        $note += '; internet time missing'
        if ($sec -eq 60) { $ok = $false; $note += ' (required on a real run)' }
    }
    [pscustomobject]@{ Pass = $ok; Note = $note; Seconds = $sec }
}
