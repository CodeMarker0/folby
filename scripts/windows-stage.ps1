# Build trusted Git revisions as isolated copies of the shipping NSIS package.
# Reuse the same fresh run ID for consecutive versions. Never use the live app ID.
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{16}$')][string]$RunId,
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-zA-Z0-9._/-]+$')][string[]]$Revision
)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Work = Join-Path $Root ".dev\lifecycle-$RunId"
$Name = "FolbyQA$RunId"
$Id = "studio.folby.test$RunId"
$OldTarget = $env:CARGO_TARGET_DIR
$OldConfig = $env:TAURI_CONFIG
Push-Location $Root
try {
  $env:TAURI_CONFIG = $null
  $env:CARGO_TARGET_DIR = Join-Path $Root 'src-tauri\target'
  New-Item -ItemType Directory -Force -Path $Work | Out-Null
  foreach ($Ref in $Revision) {
    $Hash = git rev-parse --verify --end-of-options "$Ref^{commit}"
    if ($LASTEXITCODE -or $Hash -notmatch '^[a-f0-9]{40}$') { throw 'Expected a trusted commit' }
    $Dir = Join-Path $Work $Hash
    $Zip = "$Dir.zip"
    git archive --format=zip --output=$Zip $Hash
    if ($LASTEXITCODE) { throw 'git archive failed' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($Zip, $Dir)
    $Conf = Join-Path $Dir 'src-tauri\tauri.conf.json'
    $Win = Join-Path $Dir 'src-tauri\tauri.windows.conf.json'
    $Hooks = Join-Path $Dir 'src-tauri\hooks.nsh'
    $Config = [IO.File]::ReadAllText($Conf) | ConvertFrom-Json
    $Version = $Config.version
    if ($Version -notmatch '^\d+\.\d+\.\d+(?:-[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*)?$' -or $Config.bundle.windows.nsis.installMode -ne 'currentUser' -or $Config.bundle.fileAssociations) { throw 'Unexpected package layout' }
    $Config.productName = $Name
    $Config.identifier = $Id
    $Config.bundle.publisher = $Name
    # A test instance must never fetch a release carrying the production ID.
    if ($Config.plugins.updater) { $Config.plugins.updater.endpoints = @('https://127.0.0.1:1/disabled') }
    [IO.File]::WriteAllText($Conf, ($Config | ConvertTo-Json -Depth 80))
    $Windows = [IO.File]::ReadAllText($Win) | ConvertFrom-Json
    $Windows.mainBinaryName = $Name
    [IO.File]::WriteAllText($Win, ($Windows | ConvertTo-Json -Depth 80))
    $Text = [IO.File]::ReadAllText($Hooks).Replace('Folby', $Name).Replace('.md\OpenWithProgids', ".md$RunId\OpenWithProgids").Replace('.markdown\OpenWithProgids', ".markdown$RunId\OpenWithProgids")
    if ($Text.Contains('.md\') -or $Text.Contains('.markdown\') -or $Text.Contains('Folby.Markdown') -or !$Text.Contains("$Name.Markdown")) { throw 'Live file association detected' }
    [IO.File]::WriteAllText($Hooks, $Text, [Text.UTF8Encoding]::new($true))
    Push-Location $Dir
    try {
      npm.cmd ci --prefer-offline --no-fund --no-audit
      if ($LASTEXITCODE) { throw 'Locked dependencies failed' }
      npm.cmd run package
      if ($LASTEXITCODE) { throw "Packaging $Version failed" }
    } finally { Pop-Location }
    $Release = Join-Path $env:CARGO_TARGET_DIR 'release'
    $Arch = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
    $Nsi = [IO.File]::ReadAllText((Join-Path $Release "nsis\$Arch\installer.nsi"))
    foreach ($Pair in @("PRODUCTNAME `"$Name`"", "BUNDLEID `"$Id`"", "MAINBINARYNAME `"$Name`"", "MANUFACTURER `"$Name`"", "VERSION `"$Version`"", 'INSTALLMODE "currentUser"')) {
      if (!$Nsi.Contains('!define '+$Pair)) { throw "Isolation failed for $Pair" }
    }
    if ($Windows.bundle.windows.nsis.template) {
      foreach ($Required in @('!define ALLOWDOWNGRADES "false"', '!define DISPLAYLANGUAGESELECTOR "false"', 'Call FolbyUninstallPrevious', 'Page custom FolbyUpgradePage')) {
        if (!$Nsi.Contains($Required)) { throw "Missing upgrade behavior: $Required" }
      }
      if ($Nsi.Contains('Page custom PageReinstall') -or $Nsi.Contains('!insertmacro CheckIfAppIsRunning')) {
        throw 'Unexpected stock maintenance or force-shutdown flow'
      }
    }
    $Installer = Join-Path $Work "$Version.exe"
    Copy-Item -LiteralPath "$Release\bundle\nsis\${Name}_${Version}_$Arch-setup.exe" -Destination $Installer
    $Digest = (Get-FileHash -LiteralPath $Installer -Algorithm SHA256).Hash
    [IO.File]::WriteAllText("$Installer.sha256", $Digest)
    Write-Output "Staged $Version ($Hash) as $Name in $Work"
  }
} finally {
  $env:TAURI_CONFIG = $OldConfig
  $env:CARGO_TARGET_DIR = $OldTarget
  Pop-Location
}
