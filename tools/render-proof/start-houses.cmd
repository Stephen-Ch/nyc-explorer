@echo off
rem One double click on Vagon's Files drive starts a session without fetching anything from GitHub.
rem start-square.cmd runs session u1, start-houses.cmd runs session s6. The kit, house-kit.zip, lies next to this file.
set "KIT_SELF=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t = [IO.File]::ReadAllText($env:KIT_SELF); & ([scriptblock]::Create($t.Substring($t.LastIndexOf('#' + 'PS#') + 4)))"
set KIT_CODE=%ERRORLEVEL%
if not defined KIT_QUIET pause
exit /b %KIT_CODE%
#PS#
$ErrorActionPreference = 'Stop'
$listHash = '4d9fce5af6e2257f4183665f5567df2ef6fdef37a1e95555784e2a961642d90c'
$kit = 'C:\kit'
$self = $env:KIT_SELF
$stage = @{ 'start-square' = 'u1'; 'start-houses' = 's6' }[[IO.Path]::GetFileNameWithoutExtension($self)]
try {
    if (-not $stage) { throw 'this file must be called start-square.cmd or start-houses.cmd' }
    if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'this window has no administrator rights' }
    # first of all a way off: 15 minutes, replaced by the session's own deadline in go.ps1
    $ErrorActionPreference = 'Continue'
    & shutdown.exe /s /t 900 /c 'Kit start: Windows shuts down in 15 minutes unless the session sets its own deadline.' 2>$null
    $c = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($c -ne 0 -and $c -ne 1190) { throw ('the shutdown timer could not be set, code ' + $c) }
    Write-Host 'SHUTDOWN TIMER OK (15 minutes)' -ForegroundColor Green
    $zip = Join-Path (Split-Path -Parent $self) 'house-kit.zip'
    for ($i = 0; $i -lt 36 -and -not (Test-Path -LiteralPath $zip); $i++) { Start-Sleep 5 }      # the Files drive can be slow to fill
    if (-not (Test-Path -LiteralPath $zip)) { throw 'house-kit.zip is not next to this file' }
    $ver = 'v-' + $listHash.Substring(0, 10) + '-' + (Get-Random -Minimum 10000 -Maximum 99999)
    $new = Join-Path $kit $ver
    New-Item -ItemType Directory -Path $new -Force | Out-Null
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $new)
    $list = Join-Path $new 'manifest.txt'
    if ((Get-FileHash -LiteralPath $list -Algorithm SHA256).Hash.ToLower() -ne $listHash) { throw 'the file list has the wrong fingerprint' }
    $n = 0
    foreach ($line in (Get-Content -LiteralPath $list)) {
        $h, $f = $line -split '  ', 2
        if ((Get-FileHash -LiteralPath (Join-Path $new ($f -replace '/', '\')) -Algorithm SHA256).Hash.ToLower() -ne $h) { throw ('wrong fingerprint: ' + $f) }
        $n++
    }
    if (@(Get-ChildItem -LiteralPath $new -Recurse -File).Count -ne $n + 1) { throw 'the zip holds files that are not on the list' }
    Copy-Item -LiteralPath (Join-Path $new 'go.ps1') -Destination (Join-Path $kit 'go.ps1') -Force
    Set-Content -LiteralPath (Join-Path $kit 'version.txt') -Value $ver -Encoding ascii
} catch {
    Write-Host ('KIT FAILED: ' + $_.Exception.Message + '. Nothing was run. Turn the computer off on app.vagon.io and tell Claude.') -ForegroundColor Red
    exit 1
}
Write-Host ('KIT OK: ' + $n + ' files, list ' + $listHash.Substring(0, 10) + ', session ' + $stage) -ForegroundColor Green
$a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $kit 'go.ps1'), $stage)
if ($env:KIT_POWERON) { $a += @('-PowerOn', $env:KIT_POWERON) }        # only the free test sets this
& powershell.exe @a
exit $LASTEXITCODE
