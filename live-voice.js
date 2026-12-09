const {spawn} = require('node:child_process');
const {createHash, randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {createInterface} = require('node:readline');
const {Readable, Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');

const voiceSpecs = require('./live-voice-models/models.json');
const speechTimeout = 3500;

async function verifiedModel(cache, id, signal) {
  const spec = voiceSpecs[id];
  await fs.promises.mkdir(cache,{recursive:true});
  const filename = path.join(cache,id + '-' + spec.sha256.slice(0,12) + '.onnx');
  const stat = await fs.promises.stat(filename).catch(() => null);
  if (stat?.isFile() && stat.size === spec.size) {
    const hash = createHash('sha256');
    await pipeline(fs.createReadStream(filename),hash,{signal});
    if (hash.digest('hex') === spec.sha256) return filename;
  }
  const temp = filename + '.' + randomUUID() + '.part';
  try {
    const response = await fetch(spec.url,{signal:AbortSignal.any([signal,AbortSignal.timeout(180_000)])});
    if (!response.ok || !response.body) throw new Error('Could not download the announcement voice.');
    const hash = createHash('sha256');
    let size = 0;
    const verify = new Transform({transform(chunk,encoding,callback) {
      size += chunk.length;
      if (size > spec.size) return callback(new Error('The announcement voice is larger than expected.'));
      hash.update(chunk);
      callback(null,chunk);
    }});
    await pipeline(Readable.fromWeb(response.body),verify,fs.createWriteStream(temp,{flags:'wx'}),{signal});
    if (size !== spec.size || hash.digest('hex') !== spec.sha256) {
      throw new Error('Could not verify the announcement voice.');
    }
    await fs.promises.rename(temp,filename);
    return filename;
  } finally {
    await fs.promises.rm(temp,{force:true});
  }
}

function createLiveVoice(cache,onUnavailable) {
  const runtime = path.join(__dirname,'runtime','python.exe');
  const available = () => fs.existsSync(runtime) && fs.existsSync(path.join(__dirname,'voice-runtime','piper','__init__.py'));
  let active;

  function stop() {
    const state = active;
    if (!state) return;
    active = undefined;
    state.controller.abort();
    state.child?.kill();
    state.finish?.(null);
  }

  function workerFailed(state) {
    if (active !== state) return;
    stop();
    if (state.loaded) onUnavailable?.(state.id);
  }

  async function launch(state) {
    const {id,controller} = state;
    const model = await verifiedModel(cache,id,controller.signal);
    controller.signal.throwIfAborted();
    const child = state.child = spawn(runtime,['-u',path.join(__dirname,'live-voice-worker.py'),
      model,path.join(__dirname,'live-voice-models',id + '.json')],
    {windowsHide:true,stdio:['pipe','pipe','ignore']});
    const lines = createInterface({input:child.stdout});
    await new Promise((resolve,reject) => {
      const readyTimer = setTimeout(() => failed(new Error('The announcement voice took too long to start.')),10_000);
      function failed(error) {
        clearTimeout(readyTimer);
        lines.close();
        workerFailed(state);
        reject(error);
      }
      child.once('error',failed);
      child.stdin.on('error',failed);
      child.once('exit',() => failed(new Error('The announcement voice stopped.')));
      lines.on('line',line => {
        if (state !== active) return;
        try {
          const message = JSON.parse(line);
          if (message.ready) {
            clearTimeout(readyTimer);
            state.loaded = true;
            resolve();
          } else if (state.finish) {
            const audio = typeof message.audio === 'string' && message.audio.length <= 1_200_000
              ? Buffer.from(message.audio,'base64') : null;
            state.finish(audio?.subarray(0,4).toString() === 'RIFF' ? audio : null);
          }
        } catch (error) {
          failed(error);
        }
      });
    });
  }

  function prepare(id) {
    if (!Object.hasOwn(voiceSpecs,id) || !available()) return Promise.reject(new Error('The speech engine is unavailable.'));
    if (active?.id === id) return active.ready;
    stop();
    const state = active = {id,controller:new AbortController()};
    state.ready = launch(state).catch(error => {
      if (active === state) stop();
      throw error;
    });
    return state.ready;
  }

  function speak(id,text) {
    const state = active;
    if (!state?.loaded || state.id !== id || state.finish || typeof text !== 'string' ||
        text.length > 160 || !text.trim()) return null;
    return new Promise(resolve => {
      const timer = setTimeout(() => workerFailed(state),speechTimeout);
      state.finish = audio => {
        clearTimeout(timer);
        state.finish = undefined;
        resolve(audio);
      };
      state.child.stdin.write(JSON.stringify({text}) + '\n');
    });
  }

  return {available,prepare,speak,stop};
}

module.exports = {createLiveVoice,voiceSpecs};
