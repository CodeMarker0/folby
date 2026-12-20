# Run the actual extracted program twice. Only test archives made by this build.
param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference='Stop'
$Root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
if (Get-Process -Name qiye,Folby -ErrorAction SilentlyContinue) {
  throw 'Run with no active desktop editor on a test profile'
}
$Folder=Join-Path $Root ('.dev\portable-test-'+[Guid]::NewGuid().ToString('N'))
$Copy=Join-Path $Folder 'Folby portable'
$Title=([string][char]0x6E56)+[char]0x4E0A+' morning '+[char]0x671D+'.md'
$Document=Join-Path $Folder $Title
New-Item -ItemType Directory -Path $Folder | Out-Null
Expand-Archive -LiteralPath $Archive -DestinationPath $Copy
$Program=Join-Path $Copy 'Folby.exe'
$State=Join-Path $Copy 'QiyeData'
$Settings=Join-Path $State 'settings.json'
foreach ($name in 'Folby.exe','WebView2Loader.dll') {
  if ($name -eq 'WebView2Loader.dll' -and !(Test-Path -LiteralPath "$Root\src-tauri\target\release\$name")) { continue }
  $Target=Join-Path $Root "src-tauri\target\release\$name"
  if((Get-FileHash -LiteralPath (Join-Path $Copy $name)).Hash -ne (Get-FileHash -LiteralPath $Target).Hash){
    throw "Unexpected portable payload $name"
  }
}
if((Test-Path -LiteralPath $State) -or !(Test-Path -LiteralPath (Join-Path $Copy 'Folby.portable') -PathType Leaf)){
  throw 'Expected a fresh portable profile and marker'
}
$NL=[Environment]::NewLine
[IO.File]::WriteAllText($Document,"# $Title"+$NL+$NL+'**Markdown**'+$NL,[Text.UTF8Encoding]::new($true))
$Digest=(Get-FileHash -LiteralPath $Document).Hash
$Profile=$env:WEBVIEW2_USER_DATA_FOLDER
$OldArgs=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $Folder 'profile'
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$null
try {
  foreach($i in 1,2){
    $Options=@{FilePath=$Program; WorkingDirectory=$Copy; WindowStyle='Hidden'; PassThru=$true}
    if($i -eq 1){$Options.ArgumentList='"'+$Document+'"'}
    $Proc=Start-Process @Options
    try {
      $Clock=[Diagnostics.Stopwatch]::StartNew()
      do {
        Start-Sleep -Milliseconds 30
        $Proc.Refresh()
        if($Proc.HasExited -or $Clock.Elapsed.TotalSeconds -gt 20){throw "Missing document window on pass $i"}
      } until ($Proc.MainWindowHandle -ne [IntPtr]::Zero -and $Proc.MainWindowTitle.Contains($Title))
      if ($Proc.Path -ne $Program -or !$Proc.Responding){throw 'Unexpected portable process'}
      Start-Sleep -Milliseconds 1200
      $null=$Proc.CloseMainWindow()
      if(!$Proc.WaitForExit(8000) -or $Proc.ExitCode -ne 0){throw 'Unclean portable exit'}
      $Saved=Get-Content -LiteralPath $Settings -Raw -Encoding utf8 | ConvertFrom-Json
      if($Saved.active -ne $Document -or $Document -notin $Saved.opened){throw 'Portable session did not persist'}
      if((Get-FileHash -LiteralPath $Document).Hash -ne $Digest){throw 'Read altered the fixture'}
      Write-Output "Portable pass $i verified window, portable data and unchanged BOM/CRLF"
    } finally {
      if(!$Proc.HasExited -and $Proc.Path -eq $Program){$Proc.Kill()}
    }
  }
} finally {
  $env:WEBVIEW2_USER_DATA_FOLDER=$Profile
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$OldArgs
}
Write-Output "Verified portable app $Copy"
