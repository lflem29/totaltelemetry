'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const {installServerUpdate} = require('../community-server/install-server-update.cjs');

async function readDesktopShortcut(edition) {
  const command = `
$ErrorActionPreference = 'Stop'
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$file = Join-Path $desktop '${edition.replaceAll("'", "''")}.lnk'
if (Test-Path -LiteralPath $file) {
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($file)
    [Console]::WriteLine($shortcut.TargetPath)
}
`;
  const {stdout} = await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',
    Buffer.from(command,'utf16le').toString('base64')],{windowsHide:true});
  return stdout.trim();
}

async function main() {
  const [archivePath,executable] = process.argv.slice(2);
  const archive = path.resolve(archivePath);
  const digest = createHash('sha256');
  for await (const chunk of fs.createReadStream(archive)) digest.update(chunk);
  const edition = executable.replace(/\.exe$/,'');
  const folderName = edition + ' V99.99.99';
  const destination = path.join(process.env.ProgramW6432,folderName);
  assert.ok(!fs.existsSync(destination));
  const originalShortcut = await readDesktopShortcut(edition);
  try {
    await assert.rejects(installServerUpdate(archive,'0'.repeat(64),folderName),/checksum verification/);
    assert.ok(!fs.existsSync(destination));
    assert.equal(await readDesktopShortcut(edition),originalShortcut);
    const hash = digest.digest('hex');
    assert.match(await installServerUpdate(archive,hash,folderName),/Installed Community Server to/);
    assert.ok(fs.statSync(path.join(destination,executable)).isFile());
    assert.equal(await readDesktopShortcut(edition),path.join(destination,executable));
    assert.ok(fs.statSync(path.join(destination,'manage-windows-service.ps1')).isFile());
    assert.match(await installServerUpdate(archive,hash,folderName),/already exists/);
    console.log('Verified checksum rejection and a complete installation under Program Files.');
  } finally {
    fs.rmSync(destination,{recursive:true,force:true});
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
module.exports = {readDesktopShortcut};
