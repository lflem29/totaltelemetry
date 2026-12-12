'use strict';

const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const {promisify} = require('node:util');
const {setTimeout:delay} = require('node:timers/promises');
const {windowsService} = require('../community-server/windows-service.cjs');

const run = promisify(execFile);

async function main() {
  const [executable,name] = process.argv.slice(2);
  const service = windowsService(path.dirname(executable),name);
  assert.equal(await service.isAdministrator(),true);
  assert.equal(await service.isAdministrator('S-1-0-0'),false);
  await assert.rejects(service.launchElevatedDashboard(path.join(os.tmpdir(),'Community Server.exe')),/administrator access/);
  assert.equal(await service.status(),'absent');
  const pid = await service.launchElevatedDashboard(executable);
  assert.ok(Number.isSafeInteger(pid) && pid > 0,'Expected an elevated dashboard process.');
  try {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const {stdout} = await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
        '(Get-Process -Id ' + pid + ').MainWindowHandle']);
      if (Number(stdout.trim()) > 0) {
        assert.equal(await service.status(),'absent');
        return;
      }
      await delay(250);
    }
    throw new Error('The elevated dashboard did not open a window.');
  } finally {
    await run('taskkill.exe',['/PID',String(pid),'/T','/F']).catch(() => {});
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
