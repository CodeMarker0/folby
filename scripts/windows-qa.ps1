# Build under a fresh app identifier so Tauri cannot forward test documents to
# the editor already running on the developer's desktop.
$ErrorActionPreference='Stop'
$Root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Id='qa'+[Guid]::NewGuid().ToString('N')
$Work=Join-Path $Root ('.dev\'+$Id)
$Project=Join-Path $Work 'src-tauri'
$Bin=Join-Path $Work 'bin'
$OldTarget=$env:CARGO_TARGET_DIR
$OldConfig=$env:TAURI_CONFIG
Push-Location $Root
try {
  $env:TAURI_CONFIG=$null
  $env:CARGO_TARGET_DIR=Join-Path $Root 'src-tauri\target'
  npm.cmd run build
  if($LASTEXITCODE){throw 'Frontend build failed'}
  New-Item -ItemType Directory -Path $Project,$Bin -Force | Out-Null
  Copy-Item -LiteralPath 'dist','examples','examples-en','examples-ja','LICENSE','THIRD_PARTY_NOTICES.txt' -Destination $Work -Recurse
  Get-ChildItem -LiteralPath src-tauri |
    Where-Object { $_.Name -notin 'target','gen' } |
    Copy-Item -Destination $Project -Recurse
  $File=Join-Path $Project 'tauri.conf.json'
  $Json=[IO.File]::ReadAllText($File)
  $Original=($Json | ConvertFrom-Json).identifier
  $Identifier="$Original.$Id"
  $Json=$Json.Replace('"'+$Original+'"','"'+$Identifier+'"')
  if(($Json | ConvertFrom-Json).identifier -ne $Identifier){throw 'Failed to isolate app identifier'}
  [IO.File]::WriteAllText($File,$Json)
  Push-Location $Project
  try {
    cargo build --release --locked --features tauri/custom-protocol
    if($LASTEXITCODE){throw 'Native build failed'}
    $Target=Join-Path $env:CARGO_TARGET_DIR 'release'
    Copy-Item -LiteralPath "$Target\folby.exe" -Destination "$Bin\Folby.exe"
    if(Test-Path -LiteralPath "$Target\WebView2Loader.dll"){
      Copy-Item -LiteralPath "$Target\WebView2Loader.dll" -Destination $Bin
    }
  } finally { Pop-Location }
  Write-Output "Isolated test build $Bin"
  node scripts/windows-editing.mjs $Bin
  if($LASTEXITCODE){throw 'Editing regression failed'}
} finally {
  $env:CARGO_TARGET_DIR=$OldTarget
  $env:TAURI_CONFIG=$OldConfig
  Pop-Location
}
