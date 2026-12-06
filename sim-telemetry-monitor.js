const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {createInterface} = require('node:readline');

const stintEndStates = new Set(['pits','garage','finished','idle','disconnected','closed']);
const retryDelay = 1500;
const scanDuration = 35_000;

async function recordingFiles(folder, game, files) {
  const entries = await fs.readdir(folder,{withFileTypes:true}).catch(() => []);
  const companionFiles = new Map(entries.filter(entry => entry.isFile())
    .map(entry => [entry.name.toLowerCase(),entry.name]));
  for (const entry of entries) {
    const filename = path.join(folder,entry.name);
    if (entry.isDirectory() && game === 'evo') {
      await recordingFiles(filename,game,files);
    } else if (entry.isFile() && game === 'lmu' && /\.duckdb$/i.test(entry.name)) {
      if (!companionFiles.has(entry.name.toLowerCase() + '.wal')) files.push([filename]);
    } else if (entry.isFile() && game === 'evo' && /\.ld$/i.test(entry.name)) {
      const sidecar = companionFiles.get(entry.name.toLowerCase() + 'x');
      if (sidecar) files.push([filename,path.join(folder,sidecar)]);
    }
  }
}

async function recordingRevision(game, files) {
  const stats = await Promise.all(files.map(filename => fs.lstat(filename).catch(() => null)));
  if (stats.some(stat => !stat?.isFile() || !stat.size)) return;
  if (game === 'lmu' && await fs.lstat(files[0] + '.wal').catch(error => error.code !== 'ENOENT')) return;
  const modified = Math.max(...stats.map(stat => stat.mtimeMs));
  return {modified,stamp:JSON.stringify(stats.map(({size,mtimeMs}) => [size,mtimeMs]))};
}

function createMonitor({folders, enabled, autoLoad, onState, onRecording}) {
  const games = new Map(['lmu','evo'].map(game => [game,{state:'waiting'}]));
  let stopped = false;

  function cancelScan(stint) {
    clearTimeout(stint.timer);
    stint.scan = undefined;
  }

  async function scan(game, stint, run) {
    const active = () => !stopped && stint.scan === run && enabled(game) && autoLoad();
    stint.timer = undefined;
    if (!active()) {
      if (stint.scan === run) finishScan(stint);
      return;
    }
    try {
      const files = [];
      for (const folder of new Set((await folders(game)).filter(Boolean))) {
        await recordingFiles(folder,game,files);
      }
      const next = new Map();
      let newest;
      const now = Date.now();
      for (const group of files) {
        if (!active()) return;
        const revision = await recordingRevision(game,group);
        if (!revision || revision.modified < run.started) continue;
        const filename = group[0];
        const stamp = revision.stamp;
        next.set(filename,stamp);
        if (run.observed.get(filename) !== stamp || now - revision.modified < 3000 ||
            stint.loaded?.path === filename && stint.loaded?.stamp === stamp) continue;
        if (!newest || revision.modified > newest.modified) newest = {path:filename,files:group,...revision};
      }
      if (!active()) return;
      run.observed = next;
      if (newest) {
        const previous = run.offer;
        if (!previous || previous.path !== newest.path || previous.stamp !== newest.stamp) {
          run.offer = {...newest,game,id:randomUUID(),sent:0};
        }
        if (now - run.offer.sent >= 6000) {
          run.offer.sent = now;
          const {id,path: filename} = run.offer;
          onRecording({id,game,path:filename});
        }
      } else {
        run.offer = undefined;
      }
    } finally {
      if (active() && Date.now() < run.until) {
        stint.timer = setTimeout(() => void scan(game,stint,run).catch(console.warn),retryDelay);
      } else if (stint.scan === run) {
        if (run.offer && enabled(game) && autoLoad()) {
          stint.timer = setTimeout(() => finishScan(stint),15_000);
        } else finishScan(stint);
      }
    }
  }

  function finishScan(stint) {
    cancelScan(stint);
    onState();
  }

  function update(game, state) {
    const stint = games.get(game);
    if (stopped || !stint || stint.state === state) return;
    stint.state = state;
    if (state === 'driving') {
      if (!stint.started || (stint.ended && !stint.scan)) stint.started = Date.now() - 1000;
      stint.ended = false;
      cancelScan(stint);
    } else if (stintEndStates.has(state) && stint.started) {
      stint.ended = true;
      const run = stint.scan;
      if (!enabled(game) || !autoLoad()) {
        stint.started = undefined;
        cancelScan(stint);
      } else if (run && Date.now() < run.until) {
        run.until = Date.now() + scanDuration;
      } else {
        // The sim may only finish writing when the player returns to the garage or exits.
        // Keep the stint start for those later transitions if the pit scan times out.
        cancelScan(stint);
        stint.scan = {started:stint.started,until:Date.now() + scanDuration,observed:new Map()};
        void scan(game,stint,stint.scan).catch(console.warn);
      }
    }
    onState();
  }

  async function eligible(id, loaded = false) {
    for (const [game,stint] of games) {
      const run = stint.scan;
      const offer = run?.offer;
      if (!offer || offer.id !== id || Date.now() > run.until + 15_000 || !enabled(game) || !autoLoad()) continue;
      const revision = await recordingRevision(game,offer.files);
      if (stint.scan !== run || run.offer !== offer || revision?.stamp !== offer.stamp) return false;
      if (loaded) {
        stint.loaded = {path:offer.path,stamp:offer.stamp};
        stint.started = undefined;
        finishScan(stint);
      }
      return true;
    }
    return false;
  }

  return {
    update,
    eligible,
    state: game => games.get(game)?.state,
    driving: () => [...games].some(([game,stint]) => enabled(game) && stint.state === 'driving'),
    managing: () => !autoLoad() ? [] : [...games].filter(([game,stint]) => enabled(game) &&
      ((!stint.ended && stint.started) || stint.scan && Date.now() <= stint.scan.until + 15_000)).map(([game]) => game),
    stop() {
      stopped = true;
      for (const stint of games.values()) cancelScan(stint);
    }
  };
}

function startSimTelemetryMonitor(options) {
  const monitor = createMonitor(options);
  const child = spawn(options.python,['-u',path.join(__dirname,'sim-telemetry-probe.py')],{
    windowsHide:true,stdio:['ignore','pipe','ignore']
  });
  const lines = createInterface({input:child.stdout});
  lines.on('line', line => {
    try {
      const {game,state,lap,presence,rivalTiming} = JSON.parse(line);
      if (lap && options.enabled(game)) options.onLap?.({game,...lap});
      else if (game === 'lmu' && rivalTiming && options.enabled(game)) options.onLmuRivalTiming?.(rivalTiming);
      else if (game === 'evo' && presence !== undefined) options.onEvoPresence?.(presence);
      else if (typeof state === 'string') monitor.update(game,state);
    } catch (error) { console.warn('Sim telemetry probe:',error.message); }
  });
  child.on('error',error => options.onUnavailable(error.message));
  child.on('exit', () => options.onUnavailable('Sim telemetry probe stopped.'));
  return {...monitor,stop() {
    monitor.stop();
    lines.close();
    child.kill();
  }};
}

module.exports = {createMonitor,startSimTelemetryMonitor};
