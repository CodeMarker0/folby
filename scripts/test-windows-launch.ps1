# The server runner may not expose a DevTools port. The web UI sets the
# native window title only after it opens the requested file.
param([Parameter(Mandatory=$true)][string]$Unpacked, [switch]$Desktop)
$ErrorActionPreference='Stop'
$bin=(Resolve-Path -LiteralPath $Unpacked).Path
$exe=Join-Path $bin 'Folby.exe'
$image=[Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($exe))
if (!$image.Contains('studio.folby.writer') -or $image.Contains('studio.folby.writer.store') -eq $Desktop.IsPresent) {
    throw 'Unexpected distribution channel for Folby launch test'
}
$runtime=Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($runtime) { Write-Output "WebView2 $($runtime.VersionInfo.ProductVersion)" }
$work=Join-Path ([IO.Path]::GetTempPath()) ('FolbyQA-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
foreach ($name in 'Folby.exe','WebView2Loader.dll') {
    $file=Join-Path $bin $name
    if (Test-Path -LiteralPath $file) { Copy-Item -LiteralPath $file -Destination $work }
}
New-Item -ItemType File -Path (Join-Path $work 'Folby.portable') | Out-Null
$document=Join-Path $work 'StoreCheck.md'
Set-Content -LiteralPath $document -Value '# Store launch' -Encoding utf8
$hash=(Get-FileHash -LiteralPath $document).Hash
$oldProfile=$env:WEBVIEW2_USER_DATA_FOLDER
$oldArgs=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$proc=$null
try {
    $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $work 'profile'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--disable-gpu'
    $proc=Start-Process -FilePath (Join-Path $work 'Folby.exe') -WorkingDirectory $work -ArgumentList ('"'+$document+'"') -WindowStyle Hidden -PassThru
    $timeout=[DateTime]::UtcNow.AddSeconds(60)
    do {
        Start-Sleep -Milliseconds 250
        $proc.Refresh()
        if ($proc.HasExited) { throw "Unexpected exit code $($proc.ExitCode)" }
        if ($proc.MainWindowTitle -ceq 'StoreCheck.md — Folby') { break }
        if ([DateTime]::UtcNow -gt $timeout) { throw "Editor did not open StoreCheck.md, current title $($proc.MainWindowTitle)" }
    } while ($true)
    if (!$proc.CloseMainWindow() -or !$proc.WaitForExit(15000)) { throw 'Editor did not close normally' }
    if ($proc.ExitCode -ne 0 -or (Get-FileHash -LiteralPath $document).Hash -ne $hash) {
        throw 'Unexpected exit or changes to the test file'
    }
    Write-Output 'Folby opened a local document, showed its title and exited without changing the file'
} finally {
    if ($proc -and !$proc.HasExited) { $proc.Kill() }
    $env:WEBVIEW2_USER_DATA_FOLDER=$oldProfile
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$oldArgs
}
