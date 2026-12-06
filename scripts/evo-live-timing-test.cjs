'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createCommunityServer} = require(process.env.TT_SERVER_MODULE || '../community-server/server.cjs');

test('EVO relay isolates sessions, keeps only a provisional best, and expires it', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),'tt-evo-relay-'));
  const key = 'fixture-community-access-key';
  const host = createCommunityServer({directory,key,minimumEvoRecordDate:'2026-01-01'});
  const originalNow = Date.now;
  const first = {client:randomUUID(),secret:'1'.repeat(64),driver:'First Driver',run:randomUUID(),player:'a'.repeat(64)};
  const second = {client:randomUUID(),secret:'2'.repeat(64),driver:'Second Driver',run:randomUUID(),player:'b'.repeat(64)};
  const third = {client:randomUUID(),secret:'3'.repeat(64),driver:'Third Driver',run:randomUUID(),player:'c'.repeat(64)};

  try {
    host.listen(0,'127.0.0.1');
    await once(host,'listening');
    const origin = 'http://127.0.0.1:' + host.address().port;
    async function post(route,body,identity) {
      const response = await fetch(origin + route,{method:'POST',headers:{
        Authorization:'Bearer ' + key,'Content-Type':'application/json',...(identity && {
          'x-tt-record-client':identity.client,'x-tt-record-secret':identity.secret
        })
      },body:JSON.stringify(body)});
      return {status:response.status,data:await response.json()};
    }
    const records = '/v1/evo/track-records';
    const relay = '/v1/evo/live-timing';
    async function register({client,secret,driver}) {
      assert.equal((await post(records,{client,secret,driver,records:[]})).status,200);
    }
    function exchange(identity,rivals,lap,changes={}) {
      return post(relay,{run:identity.run,presence:{
        track:'Road Atlanta',layout:'GP',version:'0.8',event:1,session:2,type:1,category:'class:GT3',
        player:identity.player,roster:rivals.map(rival=>rival.player),car:'BMW M4 GT3 Evo',
        recorded:'2026-12-06',...changes
      },...(lap && {lap})},identity);
    }

    assert.equal((await exchange(first,[second])).status,428);
    for (const identity of [first,second,third]) await register(identity);
    assert.equal((await exchange({...first,secret:second.secret},[second])).status,403);
    assert.equal((await exchange(first,[first])).status,400);

    const fast = {number:3,timeMs:89000};
    assert.deepEqual((await exchange(first,[second],fast)).data.provisional,[]);
    assert.deepEqual((await exchange(second,[])).data.provisional,[]);
    assert.deepEqual((await exchange(second,[first],undefined,{session:3})).data.provisional,[]);
    assert.deepEqual((await exchange(second,[first],undefined,{category:'class:GT4'})).data.provisional,[]);
    assert.deepEqual((await exchange(second,[first],undefined,{layout:'Short'})).data.provisional,[]);
    assert.deepEqual((await exchange(second,[first],undefined,{recorded:'2025-12-31'})).data.provisional,[]);
    const expected = {driver:first.driver,car:'BMW M4 GT3 Evo',recorded:'2026-12-06',timeMs:89000};
    assert.deepEqual((await exchange(second,[first])).data.provisional,[expected]);
    assert.deepEqual((await exchange(third,[first])).data.provisional,[]);

    await exchange(first,[second],{number:2,timeMs:87000}); // Stale packet.
    await exchange(first,[second],{number:4,timeMs:90000}); // Slower lap.
    assert.deepEqual((await exchange(second,[first])).data.provisional,[expected]);
    const snapshot = await post(records,{client:null,records:[]});
    assert.deepEqual(snapshot.data.records,[]);
    const stored = JSON.parse(await fs.readFile(path.join(directory,'.evo-records','track-records.json'),'utf8'));
    assert.deepEqual(stored.records,{});
    assert.equal(Object.hasOwn(stored,'provisional'),false);

    assert.equal((await post(relay,{run:randomUUID(),end:true},first)).status,200);
    assert.deepEqual((await exchange(second,[first])).data.provisional,[expected]);
    assert.equal((await post(relay,{run:first.run,end:true},first)).status,200);
    assert.deepEqual((await exchange(second,[first])).data.provisional,[]);

    await exchange(first,[second],fast);
    Date.now = () => originalNow() + 46_000;
    assert.deepEqual((await exchange(second,[first])).data.provisional,[]);
  } finally {
    Date.now = originalNow;
    await new Promise((resolve,reject)=>host.close(error=>error ? reject(error) : resolve()));
    await fs.rm(directory,{recursive:true,force:true});
  }
});
