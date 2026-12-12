'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {_electron:electron} = require('playwright');

async function main() {
  const [executable, mode] = process.argv.slice(2);
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'community-dashboard-'));
  const listener = net.createServer();
  await new Promise((resolve,reject) => listener.once('error',reject).listen(0,'127.0.0.1',resolve));
  const {port} = listener.address();
  await new Promise(resolve => listener.close(resolve));
  await fs.writeFile(path.join(profile,'server-settings.json'),JSON.stringify({
    port,scope:'local',directory:path.join(profile,'storage'),httpsEnabled:false
  }));
  const app = await electron.launch({executablePath:executable,cwd:profile,args:['--disable-gpu','--user-data-dir=' + profile]});
  try {
    const page = await app.firstWindow();
    const workingDirectory = await app.evaluate(() => process.cwd());
    assert.equal(path.resolve(workingDirectory).toLowerCase(),path.dirname(path.resolve(executable)).toLowerCase());
    const state = page.locator('#server-state-label');
    if (mode === 'managed') {
      await state.filter({hasText:/^Running$/}).waitFor();
      assert.match(await page.locator('#host-mode-help').textContent(),/^Windows service/);
      await page.getByRole('button',{name:'Update Server App and Service',exact:true}).waitFor();
      assert.ok(await page.locator('#open-server-download').isHidden());
      assert.equal(await page.locator('#stop').isEnabled(),true);
      assert.ok(await page.locator('#start').isDisabled());
      assert.ok(await page.locator('#port').isDisabled());
    } else {
      await page.locator('#start:enabled').waitFor();
      assert.equal(await state.textContent(),'Stopped');
      assert.ok(await page.locator('#update-windows-service').isHidden());
      assert.ok(await page.locator('#open-server-download').isVisible());
      await page.locator('#key').fill('windows-dashboard-test-shared-key');
      await page.locator('#owner-password').fill('windows-dashboard-test-owner-password');
      await page.locator('#start').click();
      await page.getByText('Running',{exact:true}).waitFor();
      await page.locator('#stop').click();
      await page.locator('#start:enabled').waitFor();
    }
  } catch (error) {
    app.process().kill();
    throw error;
  } finally {
    try { await app.close().catch(() => {}); }
    finally { await fs.rm(profile,{recursive:true,force:true,maxRetries:3}).catch(() => {}); }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
