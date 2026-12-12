'use strict';

const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const promises = fs.promises;
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {promisify} = require('node:util');
const {installServerUpdate} = require('../community-server/install-server-update.cjs');
const {windowsService} = require('../community-server/windows-service.cjs');
const {readDesktopShortcut} = require('./windows-update-install-smoke.cjs');

const run = promisify(execFile);
const [archivePath,previousFolder,product] = process.argv.slice(2);
const edition = process.env.EDITION === 'tpr' ? 'TotalTelemetryCommunityTPR' : 'TotalTelemetryCommunity';
const key = 'test-update-shared-access-key';
const owner = 'test-update-separate-owner';
const localFile = (folder,...parts) => path.join(folder,'resources','service','private',...parts);

async function main() {
  const temp = await promises.mkdtemp(path.join(os.tmpdir(),'service-update-'));
  const contains = path.join(temp,'existing.txt');
  await promises.writeFile(contains,'existing community data');
  const listener = net.createServer();
  await new Promise((resolve,reject) => listener.once('error',reject).listen(0,'127.0.0.1',resolve));
  const {port} = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const check = async () => {
    const reply = await fetch('http://127.0.0.1:' + port + '/v1/track-records',{
      headers:{Authorization:'Bearer ' + key},signal:AbortSignal.timeout(3000)
    });
    assert.equal(reply.status,200);
    return (await reply.json()).serverVersion;
  };
  const oldManifest = JSON.parse(await promises.readFile(path.join(previousFolder,'resources','app','package.json'),'utf8'));
  const updaterManifest = require('../community-server/package.json');
  const hash = createHash('sha256');
  const archive = path.resolve(archivePath);
  for await (const chunk of fs.createReadStream(archive)) hash.update(chunk);
  const digest = hash.digest('hex');
  const folderName = product + ' V' + updaterManifest.version;
  const powershell = (args) => run('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass',...args]);
  const manager = folder => path.join(folder,'manage-windows-service.ps1');

  let current = previousFolder;
  let installed = false;
  const staged = [];
  try {
    const installer = `& '${manager(previousFolder).replaceAll("'","''")}' -Action Install -Port ${port} ` +
      `-StorageFolder '${temp.replaceAll("'","''")}' -SharedKey (ConvertTo-SecureString '${key}' -AsPlainText -Force) ` +
      `-OwnerPassword (ConvertTo-SecureString '${owner}' -AsPlainText -Force)`;
    await powershell(['-Command',"$ErrorActionPreference='Stop';" + installer]);
    installed = true;
    assert.equal(await check(),oldManifest.version);
    const previousExecutable = path.join(previousFolder,product + '.exe');
    const {stdout:shortcutOutput} = await powershell(['-File',path.resolve(__dirname,'../community-server/server-desktop-shortcut.ps1'),
      '-Executable',previousExecutable,'-Edition',product]);
    assert.doesNotMatch(shortcutOutput,/Explorer could not be notified/);
    assert.equal(await readDesktopShortcut(product),previousExecutable);
    const recovery = async () => (await run('sc.exe',['qfailure',edition])).stdout.trim();
    const originalRecovery = await recovery();
    const original = JSON.parse(await promises.readFile(localFile(previousFolder,'settings.json'),'utf8'));
    const ssl = path.join('runtime','Caddy','certificates','existing.crt');
    await promises.mkdir(path.dirname(localFile(previousFolder,ssl)),{recursive:true});
    await promises.writeFile(localFile(previousFolder,ssl),'existing certificate fixture');

    console.log('Testing rollback after the new service fails to start.');
    const broken = await installServerUpdate(archive,digest,folderName,{stageForService:true});
    staged.push(broken);
    await promises.writeFile(path.join(broken,'resources','app','service-host.cjs'),"throw new Error('Test startup failure');\n");
    await assert.rejects(windowsService(broken,edition).change('Update'),/previous service is running/i);
    assert.equal(await check(),oldManifest.version);
    assert.equal(await recovery(),originalRecovery);
    assert.equal(await readDesktopShortcut(product),previousExecutable);

    await windowsService(previousFolder,edition).change('Stop');
    const target = await installServerUpdate(archive,digest,folderName,{stageForService:true});
    staged.push(target);
    assert.notEqual(target,broken);
    const service = windowsService(target,edition);
    await service.change('Update');
    current = target;
    assert.equal(await readDesktopShortcut(product),path.join(target,product + '.exe'));
    assert.equal(await service.status(),'stopped');
    assert.equal(await recovery(),originalRecovery);
    if (process.env.EDITION === 'tpr' && !original.updatesFolder) {
      original.updatesFolder = path.join(process.env.ProgramData,'Total Telemetry','TPR Updates');
    }
    assert.deepEqual(JSON.parse(await promises.readFile(localFile(target,'settings.json'),'utf8')),original);
    assert.equal(await promises.readFile(localFile(target,ssl),'utf8'),'existing certificate fixture');
    assert.equal(await promises.readFile(contains,'utf8'),'existing community data');
    await service.change('Start');
    assert.equal(await check(),updaterManifest.version);
    console.log('Verified retry, settings, certificates, data, and the previous stopped state.');
  } finally {
    if (installed) await powershell(['-File',manager(current),'-Action','Uninstall']);
    for (const folder of staged) await promises.rm(folder,{recursive:true,force:true});
    await promises.rm(temp,{recursive:true,force:true});
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
