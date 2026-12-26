# Offline negative tests and an ephemeral Authenticode round trip on disposable
# copies only. This cannot grant trust or produce release artifacts.
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Version = (Get-Content "$Root\src-tauri\tauri.conf.json" -Raw | ConvertFrom-Json).version
$Target = Join-Path $Root 'src-tauri\target\release'
$Arch = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
$Setup = "Folby_${Version}_$Arch-setup.exe"
$Inputs = @("$Target\Folby.exe", "$Target\bundle\nsis\$Setup")
$Signing = Join-Path $PSScriptRoot 'windows-sign.ps1'
$Fake = '0' * 40
function Assert-Rejected([string]$Fingerprint, [string]$Url, [string]$Reason) {
  try {
    & $Signing -Thumbprint $Fingerprint -TimestampUrl $Url
  } catch {
    if ($_.Exception.Message.StartsWith($Reason)) { return }
    throw
  }
  throw 'Invalid signing configuration was accepted'
}
Assert-Rejected 'bad' 'https://example.invalid' 'Supply a code-signing'
Assert-Rejected $Fake 'http://example.invalid' 'Supply an HTTPS'
Assert-Rejected $Fake 'https://private@example.invalid' 'Supply an HTTPS'
Assert-Rejected $Fake 'https://example.invalid?token=1' 'Supply an HTTPS'
Assert-Rejected $Fake 'https://example.invalid' 'Signing certificate and private key unavailable'
Write-Output 'Rejected five invalid configurations'
$Dir = Join-Path $Root ('.dev\test-signature-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Dir -Force | Out-Null
$rsa = [System.Security.Cryptography.RSA]::Create(3072)
$req = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
  "CN=Folby LOCAL TEST ONLY - Not a verified publisher", $rsa,
  [System.Security.Cryptography.HashAlgorithmName]::SHA256,
  [System.Security.Cryptography.RSASignaturePadding]::Pkcs1
)
$oids=[System.Security.Cryptography.OidCollection]::new()
$null=$oids.Add([System.Security.Cryptography.Oid]::new("1.3.6.1.5.5.7.3.3"))
$req.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($oids,$true))
$req.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new([System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature,$true))
$req.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
$cert=$req.CreateSelfSigned([DateTimeOffset]::Now.AddMinutes(-10),[DateTimeOffset]::Now.AddDays(1))
try {
  foreach ($Original in $Inputs) {
    $Before = (Get-FileHash -LiteralPath $Original).Hash
    $Copy = Join-Path $Dir ('TEST-ONLY-'+[IO.Path]::GetFileName($Original))
    Copy-Item -LiteralPath $Original -Destination $Copy
    if ((Get-AuthenticodeSignature -LiteralPath $Copy).Status -ne 'NotSigned') {
      throw 'Use an unsigned build for the disposable signing test'
    }
    Set-AuthenticodeSignature -LiteralPath $Copy -Certificate $cert -HashAlgorithm SHA256 -IncludeChain Signer -Force | Out-Null
    $Result = Get-AuthenticodeSignature -LiteralPath $Copy
    if ($Result.SignerCertificate.Thumbprint -ne $cert.Thumbprint -or
        $Result.Status -notin 'NotTrusted','UnknownError' -or $Result.SignerCertificate.Verify()) {
      throw "Unexpected signature result: $($Result.StatusMessage)"
    }
    if ((Get-FileHash -LiteralPath $Original).Hash -ne $Before) { throw 'Release artifact changed' }
    Write-Output "Test certificate read back on $Copy. $($Result.StatusMessage)"
  }
} finally {
  $cert.Dispose()
  $rsa.Dispose()
}
