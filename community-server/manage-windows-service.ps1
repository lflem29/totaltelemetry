# Run in an elevated Windows PowerShell from the extracted package.
[CmdletBinding()]
param(
    [ValidateSet('Install','Reinstall','Update','Start','Stop','Restart','Status','Uninstall','DesktopSettings','SaveRecordCutoffs','SaveDesktopUpdates','CheckDesktopUpdates')]
    [string]$Action = 'Status',
    [string]$StorageFolder,
    [ValidateRange(1,65535)]
    [int]$Port = 8787,
    [ValidateSet('local','network')]
    [string]$ListenOn = 'local',
    [string]$HttpsHostname,
    [string]$MinimumGameVersion,
    [string]$MinimumEvoRecordDate,
    [string]$UpdatesFolder,
    [SecureString]$SharedKey,
    [SecureString]$OwnerPassword,
    [string[]]$TrophyDiscordEvents,
    [SecureString]$TrophyDiscordWebhook,
    [string]$DashboardRequest,
    [switch]$Configure
)

$ErrorActionPreference = 'Stop'
$packageRoot = $PSScriptRoot
$serviceFolder = Join-Path $packageRoot 'resources\service'
$wrapper = Join-Path $serviceFolder 'CommunityService.exe'
$worker = Join-Path $packageRoot 'resources\app\service-host.cjs'
$manifest = Get-Content -LiteralPath (Join-Path $packageRoot 'resources\app\package.json') -Raw | ConvertFrom-Json
$edition = $manifest.productName
$serviceName = if ($edition.EndsWith(' TPR Edition')) { 'TotalTelemetryCommunityTPR' } else { 'TotalTelemetryCommunity' }
$privateFolder = Join-Path $serviceFolder 'private'
$runtimeFolder = Join-Path $privateFolder 'runtime'
$settingsFile = Join-Path $privateFolder 'settings.json'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$sc = Join-Path $env:SystemRoot 'System32\sc.exe'

function Read-DashboardRequest {
    Add-Type -AssemblyName System.Security
    $encrypted = [IO.File]::ReadAllBytes($DashboardRequest)
    $plain = [Security.Cryptography.ProtectedData]::Unprotect(
        $encrypted,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Text.Encoding]::UTF8.GetString($plain) | ConvertFrom-Json
}

function Get-RegisteredPackage {
    param([string]$ImagePath)
    $image = $ImagePath.Trim('"')
    $programs = [IO.Path]::GetFullPath($env:ProgramW6432).TrimEnd('\') + '\'
    if (!$image.StartsWith($programs,[StringComparison]::OrdinalIgnoreCase) -or
        $image -notmatch '\\resources\\service\\CommunityService\.exe$' -or
        [IO.Path]::GetFullPath($image) -ne $image) {
        throw 'The registered service does not point to a Community Server package under Program Files.'
    }
    $private = Join-Path ([IO.Path]::GetDirectoryName($image)) 'private'
    $file = Join-Path $private 'settings.json'
    $ancestor = $file
    while ($ancestor) {
        if ((Test-Path -LiteralPath $ancestor) -and
            ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'The registered service settings include a redirected path.'
        }
        $ancestor = [IO.Path]::GetDirectoryName($ancestor)
    }
    @{ Image = $image; Private = $private; Settings = $file }
}

function Get-RegisteredService {
    Get-CimInstance Win32_Service -Filter "Name='$serviceName'"
}

function Save-RegisteredServiceSettings {
    param($package,$configuration,$registered,[switch]$Stopped)
    $temporary = $package.Settings + '.' + [guid]::NewGuid().ToString('N')
    $backup = $temporary + '.previous'
    try {
        [IO.File]::WriteAllText($temporary,($configuration | ConvertTo-Json -Depth 10),$utf8)
        $current = Get-RegisteredService
        if (!$current -or $current.PathName -ne $registered.PathName -or ($Stopped -and $current.State -ne 'Stopped')) {
            throw 'The Windows service state changed. Refresh the dashboard and try again.'
        }
        [IO.File]::Replace($temporary,$package.Settings,$backup)
    } finally {
        Remove-Item -LiteralPath $temporary -Force -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue
}

function Invoke-Native {
    param([string]$File, [string[]]$Arguments)
    $output = & $File @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) { throw "$([IO.Path]::GetFileName($File)) failed. $output" }
    $output
}

function Wait-ServiceState {
    param([System.ServiceProcess.ServiceControllerStatus]$State)
    $service = Get-Service -Name $serviceName
    try { $service.WaitForStatus($State,[TimeSpan]::FromSeconds(45)) }
    finally { $service.Dispose() }
}

function Get-FullLocalFolder {
    param([string]$Folder)
    if ($Folder -notmatch '^[A-Za-z]:\\') { throw 'Use an absolute local drive path.' }
    $full = [IO.Path]::GetFullPath($Folder)
    if ($full -eq [IO.Path]::GetPathRoot($full)) { throw 'Choose a folder within the drive.' }
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($full))
    if ($drive.DriveType -ne 'Fixed' -or $drive.DriveFormat -ne 'NTFS') { throw 'Choose a local NTFS folder.' }
    $full.TrimEnd('\')
}

function Read-SecureText {
    param([SecureString]$Value)
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Set-ServiceAccess {
    param([string]$Folder, [System.Security.Principal.SecurityIdentifier]$Sid, [string]$Rights)
    $permission = '*{0}:(OI)(CI){1}' -f $Sid.Value,$Rights
    Invoke-Native (Join-Path $env:SystemRoot 'System32\icacls.exe') @($Folder,'/grant:r',$permission) | Out-Null
}

function Copy-Certificates {
    param([string]$Source,[string]$Destination)
    $helper = Join-Path $packageRoot 'resources\app\certificate-copy.cjs'
    $previous = $env:ELECTRON_RUN_AS_NODE
    try {
        # Electron's bundled Node runtime handles long Windows paths in the certificate tree.
        $env:ELECTRON_RUN_AS_NODE = '1'
        Invoke-Native $packageExe @($helper,$Source,$Destination) | Out-Null
    } finally {
        $env:ELECTRON_RUN_AS_NODE = $previous
    }
}

function Set-HostingFirewall {
    param([bool]$EnableHttps)
    $name = "$serviceName-Caddy-HTTPS"
    $existing = Get-NetFirewallRule -PolicyStore PersistentStore -Name $name -ErrorAction SilentlyContinue
    if (!$EnableHttps) {
        if ($existing) { Remove-NetFirewallRule -PolicyStore PersistentStore -Name $name }
        return
    }
    $caddy = Get-Item -LiteralPath (Join-Path $packageRoot 'resources\caddy\caddy.exe')
    if ($caddy -isnot [IO.FileInfo] -or ($caddy.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'The bundled Caddy executable must be a physical file.'
    }
    for ($folder = $caddy.Directory; $folder; $folder = $folder.Parent) {
        if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'The bundled Caddy executable must be in a physical folder.'
        }
    }
    $rule = @{
        PolicyStore = 'PersistentStore'
        Name = $name
        Direction = 'Inbound'
        Action = 'Allow'
        Enabled = 'True'
        Profile = 'Any'
        Program = $caddy.FullName
        Protocol = 'TCP'
        LocalPort = @('80','443')
    }
    if ($existing) { Set-NetFirewallRule @rule | Out-Null }
    else { New-NetFirewallRule @rule -DisplayName "$edition Caddy HTTPS" | Out-Null }
}

function Start-CommunityService {
    param([string]$ConfigurationFile = $settingsFile,
          [string]$ReadyDirectory = $runtimeFolder,
          [string]$ExpectedVersion = $manifest.version)
    $saved = Get-Content -LiteralPath $ConfigurationFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $service = Get-Service -Name $serviceName
    try {
        if ($service.Status -eq 'Stopped') {
            Remove-Item -LiteralPath (Join-Path $ReadyDirectory 'ready') -Force -ErrorAction SilentlyContinue
            Start-Service -Name $serviceName
        }
    } finally { $service.Dispose() }
    Wait-ServiceState Running
    # WinSW can report Running before the application has bound its port.
    $limit = [DateTime]::UtcNow.AddSeconds(25)
    while ([DateTime]::UtcNow -lt $limit) {
        try {
            $headers = @{ Authorization = "Bearer $($saved.key)" }
            $reply = Invoke-RestMethod -Uri "http://127.0.0.1:$($saved.port)/v1/track-records" -Headers $headers -TimeoutSec 2
            if ($reply.serverVersion -eq $ExpectedVersion -and
                (Test-Path -LiteralPath (Join-Path $ReadyDirectory 'ready'))) { return }
        } catch {}
        Start-Sleep -Milliseconds 300
    }
    throw "The service did not become ready. Check the logs in $ReadyDirectory."
}

$registered = Get-RegisteredService
if ($Action -eq 'Status') {
    if ($registered) { $registered | Select-Object Name,DisplayName,State,StartMode,PathName }
    else { Write-Output "$edition is not installed as a Windows service." }
    return
}
$admin = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$admin.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this command in Windows PowerShell as administrator.'
}
if ($Action -eq 'DesktopSettings') {
    if (!$registered) { throw 'The Windows service is no longer registered.' }
    $package = Get-RegisteredPackage $registered.PathName
    $configuration = if (Test-Path -LiteralPath $package.Settings -PathType Leaf) {
        Get-Content -LiteralPath $package.Settings -Raw -Encoding UTF8 | ConvertFrom-Json
    } else { $null }
    $installedRoot = Split-Path (Split-Path (Split-Path $package.Image -Parent) -Parent) -Parent
    $desktopUpdates = $null
    if (Test-Path -LiteralPath (Join-Path $installedRoot 'resources\app\desktop-update-service.cjs') -PathType Leaf) {
        $preferences = $configuration.desktopUpdates
        $desktopUpdates = @{configured = $null -ne $preferences; enabled = $preferences.enabled -eq $true;
            hasToken = [bool]$preferences.protectedToken}
        if ($configuration) { $configuration.PSObject.Properties.Remove('desktopUpdates') }
    }
    $desktop = @{ wrapper = $package.Image; settings = $configuration; desktopUpdates = $desktopUpdates
        certificates = Join-Path $package.Private 'runtime\Caddy\certificates' }
    # Use ASCII on stdout so Windows PowerShell preserves Unicode paths across the pipe.
    $json = $desktop | ConvertTo-Json -Depth 5 -Compress
    [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
    return
}
if ($Action -eq 'CheckDesktopUpdates') {
    if (!$registered -or $registered.State -ne 'Running') {
        throw 'Start the Windows service before requesting a desktop update check.'
    }
    $package = Get-RegisteredPackage $registered.PathName
    $configuration = Get-Content -LiteralPath $package.Settings -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($configuration.desktopUpdates.enabled -ne $true -or
        ($edition.EndsWith(' TPR Edition') -and !$configuration.desktopUpdates.protectedToken)) {
        throw 'Enable automatic desktop downloads and save your GitHub settings before requesting a service check.'
    }
    # The service already watches this file. Change only its timestamp to request a check.
    [IO.File]::SetLastWriteTimeUtc($package.Settings,[DateTime]::UtcNow)
    return
}
if ($Action -eq 'SaveDesktopUpdates') {
    if (!$registered -or !$DashboardRequest) { throw 'Save desktop updates from the registered server dashboard.' }
    $package = Get-RegisteredPackage $registered.PathName
    $request = Read-DashboardRequest
    if ($request.expectedWrapper -ne $package.Image) {
        throw 'The Windows service registration changed. Open the dashboard and try again.'
    }
    $configuration = Get-Content -LiteralPath $package.Settings -Raw -Encoding UTF8 | ConvertFrom-Json
    $protectedToken = $configuration.desktopUpdates.protectedToken
    if ($request.removeToken -eq $true) { $protectedToken = $null }
    elseif ($request.token) {
        if ($request.token -isnot [string] -or $request.token.Length -gt 512 -or $request.token -match '\s') {
            throw 'Enter a valid GitHub access token.'
        }
        Add-Type -AssemblyName System.Security
        $clear = [Text.Encoding]::UTF8.GetBytes($request.token)
        $encrypted = [Security.Cryptography.ProtectedData]::Protect(
            $clear,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine)
        $protectedToken = [Convert]::ToBase64String($encrypted)
    }
    if ($request.enabled -eq $true -and $edition.EndsWith(' TPR Edition') -and !$protectedToken) {
        throw 'Enter a GitHub token before enabling automatic updates.'
    }
    $configuration | Add-Member -Force -NotePropertyName desktopUpdates -NotePropertyValue @{
        enabled = $request.enabled -eq $true; protectedToken = $protectedToken
    }
    Save-RegisteredServiceSettings $package $configuration $registered
    return
}
if ($Action -eq 'SaveRecordCutoffs') {
    if (!$registered -or $registered.State -ne 'Stopped') {
        throw 'Stop the Windows service before saving record cutoffs.'
    }
    if (!$DashboardRequest) { throw 'Save the record cutoffs from the server dashboard.' }
    $package = Get-RegisteredPackage $registered.PathName
    $request = Read-DashboardRequest
    if ($request.expectedWrapper -ne $package.Image) {
        throw 'The Windows service registration changed. Open the dashboard and try again.'
    }
    $minimum = $request.minimumGameVersion
    $date = $request.minimumEvoRecordDate
    if ($minimum -isnot [string] -or ($minimum -and $minimum -notmatch '^\d{1,9}(\.\d{1,9}){1,5}$')) {
        throw 'Choose a valid LMU game version or No minimum.'
    }
    if ($date -isnot [string] -or ($date -and $date -notmatch '^\d{4}-\d{2}-\d{2}$')) {
        throw 'Choose a valid EVO session date or leave it blank.'
    }
    if ($date) {
        [void][DateTime]::ParseExact($date,'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
    }
    $configuration = Get-Content -LiteralPath $package.Settings -Raw -Encoding UTF8 | ConvertFrom-Json
    $configuration | Add-Member -Force -NotePropertyName minimumGameVersion -NotePropertyValue $minimum
    $configuration | Add-Member -Force -NotePropertyName minimumEvoRecordDate -NotePropertyValue $date
    Save-RegisteredServiceSettings $package $configuration $registered -Stopped
    return
}
if ($Action -eq 'Uninstall' -and $DashboardRequest) {
    if (!$registered) { return }
    $package = Get-RegisteredPackage $registered.PathName
    $request = Read-DashboardRequest
    if ($request.expectedWrapper -ne $package.Image) {
        throw 'The Windows service registration changed. Open the dashboard and try again.'
    }
    $desktopHttps = $false
    if ($request.startDesktop -eq $true -and (Test-Path -LiteralPath $package.Settings -PathType Leaf)) {
        $configuration = Get-Content -LiteralPath $package.Settings -Raw -Encoding UTF8 | ConvertFrom-Json
        $desktopHttps = [bool]$configuration.httpsHostname
    }
    Stop-Service -Name $serviceName
    Wait-ServiceState Stopped
    Invoke-Native $sc @('delete',$serviceName) | Out-Null
    $limit = [DateTime]::UtcNow.AddSeconds(15)
    while (Get-RegisteredService) {
        if ([DateTime]::UtcNow -ge $limit) {
            throw 'Windows marked the service for removal. Close Windows Services and wait for removal before starting desktop hosting.'
        }
        Start-Sleep -Milliseconds 300
    }
    try { Set-HostingFirewall $desktopHttps }
    catch { throw "The service was removed, but Windows Firewall could not be updated. $($_.Exception.Message)" }
    return
}
if ($Action -notin 'Reinstall','Update' -and $registered -and $registered.PathName.Trim('"') -ne $wrapper) {
    throw 'Manage the service from the copy of the package shown by -Action Status.'
}
if ($Action -notin 'Install','Reinstall','Update') {
    if (!$registered) { throw 'Install the Windows service first.' }
    if ($Action -in 'Stop','Restart','Uninstall') {
        Stop-Service -Name $serviceName
        Wait-ServiceState Stopped
    }
    if ($Action -in 'Start','Restart') { Start-CommunityService }
    if ($Action -eq 'Uninstall') {
        Invoke-Native $wrapper @('uninstall')
        Set-HostingFirewall $false
        Write-Output 'Service removed. Settings and shared content were kept.'
    }
    return
}

$programFiles = [IO.Path]::GetFullPath($env:ProgramW6432).TrimEnd('\') + '\'
if (!$packageRoot.StartsWith($programFiles,[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Extract the service package under Program Files before installing.'
}
for ($folder = Get-Item -LiteralPath $serviceFolder; $folder; $folder = $folder.Parent) {
    if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Install from a physical folder under Program Files.'
    }
}
$updating = $Action -eq 'Update'
$repair = $Action -in 'Reinstall','Update'
if ($repair -and !$registered) { throw 'The service is no longer registered. Use Install as Windows Service.' }
if (!$repair -and $registered -and $registered.State -ne 'Stopped') { throw 'Stop the service before changing its settings.' }
if (!$repair -and $registered -and !$Configure) { throw 'The service is already installed. Use -Configure to replace its settings.' }
if (!$repair -and !$DashboardRequest -and (Get-Process -Name $edition -ErrorAction SilentlyContinue)) {
    throw 'Close the Community Server desktop window before configuring the service.'
}

$packageExe = Join-Path $packageRoot "$edition.exe"
if ((Get-FileHash -LiteralPath $wrapper).Hash -ne 'b5066b7bbdfba1293e5d15cda3caaea88fbeab35bd5b38c41c913d492aadfc4f') {
    throw 'The bundled Windows service wrapper failed its checksum.'
}
if (!(Test-Path -LiteralPath $packageExe -PathType Leaf) -or !(Test-Path -LiteralPath $worker -PathType Leaf)) {
    throw 'The Community Server package is incomplete.'
}
$certificates = $null
$existingSettings = $null
if ($repair) {
    $oldPackage = Get-RegisteredPackage $registered.PathName
    $oldWrapper = $oldPackage.Image
    if ($updating) {
        if ($registered.State -notin 'Running','Stopped' -or $registered.StartMode -notin 'Auto','Manual') {
            throw 'Resolve the service state with Reinstall Windows Service before updating.'
        }
        $oldRoot = Split-Path (Split-Path (Split-Path $oldWrapper -Parent) -Parent) -Parent
        $oldManifestFile = Join-Path $oldRoot 'resources\app\package.json'
        $oldManifest = Get-Content -LiteralPath $oldManifestFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($oldManifest.productName -ne $edition -or [version]$manifest.version -le [version]$oldManifest.version) {
            throw 'The Windows service is already on this version or a later one.'
        }
    }
    $oldPrivate = $oldPackage.Private
    $oldSettings = $oldPackage.Settings
    if (Test-Path -LiteralPath $oldSettings -PathType Leaf) {
        $existingSettings = $oldSettings
        $certificates = Join-Path $oldPrivate 'runtime\Caddy\certificates'
    } elseif ($updating) {
        throw 'The registered service has no saved settings. Reinstall it before updating.'
    } elseif (Test-Path -LiteralPath $settingsFile -PathType Leaf) {
        $existingSettings = $settingsFile
    } elseif (!$DashboardRequest) {
        throw 'No saved service settings were found. Run the repair from the dashboard.'
    }
}
if ($DashboardRequest -and !$existingSettings) {
    $saved = Read-DashboardRequest
    $StorageFolder = $saved.directory
    $Port = [int]$saved.port
    $ListenOn = $saved.scope
    $HttpsHostname = $saved.httpsHostname
    $MinimumGameVersion = $saved.minimumGameVersion
    $MinimumEvoRecordDate = $saved.minimumEvoRecordDate
    $UpdatesFolder = $saved.updatesFolder
    $SharedKey = ConvertTo-SecureString $saved.key -AsPlainText -Force
    $OwnerPassword = ConvertTo-SecureString $saved.ownerPassword -AsPlainText -Force
    $TrophyDiscordEvents = $saved.trophyDiscordEvents
    if ($saved.trophyDiscordWebhook) {
        $TrophyDiscordWebhook = ConvertTo-SecureString $saved.trophyDiscordWebhook -AsPlainText -Force
    }
    if ($saved.certificates) { $certificates = Get-FullLocalFolder $saved.certificates }
}
if ($Port -lt 1 -or $Port -gt 65535 -or $ListenOn -notin 'local','network') { throw 'Invalid port or listening mode.' }

if ($HttpsHostname -and ($HttpsHostname.Length -gt 253 -or
    $HttpsHostname -notmatch '^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$' -or $Port -in 80,443)) {
    throw 'Use a valid HTTPS hostname and a backend port other than 80 or 443.'
}

$reuse = !$DashboardRequest -and !$Configure -and !$StorageFolder -and (Test-Path -LiteralPath $settingsFile -PathType Leaf)
if ($existingSettings) {
    $settings = Get-Content -LiteralPath $existingSettings -Raw -Encoding UTF8 | ConvertFrom-Json
    $reuse = $existingSettings -eq $settingsFile
} elseif ($reuse) {
    $settings = Get-Content -LiteralPath $settingsFile -Raw -Encoding UTF8 | ConvertFrom-Json
} else {
    if (!$StorageFolder) { $StorageFolder = Read-Host 'Community Storage Folder' }
    if (!$SharedKey) { $SharedKey = Read-Host 'Shared Access Key' -AsSecureString }
    if (!$OwnerPassword) { $OwnerPassword = Read-Host 'Owner Password' -AsSecureString }
    if ($TrophyDiscordEvents -and !$TrophyDiscordWebhook) {
        $TrophyDiscordWebhook = Read-Host 'Trophy Discord Webhook' -AsSecureString
    }
    $settings = [ordered]@{
        directory = Get-FullLocalFolder $StorageFolder
        port = $Port
        scope = $ListenOn
        key = Read-SecureText $SharedKey
        ownerPassword = Read-SecureText $OwnerPassword
        httpsHostname = $HttpsHostname
        minimumGameVersion = $MinimumGameVersion
        minimumEvoRecordDate = $MinimumEvoRecordDate
        updatesFolder = if ($UpdatesFolder) { Get-FullLocalFolder $UpdatesFolder } else { '' }
        trophyDiscordEvents = @($TrophyDiscordEvents | Where-Object { $_ })
        trophyDiscordWebhook = if ($TrophyDiscordWebhook) { Read-SecureText $TrophyDiscordWebhook } else { '' }
    }
    if ($settings.key -cnotmatch '^[!-~]{24,256}$' -or $settings.ownerPassword -cnotmatch '^[!-~]{12,256}$' -or
        $settings.key -ceq $settings.ownerPassword) {
        throw 'Use a valid shared key and a separate owner password of at least 12 characters.'
    }
    if ($MinimumGameVersion -and $MinimumGameVersion -notmatch '^\d{1,9}(\.\d{1,9}){1,5}$') {
        throw 'Use a valid LMU game version.'
    }
    if ($MinimumEvoRecordDate) {
        [void][DateTime]::ParseExact($MinimumEvoRecordDate,'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
    }
}

$legacyUpdatesFolder = $null
$fixedUpdatesFolder = $null
if ($edition.EndsWith(' TPR Edition')) {
    $fixedUpdatesFolder = Join-Path $env:ProgramData 'Total Telemetry\TPR Updates'
    if ($saved.updatesFolderMode -eq 'custom' -or (!$DashboardRequest -and !$repair -and $UpdatesFolder -and
            $PSBoundParameters.ContainsKey('UpdatesFolder'))) {
        if ($settings -is [System.Collections.IDictionary]) {
            $settings['updatesFolderMode'] = 'custom'
        } else {
            $settings | Add-Member -Force -NotePropertyName updatesFolderMode -NotePropertyValue 'custom'
        }
    } elseif (!$settings.updatesFolder -or ($settings.updatesFolderMode -ne 'custom' -and
        (Split-Path $settings.updatesFolder -Leaf) -eq 'TPR Updates' -and
        (Split-Path (Split-Path $settings.updatesFolder -Parent) -Leaf) -match
            '^Total Telemetry Community Server TPR Edition V[0-9]+[.][0-9]+[.][0-9]+(?: Update [a-f0-9]{8})?$')) {
        $legacyUpdatesFolder = $settings.updatesFolder
        $settings.updatesFolder = $fixedUpdatesFolder
        $reuse = $false
    }
}
foreach ($dataPath in @($settings.directory,$settings.updatesFolder,$legacyUpdatesFolder) | Where-Object { $_ }) {
    $actual = Get-FullLocalFolder $dataPath
    $comparison = [StringComparison]::OrdinalIgnoreCase
    if ($actual.Equals($packageRoot,$comparison) -or $packageRoot.StartsWith($actual + '\',$comparison) -or
        $actual.Equals((Join-Path $packageRoot 'resources'),$comparison) -or
        $actual.StartsWith((Join-Path $packageRoot 'resources\'),$comparison)) {
        throw 'Choose a data folder separate from the service program files.'
    }
    $ancestor = $actual
    while ($ancestor) {
        if ((Test-Path -LiteralPath $ancestor) -and ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Service storage must use a physical local folder.'
        }
        $ancestor = [IO.Path]::GetDirectoryName($ancestor)
    }
}

$directoryAcl = [Security.AccessControl.DirectorySecurity]::new()
$directoryAcl.SetAccessRuleProtection($true,$false)
foreach ($principal in 'S-1-5-18','S-1-5-32-544') {
    $sid = [Security.Principal.SecurityIdentifier]::new($principal)
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
    $directoryAcl.AddAccessRule($rule)
}
# All paths in this XML are relative to the bundled wrapper. Credentials stay in its private folder.
$xml = @"
<service>
  <id>$serviceName</id>
  <name>$edition</name>
  <description>Hosts community telemetry, track records and setups without an open desktop window.</description>
  <executable>%BASE%\..\..\$edition.exe</executable>
  <startarguments>"%BASE%\..\app\service-host.cjs" run "%BASE%\private\settings.json" "%BASE%\private\runtime"</startarguments>
  <stoparguments>"%BASE%\..\app\service-host.cjs" stop "%BASE%\private\settings.json" "%BASE%\private\runtime"</stoparguments>
  <env name="ELECTRON_RUN_AS_NODE" value="1"/>
  <workingdirectory>%BASE%</workingdirectory>
  <serviceaccount><domain>NT AUTHORITY</domain><user>LocalService</user></serviceaccount>
  <startmode>Manual</startmode>
  <onfailure action="restart" delay="15 sec"/>
  <onfailure action="restart" delay="60 sec"/>
  <onfailure action="none"/>
  <resetfailure>1 hour</resetfailure>
  <logpath>%BASE%\private\runtime</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>3</keepFiles></log>
</service>
"@
$wrapperConfig = [IO.Path]::ChangeExtension($wrapper,'xml')

$installed = $false
$temporarySettings = $settingsFile + '.pending'
$backupSettings = $settingsFile + '.previous'
$failedSettings = $settingsFile + '.failed'
$settingsChanged = $false
$serviceChanged = $false
$previousXml = $null
$recovery = $null
try {
    if ($fixedUpdatesFolder -and $settings.updatesFolder -eq $fixedUpdatesFolder) {
        [void][IO.Directory]::CreateDirectory($fixedUpdatesFolder)
        Set-ServiceAccess $fixedUpdatesFolder ([Security.Principal.WindowsIdentity]::GetCurrent().User) 'M'
        if ($legacyUpdatesFolder) {
            $helper = Join-Path $packageRoot 'resources\app\tpr-updates-folder.cjs'
            $previous = $env:ELECTRON_RUN_AS_NODE
            try {
                $env:ELECTRON_RUN_AS_NODE = '1'
                Invoke-Native $packageExe @($helper,$legacyUpdatesFolder,$fixedUpdatesFolder) | Out-Null
            } finally {
                $env:ELECTRON_RUN_AS_NODE = $previous
            }
        }
    }
    if ($repair) {
        if (!('CommunityServiceRecovery' -as [type])) {
            Add-Type -Path (Join-Path $packageRoot 'service-recovery.cs')
        }
        $recovery = [CommunityServiceRecovery]::new($serviceName)
        if ($registered.State -ne 'Stopped') {
            Stop-Service -Name $serviceName
            Wait-ServiceState Stopped
        }
        if ($oldWrapper -eq $wrapper -and (Test-Path -LiteralPath $wrapperConfig -PathType Leaf)) {
            $previousXml = [IO.File]::ReadAllBytes($wrapperConfig)
        }
    }
    [void][IO.Directory]::CreateDirectory($privateFolder,$directoryAcl)
    if ((Get-Item -LiteralPath $privateFolder).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'The private service folder must be a physical directory.'
    }
    Set-Acl -LiteralPath $privateFolder -AclObject $directoryAcl
    [void][IO.Directory]::CreateDirectory($runtimeFolder)
    if ((Get-Item -LiteralPath $runtimeFolder).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'The service runtime folder must be a physical directory.'
    }
    [IO.File]::WriteAllText($wrapperConfig,$xml,$utf8)
    if (!$registered) {
        Invoke-Native $wrapper @('install') | Out-Null
        $installed = $true
    }
    Invoke-Native $sc @('sidtype',$serviceName,'unrestricted') | Out-Null
    $serviceSid = [Security.Principal.NTAccount]::new('NT SERVICE',$serviceName).Translate([Security.Principal.SecurityIdentifier])
    Set-ServiceAccess $privateFolder $serviceSid 'RX'
    Set-ServiceAccess $runtimeFolder $serviceSid 'M'
    foreach ($folder in @($settings.directory,$settings.updatesFolder) | Where-Object { $_ }) {
        [void][IO.Directory]::CreateDirectory($folder)
        Set-ServiceAccess $folder $serviceSid 'M'
    }
    if ($certificates) {
        $caddy = Join-Path $runtimeFolder 'Caddy'
        [void][IO.Directory]::CreateDirectory($caddy)
        Copy-Certificates $certificates (Join-Path $caddy 'certificates')
    }
    if (!$reuse) {
        [IO.File]::WriteAllText($temporarySettings,($settings | ConvertTo-Json),$utf8)
        if (Test-Path -LiteralPath $settingsFile -PathType Leaf) {
            [IO.File]::Replace($temporarySettings,$settingsFile,$backupSettings)
        } else {
            [IO.File]::Move($temporarySettings,$settingsFile)
        }
        $settingsChanged = $true
    }
    if ($repair) {
        $serviceKey = 'HKLM:\SYSTEM\CurrentControlSet\Services\' + $serviceName
        $delayedStart = (Get-ItemProperty -LiteralPath $serviceKey -Name DelayedAutoStart -ErrorAction SilentlyContinue).DelayedAutoStart
        $registration = @{PathName = '"' + $wrapper + '"'}
        if (!$updating) { $registration.StartMode = 'Manual' }
        $change = Invoke-CimMethod -InputObject $registered -MethodName Change -Arguments $registration
        if ($change.ReturnValue -ne 0) { throw "Windows could not repair the service registration (code $($change.ReturnValue))." }
        $serviceChanged = $true
    }
    Remove-Item -LiteralPath (Join-Path $runtimeFolder 'stop') -Force -ErrorAction SilentlyContinue
    Start-CommunityService
    if ($updating) {
        if ($registered.State -eq 'Stopped') {
            Stop-Service -Name $serviceName
            Wait-ServiceState Stopped
        }
    } else {
        Invoke-Native $sc @('config',$serviceName,'start=','delayed-auto') | Out-Null
    }
    if ($recovery) {
        $recovery.Dispose()
        $recovery = $null
    }
    Set-HostingFirewall ([bool]$settings.httpsHostname)
    try {
        & (Join-Path $packageRoot 'resources\app\server-desktop-shortcut.ps1') -Executable $packageExe -Edition $edition
    } catch {
        Write-Warning "Could not update the desktop shortcut. $($_.Exception.Message)"
    }
    if ($updating) {
        Write-Output "$edition $($manifest.version) was verified and the previous hosting state was restored."
    } else {
        Write-Output "$edition is running and will start automatically with Windows."
    }
} catch {
    $failure = $_
    if ($installed -or $serviceChanged) {
        Stop-Service -Name $serviceName -ErrorAction SilentlyContinue
        Wait-ServiceState Stopped
        if ($installed) { Invoke-Native $wrapper @('uninstall') | Out-Null }
    }
    if ($settingsChanged -and (Test-Path -LiteralPath $backupSettings -PathType Leaf)) {
        [IO.File]::Replace($backupSettings,$settingsFile,$failedSettings)
    }
    if ($repair) {
        if ($previousXml) { [IO.File]::WriteAllBytes($wrapperConfig,$previousXml) }
        if ($serviceChanged) {
            $startMode = if ($registered.StartMode -eq 'Auto') { 'Automatic' } else { $registered.StartMode }
            $restored = Invoke-CimMethod -InputObject (Get-RegisteredService) -MethodName Change -Arguments @{
                PathName = $registered.PathName
                StartMode = $startMode
            }
            if ($restored.ReturnValue -ne 0) { throw "Service repair failed and Windows could not restore its registration. $failure" }
            if ($delayedStart -and $startMode -eq 'Automatic') {
                Invoke-Native $sc @('config',$serviceName,'start=','delayed-auto') | Out-Null
            }
        }
        if ($registered.State -eq 'Running') {
            if ($updating) {
                try {
                    Start-CommunityService $existingSettings (Join-Path $oldPrivate 'runtime') $oldManifest.version
                } catch {
                    throw "The update failed and the previous service could not be verified. $failure"
                }
                throw "The update failed. The previous service is running. $failure"
            }
            Start-Service -Name $serviceName -ErrorAction SilentlyContinue
        }
    }
    throw $failure
} finally {
    try {
        if ($recovery) { $recovery.Dispose() }
    } finally {
        Remove-Item -LiteralPath $temporarySettings,$backupSettings,$failedSettings -Force -ErrorAction SilentlyContinue
    }
}
