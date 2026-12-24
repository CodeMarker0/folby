# Sample only the test application and its WebView2 descendants.
param([Parameter(Mandatory)][int]$AppId, [switch]$AsJson)
$ErrorActionPreference = 'Stop'
$webviews = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'"
$ids = @($AppId)
do {
    $children = @($webviews | Where-Object {
        $_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids
    } | Select-Object -ExpandProperty ProcessId)
    $ids += $children
} while ($children.Count)

$rows = @(foreach ($app in Get-Process -Id $ids -ErrorAction SilentlyContinue) {
    $command = ($webviews | Where-Object ProcessId -eq $app.Id).CommandLine
    $role = if ($app.Id -eq $AppId) { 'native' }
            elseif ($command -match '--type=([a-z-]+)') { $Matches[1] }
            else { 'browser' }
    $app | Select-Object Id, Name, HandleCount, PrivateMemorySize64, WorkingSet64, CPU, @{Name='Role';Expression={$role}}
})
if ($AppId -notin $rows.Id) { throw 'Test process exited' }
if ($AsJson) { ConvertTo-Json -InputObject $rows -Compress } else { $rows }
