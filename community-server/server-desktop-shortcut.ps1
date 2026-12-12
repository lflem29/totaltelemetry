param(
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][ValidateSet('Total Telemetry Community Server','Total Telemetry Community Server TPR Edition')]
    [string]$Edition
)

$ErrorActionPreference = 'Stop'
$programFiles = [Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles).TrimEnd('\') + '\'
$target = [IO.Path]::GetFullPath($Executable)
if (!$target.StartsWith($programFiles,[StringComparison]::OrdinalIgnoreCase) -or
    [IO.Path]::GetFileName($target) -ne "$Edition.exe" -or !(Test-Path -LiteralPath $target -PathType Leaf)) {
    throw 'The installed Community Server executable could not be found.'
}

$desktop = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
if (!$desktop -or !(Test-Path -LiteralPath $desktop -PathType Container)) {
    throw 'This Windows account has no accessible desktop folder.'
}
$link = Join-Path $desktop "$Edition.lnk"
$shell = New-Object -ComObject WScript.Shell
$existing = $null
if (Test-Path -LiteralPath $link) {
    $existing = Get-Item -LiteralPath $link -Force
    if ($existing -isnot [IO.FileInfo] -or ($existing.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        [IO.Path]::GetFileName($shell.CreateShortcut($link).TargetPath) -ne "$Edition.exe") {
        throw 'A different desktop item already uses the Community Server shortcut name.'
    }
}
$staged = Join-Path $desktop ('.tt-server-' + [guid]::NewGuid().ToString('N') + '.lnk')
$backup = $staged + '.backup'
try {
    $shortcut = $shell.CreateShortcut($staged)
    $shortcut.TargetPath = $target
    $shortcut.WorkingDirectory = [IO.Path]::GetDirectoryName($target)
    $shortcut.IconLocation = "$target,0"
    $shortcut.Description = $Edition
    $shortcut.Save()
    if ($existing) { [IO.File]::Replace($staged,$link,$backup) }
    else { [IO.File]::Move($staged,$link) }
} catch {
    if (!(Test-Path -LiteralPath $link) -and (Test-Path -LiteralPath $backup)) {
        [IO.File]::Move($backup,$link)
    }
    throw
} finally {
    Remove-Item -LiteralPath $staged -Force -ErrorAction SilentlyContinue
}
Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue
