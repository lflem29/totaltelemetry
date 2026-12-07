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
      const {game,state,lap,presence,rivalTiming,engineerInfo,closingSeconds} = JSON.parse(line);
      if (lap && options.enabled(game)) options.onLap?.({game,...lap});
      else if (game === 'lmu' && rivalTiming && options.enabled(game)) options.onLmuRivalTiming?.(rivalTiming);
      else if (game === 'evo' && presence !== undefined) options.onEvoPresence?.(presence);
      else if (engineerInfo !== undefined && options.enabled(game)) options.onEngineerInfo?.(game,engineerInfo);
      else if (Number.isFinite(closingSeconds) && options.enabled(game)) options.onClosingCar?.(closingSeconds);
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

const damageFlags = ['rearWingDetached'];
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
        onDamage(game,session.latest);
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
  const checkpoints = [.25,.5,.75];

  function clear(game) {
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
        session = {scope,reminders:new Set(),checkpoints:new Set(),warnings:new Set(),brakeRuns:{front:0,rear:0}};
        sessions.set(game,session);
      }
      const previous = session.info;
      session.info = info;
      const requested = id => preferences.liveEventOverrides?.[id]?.enabled === true;
      if (info.race && requested('finish') && info.raceFinished && previous && !session.finished) {
        session.finished = true;
        onAnnouncement('finish',info);
      }
      if (info.state === 'driving' && previous?.state === 'driving') {
        if (requested('invalid-lap') && info.lap === previous.lap && Number.isFinite(info.lap) &&
            previous.lapValid === true && info.lapValid === false && session.invalidLap !== info.lap) {
          session.invalidLap = info.lap;
          onAnnouncement('invalid-lap',info);
        }
      }
      const driving = info.state === 'driving';
      if (['garage','pits'].includes(info.state)) session.pitGreetingReady = true;
      else if (driving) {
        if (session.pitGreetingReady && preferences.engineerPitExitGreeting === true) onAnnouncement('pit-exit-greeting',info);
        session.pitGreetingReady = false;
      } else if (info.state !== 'waiting-location') session.pitGreetingReady = false;

      const timed = Number.isFinite(info.seconds) && info.seconds > 0;
      if (driving && Number.isFinite(info.lap)) session.firstLap ??= info.lap;
      if (driving && timed && preferences.engineerStartupTime && !session.started &&
          info.lap === session.firstLap && previous?.progress < .25 && info.progress >= .25) {
        session.started = true;
        onAnnouncement('startup',info);
      }
      if (driving && timed && /^(practice|qualif)/i.test(info.sessionType) && preferences.engineerTimeReminders) {
        if (!session.duration && info.duration > 0) session.duration = info.duration;
        const halfway = session.duration / 2;
        const due = [['ten',600],['five',300],['half',halfway]].filter(([id,seconds]) =>
          !session.reminders.has(id) && previous?.seconds > seconds && info.seconds <= seconds);
        for (const [id] of due) session.reminders.add(id);
        if (due.length) onAnnouncement('time',{...info,halfway:due.some(([id]) => id === 'half')});
      }

      if (driving && info.race && !info.raceFinished) {
        const progress = info.totalLaps > 0 && Number.isFinite(info.lap) && Number.isFinite(info.progress)
          ? (info.lap + info.progress) / info.totalLaps
          : info.duration > 0 && timed ? 1 - info.seconds / info.duration : undefined;
        let milestone = false;
        for (const threshold of checkpoints) {
          if (!Number.isFinite(progress) || progress < threshold || session.checkpoints.has(threshold)) continue;
          session.checkpoints.add(threshold);
          if (session.raceProgress < threshold) milestone = true;
        }
        session.raceProgress = progress;
        const projected = !info.totalLaps && Number.isFinite(info.lapsLeft) && Number.isFinite(info.progress) &&
          Number.isFinite(info.lap) ? Math.ceil(info.lap + info.progress + info.lapsLeft) : undefined;
        // Require a revised distance to hold while timing and position samples catch up.
        if (projected !== session.candidateDistance) {
          session.candidateDistance = projected;
          session.candidateAt = Date.now();
        }
        const settled = projected !== undefined && Date.now() - session.candidateAt >= 2200;
        const revised = settled && session.projected !== undefined && projected !== session.projected;
        if (settled) session.projected = projected;
        if ((milestone || revised) && requested('race-laps') && Number.isFinite(info.lapsLeft)) onAnnouncement('race-laps',info);
        if (milestone && requested('race-range') && Number.isFinite(info.rangeLaps)) onAnnouncement('race-range',info);

        const position = info.classPosition ? 'class:' + info.classPosition : info.position ? 'overall:' + info.position : undefined;
        if (position !== session.position) {
          session.position = position;
          session.positionAt = Date.now();
        } else if (position && Date.now() - session.positionAt >= 2200 && position !== session.spokenPosition) {
          if (session.spokenPosition && requested('position-change')) onAnnouncement('position-change',info);
          session.spokenPosition = position;
        }
      }
      if (info.state === 'pits' && info.tyreLife?.some((value,index) =>
          Number.isFinite(value) && Number.isFinite(previous?.tyreLife?.[index]) && value - previous.tyreLife[index] > .05)) {
        session.tyreBand = undefined;
        session.tyresWarm = session.tyresHot = false;
      }
      if (driving) {
        for (const [key,value,limit] of [
          ['coolant',info.temperatures?.coolant,preferences.engineerCoolantLimit ?? 115],
          ['oil',info.temperatures?.oil,preferences.engineerOilLimit ?? 115],
          ['battery',info.batteryCharge,.1]
        ]) {
          if (!Number.isFinite(value)) continue;
          const active = key === 'battery' ? value < limit : value >= limit;
          const recovered = key === 'battery' ? value >= limit + .01 : value < limit - 2;
          if (recovered) session.warnings.delete(key);
          if (!active || session.warnings.has(key)) continue;
          const id = key === 'battery' ? 'battery-low' : 'engine-temp-warning';
          if (!requested(id)) continue;
          session.warnings.add(key);
          if (!info.temperatures?.overheating || key === 'battery') onAnnouncement(id,{key,value});
        }
        const brake = info.brakingTemperatures;
        if (brake && brake.zone !== session.brakeZone) {
          session.brakeZone = brake.zone;
          const hot = [];
          for (const axle of ['front','rear']) {
            session.brakeRuns[axle] = brake[axle] > (preferences.engineerBrakeLimit ?? 850) ? session.brakeRuns[axle] + 1 : 0;
            if (session.brakeRuns[axle] === 2) hot.push(axle);
          }
          if (hot.length && requested('brake-temp-warning')) onAnnouncement('brake-temp-warning',{hot});
        }
        const tyres = info.tyreTemperatures;
        if (tyres?.length === 4 && tyres.every(Number.isFinite)) {
          const hottest = tyres.indexOf(Math.max(...tyres));
          if (!session.tyresWarm && tyres.every(t => t > (preferences.engineerTyreWarmLimit ?? 60)) && requested('tyre-warmup')) {
            session.tyresWarm = true;
            onAnnouncement('tyre-warmup',info);
          }
          const limit = preferences.engineerTyreHotLimit ?? 110;
          if (tyres[hottest] < limit - 3) session.tyresHot = false;
          if (!session.tyresHot && tyres[hottest] >= limit && requested('tyre-temp-warning')) {
            session.tyresHot = true;
            onAnnouncement('tyre-temp-warning',info);
          }
        }
        const life = info.tyreLife;
        if (life?.length === 4 && life.every(Number.isFinite) && life.some(value => value > 0)) {
          const worst = Math.min(...life);
          const band = Math.ceil(worst * 10 - 1e-8);
          if (session.tyreBand !== undefined && band < session.tyreBand && requested('tyre-wear-milestone')) onAnnouncement('tyre-wear-milestone',info);
          session.tyreBand = Math.min(session.tyreBand ?? band,band);
        }
        if (preferences.engineerSectorReporting && previous?.state === 'driving' && previous.sector !== info.sector &&
            Number.isInteger(previous?.sector) && Number.isFinite(info.sectorSeconds) &&
            info.sector === previous.sector % 3 + 1 &&
            info.lap === previous.lap + (previous.sector === 3 ? 1 : 0)) {
          onAnnouncement('sector-time',{sector:previous.sector,seconds:info.sectorSeconds});
        }
      } else if (info.state === 'garage') {
        session.tyresWarm = session.tyresHot = false;
        session.tyreBand = undefined;
        session.brakeRuns = {front:0,rear:0};
      }
      if (info.state !== 'driving' && !info.pitApproach) return;
      if (preferences.engineerFinalLap && info.race && info.finalLap && !session.final) {
        session.final = true;
        onAnnouncement('final',info);
      }
      if (info.finalLap || !Number.isFinite(info.lap) ||
          !Number.isFinite(info.progress) || !Number.isFinite(info.rangeLaps)) return;
      const remaining = 1 - info.progress;
      if (info.pitApproach) session.pitEntry = Math.min(session.pitEntry ?? 1,info.progress);
      const distanceToEntry = info.pitApproach ? 0 : Math.max(0,(session.pitEntry ?? .9) - info.progress);
      if (info.rangeLaps < distanceToEntry && session.criticalLap !== info.lap && requested('fuel-threshold')) {
        session.criticalLap = info.lap;
        onAnnouncement('fuel-threshold',info);
        return;
      }
      const needBox = info.rangeLaps < remaining + 1;
      if (!needBox || !preferences.engineerPitFuel) return;
      if (preferences.liveEventOverrides?.['box-box']?.enabled !== false && (info.pitApproach || info.pitApproach === undefined && info.progress >= .9)) {
        if (session.boxLap !== info.lap) {
          session.boxLap = session.fuelLap = info.lap;
          onAnnouncement('box',info);
        }
      } else if (preferences.liveEventOverrides?.['fuel-pit']?.enabled !== false && info.rangeLaps >= remaining && session.fuelLap !== info.lap) {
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
