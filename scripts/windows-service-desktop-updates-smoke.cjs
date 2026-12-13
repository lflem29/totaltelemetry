'use strict';

const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
const {promisify} = require('node:util');
const {windowsService} = require('../community-server/windows-service.cjs');

const run = promisify(execFile);
const [packageRoot] = process.argv.slice(2);
const sharedKey = 'test-desktop-mirror-shared-key';
const ownerPassword = 'test-desktop-mirror-owner';
const githubToken = 'test-service-mirror-token';

async function main() {
  const appDirectory = path.join(packageRoot,'resources','app');
  const {productName} = JSON.parse(await fs.readFile(path.join(appDirectory,'package.json'),'utf8'));
  const name = productName.endsWith(' TPR Edition') ? 'TotalTelemetryCommunityTPR' : 'TotalTelemetryCommunity';
  const service = windowsService(packageRoot,name);
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'desktop-mirror-service-'));
  const storage = path.join(root,'Storage');
  const updatesFolder = path.join(root,'Updates');
  const installed = path.join(updatesFolder,'mirror-success.txt');
  const listener = net.createServer();
  await new Promise((resolve,reject) => listener.once('error',reject).listen(0,'127.0.0.1',resolve));
  const {port} = listener.address();
  await new Promise(resolve => listener.close(resolve));

  // Replace GitHub I/O in the extracted test copy. The real service still watches its
  // settings file, decrypts the token under LocalService and invokes the downloader.
  await fs.writeFile(path.join(appDirectory,'github-updates.cjs'),`
    const fs = require('node:fs/promises');
    const path = require('node:path');
    exports.createReleasePuller = directory => async (token,signal,_report,options) => {
      signal.throwIfAborted();
      if (token !== ${JSON.stringify(githubToken)} || options.autoDownload !== true) {
        throw new Error('The service did not receive the test GitHub credentials.');
      }
      const complete = path.join(directory,'mirror-success.txt');
      await fs.writeFile(complete + '.pending','Downloaded with dashboard closed.');
      await fs.rename(complete + '.pending',complete);
      return 'Mirrored test desktop installer.';
    };
  `);
  const wrapper = path.join(packageRoot,'resources','service','CommunityService.exe');
  const settingsFile = path.join(packageRoot,'resources','service','private','settings.json');
  async function waitForDownload() {
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      try { return await fs.readFile(installed,'utf8'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await delay(250);
    }
    throw new Error('The service did not check for desktop updates.');
  }
  let registered = false;
  try {
    await service.change('Install',{port,scope:'local',directory:storage,updatesFolder,key:sharedKey,ownerPassword});
    registered = true;
    assert.equal(await service.status(),'running');
    await assert.rejects(fs.access(installed),{code:'ENOENT'});
    await service.change('SaveDesktopUpdates',{expectedWrapper:wrapper,enabled:true,token:githubToken});
    assert.equal(await waitForDownload(),'Downloaded with dashboard closed.');
    const saved = JSON.parse(await fs.readFile(settingsFile,'utf8'));
    assert.ok(saved.desktopUpdates.protectedToken);
    assert.notEqual(saved.desktopUpdates.protectedToken,githubToken);
    const dashboard = JSON.parse(Buffer.from(await service.change('DesktopSettings'),'base64').toString('utf8'));
    assert.deepEqual(dashboard.desktopUpdates,{configured:true,enabled:true,hasToken:true});
    assert.equal(dashboard.settings.desktopUpdates,undefined);
    assert.equal(dashboard.settings.port,port);
    const settingsBeforeCheck = await fs.readFile(settingsFile);
    await fs.rm(installed);
    await service.change('CheckDesktopUpdates');
    assert.equal(await waitForDownload(),'Downloaded with dashboard closed.');
    assert.deepEqual(await fs.readFile(settingsFile),settingsBeforeCheck);
    assert.equal(await service.status(),'running');
    await service.change('SaveDesktopUpdates',{expectedWrapper:wrapper,enabled:false,removeToken:true});
    await assert.rejects(service.change('CheckDesktopUpdates'),/Enable automatic desktop downloads/);
    const disabled = JSON.parse(Buffer.from(await service.change('DesktopSettings'),'base64').toString('utf8'));
    assert.deepEqual(disabled.desktopUpdates,{configured:true,enabled:false,hasToken:false});
    assert.equal(await service.status(),'running');
    console.log('Verified automatic desktop downloads under LocalService with the dashboard closed.');
  } finally {
    if (registered) await service.change('Uninstall');
    await fs.rm(root,{recursive:true,force:true});
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
