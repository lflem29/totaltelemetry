'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {createReleasePuller} = require('../community-server/github-updates.cjs');

test('service updates obtain a verified archive and preserve a conflicting download', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(),'tt-update-download-'));
  t.after(() => fs.rm(folder,{recursive:true,force:true}));
  const tpr = process.env.EDITION === 'tpr';
  const version = '1.5.017';
  const name = 'Total-Telemetry-Community-Server-' + (tpr ? 'TPR-Edition-' : '') + version + '-win-x64.zip';
  const content = 'verified community archive fixture';
  const digest = createHash('sha256').update(content).digest('hex');
  const tag = 'community-server-' + (tpr ? 'tpr-' : '') + 'v' + version;
  let downloads = 0;
  const request = async url => {
    if (url.endsWith('/releases?per_page=30')) {
      return Response.json([{tag_name:tag,assets:[{name,size:content.length,digest:'sha256:' + digest,id:10,state:'uploaded'}]}]);
    }
    assert.ok(url.endsWith('/' + name) || url.endsWith('/assets/10'),url);
    downloads++;
    return new Response(content);
  };
  const update = createReleasePuller(folder,request,undefined,'1.5.016',!tpr);
  const token = tpr ? 'test-token' : '';
  await update(token,AbortSignal.timeout(5000),() => {},{autoDownload:false});
  const install = async (archive,expected,verifiedVersion) => {
    assert.equal(expected,digest);
    assert.equal(verifiedVersion,version);
    assert.equal(await fs.readFile(archive,'utf8'),content);
    return 'staged';
  };
  const options = {serverDownload:{version,directory:folder,downloadIfMissing:true,install}};
  assert.equal(await update(token,AbortSignal.timeout(5000),() => {},options),'staged');
  assert.equal(downloads,1);
  const archive = path.join(folder,name);
  await fs.writeFile(archive,'other file already in Downloads');
  assert.equal(await update(token,AbortSignal.timeout(5000),() => {},options),'staged');
  assert.equal(downloads,2);
  assert.equal(await fs.readFile(archive,'utf8'),'other file already in Downloads');
  assert.deepEqual(await fs.readdir(folder),[name]);
});
