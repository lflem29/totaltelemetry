'use strict';

const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const entry = path.join(__dirname,'..','community-server','service-host.cjs');
const {productName,version} = require('../community-server/package.json');
const updatesRoute = productName.endsWith(' TPR Edition') ? '/v1/tpr-updates' : '/v1/public-updates';

async function waitFor(action) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (await action()) return;
    await new Promise(resolve => setTimeout(resolve,50));
  }
  throw new Error('Service did not become ready.');
}

test('service uses existing storage and credentials and shuts down cleanly', {timeout:15_000}, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'community service '));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const directory = path.join(root,'community storage');
  const config = path.join(root,'settings.json');
  const ready = path.join(root,'ready');
  const stop = path.join(root,'stop');
  const key = 'service-test-shared-key-value';
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory,'existing-data.txt'),'existing');
  const reserved = net.createServer();
  await new Promise(resolve => reserved.listen(0,'127.0.0.1',resolve));
  const {port} = reserved.address();
  t.after(() => reserved.close());
  const updatesFolder = path.join(root,'Desktop Updates');
  await fs.writeFile(updatesFolder,'This file blocks the updates folder from opening.');
  await fs.writeFile(config,JSON.stringify({port,scope:'local',directory,key,ownerPassword:'service-test-owner-password',
    minimumGameVersion:'1.400',minimumEvoRecordDate:null,updatesFolder}));
  const args = [config,root];
  const start = () => {
    const child = spawn(process.execPath,[entry,'run',...args],{stdio:['ignore','pipe','pipe']});
    let logs = '';
    child.stdout.on('data',chunk => { logs += chunk; });
    child.stderr.on('data',chunk => { logs += chunk; });
    t.after(() => child.kill());
    return {exit:once(child,'exit'),logs:() => logs};
  };

  const blocked = start();
  assert.deepEqual(await blocked.exit,[1,null]);
  assert.match(blocked.logs(),/address already in use/i);
  assert.doesNotMatch(blocked.logs(),new RegExp(key));
  await new Promise(resolve => reserved.close(resolve));

  await fs.writeFile(stop,'');
  const old = new Date(Date.now() - 10_000);
  await fs.utimes(stop,old,old);

  for (let attempt = 0; attempt < 2; attempt++) {
    const running = start();
    try {
      await waitFor(() => fs.access(ready).then(() => true,() => false));
      const url = 'http://127.0.0.1:' + port + '/v1/track-records';
      assert.equal((await fetch(url)).status,401);
      const response = await fetch(url,{headers:{Authorization:'Bearer ' + key}});
      assert.equal(response.status,200);
      assert.equal((await response.json()).serverVersion,version);
      const updates = () => fetch('http://127.0.0.1:' + port + updatesRoute,{headers:{Authorization:'Bearer ' + key}});
      if (attempt === 0) {
        assert.equal((await updates()).status,503);
        await fs.unlink(updatesFolder);
        await fs.mkdir(updatesFolder,{recursive:true});
      }
      const updateResponse = await updates();
      assert.equal(updateResponse.status,200);
      assert.equal((await updateResponse.json()).update,null);
      const stopper = spawn(process.execPath,[entry,'stop',...args]);
      assert.deepEqual(await once(stopper,'exit'),[0,null]);
      assert.deepEqual(await running.exit,[0,null]);
      await assert.rejects(fs.access(ready),{code:'ENOENT'});
    } catch (error) {
      error.message += '\n' + running.logs();
      throw error;
    }
  }

  assert.equal(await fs.readFile(path.join(directory,'existing-data.txt'),'utf8'),'existing');
  assert.ok((await fs.stat(path.join(directory,'.evo-laps'))).isDirectory());
});
