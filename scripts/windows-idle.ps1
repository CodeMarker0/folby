# Use a disposable WebView2 profile. Only the child window created here
# is moved between states. No desktop input or debugger is used.
param([int]$Minutes=120, [int]$StepSeconds=60, [string]$Build='src-tauri\target\release')
$ErrorActionPreference='Stop'
if ($Minutes -lt 1 -or $StepSeconds -lt 2) {throw 'Invalid observation duration'}
$Root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Build=(Resolve-Path -LiteralPath $Build).Path
$Exe=Join-Path $Build 'Folby.exe'
$Special=Join-Path (Split-Path $Build) 'src-tauri\tauri.conf.json'
$Isolated=(Test-Path -LiteralPath $Special) -and
    (Get-Content -Raw -LiteralPath $Special | ConvertFrom-Json).identifier -eq 'studio.qiye.inactivetest'
if ($Isolated) {
    $Exe=Join-Path $Build 'qiye.exe'
} elseif (Get-Process -Name qiye,Folby -ErrorAction SilentlyContinue) {
    throw 'Please use a test profile with no active Folby writer'
}
if (!(Test-Path -LiteralPath $Exe)) {throw "Missing $Exe"}
if (-not ('FolbyIdleWindow' -as [type])){
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class FolbyIdleWindow {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int mode);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
}
"@
}
$Dir=Join-Path $Root ('.dev\idle-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Dir -Force | Out-Null
Write-Output "Sandbox $Dir"
$Local=Join-Path $Dir 'Folby.exe'
Copy-Item -LiteralPath $Exe -Destination $Local
$Loader=Join-Path $Build 'WebView2Loader.dll'
if(Test-Path -LiteralPath $Loader){Copy-Item -LiteralPath $Loader -Destination $Dir}
New-Item -ItemType File -Path "$Dir\Folby.portable" | Out-Null
$File=Join-Path $Dir 'inactive.md'
$Line='Folby **Markdown** ' + [char]0x6816 + [char]0x9875 + ' ' + ('ABC ' * 12)
$Gap=[Environment]::NewLine*2
$Block='# A short chapter'+$Gap+(($Line+$Gap)*20)
[IO.File]::WriteAllText($File, $Block*5300)
$Before=(Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash
$Previous=$env:WEBVIEW2_USER_DATA_FOLDER
$OldArgs=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $Dir 'profile'
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$null
$PreviousIds=@()
$State=[ordered]@{
    minutes=$Minutes
    stepSeconds=$StepSeconds
    bytes=(Get-Item -LiteralPath $File).Length
    isolatedIdentifier=$Isolated
    samples=@()
    passed=$false
}
$Report=Join-Path $Dir 'idle.json'
function Save-Observation {
    $State | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $Report -Encoding utf8
}
function Measure-FolbyWindow([string]$Phase,[bool]$Minimized) {
    $Proc.Refresh()
    if($Proc.HasExited -or !$Proc.Responding -or $Proc.MainWindowTitle -notmatch 'inactive\.md'){
        throw 'Test process or document unavailable'
    }
    if([FolbyIdleWindow]::IsIconic($Handle) -ne $Minimized){throw "Window state changed in $Phase"}
    $Ids=@($Proc.Id)
    $All=Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'"
    for($Level=0;$Level -lt 4;$Level++){
        $Ids+=@($All | Where-Object {$_.ParentProcessId -in $Ids -and $_.ProcessId -notin $Ids} | Select-Object -ExpandProperty ProcessId)
    }
    $Group=@(Get-Process -Id $Ids -ErrorAction SilentlyContinue)
    if ($Group.Count -lt 2) {throw 'WebView2 child processes missing'}
    $Row=[pscustomobject]@{
        phase=$Phase
        elapsedSec=[Math]::Round($Clock.Elapsed.TotalSeconds,1)
        processes=$Group.Count
        newProcesses=@($Ids|Where-Object {$_ -notin $PreviousIds}).Count
        rustPrivateMiB=[Math]::Round($Proc.PrivateMemorySize64/1MB,1)
        totalPrivateMiB=[Math]::Round(($Group | Measure-Object PrivateMemorySize64 -Sum).Sum/1MB,1)
        totalWorkingMiB=[Math]::Round(($Group | Measure-Object WorkingSet64 -Sum).Sum/1MB,1)
        handles=($Group | Measure-Object HandleCount -Sum).Sum
        cpuSec=[Math]::Round(($Group | Measure-Object CPU -Sum).Sum,3)
    }
    $State.samples+=$Row
    $script:PreviousIds=$Ids
    Save-Observation
    $Row | ConvertTo-Json -Compress
}
function Set-FolbyWindowState([bool]$Minimized) {
    $Proc.Refresh()
    if ($Proc.HasExited -or $Proc.Path -ne $Local -or $Proc.MainWindowHandle -ne $Handle) {
        throw 'Test application changed its window'
    }
    # SW_SHOWMINNOACTIVE or SW_SHOWNOACTIVATE, with no foreground request.
    $Mode=if($Minimized){7}else{4}
    $null=[FolbyIdleWindow]::ShowWindowAsync($Handle,$Mode)
    for($Retry=0;$Retry -lt 100;$Retry++){
        Start-Sleep -Milliseconds 50
        if ([FolbyIdleWindow]::IsIconic($Handle) -eq $Minimized) {return}
    }
    throw 'Could not set the test window state'
}
$Proc=$null
try {
    $Clock=[Diagnostics.Stopwatch]::StartNew()
    $Proc=Start-Process -FilePath $Local -WorkingDirectory $Dir -ArgumentList ('"'+$File+'"') -WindowStyle Hidden -PassThru
    do {
        Start-Sleep -Milliseconds 50
        $Proc.Refresh()
        if ($Clock.Elapsed.TotalSeconds -gt 20 -or $Proc.HasExited){throw 'Start failed'}
    } until ($Proc.MainWindowHandle -ne [IntPtr]::Zero -and $Proc.MainWindowTitle -match 'inactive\.md')
    $Handle=$Proc.MainWindowHandle
    Start-Sleep -Seconds 5
    Measure-FolbyWindow 'opened' $false
    Start-Sleep -Seconds 25
    Measure-FolbyWindow 'before' $false
    Set-FolbyWindowState $true
    $Start=$Clock.Elapsed.TotalSeconds
    $Length=$Minutes*60
    for($Next=5; ; $Next=[Math]::Min($Next+$StepSeconds,$Length)){
        $Delay=$Next+$Start-$Clock.Elapsed.TotalSeconds
        if($Delay -gt 0){Start-Sleep -Milliseconds ([int](1000*$Delay))}
        Measure-FolbyWindow 'minimized' $true
        if($Next -ge $Length){break}
    }
    Set-FolbyWindowState $false
    Start-Sleep -Seconds 5
    Measure-FolbyWindow 'restored' $false
    Start-Sleep -Seconds 25
    Measure-FolbyWindow 'settled' $false
    $null=$Proc.CloseMainWindow()
    if(!$Proc.WaitForExit(10000) -or $Proc.ExitCode -ne 0){throw 'Unclean shutdown'}
    if((Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash -ne $Before){throw 'Changed manuscript'}
    $State.passed=$true
} finally {
    $env:WEBVIEW2_USER_DATA_FOLDER=$Previous
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$OldArgs
    if($Proc -and !$Proc.HasExited -and $Proc.Path -eq $Local){$Proc.Kill()}
    Save-Observation
}

