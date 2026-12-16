# Plan 80 bootstrap (frozen after S0). Runs in Windows PowerShell 5.1 on the Vagon computer.
# Stephen pastes one line that downloads this file from a pinned nyc-explorer commit and runs it with -Commit.
# It fetches portable PowerShell 7, MinGit and Node (pinned versions, SHA256 checked) and the frozen mailbox
# files from the same commit (checked against HASHES.txt), all into C:\p80, then starts watcher.ps1 in PowerShell 7.
param(
    [Parameter(Mandatory = $true)][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Root = 'C:\p80'
$Dl = Join-Path $Root 'dl'
New-Item -ItemType Directory -Force -Path $Root, $Dl | Out-Null

$Tools = @(
    @{ Name = 'PowerShell 7.4.6'; Dir = 'pwsh'; Check = 'pwsh\pwsh.exe'; Sub = '';
       Url = 'https://github.com/PowerShell/PowerShell/releases/download/v7.4.6/PowerShell-7.4.6-win-x64.zip';
       Sha = 'ED49CE5ADB2162CC4A835D740486BE729BA904627CCA71FCB6C2B95BE11B993D' },
    @{ Name = 'MinGit 2.47.1'; Dir = 'git'; Check = 'git\cmd\git.exe'; Sub = '';
       Url = 'https://github.com/git-for-windows/git/releases/download/v2.47.1.windows.1/MinGit-2.47.1-64-bit.zip';
       Sha = '50B04B55425B5C465D076CDB184F63A0CD0F86F6EC8BB4D5860114A713D2C29A' },
    @{ Name = 'Node 22.12.0'; Dir = 'node'; Check = 'node\node.exe'; Sub = 'node-v22.12.0-win-x64';
       Url = 'https://nodejs.org/dist/v22.12.0/node-v22.12.0-win-x64.zip';
       Sha = '2B8F2256382F97AD51E29FF71F702961AF466C4616393F767455501E6AECE9B8' }
)

foreach ($t in $Tools) {
    if (Test-Path (Join-Path $Root $t.Check)) { Write-Host "$($t.Name): already here"; continue }
    Write-Host "Downloading $($t.Name) ..."
    $zip = Join-Path $Dl ([IO.Path]::GetFileName($t.Url))
    Invoke-WebRequest -UseBasicParsing -Uri $t.Url -OutFile $zip
    $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash
    if ($got -ne $t.Sha) { throw "$($t.Name): SHA256 $got does not match the pinned $($t.Sha). Stopping." }
    $dest = Join-Path $Root $t.Dir
    if (Test-Path $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
    if ($t.Sub) {
        $tmp = Join-Path $Root ($t.Dir + '-unpack')
        if (Test-Path $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force }
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $tmp)
        Move-Item -LiteralPath (Join-Path $tmp $t.Sub) -Destination $dest
        Remove-Item -LiteralPath $tmp -Recurse -Force
    } else {
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $dest)
    }
    if (-not (Test-Path (Join-Path $Root $t.Check))) { throw "$($t.Name): $($t.Check) missing after unpacking." }
}

# Frozen mailbox files from the same pinned commit, checked against HASHES.txt from that commit.
$Base = "https://raw.githubusercontent.com/Stephen-Ch/nyc-explorer/$Commit/tools/mailbox"
$hashFile = Join-Path $Root 'HASHES.txt'
Invoke-WebRequest -UseBasicParsing -Uri "$Base/HASHES.txt" -OutFile $hashFile
$pins = @{}
foreach ($line in (Get-Content -LiteralPath $hashFile)) {
    if ($line -match '^([0-9a-f]{64})\s+(\S+)$') { $pins[$Matches[2]] = $Matches[1].ToUpperInvariant() }
}
foreach ($f in @('watcher.ps1', 'agent.json', 'cloud-check.mjs', 'job-text.md')) {
    if (-not $pins.ContainsKey($f)) { throw "HASHES.txt has no line for $f. Stopping." }
    $out = Join-Path $Root $f
    Invoke-WebRequest -UseBasicParsing -Uri "$Base/$f" -OutFile $out
    $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $out).Hash
    if ($got -ne $pins[$f]) { throw "$f does not match HASHES.txt. Stopping." }
}
Write-Host 'All files checked. Starting the watcher.' -ForegroundColor Green
& (Join-Path $Root 'pwsh\pwsh.exe') -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'watcher.ps1')
