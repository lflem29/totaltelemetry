const assert = require('node:assert/strict');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {createCommunityServer} = require(process.env.TT_SERVER_MODULE || '../community-server/server.cjs');

test('Lists both Camaro class labels under IC in Community Setups', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),'tt-ic-setups-'));
  const key = 'fixture-camaro-setup-access';
  const server = createCommunityServer({directory,key});
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1/setups';
    const headers = {Authorization:'Bearer ' + key};
    for (const token of ['IC','Innovative','GT3']) {
      const metadata = Buffer.from(JSON.stringify({
        filename:token + '.svm',track:'Interlagos',driver:'Sample Driver'
      })).toString('base64url');
      const model = token === 'GT3' ? 'Lexus_RC_F' : 'Chevrolet_Camaro_ZL1';
      const request = await fetch(endpoint,{method:'POST',headers:{...headers,'x-tt-setup':metadata},
        body:'VehicleClassSetting="' + token + ' ' + model + '"\n[ENGINE]\nEngineMixtureSetting=1 //Race\n'});
      assert.equal(request.status,201,await request.text());
    }
    const response = await fetch(endpoint+'?class=IC',{headers});
    assert.equal(response.status,200);
    const result = await response.json();
    assert.equal(result.total,2);
    assert.deepEqual(result.filterOptions.class,['GT3','IC']);
    assert.ok(result.setups.every(row=>row.model==='Chevrolet_Camaro_ZL1'));
  } finally {
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(directory,{recursive:true,force:true});
  }
});
