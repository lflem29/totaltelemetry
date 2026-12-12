param([Parameter(Mandatory)][string]$Package)

$ErrorActionPreference = 'Stop'
$manifest = Get-Content (Join-Path $Package 'resources\app\package.json') -Raw | ConvertFrom-Json
$name = if ($manifest.productName.EndsWith(' TPR Edition')) { 'TotalTelemetryCommunityTPR' } else { 'TotalTelemetryCommunity' }
$script = Join-Path $Package 'manage-windows-service.ps1'
$data = Join-Path $env:RUNNER_TEMP 'Service Community Storage'
$key = 'test-service-shared-key-only'
$owner = 'test-service-owner-password'
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start()
$port = $listener.LocalEndpoint.Port
$listener.Stop()
$headers = @{ Authorization = "Bearer $key" }
$base = "http://127.0.0.1:$port"
$private = Join-Path $Package 'resources\service\private'
$ready = Join-Path $private 'runtime\ready'
$exe = Join-Path $Package "$($manifest.productName).exe"

function Test-Dashboard {
    param([string]$Mode)
    node (Join-Path $PSScriptRoot 'windows-service-dashboard-smoke.cjs') $exe $Mode
    if ($LASTEXITCODE -ne 0) { throw "The $Mode dashboard failed its smoke test." }
}

try {
    New-Item -ItemType Directory -Path $data -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $data 'existing-data.txt') -Value 'existing community storage'
    & $script -Action Install -Port $port -StorageFolder $data -MinimumGameVersion 1.400 -MinimumEvoRecordDate 2026-09-01 `
        -SharedKey (ConvertTo-SecureString $key -AsPlainText -Force) -OwnerPassword (ConvertTo-SecureString $owner -AsPlainText -Force)
    $service = Get-CimInstance Win32_Service -Filter "Name='$name'"
    if ($service.StartMode -ne 'Auto' -or $service.StartName -notmatch 'Locals*Service' -or $service.State -ne 'Running') {
        throw 'The service is not configured to start automatically with the LocalService identity.'
    }
    $reply = Invoke-RestMethod -Uri "$base/v1/track-records" -Headers $headers
    if ($reply.serverVersion -ne $manifest.version -or !$reply.recordSessionType) { throw 'Incorrect community response.' }
    try { Invoke-RestMethod -Uri "$base/v1/track-records" -ErrorAction Stop; throw 'Authentication was bypassed.' }
    catch { if ($_.Exception.Response.StatusCode.value__ -ne 401) { throw } }
    if (!(Test-Path -LiteralPath (Join-Path $data '.evo-laps'))) { throw 'The service could not write to community storage.' }
    Test-Dashboard managed

    $workerPid = [int](Get-Content -LiteralPath $ready -Raw)
    Stop-Process -Id $workerPid -Force
    $limit = [DateTime]::UtcNow.AddSeconds(55)
    $recovered = $false
    while ([DateTime]::UtcNow -lt $limit) {
        try {
            $newPid = Get-Content -LiteralPath $ready -Raw
            if ([int]$newPid -ne $workerPid) {
                $reply = Invoke-RestMethod -Uri "$base/v1/track-records" -Headers $headers -TimeoutSec 2
                if ($reply.serverVersion -eq $manifest.version) { $recovered = $true; break }
            }
        } catch {}
        Start-Sleep -Milliseconds 500
    }
    if (!$recovered) { throw 'Windows did not recover after the host process exited unexpectedly.' }

    & $script -Action Stop
    if ((Get-Service $name).Status -ne 'Stopped') { throw 'The service did not stop.' }
    if (Test-Path -LiteralPath $ready) { throw 'The host did not shut down cleanly.' }
    & $script -Action Start
    & $script -Action Restart
    & $script -Action Uninstall
    if (Get-Service $name -ErrorAction SilentlyContinue) { throw 'The service is still registered.' }
    if (!(Test-Path -LiteralPath (Join-Path $private 'settings.json')) -or
        !(Test-Path -LiteralPath (Join-Path $data 'existing-data.txt'))) { throw 'Uninstall did not preserve data.' }
    Test-Dashboard portable
    & $script -Action Install
    & $script -Action Uninstall
} finally {
    if (Get-Service $name -ErrorAction SilentlyContinue) {
        & $script -Action Uninstall
    }
    $logs = Join-Path $private 'runtime'
    if (Test-Path -LiteralPath $logs) {
        Get-ChildItem -LiteralPath $logs -Filter '*.log' | ForEach-Object {
            Write-Output $_.Name
            Get-Content -LiteralPath $_.FullName -Tail 25
        }
    }
}
