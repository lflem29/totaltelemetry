[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('Install','Reinstall','Update','Start','Stop','DesktopSettings','SaveRecordCutoffs','SaveDesktopUpdates','CheckDesktopUpdates','Uninstall')][string]$Action)

$ErrorActionPreference = 'Stop'
$programFiles = [IO.Path]::GetFullPath($env:ProgramW6432).TrimEnd('\') + '\'
if (!$PSScriptRoot.StartsWith($programFiles,[StringComparison]::OrdinalIgnoreCase)) { exit 1 }
for ($folder = Get-Item -LiteralPath $PSScriptRoot; $folder; $folder = $folder.Parent) {
    if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
}
$manager = Join-Path $PSScriptRoot 'manage-windows-service.ps1'
if ((Get-Item -LiteralPath $manager).Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 1 }

$requestFile = $null
try {
    $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    $isAdministrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if ($Action -in 'Install','Reinstall','Update','DesktopSettings','SaveRecordCutoffs','SaveDesktopUpdates','CheckDesktopUpdates','Uninstall' -and !$isAdministrator) {
        throw 'Close the dashboard and run the Community Server EXE as administrator before changing the service setup.'
    }
    $options = @{ Action = $Action }
    $request = if ($Action -in 'Install','Reinstall','SaveRecordCutoffs','SaveDesktopUpdates','Uninstall') { [Console]::In.ReadToEnd() } else { '' }
    if ($request) {
        Add-Type -AssemblyName System.Security
        # DPAPI ties the temporary request to this Windows account. Secrets never appear in process arguments.
        $inputBytes = [Convert]::FromBase64String($request)
        $encrypted = [Security.Cryptography.ProtectedData]::Protect(
            $inputBytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
        $requestFile = Join-Path ([IO.Path]::GetTempPath()) ('tt-service-' + [guid]::NewGuid() + '.bin')
        $output = [IO.File]::Open($requestFile,[IO.FileMode]::CreateNew)
        try { $output.Write($encrypted,0,$encrypted.Length) }
        finally { $output.Dispose() }
        $options['DashboardRequest'] = $requestFile
    }
    if ($isAdministrator) {
        & $manager @options
    } else {
        $command = "& '" + $manager.Replace("'","''") + "' -Action " + $Action
        if ($requestFile) { $command += " -DashboardRequest '" + $requestFile.Replace("'","''") + "'" }
        $command = 'try { ' + $command + '; exit 0 } catch { exit 1 }'
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
        try {
            $child = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -WindowStyle Hidden -PassThru -Wait `
                -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand',$encoded)
        } catch {
            $cause = $_.Exception
            while ($cause) {
                if ($cause.NativeErrorCode -eq 1223) { exit 2 }
                $cause = $cause.InnerException
            }
            throw
        }
        exit $child.ExitCode
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ($requestFile) { Remove-Item -LiteralPath $requestFile -Force -ErrorAction SilentlyContinue }
}
