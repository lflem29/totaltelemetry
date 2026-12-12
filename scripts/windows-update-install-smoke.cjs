'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {installServerUpdate} = require('../community-server/install-server-update.cjs');

async function main() {
  const [archivePath,executable] = process.argv.slice(2);
  const archive = path.resolve(archivePath);
  const digest = createHash('sha256');
  for await (const chunk of fs.createReadStream(archive)) digest.update(chunk);
  const folderName = executable.replace(/\.exe$/,'') + ' V99.99.99';
  const destination = path.join(process.env.ProgramW6432,folderName);
  assert.ok(!fs.existsSync(destination));
  try {
    await assert.rejects(installServerUpdate(archive,'0'.repeat(64),folderName),/checksum verification/);
    assert.ok(!fs.existsSync(destination));
    const hash = digest.digest('hex');
    assert.match(await installServerUpdate(archive,hash,folderName),/Installed Community Server to/);
    assert.ok(fs.statSync(path.join(destination,executable)).isFile());
    assert.ok(fs.statSync(path.join(destination,'manage-windows-service.ps1')).isFile());
    assert.match(await installServerUpdate(archive,hash,folderName),/already exists/);
    console.log('Verified checksum rejection and a complete installation under Program Files.');
  } finally {
    fs.rmSync(destination,{recursive:true,force:true});
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
