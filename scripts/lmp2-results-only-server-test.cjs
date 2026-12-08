const assert = require('node:assert/strict');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');
const os = require('node:os');
const test = require('node:test');
const {createCommunityServer,trophyEvents} = require(process.env.TT_SERVER_MODULE || '../community-server/server.cjs');

test('Separates confirmed LMP2 Results on leaderboards and trophies', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),'tt-lmp2-results-only-'));
  const key = 'fixture-lmp2-results-only-access';
  const alice = {client:randomUUID(),secret:'a'.repeat(64),driver:'Alice'};
  const historical = {driver:alice.driver,track:'Imola',layout:'GP',car:'Oreca 07',carClass:'LMP2',
    gameVersion:'1.4.2',recorded:'2026-10-10T09:00:00Z',validity:'official',resultOnly:true,time:94.018,sectors:[19.324,30.630,44.064]};
  const records = {};
  const historicalId = '1'.repeat(64);
  records[historicalId] = {client:alice.client,revision:1,record:historical};
  const server = createCommunityServer({directory,key,minimumGameVersion:'1.4'});
  try {
    const hash=createHash('sha256').update(alice.secret).digest('hex');
    await fs.writeFile(path.join(directory,'track-records.json'),JSON.stringify({schema:2,exactLapGrouping:true,
      epoch:'legacy',revision:1,minimumGameVersion:'1.4',minimumRecordedDate:'',records,identities:{[alice.client]:{hash,driver:alice.driver}}}));
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const api = 'http://127.0.0.1:' + server.address().port + '/v1/track-records';
    const headers={Authorization:'Bearer '+key,'Content-Type':'application/json'};
    const sync = async body => {
      const response = await fetch(api,{method:'POST',headers,body:JSON.stringify({client:null,records:[],...body})});
      assert.equal(response.status,200);
      return response.json();
    };
    assert.equal((await (await fetch(api,{headers})).json()).lmp2Variants,true);
    const cached = await sync({epoch:'legacy',cursor:1});
    assert.equal(cached.reset,true);
    assert.deepEqual(cached.records,[]);
    const incoming=[{...historical,time:97.085,lmp2Variant:'WEC'}, {...historical,lmp2Variant:'ELMS'}];
    await sync({...alice,records:[...incoming,{...historical,time:80,lmp2Variant:'WEC',gameVersion:'1.3.999'}]});
    const updated=await sync({});
    assert.deepEqual(updated.records.map(row=>[row.lmp2Variant,row.time]),
      [['WEC',97.085],['ELMS',94.018]]);
    const stored=JSON.parse(await fs.readFile(path.join(directory,'track-records.json'),'utf8'));
    assert.deepEqual(stored.records[historicalId].record,historical);
    const bob = {client:randomUUID(),secret:'b'.repeat(64),driver:'Bob'};
    await sync({...bob,records:[
      {...historical,driver:bob.driver,time:90.0},
      {...historical,driver:bob.driver,time:98.0,lmp2Variant:'WEC'},
      {...historical,driver:bob.driver,time:95.0,lmp2Variant:'ELMS'}
    ]});
    const withBob=JSON.parse(await fs.readFile(path.join(directory,'track-records.json'),'utf8'));
    assert.equal(Object.values(withBob.records).filter(row => !row.record.lmp2Variant).length,1);
    const events=trophyEvents({},withBob.records,'1.4');
    assert.ok(events.some(event=>event.contest.endsWith('LMP2 WEC')));
    assert.ok(events.some(event=>event.contest.endsWith('LMP2 ELMS')));
    assert.ok(events.every(event=>/LMP2 (WEC|ELMS)$/.test(event.contest)));
  } finally {
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(directory,{recursive:true,force:true});
  }
});
