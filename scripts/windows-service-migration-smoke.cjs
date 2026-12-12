'use strict';

const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {promisify} = require('node:util');
const {_electron:electron} = require('playwright');

const run = promisify(execFile);
const [executable,repairExecutable] = process.argv.slice(2);
const root = path.dirname(executable);
const privateFolder = path.join(root,'resources','service','private');
const manager = path.join(root,'manage-windows-service.ps1');
const key = 'dashboard-test-shared-key-value';
const owner = 'dashboard-test-owner-password';
const webhook = 'https://discord.com/api/webhooks/123/fake-dashboard-only?thread_id=456';

async function main() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'service-dashboard-'));
  const directory = path.join(profile,'Existing community – storage');
  const programData = path.join(profile,'ProgramData');
  const env = {...process.env,ProgramData:programData};
  const tpr = process.env.EDITION === 'tpr';
  const oldUpdates = path.join(profile,'Previous TPR Updates folder');
  if (tpr) {
    await fs.mkdir(oldUpdates);
    await fs.writeFile(path.join(oldUpdates,'existing.txt'),'existing updates folder');
  }
  const listener = net.createServer();
  await new Promise((resolve,reject) => listener.once('error',reject).listen(0,'127.0.0.1',resolve));
  const {port} = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const url = 'http://127.0.0.1:' + port + '/v1/track-records';
  const health = () => fetch(url,{headers:{Authorization:'Bearer ' + key},signal:AbortSignal.timeout(3000)});
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory,'existing.txt'),'existing community storage');
  await fs.writeFile(path.join(profile,'server-settings.json'),JSON.stringify({
    port,scope:'local',directory,httpsEnabled:false,minimumGameVersion:'1.400',minimumEvoRecordDate:'2026-09-01'
  }));

  let app, installed, registeredManager = manager;
  console.log('Opening the packaged dashboard with existing settings.');
  try {
    app = await electron.launch({executablePath:executable,args:['--disable-gpu','--user-data-dir=' + profile],env});
    const page = await app.firstWindow();
    page.setDefaultTimeout(15_000);
    const start = page.locator('#start');
    const stop = page.locator('#stop');
    const install = page.getByRole('button',{name:'Install as Windows Service',exact:true});
    const assertStatus = value => page.locator('#server-state-label').filter({hasText:new RegExp('^' + value + '$')}).waitFor();
    const serviceName = tpr ? 'TotalTelemetryCommunityTPR' : 'TotalTelemetryCommunity';
    const assertUnregistered = () => assert.rejects(run('sc.exe',['query',serviceName]),{code:1060});
    await assertStatus('Stopped');
    assert.ok(await install.isVisible());
    assert.match(await page.locator('#host-mode-help').textContent(),/^Desktop hosting/);
    await assertUnregistered();
    await assert.rejects(health);
    const fixedUpdates = path.join(programData,'Total Telemetry','TPR Updates');
    if (tpr) {
      assert.equal(await page.locator('#open-tpr-updates').getAttribute('title'),fixedUpdates);
      assert.ok((await fs.stat(fixedUpdates)).isDirectory());
    }
    await page.locator('#key').fill(key);
    await page.locator('#owner-password').fill(owner);
    if (tpr) {
      await app.evaluate(({dialog},folder) => {
        dialog.showOpenDialog = async () => ({canceled:false,filePaths:[folder]});
      },oldUpdates);
      await page.locator('#choose-tpr-updates').click();
      await page.waitForFunction(folder => document.querySelector('#open-tpr-updates').title === folder,oldUpdates);
    }
    await page.locator('#open-trophy-discord').click();
    await page.locator('#trophy-discord-webhook').fill(webhook);
    for (const input of await page.locator('#trophy-discord-options input:not([value="earned"])').all()) await input.uncheck();
    await page.locator('#trophy-discord-options input[value="earned"]').check();
    await page.locator('#save-trophy-discord').click();
    await page.locator('#trophy-discord-status').filter({hasText:'Trophy activity posting is enabled.'}).waitFor();
    await page.keyboard.press('Escape');
    console.log('Starting the existing desktop server.');
    await start.click();
    await assertStatus('Running');
    assert.equal((await health()).status,200);

    await app.evaluate(({dialog}) => {
      dialog.showMessageBox = async (_window,options) => {
        if (options.title !== 'Install as Windows Service') throw new Error('Unexpected dialog: ' + options.title);
        return {response:1};
      };
    });
    await install.click();
    await assertStatus('Running');
    await assertUnregistered();
    assert.equal((await health()).status,200);
    await app.evaluate(({dialog}) => {
      dialog.showMessageBox = async (_window,options) => {
        if (options.title !== 'Install as Windows Service') throw new Error('Unexpected dialog: ' + options.title);
        return {response:0};
      };
    });

    const wrapper = path.join(root,'resources','service','CommunityService.exe');
    const heldWrapper = wrapper + '.test-held';
    console.log('Checking rollback when service installation fails.');
    await fs.rename(wrapper,heldWrapper);
    try {
      await install.click();
      await page.locator('#message.error').filter({hasText:'Desktop hosting has resumed.'}).waitFor();
      await assertStatus('Running');
      assert.equal((await health()).status,200);
    } finally {
      await fs.rename(heldWrapper,wrapper);
    }

    console.log('Desktop hosting is active. Installing the Windows service.');
    await install.click();
    await Promise.race([
      page.getByText('Windows service installed and running.',{exact:true}).waitFor({timeout:45_000}),
      page.locator('#message.error').waitFor({timeout:45_000})
        .then(async () => { throw new Error(await page.locator('#message').textContent()); })
    ]);
    installed = true;
    await assertStatus('Running');
    assert.ok(await install.isHidden());
    assert.ok(await page.locator('#port').isDisabled());
    assert.equal((await health()).status,200);
    const saved = JSON.parse(await fs.readFile(path.join(privateFolder,'settings.json'),'utf8'));
    assert.equal(await fs.realpath(saved.directory),await fs.realpath(directory));
    assert.equal(saved.port,port);
    assert.equal(saved.scope,'local');
    assert.equal(saved.minimumGameVersion,'1.400');
    assert.equal(saved.minimumEvoRecordDate,'2026-09-01');
    assert.equal(saved.key,key);
    assert.equal(saved.ownerPassword,owner);
    assert.deepEqual(saved.trophyDiscordEvents,['earned']);
    assert.equal(saved.trophyDiscordWebhook,webhook);
    assert.equal(await fs.readFile(path.join(saved.directory,'existing.txt'),'utf8'),'existing community storage');
    assert.ok((await fs.stat(saved.updatesFolder)).isDirectory());
    if (tpr) {
      assert.equal(await fs.realpath(saved.updatesFolder),await fs.realpath(oldUpdates));
      assert.equal(await fs.readFile(path.join(oldUpdates,'existing.txt'),'utf8'),'existing updates folder');
    }

    console.log('Verified the migrated settings and storage. Testing Start and Stop.');
    await stop.click();
    await assertStatus('Stopped');
    await assert.rejects(health);
    await start.click();
    await assertStatus('Running');
    assert.equal((await health()).status,200);

    await run('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',manager,'-Action','Stop']);
    await assertStatus('Stopped');
    await start.click();
    await assertStatus('Running');
    if (repairExecutable) {
      const reinstall = async (dashboard,page) => {
        await dashboard.evaluate(({dialog}) => {
          dialog.showMessageBox = async () => ({response:0});
        });
        await page.getByRole('button',{name:'Reinstall Windows Service',exact:true}).click();
        await Promise.race([
          page.getByText('Windows service reinstalled and running.',{exact:true}).waitFor({timeout:55_000}),
          page.locator('#message.error').waitFor({timeout:55_000})
            .then(async () => { throw new Error(await page.locator('#message').textContent()); })
        ]);
      };
      await stop.click();
      await assertStatus('Stopped');
      const name = tpr ? 'TotalTelemetryCommunityTPR' : 'TotalTelemetryCommunity';
      await run('powershell.exe',['-NoProfile','-Command','Set-Service -Name ' + name + ' -StartupType Disabled']);
      await reinstall(app,page);
      assert.equal((await health()).status,200);
      assert.deepEqual(JSON.parse(await fs.readFile(path.join(privateFolder,'settings.json'),'utf8')),saved);

      const relative = path.join('runtime','Caddy','certificates','sample.crt');
      const certificate = path.join(privateFolder,relative);
      await fs.mkdir(path.dirname(certificate),{recursive:true});
      await fs.writeFile(certificate,'existing certificate fixture');
      await stop.click();
      await assertStatus('Stopped');
      await app.close();
      app = await electron.launch({executablePath:repairExecutable,args:['--disable-gpu','--user-data-dir=' + profile],env});
      const repairPage = await app.firstWindow();
      await repairPage.locator('#server-state-label').filter({hasText:/^Stopped$/}).waitFor();
      assert.match(await repairPage.locator('#host-mode-help').textContent(),/^Windows service/);
      assert.ok(await repairPage.getByRole('button',{name:'Install as Windows Service',exact:true}).isHidden());
      await assert.rejects(health);
      await reinstall(app,repairPage);
      registeredManager = path.join(path.dirname(repairExecutable),'manage-windows-service.ps1');
      const repairedPrivate = path.join(path.dirname(repairExecutable),'resources','service','private');
      assert.deepEqual(JSON.parse(await fs.readFile(path.join(repairedPrivate,'settings.json'),'utf8')),saved);
      assert.equal(await fs.readFile(path.join(repairedPrivate,relative),'utf8'),'existing certificate fixture');
      assert.equal(await fs.readFile(certificate,'utf8'),'existing certificate fixture');
      assert.equal(await fs.readFile(path.join(saved.directory,'existing.txt'),'utf8'),'existing community storage');
      assert.equal((await health()).status,200);
      console.log('Repaired a disabled service and verified recovery from a different installed copy.');
      await repairPage.getByRole('button',{name:'Check Connection',exact:true}).click();
      await repairPage.locator('#message').filter({hasText:'The local server responded on port'}).waitFor();

      if (tpr) {
        const legacyFolder = path.join(profile,'Total Telemetry Community Server TPR Edition V1.5.013','TPR Updates');
        const installer = 'Total-Telemetry-TPR-Edition-1.5.106-Requires-Server-1.5.000-Setup.exe';
        const beta = 'Total-Telemetry-TPR-Edition-1.5.107-Beta-Requires-Server-1.5.000-Setup.exe';
        await fs.mkdir(legacyFolder,{recursive:true});
        await fs.writeFile(path.join(legacyFolder,installer),'existing stable installer');
        await fs.writeFile(path.join(legacyFolder,installer + '.github.json'),'existing metadata');
        await fs.writeFile(path.join(legacyFolder,beta),'old beta installer');
        await fs.writeFile(path.join(fixedUpdates,beta),'new beta installer');
        const serviceSettingsFile = path.join(repairedPrivate,'settings.json');
        const legacySettings = {...saved,updatesFolder:legacyFolder};
        delete legacySettings.updatesFolderMode;
        await repairPage.locator('#stop').click();
        await repairPage.locator('#server-state-label').filter({hasText:/^Stopped$/}).waitFor();
        await fs.writeFile(serviceSettingsFile,JSON.stringify(legacySettings));
        await reinstall(app,repairPage);
        await repairPage.waitForFunction(folder => document.querySelector('#open-tpr-updates').title === folder,fixedUpdates);
        const configuration = JSON.parse(await fs.readFile(serviceSettingsFile,'utf8'));
        assert.equal(await fs.realpath(configuration.updatesFolder),await fs.realpath(fixedUpdates));
        assert.equal(await fs.readFile(path.join(fixedUpdates,installer),'utf8'),'existing stable installer');
        assert.equal(await fs.readFile(path.join(fixedUpdates,installer + '.github.json'),'utf8'),'existing metadata');
        assert.equal(await fs.readFile(path.join(fixedUpdates,beta),'utf8'),'new beta installer');
        assert.equal(await fs.readFile(path.join(legacyFolder,installer),'utf8'),'existing stable installer');
        assert.equal((await health()).status,200);
      }

      const saveCutoffs = repairPage.getByRole('button',{name:'Save Record Cutoffs',exact:true});
      const gameVersion = repairPage.locator('#minimum-game-version');
      assert.ok(await saveCutoffs.isDisabled());
      assert.ok(await gameVersion.isDisabled());
      await repairPage.locator('#stop').click();
      await repairPage.locator('#server-state-label').filter({hasText:/^Stopped$/}).waitFor();
      const cutoffSettingsFile = path.join(repairedPrivate,'settings.json');
      const beforeCutoffs = JSON.parse(await fs.readFile(cutoffSettingsFile,'utf8'));
      assert.equal(await gameVersion.inputValue(),'1.400');
      await gameVersion.selectOption('');
      await repairPage.locator('#activity-game').selectOption('evo');
      await repairPage.locator('#minimum-evo-record-date').fill('2026-10-01');
      await saveCutoffs.click();
      await repairPage.getByText('Record cutoffs saved. They apply when the service starts.',{exact:true}).waitFor();
      assert.deepEqual(JSON.parse(await fs.readFile(cutoffSettingsFile,'utf8')),
        {...beforeCutoffs,minimumGameVersion:'',minimumEvoRecordDate:'2026-10-01'});
      assert.ok(await repairPage.getByText('Stopped',{exact:true}).isVisible());
      await repairPage.locator('#start').click();
      await repairPage.locator('#server-state-label').filter({hasText:/^Running$/}).waitFor();
      const cutoffs = async route => {
        const response = await fetch(url.replace('/v1/track-records',route),{
          method:'POST',
          headers:{Authorization:'Bearer ' + key,'Content-Type':'application/json'},
          body:JSON.stringify({client:null,records:[]})
        });
        assert.equal(response.status,200);
        return response.json();
      };
      assert.equal((await cutoffs('/v1/track-records')).minimumGameVersion,'');
      assert.equal((await cutoffs('/v1/evo/track-records')).minimumRecordedDate,'2026-10-01');

      await repairPage.getByRole('button',{name:'Uninstall Windows Service',exact:true}).click();
      await Promise.race([
        repairPage.getByText('Windows service removed. Desktop hosting is running.',{exact:true}).waitFor({timeout:45_000}),
        repairPage.locator('#message.error').waitFor({timeout:45_000})
          .then(async () => { throw new Error(await repairPage.locator('#message').textContent()); })
      ]);
      installed = false;
      assert.equal((await health()).status,200);
      assert.equal(await fs.readFile(path.join(saved.directory,'existing.txt'),'utf8'),'existing community storage');
      assert.equal(await fs.readFile(path.join(repairedPrivate,relative),'utf8'),'existing certificate fixture');
      assert.equal(await fs.readFile(path.join(repairedPrivate,'settings.json'),'utf8').then(JSON.parse).then(item => item.key),key);
      assert.ok(await repairPage.getByRole('button',{name:'Uninstall Windows Service',exact:true}).isHidden());
      await repairPage.locator('#stop').click();
      await repairPage.locator('#server-state-label').filter({hasText:/^Stopped$/}).waitFor();
      console.log('Uninstalled the service from the dashboard and verified desktop hosting with the same data.');
    }
    console.log('Closing the dashboard while the service is running.');
    await app.close();
    app = undefined;
    if (installed) assert.equal((await health()).status,200);
  } finally {
    try { app?.process().kill(); }
    finally {
      if (installed) await run('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',registeredManager,'-Action','Uninstall']);
      await fs.rm(profile,{recursive:true,force:true,maxRetries:3}).catch(() => {});
    }
  }
}
const deadline = setTimeout(() => {
  console.error('The Windows dashboard migration test exceeded its deadline.');
  process.exit(1);
},180_000);
main().then(() => {
  clearTimeout(deadline);
},error => {
  console.error(error);
  process.exit(1);
});
