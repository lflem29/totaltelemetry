'use strict';

const {execFile} = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const {randomUUID} = require('node:crypto');
const {promisify} = require('node:util');

const runFile = promisify(execFile);
const encode = script => Buffer.from(script,'utf16le').toString('base64');

async function installServerUpdate(archive, digest, folderName, {stageForService = false} = {}) {
  if (!path.isAbsolute(archive) || !/^[a-f0-9]{64}$/i.test(digest) ||
      !/^Total Telemetry Community Server(?: TPR Edition)? V\d+\.\d+\.\d+$/.test(folderName)) {
    throw new Error('Invalid server release details.');
  }
  if (stageForService) {
    const programFiles = process.env.ProgramW6432 || process.env.ProgramFiles;
    if (fs.existsSync(path.join(programFiles,folderName))) {
      folderName += ' Update ' + randomUUID().slice(0,8);
    }
  }
  const request = Buffer.from(JSON.stringify({archive,digest,folderName})).toString('base64');
  const install = String.raw`
$ErrorActionPreference = 'Stop'
$request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${request}')) | ConvertFrom-Json
$programFiles = [Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)
$destination = Join-Path $programFiles $request.folderName
if (Test-Path -LiteralPath $destination) { exit 3 }
$staging = Join-Path $programFiles ('.tt-server-' + [guid]::NewGuid().ToString('N'))
try {
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    # Verify and extract from a single read-only handle so the downloaded file cannot be swapped.
    $stream = [IO.File]::Open($request.archive,'Open','Read','Read')
    try {
        $algorithm = [Security.Cryptography.SHA256]::Create()
        try { $hash = [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-','') }
        finally { $algorithm.Dispose() }
        if ($hash -ine $request.digest) { exit 4 }
        $stream.Position = 0
        $zip = [IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Read,$true)
        try { [IO.Compression.ZipFileExtensions]::ExtractToDirectory($zip,$staging) }
        finally { $zip.Dispose() }
    } finally { $stream.Dispose() }
    if (Test-Path -LiteralPath $destination) { exit 3 }
    [IO.Directory]::Move($staging,$destination)
} catch {
    exit 1
} finally {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
}
exit 0`;
  const launch = String.raw`
$ErrorActionPreference = 'Stop'
$programFiles = [Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)
$destination = Join-Path $programFiles '${folderName}'
if (Test-Path -LiteralPath $destination) {
    [Console]::WriteLine($destination)
    exit 3
}
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
$argsForInstall = @('-NoProfile','-NonInteractive','-EncodedCommand','${encode(install)}')
try {
    if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        & (Join-Path $PSHOME 'powershell.exe') @argsForInstall
        $status = $LASTEXITCODE
    } else {
        $child = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -PassThru -Wait -WindowStyle Hidden -ArgumentList $argsForInstall
        $status = $child.ExitCode
    }
    [Console]::WriteLine($destination)
    exit $status
} catch {
    $cause = $_.Exception
    while ($cause) {
        if ($cause.NativeErrorCode -eq 1223) { exit 2 }
        $cause = $cause.InnerException
    }
    exit 1
}`;
  const powershell = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  let directory;
  try {
    const {stdout} = await runFile(powershell,['-NoProfile','-NonInteractive','-EncodedCommand',encode(launch)],{windowsHide:true});
    directory = stdout.trim();
  } catch (error) {
    if (error.code === 2) throw new Error('Windows administrator approval was cancelled. The ZIP is still in Downloads.');
    if (error.code === 3) {
      const message = error.stdout.trim() + ' already exists. The ZIP is still in Downloads.';
      if (stageForService) throw new Error(message);
      return message;
    }
    if (error.code === 4) throw new Error('The ZIP failed checksum verification. Download a fresh copy before installing.');
    throw new Error('Could not install the server in Program Files. The verified ZIP is still in Downloads.');
  }
  if (stageForService) return directory;

  const edition = folderName.slice(0,folderName.lastIndexOf(' V'));
  const status = 'Installed Community Server to ' + directory + '.';
  try {
    await runFile(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
      '-File',path.join(__dirname,'server-desktop-shortcut.ps1'),'-Executable',path.join(directory,edition + '.exe'),'-Edition',edition],
      {windowsHide:true,timeout:10_000});
    return status;
  } catch {
    return status + ' Could not create the desktop shortcut for this Windows account.';
  }
}

module.exports = {installServerUpdate};
