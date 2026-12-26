# Assemble the already built packages. Never publish or sign implicitly.
param(
  [string]$Destination='release',
  [ValidateSet('x64','arm64')][string]$Architecture=([Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant())
)
$ErrorActionPreference='Stop'
$Root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $Root
try {
  $Config=Get-Content -Raw src-tauri\tauri.conf.json | ConvertFrom-Json
  $Version=$Config.version
  $Brand=$Config.productName
  if($Version -ne (Get-Content -Raw package.json|ConvertFrom-Json).version -or $Brand -notmatch '^[a-zA-Z]+$'){throw 'Check version and product name'}
  $Out=(New-Item -ItemType Directory -Force $Destination).FullName
  $Target=Join-Path $Root 'src-tauri\target\release'
  $Name="$($Brand)_$($Version)_$($Architecture.ToLowerInvariant())"
  $Setup=Join-Path $Target "bundle\nsis\$Name-setup.exe"
  if(!(Test-Path -LiteralPath $Setup)){throw 'Build the NSIS installer first'}
  node scripts/manual.mjs $Out
  if($LASTEXITCODE -ne 0){throw 'Unable to prepare handbook'}
  $Portable=Join-Path $Root ('.dev\portable-'+[Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $Portable -Force | Out-Null
  Copy-Item -LiteralPath $Setup -Destination $Out
  Copy-Item -LiteralPath "$Target\Folby.exe" -Destination $Portable
  if(Test-Path -LiteralPath "$Target\WebView2Loader.dll"){
    Copy-Item -LiteralPath "$Target\WebView2Loader.dll" -Destination $Portable
  }
  New-Item -ItemType File -Path "$Portable\Folby.portable" | Out-Null
  Copy-Item -LiteralPath 'LICENSE','THIRD_PARTY_NOTICES.txt' -Destination $Portable
  Copy-Item -LiteralPath 'docs\PORTABLE.txt' -Destination "$Portable\README.txt"
  New-Item -ItemType Directory -Path "$Portable\docs" | Out-Null
  $Prefix="$($Brand)_$($Version)"
  Copy-Item -LiteralPath "$Out\$($Prefix)_handbook.html" -Destination "$Portable\docs\Handbook_zh-CN.html"
  Copy-Item -LiteralPath "$Out\$($Prefix)_guide_en.html" -Destination "$Portable\docs\Guide_en.html"
  Copy-Item -LiteralPath "$Out\$($Prefix)_guide_ja.html" -Destination "$Portable\docs\Guide_ja.html"
  Compress-Archive -Path "$Portable\*" -DestinationPath "$Out\$Name-portable.zip" -Force
  $Source=Join-Path $Out "$($Brand)_$($Version)_source.zip"
  git archive --format=zip "--prefix=$Brand-$Version/" --output=$Source HEAD
  if($LASTEXITCODE -ne 0){throw 'Unable to archive the Git tree'}
  $Files=Get-ChildItem -Path $Out -File | Where-Object { $_.Name.StartsWith(($Brand+'_'+$Version+'_')) -and $_.Extension -in '.exe','.zip','.deb','.dmg','.html' } | Sort-Object Name
  $Lines=foreach($File in $Files){(Get-FileHash -LiteralPath $File.FullName -Algorithm SHA256).Hash.ToLowerInvariant()+'  '+$File.Name}
  $Lines | Set-Content "$Out\SHA256SUMS.txt" -Encoding ascii
  $Files | Select-Object Name,Length
} finally { Pop-Location }
