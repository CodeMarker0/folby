# Use only packages built by windows-stage.ps1 in a fresh run directory.
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{16}$')][string]$RunId,
  [Parameter(Mandatory=$true)][ValidatePattern('^\d+\.\d+\.\d+$')][string[]]$Versions
)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Work = Join-Path $Root ".dev\lifecycle-$RunId"
$Name = "FolbyQA$RunId"
$Id = "studio.qiye.test$RunId"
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
function Invoke-Package([string]$File, [string]$Options) {
  Check-Binary $File
  $Task = Start-Process -FilePath $File -ArgumentList $Options -WindowStyle Hidden -Wait -PassThru
  if ($Task.ExitCode -ne 0) { throw "Package error: $($Task.ExitCode)" }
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
  if ((Get-Item -LiteralPath $Exe).VersionInfo.ProductVersion -notlike "$Version*") { throw "Incorrect executable for $Version" }
  if ((Get-FileHash -LiteralPath $Keep).Hash -ne $Original) { throw 'User file changed' }
  Write-Output "Verified install, version, registration and associations for $Version"
}
function Test-Editor([string]$Phase, [string]$Version) {
  node scripts/windows-lifecycle.mjs $RunId $Phase $Version $Trial $Latest
  if ($LASTEXITCODE) { throw "Editor $Phase failed" }
  Check-Binary $Data
  Start-Sleep -Milliseconds 600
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
  foreach ($Path in @($Dir,$Data,(Join-Path $env:APPDATA $Id),$Reg,$Association,"HKCU:\Software\$Name",(Join-Path $env:LOCALAPPDATA $Name))) {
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
    $Options = if ($First) { "/S /NS /D=$Dir" } else { '/S /NS /UPDATE' }
    Invoke-Package "$Work\$Version.exe" $Options
    Assert-Install $Version
    if ($First) {
      foreach ($Type in $Types) {
        New-ItemProperty -LiteralPath $Type -Name "Other$RunId.Markdown" -Value '' -PropertyType String | Out-Null
      }
      Test-Editor seed $Version
      Assert-Install $Version
      $First = $false
    }
  }
  Test-Editor recover $Latest
  Invoke-Package "$Work\$Latest.exe" '/S /NS'
  Assert-Install $Latest
  Test-Editor busy $Latest
  Remove-TestInstall $false
  Invoke-Package "$Work\$Latest.exe" "/S /NS /D=$Dir"
  Assert-Install $Latest
  Test-Editor reopen $Latest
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
