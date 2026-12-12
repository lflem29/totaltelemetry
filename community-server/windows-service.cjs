'use strict';

const {execFile} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {promisify} = require('node:util');

const runFile = promisify(execFile);

function windowsService(packageRoot, name) {
  const system32 = path.join(process.env.SystemRoot,'System32');
  const powershell = path.join(system32,'WindowsPowerShell','v1.0','powershell.exe');
  const launcher = path.join(packageRoot,'windows-service-dashboard.ps1');
  const available = fs.existsSync(launcher) &&
    fs.existsSync(path.join(packageRoot,'resources','service','CommunityService.exe'));
  const programFiles = path.resolve(process.env.ProgramW6432 || process.env.ProgramFiles);
  const underProgramFiles = path.resolve(packageRoot).toLowerCase().startsWith(programFiles.toLowerCase() + path.sep);

  async function status() {
    try {
      const {stdout} = await runFile(path.join(system32,'sc.exe'),['query',name],{windowsHide:true,timeout:5000});
      // The numeric service state is stable across Windows display languages.
      const code = stdout.match(/^ *[^:\r\n]+:\s+([1-7])[ \t]+\S+[ \t]*\r?$/m)?.[1];
      return {1:'stopped',2:'starting',3:'stopping',4:'running',5:'starting',6:'stopping',7:'paused'}[code] ?? 'unavailable';
    } catch (error) {
      if (error.code === 1060 || /\b1060\b/.test(error.stdout ?? '')) return 'absent';
      throw new Error('Could not read the Windows service status.');
    }
  }

  function ensureAvailable() {
    if (!available) throw new Error('Extract the complete Community Server ZIP before managing its service.');
    if (!underProgramFiles) throw new Error('Extract this Community Server ZIP under Program Files and open that copy to manage the Windows service.');
  }

  async function isAdministrator(expectedAccount = '') {
    const {stdout} = await runFile(powershell,
      ['-NoProfile','-NonInteractive','-Command',
        "$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()); " +
        "($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -and " +
        "(!$env:TT_EXPECTED_SERVER_ACCOUNT -or $principal.Identity.User.Value -eq $env:TT_EXPECTED_SERVER_ACCOUNT))"],
      {windowsHide:true,timeout:10_000,env:{...process.env,TT_EXPECTED_SERVER_ACCOUNT:expectedAccount}});
    return stdout.trim().toLowerCase() === 'true';
  }

  async function launchElevatedDashboard(executable) {
    const encodedPath = Buffer.from(executable,'utf8').toString('base64');
    const script = String.raw`
$ErrorActionPreference = 'Stop'
$executable = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedPath}'))
$programFiles = [IO.Path]::GetFullPath([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)).TrimEnd('\') + '\'
if (!$executable.StartsWith($programFiles,[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Open the dashboard from Program Files.'
}
$file = Get-Item -LiteralPath $executable
if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
for ($folder = $file.Directory; $folder; $folder = $folder.Parent) {
    if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
}
try {
    $account = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $dashboard = Start-Process -FilePath $executable -WorkingDirectory $file.DirectoryName -Verb RunAs -ArgumentList "--tt-elevated-dashboard=$account" -PassThru
    [Console]::WriteLine($dashboard.Id)
} catch {
    $cause = $_.Exception
    while ($cause) {
        if ($cause.NativeErrorCode -eq 1223) { exit 2 }
        $cause = $cause.InnerException
    }
    throw
}
`;
    const encoded = Buffer.from(script,'utf16le').toString('base64');
    try {
      const {stdout} = await runFile(powershell,['-NoProfile','-NonInteractive','-EncodedCommand',encoded],{windowsHide:true});
      return Number(stdout.trim());
    } catch (error) {
      if (error.code !== 2) throw new Error('Could not open Community Server with administrator access.');
    }
  }

  async function change(action, settings = null) {
    ensureAvailable();
    const child = runFile(powershell,
      ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',launcher,'-Action',action],
      {windowsHide:true});
    child.child.stdin.on('error',() => {});
    child.child.stdin.end(settings ? Buffer.from(JSON.stringify(settings)).toString('base64') : '');
    try {
      return (await child).stdout.trim();
    } catch (error) {
      if (error.code === 2) throw new Error('Windows administrator approval was cancelled.');
      const reason = error.stderr?.trim();
      if (reason && reason.length <= 480 && !/[\r\n]/.test(reason)) {
        throw new Error('Windows could not ' + action.toLowerCase() + ' the service. ' + reason);
      }
      throw new Error('Windows could not ' + action.toLowerCase() +
        ' the service. Open the copy installed under Program Files and check Windows Services or the service logs.');
    }
  }

  return {available,underProgramFiles,status,ensureAvailable,isAdministrator,launchElevatedDashboard,change};
}

module.exports = {windowsService};
