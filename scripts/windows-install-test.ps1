# Test a fresh per-user installation in a new directory and remove that
# installation only. Never invoke an uninstaller for a pre-existing app.
param([Parameter(Mandatory=$true)][string]$Installer)
$ErrorActionPreference='Stop'
$Root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$Installer=(Resolve-Path -LiteralPath $Installer).Path
$Reg='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Folby'
$Association='HKCU:\Software\Classes\Folby.Markdown'
$Default=Join-Path $env:LOCALAPPDATA 'Folby'
if ((Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'Qiye')) -or (Test-Path -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Qiye') -or (Test-Path -LiteralPath $Reg) -or (Test-Path -LiteralPath $Association) -or
    (Test-Path -LiteralPath $Default) -or (Get-Process -Name qiye,Folby -ErrorAction SilentlyContinue)) {
    throw 'Existing Folby installation or process detected. Run only on a clean test profile.'
}
$Dir=Join-Path $Root ('.dev\install-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Dir -Force | Out-Null
$Exe=Join-Path $Dir 'Folby.exe'
$Uninstall=Join-Path $Dir 'uninstall.exe'
$Verify=Join-Path $Dir 'keep-this-user-document.md'
$Task=Start-Process -FilePath $Installer -ArgumentList "/S /NS /D=$Dir" -WindowStyle Hidden -Wait -PassThru
if($Task.ExitCode -ne 0 -or !(Test-Path -LiteralPath $Exe)){throw 'Installation failed'}
try {
  Write-Output "Installed $Dir"
  if ((Get-Item -LiteralPath $Dir).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link'}
  'Keep this user document' | Set-Content -LiteralPath $Verify -Encoding utf8
  $Original=(Get-FileHash -LiteralPath $Verify -Algorithm SHA256).Hash
  foreach ($Name in @('Folby.exe','WebView2Loader.dll','LICENSE','THIRD_PARTY_NOTICES.txt')) {
    $Reference=if ($Name -in @('LICENSE','THIRD_PARTY_NOTICES.txt')) {
      Join-Path $Root $Name
    } else {
      Join-Path $Root "src-tauri\target\release\$Name"
    }
    if ($Name -eq 'WebView2Loader.dll' -and !(Test-Path -LiteralPath $Reference)) { continue }
    $Installed=Join-Path $Dir $Name
    if ($Name -eq 'Folby.exe' -and (Get-AuthenticodeSignature -LiteralPath $Installer).Status -ne 'NotSigned') {
      # NSIS and portable executables are independently signed after Tauri
      # stamps the bundle type. verify-release.py compares their program bytes.
      $Publisher = (Get-AuthenticodeSignature -LiteralPath $Installer).SignerCertificate.Thumbprint
      foreach ($File in @($Installer,$Reference,$Installed,$Uninstall)) {
        $Signature = Get-AuthenticodeSignature -LiteralPath $File
        if ($Signature.Status -ne 'Valid' -or !$Signature.TimeStamperCertificate -or
            $Signature.SignerCertificate.Thumbprint -ne $Publisher) { throw "Signature check failed: $File" }
      }
      Write-Output 'Verified installer, portable, installed and uninstall signatures'
    } elseif ($Name -eq 'Folby.exe') {
      # The Tauri bundler stamps the installation format during packaging.
      # Construct the expected bytes in memory and verify the entire image.
      $Compare=@'
const fs = require('node:fs')
const assert = require('node:assert/strict')
const [portable, installed] = process.argv.slice(2).map(file => fs.readFileSync(file))
const before = Buffer.from('__TAURI_BUNDLE_TYPE_VAR_UNK')
const nsis = Buffer.from('__TAURI_BUNDLE_TYPE_VAR_NSS')
const offset = portable.indexOf(before)
assert(offset >= 0 && portable.lastIndexOf(before) === offset, 'Missing or ambiguous Tauri marker')
assert.equal(before.length, nsis.length)
nsis.copy(portable, offset)
assert(portable.equals(installed), 'Unexpected differences in NSIS executable')
console.log('Verified Tauri NSIS marker and all remaining executable bytes')
'@
      $Compare | node - $Reference $Installed
      if ($LASTEXITCODE -ne 0) {throw 'Installed Folby.exe failed the payload check'}
    } elseif ((Get-FileHash -LiteralPath $Installed -Algorithm SHA256).Hash -ne
        (Get-FileHash -LiteralPath $Reference -Algorithm SHA256).Hash) {
      throw "Installed $Name differs from the release build"
    }
    Write-Output "Compared installed $Name against the release build"
  }
  if (!(Test-Path -LiteralPath $Reg)){throw 'Uninstall metadata missing'}
  if (!(Test-Path -LiteralPath $Association)){throw 'Markdown association missing'}
  $Verb=Join-Path $Association 'shell\open'
  $Command=(Get-Item -LiteralPath (Join-Path $Verb 'command')).GetValue('')
  if ($Command -ne ('"'+$Exe+'" "%1"')){throw "Incorrect Open With command $Command"}
  if ((Get-ItemProperty -LiteralPath $Verb).FriendlyAppName -ne 'Folby'){throw 'Wrong Open With label'}
  if ((Get-ItemProperty -LiteralPath $Reg).DisplayName -ne 'Folby'){throw 'Wrong uninstall label'}
  Write-Output 'Open With target and product name verified'
  $env:QIYE_TEST_EXPORT='true'
  node (Join-Path $PSScriptRoot 'windows-smoke.mjs') $Dir
  if($LASTEXITCODE -ne 0){throw 'Native checks failed'}
  Write-Output 'Installed program payload and local profile verified'
} finally {
  if((Test-Path -LiteralPath $Uninstall) -and (Resolve-Path -LiteralPath $Uninstall).Path -eq $Uninstall) {
    $Task=Start-Process -FilePath $Uninstall -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
    for($i=0;$i -lt 100 -and (Test-Path -LiteralPath $Exe);$i++){Start-Sleep -Milliseconds 100}
    if($Task.ExitCode -ne 0 -or (Test-Path -LiteralPath $Exe) -or (Test-Path -LiteralPath $Reg) -or (Test-Path -LiteralPath $Association)){
      throw 'Uninstallation incomplete'
    }
    if ($Original) {
      if(!(Test-Path -LiteralPath $Verify)){throw 'Uninstaller removed a user file'}
      if((Get-FileHash -LiteralPath $Verify -Algorithm SHA256).Hash -ne $Original){throw 'Document changed'}
      Write-Output 'Uninstalled test app. Preserved independent file.'
    }
  }
}
