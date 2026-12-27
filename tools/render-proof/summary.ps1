# House kit bootstrap. The starter already on the rented computer downloads and runs this file under the name summary.ps1.
# It fetches the kit from ONE pinned commit, checks every file against its fingerprint, and leaves C:\kit\go.ps1 ready.
# Windows PowerShell 5.1, ASCII only. Starts no work, sets no timer (the starter has set one).
param([string]$Root, [string]$Gpu, [switch]$NoWindow, [string]$Kit = 'C:\kit')
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'
$commit = '10670477f5a2b620520d7b4165e1ab04b409e9f1'
$listHash = '545b4d5ddce21e747a60c2e72c963ef89c51dfdf4170a41c0fb2031253dc2162'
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
Write-Host 'Next line: powershell -executionpolicy bypass -file \kit\go.ps1 s1   (or s2 to s6, u1)'
exit 0
