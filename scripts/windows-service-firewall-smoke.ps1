param(
    [Parameter(Mandatory)][string]$First,
    [Parameter(Mandatory)][string]$Second
)

$ErrorActionPreference = 'Stop'
$manifest = Get-Content -LiteralPath (Join-Path $First 'resources\app\package.json') -Raw | ConvertFrom-Json
$service = if ($manifest.productName.EndsWith(' TPR Edition')) { 'TotalTelemetryCommunityTPR' } else { 'TotalTelemetryCommunity' }
$ruleName = "$service-Caddy-HTTPS"
$manager = 'manage-windows-service.ps1'
$firstManager = Join-Path $First $manager
$secondManager = Join-Path $Second $manager
$root = Join-Path $env:RUNNER_TEMP ('service-firewall-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start()
$port = $listener.LocalEndpoint.Port
$listener.Stop()
$options = @{
    Port = $port
    StorageFolder = $root
    SharedKey = ConvertTo-SecureString 'test-service-firewall-shared-key' -AsPlainText -Force
    OwnerPassword = ConvertTo-SecureString 'test-service-firewall-owner-password' -AsPlainText -Force
}

function Assert-Firewall {
    param([string]$Package)
    $rule = Get-NetFirewallRule -PolicyStore PersistentStore -Name $ruleName
    $program = ($rule | Get-NetFirewallApplicationFilter).Program
    $ports = $rule | Get-NetFirewallPortFilter
    if (@($rule).Count -ne 1 -or $program -ne (Join-Path $Package 'resources\caddy\caddy.exe') -or
        $rule.Direction -ne 'Inbound' -or $rule.Action -ne 'Allow' -or $rule.Enabled -ne 'True' -or
        $ports.Protocol -ne 'TCP' -or @($ports.LocalPort).Count -ne 2 -or
        '80' -notin $ports.LocalPort -or '443' -notin $ports.LocalPort) {
        throw "The firewall rule does not match the active Caddy package: $program."
    }
}

# Stub ACME and Caddy startup. Windows Firewall and the service registration remain real.
foreach ($package in $First,$Second) {
    Set-Content -LiteralPath (Join-Path $package 'resources\app\caddy-host.cjs') -Encoding ASCII -Value @'
exports.createCaddyHost = () => ({start:async () => {},stop:async () => {}});
'@
}
$secondManifest = Join-Path $Second 'resources\app\package.json'
$newVersion = [version]$manifest.version
$manifest.version = '{0}.{1}.{2:D3}' -f $newVersion.Major,$newVersion.Minor,($newVersion.Build + 1)
[IO.File]::WriteAllText($secondManifest,($manifest | ConvertTo-Json -Depth 20),[Text.UTF8Encoding]::new($false))

try {
    Write-Output "Checking local-only service install."
    & $firstManager -Action Install @options
    if (Get-NetFirewallRule -PolicyStore PersistentStore -Name $ruleName -ErrorAction SilentlyContinue) {
        throw 'Local-only hosting created an inbound firewall rule.'
    }
    & $firstManager -Action Stop
    & $firstManager -Action Install -Configure -HttpsHostname firewall-smoke.invalid @options
    Assert-Firewall $First
    Write-Output "Checking firewall preservation during a failed service upgrade."

    $worker = Join-Path $Second 'resources\app\service-host.cjs'
    $originalWorker = [IO.File]::ReadAllBytes($worker)
    [IO.File]::WriteAllText($worker,"throw new Error('Test startup failure');")
    try {
        & $secondManager -Action Update
        throw 'The deliberately broken upgrade unexpectedly succeeded.'
    } catch {
        if ($_.Exception.Message -notmatch 'previous service is running') { throw }
    } finally {
        [IO.File]::WriteAllBytes($worker,$originalWorker)
    }
    Assert-Firewall $First

    Write-Output "Checking firewall handoff during a successful service upgrade."
    & $secondManager -Action Update
    Assert-Firewall $Second

    Add-Type -AssemblyName System.Security
    $request = Join-Path $root 'uninstall.bin'
    $payload = @{expectedWrapper = Join-Path $Second 'resources\service\CommunityService.exe'; startDesktop = $true}
    $bytes = [Text.Encoding]::UTF8.GetBytes(($payload | ConvertTo-Json -Compress))
    [IO.File]::WriteAllBytes($request,[Security.Cryptography.ProtectedData]::Protect(
        $bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))
    & $firstManager -Action Uninstall -DashboardRequest $request
    Assert-Firewall $First

    & $firstManager -Action Install
        & $firstManager -Action Uninstall
    if (Get-NetFirewallRule -PolicyStore PersistentStore -Name $ruleName -ErrorAction SilentlyContinue) {
        throw 'Uninstall left a service firewall rule behind.'
    }
} catch {
    Write-Host $_.ToString()
    throw
} finally {
    $registered = Get-CimInstance Win32_Service -Filter "Name='$service'"
    if ($registered) {
        $current = Split-Path (Split-Path (Split-Path $registered.PathName.Trim('"') -Parent) -Parent) -Parent
        try { & (Join-Path $current $manager) -Action Uninstall }
        catch { Write-Warning $_.ToString() }
    }
    Get-NetFirewallRule -PolicyStore PersistentStore -Name $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    Remove-Item -LiteralPath $root -Recurse -Force
}
