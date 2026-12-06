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
      if (stint.scan !== run || run.offer !== offer || revision?.stamp !== offer.stamp ||
          Date.now() > run.until + 15_000 || !enabled(game) || !autoLoad()) return false;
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
  const child = spawn(options.python,['-u',path.join(__dirname,'sim-telemetry-probe.py'),'--control'],{
    windowsHide:true,stdio:['pipe','pipe','ignore']
  });
  const lines = createInterface({input:child.stdout});
  lines.on('line', line => {
    try {
      const {game,state,lap,presence,rivalTiming,engineerInfo,closingTick} = JSON.parse(line);
      if (lap && options.enabled(game)) options.onLap?.({game,...lap});
      else if (game === 'lmu' && rivalTiming && options.enabled(game)) options.onLmuRivalTiming?.(rivalTiming);
      else if (game === 'evo' && presence !== undefined) options.onEvoPresence?.(presence);
      else if (engineerInfo !== undefined && options.enabled(game)) options.onEngineerInfo?.(game,engineerInfo);
      else if (Number.isInteger(closingTick) && options.enabled(game)) options.onClosingTick?.(closingTick);
      else if (typeof state === 'string') monitor.update(game,state);
    } catch (error) { console.warn('Sim telemetry probe:',error.message); }
  });
  child.on('error',error => options.onUnavailable(error.message));
  child.on('exit', () => options.onUnavailable('Sim telemetry probe stopped.'));
  child.stdin.on('error', () => {}); // The probe can exit while a preference changes.
  let brakeSampling,closingSampling;
  return {...monitor,
    setBrakeSampling(enabled) {
      if (brakeSampling === enabled || child.stdin.destroyed) return;
      brakeSampling = enabled;
      child.stdin.write(enabled ? 'brakes-on\n' : 'brakes-off\n');
    },
    setClosingSampling(enabled, ticks = 4) {
      const threshold = Number.isInteger(ticks) && ticks >= 1 && ticks <= 10 ? ticks : 4;
      const command = enabled ? 'closing-on ' + threshold : 'closing-off';
      if (closingSampling === command || child.stdin.destroyed) return;
      closingSampling = command;
      child.stdin.write(command + '\n');
    },
    stop() {
      monitor.stop();
      lines.close();
      child.kill();
    }
  };
}

function startControllerProbe(python,onPress,onUnavailable) {
  const child = spawn(python,['-u',path.join(__dirname,'sim-telemetry-probe.py'),'--controller-buttons'],{
    windowsHide:true,stdio:['ignore','pipe','ignore']
  });
  const lines = createInterface({input:child.stdout});
  lines.on('line',line => {
    let press;
    try { press = JSON.parse(line); } catch { return; }
    onPress(press);
  });
  child.on('error',onUnavailable);
  child.on('exit',onUnavailable);
  return () => {
    lines.close();
    child.kill();
  };
}

const controllerDoubleTapMs = 300;
function createControllerGestures(onAction) {
  const pending = new Map();
  return {
    press(key,binding) {
      if (!binding.double) {
        if (binding.single) onAction(binding.single);
        return;
      }
      const first = pending.get(key);
      if (first) {
        clearTimeout(first.timer);
        pending.delete(key);
        if (performance.now() - first.time <= controllerDoubleTapMs) {
          onAction(binding.double);
          return;
        }
        if (first.single) onAction(first.single);
      }
      const timer = setTimeout(() => {
        pending.delete(key);
        if (binding.single) onAction(binding.single);
      },controllerDoubleTapMs);
      pending.set(key,{timer,time:performance.now(),single:binding.single});
    },
    cancel() {
      for (const {timer} of pending.values()) clearTimeout(timer);
      pending.clear();
    }
  };
}

const damageFlags = ['overheating','rearWingDetached'];
const damageWheels = ['detachedWheels','flatTyres'];
const damageZoneLevel = zone => zone?.percent ?? zone?.level ?? 0;
const damageChangeMinimum = zone => zone.percent === undefined ? 1 : 5;

function worsenedDamage(before,after) {
  const previousZones = new Map(before.zones.map(zone => [zone.location,zone]));
  const zones = after.zones.filter(zone =>
    damageZoneLevel(zone) - damageZoneLevel(previousZones.get(zone.location)) >= damageChangeMinimum(zone));
  const flags = damageFlags.filter(flag => after[flag] && !before[flag]);
  const wheels = damageWheels.map(key => [key,(after[key] ?? []).filter(corner => !before[key]?.includes(corner))]);
  if (!zones.length && !flags.length && !wheels.some(([,corners]) => corners.length)) return null;
  return {zones,...Object.fromEntries(flags.map(flag => [flag,true])),...Object.fromEntries(wheels)};
}

function removeRepairedDamage(before,after) {
  const currentZones = new Map(after.zones.map(zone => [zone.location,zone]));
  before.zones = before.zones.flatMap(zone => {
    const current = currentZones.get(zone.location);
    if (!current) return [];
    return [damageZoneLevel(zone) - damageZoneLevel(current) >= damageChangeMinimum(zone) ? current : zone];
  });
  for (const flag of damageFlags) if (!after[flag]) before[flag] = false;
  for (const key of damageWheels) before[key] = (before[key] ?? []).filter(corner => after[key]?.includes(corner));
}

function createDamageAnnouncements(onDamage,{delay = 3000, maxAge = 2500} = {}) {
  const sessions = new Map();
  function clear(game) {
    clearTimeout(sessions.get(game)?.timer);
    sessions.delete(game);
  }
  return {
    sample(game,info) {
      if (!info?.damage || !['driving','pits'].includes(info.state)) {
        clear(game);
        return;
      }
      const {damage} = info;
      let session = sessions.get(game);
      if (!session) {
        session = {baseline:{...damage},latest:damage};
        sessions.set(game,session);
      }
      session.latest = damage;
      session.at = performance.now();
      removeRepairedDamage(session.baseline,damage);
      const changed = worsenedDamage(session.baseline,damage);
      if (!changed) {
        clearTimeout(session.timer);
        session.timer = undefined;
        return;
      }
      if (session.timer) return;
      session.timer = setTimeout(() => {
        session.timer = undefined;
        if (performance.now() - session.at > maxAge) return;
        const update = worsenedDamage(session.baseline,session.latest);
        if (!update) return;
        session.baseline = {...session.latest};
        onDamage(game,update);
      },delay);
    },
    clear,
    reset() {
      for (const game of sessions.keys()) clear(game);
    }
  };
}

function createStintAnnouncements(onAnnouncement) {
  const sessions = new Map();
  const settingsAvailable = info => Number.isFinite(info.seconds) && info.seconds > 0 && info.sessionType;

  function clear(game) {
    clearTimeout(sessions.get(game)?.startup);
    sessions.delete(game);
  }

  return {
    sample(game,info,preferences) {
      if (!info?.sessionScope) {
        clear(game);
        return;
      }
      const scope = JSON.stringify(info.sessionScope);
      let session = sessions.get(game);
      const resetClock = session && ((Number.isFinite(info.clock) && Number.isFinite(session.info.clock) &&
        info.clock < session.info.clock - 1) || (Number.isFinite(info.seconds) &&
        Number.isFinite(session.info.seconds) && info.seconds > session.info.seconds + 10));
      if (session?.scope !== scope || resetClock) {
        clear(game);
        session = {scope,reminders:new Set()};
        sessions.set(game,session);
      }
      const previous = session.info;
      session.info = info;
      const requested = id => preferences.liveEventOverrides?.[id]?.enabled === true;
      if (info.race && requested('finish') && info.raceFinished && previous && !session.finished) {
        session.finished = true;
        onAnnouncement('finish',info);
      }
      if (info.race && info.raceStarting) session.sawStart = true;
      if (info.race && info.raceGreen && session.sawStart && !session.green) {
        session.green = true;
        if (requested('start')) onAnnouncement('start',info);
      }
      if (info.state === 'driving' && previous?.state === 'driving') {
        if (requested('invalid-lap') && info.lap === previous.lap && Number.isFinite(info.lap) &&
            previous.lapValid === true && info.lapValid === false && session.invalidLap !== info.lap) {
          session.invalidLap = info.lap;
          onAnnouncement('invalid-lap',info);
        }
        const gapBehind = info.usageComparison?.behind?.gapSeconds;
        const previousGap = previous.usageComparison?.behind?.gapSeconds;
        if (!Number.isFinite(gapBehind) || gapBehind > 1.5) session.pressure = false;
        if (requested('pressure-behind') && info.race && !session.pressure &&
            previousGap > 1 && gapBehind > 0 && gapBehind <= 1) {
          session.pressure = true;
          onAnnouncement('pressure-behind',info);
        }
        if (info.rangeLaps > 1.2) session.low = false;
        if (requested('fuel-threshold') && !session.low && info.rangeLaps >= 0 && info.rangeLaps < 1 &&
            !info.finalLap) {
          session.low = true;
          onAnnouncement('fuel-threshold',info);
        }
      }
      if (preferences.engineerBlueFlag && info.state === 'driving' && info.blueFlag &&
          (!previous?.blueFlag || previous.state !== 'driving')) onAnnouncement('blue-flag',info);
      session.lastSampleAt = Date.now();
      if (session.startup && (info.ignition === false || !preferences.engineerStartupTime)) {
        clearTimeout(session.startup);
        session.startup = undefined;
      }
      const timed = settingsAvailable(info);
      const pitExit = info.state === 'driving' && ['garage','pits'].includes(previous?.state);
      if (['garage','pits'].includes(info.state)) {
        session.pitGreetingReady = true;
      } else if (info.state === 'driving') {
        if (session.pitGreetingReady && preferences.engineerPitExitGreeting === true) onAnnouncement('pit-exit-greeting',info);
        session.pitGreetingReady = false;
      } else if (info.state !== 'waiting-location') {
        session.pitGreetingReady = false;
      }
      const ignitionStarted = info.ignition === true && (previous?.ignition === false ||
        (!previous && ['garage','pits'].includes(info.state)));
      if (preferences.engineerStartupTime && timed && !session.started) {
        if (!session.startup && ignitionStarted) {
          session.startup = setTimeout(() => {
            session.startup = undefined;
            if (!settingsAvailable(session.info) || Date.now() - session.lastSampleAt > 1500) return;
            session.started = true;
            session.lastStartupAt = Date.now();
            onAnnouncement('startup',session.info);
          },2000);
        } else if (!session.startup && pitExit) {
          session.started = true;
          session.lastStartupAt = Date.now();
          onAnnouncement('startup',info);
        }
      }
      if (timed && /^(practice|qualif)/i.test(info.sessionType) && preferences.engineerTimeReminders) {
        const threshold = [60,300].find(seconds => !session.reminders.has(seconds) &&
          previous?.seconds > seconds && info.seconds <= seconds);
        if (threshold) {
          session.reminders.add(threshold);
          if (!session.startup && Date.now() - (session.lastStartupAt || 0) > 3000) onAnnouncement('time',info);
        }
      }
      if (info.state !== 'driving' && !info.pitApproach) return;
      if (preferences.engineerFinalLap && info.race && info.finalLap && !session.final) {
        session.final = true;
        onAnnouncement('final',info);
      }
      if (!preferences.engineerPitFuel || info.finalLap || !Number.isFinite(info.lap) ||
          !Number.isFinite(info.progress) || !Number.isFinite(info.rangeLaps)) return;
      const needBox = info.rangeLaps < 2 - info.progress;
      if (!needBox) return;
      if (info.pitApproach || info.progress >= 0.9) {
        if (session.boxLap !== info.lap) {
          session.boxLap = session.fuelLap = info.lap;
          onAnnouncement('box',info);
        }
      } else if (session.fuelLap !== info.lap) {
        session.fuelLap = info.lap;
        onAnnouncement('fuel',info);
      }
    },
    reset() {
      for (const game of sessions.keys()) clear(game);
    }
  };
}

module.exports = {createMonitor,startSimTelemetryMonitor,startControllerProbe,createControllerGestures,createDamageAnnouncements,createStintAnnouncements};
