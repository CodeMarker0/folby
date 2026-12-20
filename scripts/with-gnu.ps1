# Optional for Windows machines where the MSVC build tools are unavailable.
# Install Rust stable GNU and unpack WinLibs under .dev/mingw64 beforehand.
param([ValidateSet('desktop','package','test','clippy')][string]$Action='desktop')
$ErrorActionPreference='Stop'
$Root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$OldPath=$env:Path
$OldToolchain=$env:RUSTUP_TOOLCHAIN
Push-Location $Root
try {
  $env:Path="$Root\.dev\mingw64\bin;$env:USERPROFILE\.cargo\bin;$env:Path"
  $env:RUSTUP_TOOLCHAIN='stable-x86_64-pc-windows-gnu'
  if (!(Get-Command gcc -ErrorAction SilentlyContinue)){ throw 'Install MinGW-w64 gcc first' }
  if ($Action -eq 'test'){
    cargo test --manifest-path src-tauri/Cargo.toml --locked --lib
  } elseif ($Action -eq 'clippy'){
    cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
  } else {
    npm.cmd run $Action
  }
  if ($LASTEXITCODE -ne 0){throw "Folby $Action failed with $LASTEXITCODE"}
} finally {
  Pop-Location
  $env:Path=$OldPath
  $env:RUSTUP_TOOLCHAIN=$OldToolchain
}
