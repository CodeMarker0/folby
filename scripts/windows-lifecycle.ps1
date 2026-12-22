# Use only packages built by windows-stage.ps1 in a fresh run directory.
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{16}$')][string]$RunId,
  [Parameter(Mandatory=$true)][ValidatePattern('^\d+\.\d+\.\d+(?:-[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*)?$')][string[]]$Versions
)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Work = Join-Path $Root ".dev\lifecycle-$RunId"
$Name = "FolbyQA$RunId"
$Id = "studio.folby.test$RunId"
$Trial = [Guid]::NewGuid().ToString('N')
$HomeDir = Join-Path $Work $Trial
$Dir = Join-Path $HomeDir "$([char]0x5b89)$([char]0x88c5) Folby"
$Data = Join-Path $env:LOCALAPPDATA $Id
$Exe = Join-Path $Dir "$Name.exe"
$Undo = Join-Path $Dir 'uninstall.exe'
$Keep = Join-Path $Dir 'user document.md'
$Reg = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$Name"
$Association = "HKCU:\Software\Classes\$Name.Markdown"
$Types = @("HKCU:\Software\Classes\.md$RunId\OpenWithProgids", "HKCU:\Software\Classes\.markdown$RunId\OpenWithProgids")
function Check-Binary([string]$Path) {
  $Item = Get-Item -LiteralPath $Path
  if ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link $Path" }
}
function Invoke-Package([string]$File, [string]$Options, [int]$Expected = 0) {
  Check-Binary $File
  $Task = Start-Process -FilePath $File -ArgumentList $Options -WindowStyle Hidden -Wait -PassThru
  if ($Task.ExitCode -ne $Expected) { throw "Package exit $($Task.ExitCode), expected $Expected" }
}
function Assert-Install([string]$Version) {
  Check-Binary $Dir
  Check-Binary $Exe
  Check-Binary $Undo
  $State = Get-ItemProperty -LiteralPath $Reg
  if ($State.DisplayName -ne $Name -or $State.DisplayVersion -ne $Version -or
      $State.InstallLocation.Trim('"') -ne $Dir -or $State.UninstallString.Trim('"') -ne $Undo) { throw "Incorrect registration for $Version" }
  $Open = (Get-Item -LiteralPath "$Association\shell\open\command").GetValue('')
  if ($Open -ne ('"'+$Exe+'" "%1"')) { throw "Unexpected Open With target $Open" }
  foreach ($Type in $Types) {
    if ((Get-Item -LiteralPath $Type).GetValueNames() -notcontains "$Name.Markdown") { throw "Missing association $Type" }
  }
  # PE fixed versions are numeric. DisplayVersion above must still include
  # the exact SemVer prerelease suffix.
  $Pe = (Get-Item -LiteralPath $Exe).VersionInfo
  $Core = "$($Pe.FileMajorPart).$($Pe.FileMinorPart).$($Pe.FileBuildPart)"
  if ($Core -ne $Version.Split('-')[0]) { throw "Incorrect executable for $Version" }
  if ((Get-FileHash -LiteralPath $Keep).Hash -ne $Original) { throw 'User file changed' }
  if (Get-ChildItem -LiteralPath $Dir -Filter '.folby-setup-*' -Force) { throw 'Unfinished setup directory' }
  Write-Output "Verified install, version, registration and associations for $Version"
}
function Test-AutomaticUpgrade([string]$Version) {
  return [version]($Version.Split('-')[0]) -ge [version]'1.1.3'
}
function Invoke-Replacement([string]$Version, [string]$Options) {
  # Only the previous uninstaller removes the whole uninstall key. An
  # in-place overwrite can pass file/version checks but leaves this witness.
  $Automatic = Test-AutomaticUpgrade $Version
  if ($Automatic) { Set-ItemProperty -LiteralPath $Reg -Name FolbyUpgradeWitness -Value $Trial }
  Invoke-Package "$Work\$Version.exe" $Options
  Assert-Install $Version
  if ($Automatic -and (Get-Item -LiteralPath $Reg).GetValueNames() -contains 'FolbyUpgradeWitness') {
    throw 'Previous installation was overwritten without running its uninstaller'
  }
}
function Test-Preflight([string]$Version, [string]$Installed) {
  $Installer = "$Work\$Version.exe"
  $Before = @((Get-FileHash -LiteralPath $Exe).Hash, (Get-FileHash -LiteralPath $Undo).Hash)
  $Record = Get-ItemProperty -LiteralPath $Reg
  Set-ItemProperty -LiteralPath $Reg -Name FolbyUpgradeWitness -Value $Trial
  try {
    Set-ItemProperty -LiteralPath $Reg -Name UninstallString -Value ($Record.UninstallString + ' /INVALID')
    Invoke-Package $Installer '/S /NS /UPDATE' 3
  } finally {
    Set-ItemProperty -LiteralPath $Reg -Name UninstallString -Value $Record.UninstallString
  }
  try {
    # A stable build of the same numeric version is newer than its prerelease.
    $Newer = if ($Version.Contains('-')) { $Version.Split('-')[0] } else { '999.0.0' }
    Set-ItemProperty -LiteralPath $Reg -Name DisplayVersion -Value $Newer
    Invoke-Package $Installer '/S /NS' 4
  } finally {
    Set-ItemProperty -LiteralPath $Reg -Name DisplayVersion -Value $Record.DisplayVersion
  }
  $Lock = [IO.File]::Open($Exe, 'Open', 'Read', 'Read')
  try { Invoke-Package $Installer '/S /NS /UPDATE' 5 } finally { $Lock.Dispose() }
  Assert-Install $Installed
  if ((Get-ItemProperty -LiteralPath $Reg).FolbyUpgradeWitness -ne $Trial -or
      (Get-FileHash -LiteralPath $Exe).Hash -ne $Before[0] -or
      (Get-FileHash -LiteralPath $Undo).Hash -ne $Before[1]) { throw 'Preflight changed the old installation' }
  Write-Output 'Verified malformed registration, downgrade and locked-file guards'
}
function Test-Editor([string]$Phase, [string]$Version) {
  node scripts/windows-lifecycle.mjs $RunId $Phase $Version $Trial $Latest
  if ($LASTEXITCODE) { throw "Editor $Phase failed" }
  Check-Binary $Data
  Start-Sleep -Milliseconds 600
}
function Test-UpdateRelaunch {
  $active = Join-Path $HomeDir 'current.md'
  Set-Content -LiteralPath $active -Value '# Current document' -Encoding utf8
  $initial = Start-Process -FilePath $Exe -ArgumentList ('"'+$active+'"') -WindowStyle Hidden -PassThru
  function Assert-RestoredEditor {
    for ($i=0; $i -lt 100; $i++) {
      Start-Sleep -Milliseconds 200
      $apps = @(Get-Process -Name $Name -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe })
      if ($apps.Count -eq 1 -and $apps[0].MainWindowTitle -like 'current.md *') { break }
    }
    if ($apps.Count -ne 1 -or $apps[0].MainWindowTitle -notlike 'current.md *') {
      throw 'Expected one editor with the previously active document'
    }
    if (!$apps[0].CloseMainWindow() -or !$apps[0].WaitForExit(15000)) { throw 'Editor did not close' }
    $s = Get-Content -Raw -LiteralPath "$Data\settings.json" | ConvertFrom-Json
    if ($s.active -ne $active -or $s.opened.Count -lt 2) { throw 'Session not restored' }
  }
  Assert-RestoredEditor
  if (!$initial.HasExited) { throw 'Seed editor still open' }
  $legacy = Join-Path $HomeDir "$Name-$Latest-installer.exe"
  Copy-Item -LiteralPath "$Work\$Latest.exe" -Destination $legacy
  foreach ($case in @(
    @{setup=$legacy; args='/S /UPDATE'},
    @{setup="$Work\$Latest.exe"; args=('/S /UPDATE /R /ARGS "'+$Keep+'"')},
    @{setup="$Work\$Latest.exe"; args='/P /UPDATE /R /ARGS'}
  )) {
    # Wait for the installer only. Its new editor should stay open.
    $job = Start-Process -FilePath $case.setup -ArgumentList $case.args -WindowStyle Hidden -PassThru
    if (!$job.WaitForExit(45000) -or $job.ExitCode) { throw 'Updater installation failed' }
    Assert-RestoredEditor
    Assert-Install $Latest
  }
  Write-Output 'Verified pre-1.1.7 and current updater relaunch and restored tabs'
}
function Remove-TestInstall([bool]$Reset) {
  Assert-Install $Latest
  $Options = if ($Reset) { '/S /DELETEAPPDATA' } else { '/S' }
  Invoke-Package $Undo $Options
  foreach ($Path in @($Exe,$Undo,$Reg,$Association,"$Dir\LICENSE","$Dir\WebView2Loader.dll","$Dir\THIRD_PARTY_NOTICES.txt")) {
    if (Test-Path -LiteralPath $Path) { throw "Leftover $Path" }
  }
  foreach ($Type in $Types) {
    $Values = (Get-Item -LiteralPath $Type).GetValueNames()
    if ($Values -contains "$Name.Markdown") { throw 'Stale association' }
    if ($Values -notcontains "Other$RunId.Markdown") { throw 'Uninstaller removed another association' }
  }
  if ((Get-FileHash -LiteralPath $Keep).Hash -ne $Original) { throw 'Uninstall changed user file' }
  if ((Test-Path -LiteralPath "$Data\settings.json") -eq $Reset) { throw 'Unexpected settings state after uninstall' }
  if ($Reset -and (Test-Path -LiteralPath $Data)) { throw 'Application data not fully removed' }
  Write-Output "Verified uninstall, reset=$Reset"
}
Push-Location $Root
try {
  Check-Binary $Work
  $Latest = $Versions[-1]
  foreach ($Version in $Versions) {
    $File = Join-Path $Work "$Version.exe"
    if ((Get-FileHash -LiteralPath $File).Hash -ne [IO.File]::ReadAllText("$File.sha256")) { throw 'Unexpected package bytes' }
  }
  if (Get-Process -Name $Name -ErrorAction SilentlyContinue) { throw 'QA process still running' }
  foreach ($Path in @($Dir,$Data,(Join-Path $env:APPDATA $Id),$Reg,$Association,"HKCU:\Software\$Name",(Join-Path $env:LOCALAPPDATA $Name),
      (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) "$Name.lnk"),
      (Join-Path ([Environment]::GetFolderPath('Programs')) "$Name.lnk"))) {
    if (Test-Path -LiteralPath $Path) { throw "Run ID is already in use: $Path" }
  }
  foreach ($Type in $Types) {
    if ((Test-Path -LiteralPath $Type) -and (Get-Item -LiteralPath $Type).GetValueNames().Count) { throw "Unexpected association: $Type" }
  }
  Write-Output "Trial $Trial"
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  [IO.File]::WriteAllText($Keep, 'Preserve user files including on reset')
  $Original = (Get-FileHash -LiteralPath $Keep).Hash
  $First = $true
  foreach ($Version in $Versions) {
    if ($First) {
      Invoke-Package "$Work\$Version.exe" "/S /NS /D=$Dir"
      Assert-Install $Version
      foreach ($Type in $Types) {
        New-ItemProperty -LiteralPath $Type -Name "Other$RunId.Markdown" -Value '' -PropertyType String | Out-Null
      }
      Test-Editor seed $Version
      Assert-Install $Version
      $First = $false
    } else {
      if (Test-AutomaticUpgrade $Version) { Test-Preflight $Version $Installed }
      Invoke-Replacement $Version '/S /NS /UPDATE'
    }
    $Installed = $Version
  }
  Test-Editor recover $Latest
  Invoke-Replacement $Latest '/S /NS'
  if (Test-AutomaticUpgrade $Latest) {
    Invoke-Replacement $Latest '/P /NS /UPDATE'
  }
  Test-Editor busy $Latest
  Remove-TestInstall $false
  Invoke-Package "$Work\$Latest.exe" "/S /NS /D=$Dir"
  Assert-Install $Latest
  Test-Editor reopen $Latest
  if ([version]($Latest.Split('-')[0]) -ge [version]'1.1.7') { Test-UpdateRelaunch }
  Remove-TestInstall $true
  foreach ($Type in $Types) {
    Remove-ItemProperty -LiteralPath $Type -Name "Other$RunId.Markdown"
    foreach ($Key in @($Type, (Split-Path -Parent $Type))) {
      $Entry = Get-Item -LiteralPath $Key
      if (!$Entry.ValueCount -and !$Entry.SubKeyCount) { Remove-Item -LiteralPath $Key }
    }
  }
  Write-Output 'Lifecycle passed'
} finally { Pop-Location }
