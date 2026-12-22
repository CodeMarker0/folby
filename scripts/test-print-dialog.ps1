# Only inspect the QA copy and its WebView2 processes. Never submit a print job.
param([Parameter(Mandatory=$true)][int]$AppProcess)
$ErrorActionPreference='Stop'
$Root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\.dev\native-'))
$App=Get-Process -Id $AppProcess
if ($App.ProcessName -ne 'Folby' -or !$App.Path.StartsWith($Root) -or
    !(Test-Path -LiteralPath ([IO.Path]::ChangeExtension($App.Path,'portable')))) {
  throw 'Expected the isolated portable test executable'
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$UI=[System.Windows.Automation.AutomationElement]
$Scope=[System.Windows.Automation.TreeScope]
$All=[System.Windows.Automation.Condition]::TrueCondition
$WebViews=Get-CimInstance -ClassName Win32_Process -Filter "Name='msedgewebview2.exe'"
$Ids=@($AppProcess)
1..5 | ForEach-Object {
  $Ids+=@($WebViews | Where-Object { $_.ParentProcessId -in $Ids -and $_.ProcessId -notin $Ids } |
    Select-Object -ExpandProperty ProcessId)
}
for ($i=0; $i -lt 30 -and !$App.HasExited; $i++) {
  foreach ($Window in $UI::RootElement.FindAll($Scope::Children,$All)) {
    try {
      if ($Window.Current.ProcessId -notin $Ids) { continue }
      $Printers=$false
      $Cancel=$null
      foreach ($Control in $Window.FindAll($Scope::Descendants,$All)) {
        $Name=$Control.Current.Name
        if ($Name -match '打印机|Printer|Destination|Microsoft Print to PDF|打印份数') { $Printers=$true }
        if ($Name -match '^(Cancel|取消)(\(&C\))?$' -and
            $Control.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button) {
          $Cancel=$Control
        }
      }
      if ($Printers -and $null -ne $Cancel) {
        $Cancel.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Write-Output 'Verified printer controls and cancelled printing'
        exit 0
      }
    } catch [System.Windows.Automation.ElementNotAvailableException] {}
  }
  Start-Sleep -Milliseconds 300
}
throw 'Print dialog not found. This test supports Chinese and English printer controls.'
