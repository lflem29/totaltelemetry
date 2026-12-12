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
const [executable] = process.argv.slice(2);
const root = path.dirname(executable);
const privateFolder = path.join(root,'resources','service','private');
const manager = path.join(root,'manage-windows-service.ps1');
const key = 'dashboard-test-shared-key-value';
const owner = 'dashboard-test-owner-password';
const webhook = 'https://discord.com/api/webhooks/123/fake-dashboard-only';

async function main() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'service-dashboard-'));
  const directory = path.join(profile,'Existing community – storage');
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

  let app, installed;
  try {
    app = await electron.launch({executablePath:executable,args:['--disable-gpu','--user-data-dir=' + profile]});
    const page = await app.firstWindow();
    const start = page.locator('#start');
    const stop = page.locator('#stop');
    const install = page.getByRole('button',{name:'Install as Windows Service',exact:true});
    const assertStatus = value => page.locator('#server-state-label').filter({hasText:new RegExp('^' + value + '$')}).waitFor();
    await start.waitFor();
    await page.locator('#key').fill(key);
    await page.locator('#owner-password').fill(owner);
    await page.locator('#open-trophy-discord').click();
    await page.locator('#trophy-discord-webhook').fill(webhook);
    for (const input of await page.locator('#trophy-discord-options input:not([value="earned"])').all()) await input.uncheck();
    await page.locator('#trophy-discord-options input[value="earned"]').check();
    await page.locator('#save-trophy-discord').click();
    await page.locator('#trophy-discord-status').getByText('Trophy activity posting is enabled.',{exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await start.click();
    await assertStatus('Running');
    assert.equal((await health()).status,200);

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
    assert.equal(saved.directory,directory);
    assert.equal(saved.port,port);
    assert.equal(saved.scope,'local');
    assert.equal(saved.minimumGameVersion,'1.400');
    assert.equal(saved.minimumEvoRecordDate,'2026-09-01');
    assert.equal(saved.key,key);
    assert.equal(saved.ownerPassword,owner);
    assert.deepEqual(saved.trophyDiscordEvents,['earned']);
    assert.equal(saved.trophyDiscordWebhook,webhook + '?wait=true');
    assert.equal(await fs.readFile(path.join(saved.directory,'existing.txt'),'utf8'),'existing community storage');
    assert.ok((await fs.stat(saved.updatesFolder)).isDirectory());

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
    await app.close();
    app = undefined;
    assert.equal((await health()).status,200);
  } finally {
    try { await app?.close(); }
    finally {
      if (installed) await run('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',manager,'-Action','Uninstall']);
      await fs.rm(profile,{recursive:true,force:true,maxRetries:3});
    }
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
