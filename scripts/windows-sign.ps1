# Opt-in production build. The signing provider retains the private key.
param(
  [string]$Thumbprint = $env:FOLBY_SIGNING_THUMBPRINT,
  [string]$TimestampUrl = $env:FOLBY_TIMESTAMP_URL
)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Thumbprint = ($Thumbprint -replace '\s', '').ToUpperInvariant()
if ($Thumbprint -notmatch '^[A-F0-9]{40}$') { throw 'Supply a code-signing certificate thumbprint' }
$Server = $null
if (![Uri]::TryCreate($TimestampUrl, [UriKind]::Absolute, [ref]$Server) -or
    $Server.Scheme -ne 'https' -or $Server.UserInfo -or $Server.Fragment -or
    $TimestampUrl -notmatch '^https://[a-zA-Z0-9.-]+(:\d+)?(/[a-zA-Z0-9._/-]*)?$') {
  throw 'Supply an HTTPS RFC 3161 timestamp endpoint without credentials or query parameters'
}
$Cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
  Where-Object { $_.Thumbprint -eq $Thumbprint }
if (!$Cert -or !$Cert.HasPrivateKey) { throw 'Signing certificate and private key unavailable in CurrentUser\My' }
if ($Cert.NotBefore -gt (Get-Date) -or $Cert.NotAfter -le (Get-Date) -or
    $Cert.Subject -eq $Cert.Issuer -or !$Cert.Verify()) { throw 'Signing certificate is invalid, self-signed or untrusted' }
$Tool = (Get-Command signtool.exe -CommandType Application -ErrorAction Stop).Source
function Assert-Publisher([string]$Path) {
  $Signature = Get-AuthenticodeSignature -LiteralPath $Path
  if ($Signature.Status -ne 'Valid' -or $Signature.SignerCertificate.Thumbprint -ne $Thumbprint -or
      !$Signature.TimeStamperCertificate) { throw "Unexpected or untimestamped signature: $Path" }
  & $Tool verify /pa /all /tw $Path
  if ($LASTEXITCODE) { throw "SignTool rejected $Path" }
  Write-Output "Verified publisher and timestamp for $Path"
}
Push-Location $Root
try {
  if ($env:CARGO_TARGET_DIR -or $env:TAURI_CONFIG) { throw 'Clear CARGO_TARGET_DIR and TAURI_CONFIG before signing' }
  $Project = Get-Content src-tauri\tauri.conf.json -Raw | ConvertFrom-Json
  $Target = Join-Path $Root 'src-tauri\target\release'
  $Portable = Join-Path $Target 'Folby.exe'
  $Arch = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
  $Setup = Join-Path $Target "bundle\nsis\Folby_$($Project.version)_$Arch-setup.exe"
  $File = Join-Path $Root ('.dev\sign-'+[Guid]::NewGuid().ToString('N')+'.json')
  New-Item -ItemType Directory -Force -Path (Join-Path $Root '.dev') | Out-Null
  $Windows = @{certificateThumbprint=$Thumbprint;digestAlgorithm='sha256';timestampUrl=$TimestampUrl;tsp=$true}
  [IO.File]::WriteAllText($File, (@{bundle=@{windows=$Windows}} | ConvertTo-Json -Depth 6))
  try {
    .\node_modules\.bin\tauri.cmd build --bundles nsis --config $File
    if ($LASTEXITCODE) { throw 'Signed NSIS build failed' }
  } finally { Remove-Item -LiteralPath $File }
  Assert-Publisher $Setup
  # The bundler can restore the original, unstamped executable after NSIS.
  if ((Get-AuthenticodeSignature -LiteralPath $Portable).Status -eq 'NotSigned') {
    & $Tool sign /sha1 $Thumbprint /fd SHA256 /tr $TimestampUrl /td SHA256 $Portable
    if ($LASTEXITCODE) { throw 'Portable signing failed' }
  }
  Assert-Publisher $Portable
} finally { Pop-Location }
