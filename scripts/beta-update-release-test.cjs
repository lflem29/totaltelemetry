'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const serverModule = process.env.TT_SERVER_MODULE || path.join(__dirname,'../community-server/server.cjs');
const {createCommunityServer} = require(serverModule);
const {createReleasePuller} = require(path.join(path.dirname(serverModule),'github-updates.cjs'));

test('Beta installers are mirrored and only offered to clients that request them', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'tt-beta-feed-'));
  const updates = path.join(root,'updates');
  const key = 'fixture-beta-feed-access-key';
  const tpr = process.env.EDITION === 'tpr';
  const prefix = 'Total-Telemetry-' + (tpr ? 'TPR-Edition-' : '');
  const endpoint = tpr ? '/v1/tpr-updates' : '/v1/public-updates';
  const release = (version,isBeta,id) => {
    const tag = (tpr ? 'tpr-v' : 'v') + version + (isBeta ? '-beta' : '');
    const name = prefix + version + (isBeta ? '-Beta' : '') + (tpr ? '-Requires-Server-1.4.0' : '') + '-Setup.exe';
    const content = Buffer.from('installer fixture ' + tag);
    return {content,entry:{tag_name:tag,prerelease:isBeta,draft:false,assets:[{
      id,name,size:content.length,state:'uploaded',digest:'sha256:' + createHash('sha256').update(content).digest('hex')
    }]}};
  };
  const stable = release('1.5.059',false,1);
  const beta = release('1.5.060',true,2);
  const server = createCommunityServer({directory:path.join(root,'records'),key,serverVersion:'1.5.2',
    ...(tpr ? {updatesDirectory:updates} : {publicUpdatesDirectory:updates})});
  try {
    const request = async url => {
      if (url.endsWith('/releases?per_page=30')) return Response.json([beta.entry,stable.entry]);
      const fixture = [stable,beta].find(({entry}) => url.endsWith('/' + entry.assets[0].id) ||
        url.endsWith('/' + entry.tag_name + '/' + entry.assets[0].name));
      assert.ok(fixture,'Unexpected mirror request ' + url);
      return new Response(fixture.content);
    };
    const pull = createReleasePuller(updates,request,undefined,'1.5.2',!tpr);
    await pull(tpr ? key : '',new AbortController().signal,() => {});
    const names = [stable,beta].flatMap(({entry}) => {
      const {name} = entry.assets[0];
      return [name,name + '.github.json'];
    });
    assert.deepEqual((await fs.readdir(updates)).sort(),names.sort());

    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const get = suffix => fetch('http://127.0.0.1:' + server.address().port + endpoint + suffix,
      {headers:{Authorization:'Bearer ' + key}});
    const standard = (await (await get('')).json()).update;
    const optIn = (await (await get('?channel=beta')).json()).update;
    assert.equal(standard.version,'1.5.059');
    assert.equal(standard.channel,undefined);
    assert.equal(optIn.version,'1.5.060');
    assert.equal(optIn.channel,'beta');
    assert.equal(optIn.sha256,beta.entry.assets[0].digest.slice(7));
    const cachedBeta = path.join(updates,beta.entry.assets[0].name);
    await fs.writeFile(cachedBeta,Buffer.alloc(beta.content.length,0));
    assert.equal((await (await get('?channel=beta')).json()).update.version,'1.5.059');
    const corrupt = await get('/' + optIn.filename + '?channel=beta');
    assert.equal(corrupt.status,404);
    await corrupt.body.cancel();
    await pull(tpr ? key : '',new AbortController().signal,() => {});
    assert.equal((await (await get('?channel=beta')).json()).update.version,'1.5.060');
    assert.equal((await get('/' + optIn.filename)).status,404);
    const download = await get('/' + optIn.filename + '?channel=beta');
    assert.equal(download.status,200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()),beta.content);
    const newer = release('1.5.061',false,3);
    await fs.writeFile(path.join(updates,newer.entry.assets[0].name),newer.content);
    assert.equal((await (await get('?channel=beta')).json()).update.version,'1.5.061');
  } finally {
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(root,{recursive:true,force:true});
  }
});
