# House kit bootstrap. The starter already on the rented computer downloads and runs this file under the name summary.ps1.
# It fetches the kit from ONE pinned commit, checks every file against its fingerprint, and leaves C:\kit\go.ps1 ready.
# Windows PowerShell 5.1, ASCII only. Starts no work, sets no timer (the starter has set one).
param([string]$Root, [string]$Gpu, [switch]$NoWindow, [string]$Kit = 'C:\kit')
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'
$commit = 'fb267f5008446512c50796c4c27c2733213f993a'
$listHash = 'bec3fc6b48f02fddf0eb0587c8f5498bed35f9a438c5cbed154bf872a2344792'
try {
    if ($commit -notmatch '^[0-9a-f]{40}$') { throw 'no pinned commit' }
    $base = 'https://raw.githubusercontent.com/stephen-ch/nyc-explorer/' + $commit + '/tools/house-kit/'
    $ver = 'v-' + $commit.Substring(0, 10)
    $new = Join-Path $Kit ($ver + '-' + (Get-Random -Minimum 10000 -Maximum 99999))
    New-Item -ItemType Directory -Path $new -Force | Out-Null
    $list = Join-Path $new 'manifest.txt'
    Invoke-WebRequest -UseBasicParsing -Uri ($base + 'manifest.txt') -OutFile $list
    if ((Get-FileHash -LiteralPath $list -Algorithm SHA256).Hash.ToLower() -ne $listHash) { throw 'the file list has the wrong fingerprint' }
    $n = 0
    foreach ($line in (Get-Content -LiteralPath $list)) {
        $h, $f = $line -split '  ', 2
        if ($f -notmatch '^[A-Za-z0-9_./-]+$' -or $f -match '\.\.') { throw ('bad file name ' + $f) }
        $to = Join-Path $new ($f -replace '/', '\')
        New-Item -ItemType Directory -Path (Split-Path -Parent $to) -Force | Out-Null
        Invoke-WebRequest -UseBasicParsing -Uri ($base + $f) -OutFile $to
        if ((Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash.ToLower() -ne $h) { throw ('wrong fingerprint: ' + $f) }
        $n++
    }
    Copy-Item -LiteralPath (Join-Path $new 'go.ps1') -Destination (Join-Path $Kit 'go.ps1') -Force
    Set-Content -LiteralPath (Join-Path $Kit 'version.txt') -Value (Split-Path -Leaf $new) -Encoding ascii
} catch {
    Write-Host ('KIT FAILED: ' + $_.Exception.Message + '. Nothing was changed.') -ForegroundColor Red
    exit 1
}
Write-Host ('KIT OK: ' + $n + ' files, commit ' + $commit) -ForegroundColor Green
Write-Host 'Next line: powershell -executionpolicy bypass -file \kit\go.ps1 s1   (or s2, s3, s4)'
exit 0
