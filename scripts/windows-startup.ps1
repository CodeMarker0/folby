# Measure the installed program shape with no debugging protocol.
param([int]$Count=6)
$ErrorActionPreference='Stop'
$Root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if(Get-Process -Name qiye,Folby -ErrorAction SilentlyContinue){throw 'Close Folby before running this isolated test'}
$Target=Join-Path $Root 'src-tauri\target\release'
$RunDir=Join-Path $Root ('.dev\startup-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $RunDir -Force | Out-Null
Copy-Item -LiteralPath "$Target\Folby.exe" -Destination $RunDir
if(Test-Path -LiteralPath "$Target\WebView2Loader.dll"){Copy-Item -LiteralPath "$Target\WebView2Loader.dll" -Destination $RunDir}
New-Item -ItemType File "$RunDir\Folby.portable" | Out-Null
$OldProfile=$env:WEBVIEW2_USER_DATA_FOLDER
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $RunDir 'profile'
$Results=@()
try{
  for($Index=0;$Index -lt $Count;$Index++){
    $Clock=[Diagnostics.Stopwatch]::StartNew()
    $Proc=Start-Process -FilePath "$RunDir\Folby.exe" -WorkingDirectory $RunDir -WindowStyle Hidden -PassThru
    try {
      do {
        Start-Sleep -Milliseconds 10
        $Proc.Refresh()
        if($Proc.HasExited -or $Clock.ElapsedMilliseconds -gt 13000){throw 'Window never appeared'}
      } until ($Proc.MainWindowHandle -ne [IntPtr]::Zero -and $Proc.MainWindowTitle -match '\.md')
      $Clock.Stop()
      Start-Sleep -Milliseconds 2100
      $Ids=@($Proc.Id)
      $All=Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'"
      1..4 | ForEach-Object { $Ids+=@($All | Where-Object {$_.ParentProcessId -in $Ids -and $_.ProcessId -notin $Ids} | Select-Object -ExpandProperty ProcessId) }
      $Processes=Get-Process -Id $Ids -ErrorAction SilentlyContinue
      $Proc.Refresh()
      $Row=[pscustomobject]@{
         launch=$Index+1
         visibleMs=$Clock.ElapsedMilliseconds
         processes=$Processes.Count
         rustPrivateMiB=[Math]::Round($Proc.PrivateMemorySize64/1MB,1)
         totalPrivateMiB=[Math]::Round(($Processes | Measure-Object PrivateMemorySize64 -Sum).Sum/1MB,1)
         totalWorkingSetMiB=[Math]::Round(($Processes | Measure-Object WorkingSet64 -Sum).Sum/1MB,1)
      }
      $Row | ConvertTo-Json -Compress
      $Results+=$Row
      $null=$Proc.CloseMainWindow()
      if(!$Proc.WaitForExit(5000)){throw 'App did not exit'}
    } finally {
      if(!$Proc.HasExited -and $Proc.Path -eq "$RunDir\Folby.exe"){$Proc.Kill()}
    }
    Start-Sleep -Milliseconds 650
  }
  $Results | ConvertTo-Json | Set-Content -Encoding utf8 "$RunDir\startup.json"
} finally { $env:WEBVIEW2_USER_DATA_FOLDER=$OldProfile }
