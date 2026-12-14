const {directInputController,controllerButtonKey,rememberControllerButtonNames,controllerActionSupportsGame,liveEngineerGames,lapReportingEnabled,sectorReportingModes,sectorReportingStartMode,engineerEventLimits,liveEventMinimal,liveEventPresets,liveEventPresetSettings,liveEventIndependentAnnouncements,liveEngineerBooleanKeys,liveEngineerProfileWithChanges} = require('./live-event-catalogue');
const {app, BrowserWindow, WebContentsView, dialog, ipcMain, Menu, screen, powerMonitor, safeStorage, shell, Tray, nativeImage, Notification, webContents} = require('electron');
const {execFile, spawn} = require('node:child_process');
const {once} = require('node:events');
const {randomUUID, randomBytes, createHash, createHmac} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {defaultDiscordWebhook, communityDefaults, evoBetaBuild = false, productName, xrViewerBetaBuild = false} = require('./package.json');
const {discoverXrViewer,xrLapPacket} = require('./xr-handoff.cjs');
const xrViewerBetaAvailable = xrViewerBetaBuild === true && productName === 'Total Telemetry';
const {startSimTelemetryMonitor,startControllerProbe,createControllerGestures,createDamageAnnouncements,createStintAnnouncements} = require('./sim-telemetry-monitor');
const {createLiveVoice,voiceSpecs} = require('./live-voice');
const simTelemetryBetaAvailable = process.platform === 'win32';
const windowsStartupAvailable = simTelemetryBetaAvailable && app.isPackaged;
const startMinimisedArg = '--start-minimized';
const garageBaselineControls = new Set([
  'T C one','T C two, cut','T C three, slip','Traction control','Traction control cut','Stability control','A B S'
]);
const liveEngineerPreferences = ['liveEngineer','liveEngineerNearOwn','liveEngineerNearFriend','liveEngineerOwnBest','liveEngineerFriendBeatsLap'];
const windowIcon = path.join(__dirname, 'total-telemetry-icon.png');
const steamGameIds = {lmu:2399420,evo:3058630};
const defaultInstallation = 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Le Mans Ultimate';

function lapZipFilename(session, lap) {
  const driver = session.driver?.trim().split(/\s+/)[0] || 'Unknown driver';
  const recorded = session.recorded ?? '';
  const filenameTimestamp = (session.filename ?? '').match(/\d{4}-\d{2}-\d{2}T\d{2}_\d{2}_\d{2}Z(?=\.duckdb$)/i)?.[0];
  const date = new Date((recorded.match(/\d{4}-\d{2}-\d{2}T\d{2}_\d{2}_\d{2}Z(?=\.duckdb$)/i)?.[0] ?? (recorded || filenameTimestamp || '')).replace(/T(\d\d)_(\d\d)_(\d\d)Z$/, 'T$1:$2:$3Z'));
  const fallbackDate = (recorded + ' ' + (session.filename ?? '')).match(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/);
  const sessionDate = Number.isFinite(+date)
    ? new Intl.DateTimeFormat('en-AU', {year:'numeric', month:'2-digit', day:'2-digit'}).format(date).replaceAll('/', '-')
    : fallbackDate ? [fallbackDate[3], fallbackDate[2], fallbackDate[1]].join('-') : 'Unknown date';
  const milliseconds = Math.round(lap.time * 1000);
  const minutes = Math.floor(milliseconds / 60000);
  const seconds = ((milliseconds % 60000) / 1000).toFixed(3).padStart(6, '0');
  const lapTime = minutes + '-' + seconds;
  const name = [driver, session.track || 'Unknown track', sessionDate, session.model || session.car || 'Unknown car', lapTime]
    .map(part => part.replace(/[.,<>:"/\\|?*\x00-\x1f]/g, '-').trim().slice(0, 72).trimEnd())
    .join(' - ');
  return name + '.zip';
}

function discordWebhook(value) {
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null;
  if (url?.origin !== 'https://discord.com' || url.username || url.password || url.hash ||
      !/^\/api(?:\/v\d+)?\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(url.pathname) ||
      [...url.searchParams].some(([key, id]) => key !== 'thread_id' || !/^\d+$/.test(id))) {
    throw new Error('Enter a valid Discord webhook URL.');
  }
  url.searchParams.set('wait', 'true');
  return url;
}

function validTelemetryNote(entry) {
  if (typeof entry?.path !== 'string' || typeof entry.note !== 'string' ||
      entry.note.length > 500 || !entry.note.trim()) return false;
  if (entry.scope === 'session') return entry.resultStage === undefined || typeof entry.resultStage === 'string';
  if (!Number.isInteger(entry.lapId)) return false;
  if (entry.scope === 'lap') return true;
  if (entry.scope === 'zone') {
    return Number.isFinite(entry.from) && Number.isFinite(entry.to) && entry.from >= 0 && entry.from < entry.to;
  }
  return (entry.scope === undefined || entry.scope === 'point') && Number.isFinite(entry.elapsed) && entry.elapsed >= 0 &&
    ['distance','time'].includes(entry.axis) && Array.isArray(entry.range) &&
    entry.range.length === 2 && entry.range.every(Number.isFinite) &&
    (entry.reference === null || (typeof entry.reference?.path === 'string' && Number.isInteger(entry.reference.lapId)));
}

function validTelemetrySegment(entry) {
  return typeof entry?.id === 'string' && typeof entry.name === 'string' &&
    Boolean(entry.name.trim()) && entry.name.length <= 60 && ['lmu','evo'].includes(entry.game) &&
    [entry.track,entry.layout].every(value => typeof value === 'string' && Boolean(value.trim())) &&
    Number.isFinite(entry.from) && Number.isFinite(entry.to) &&
    entry.from >= 0 && entry.to <= 1 && entry.from < entry.to;
}

function notesForLapExport(session, lap, options) {
  const notes = [];
  for (const entry of config.telemetryBookmarks ?? []) {
    if (!validTelemetryNote(entry)) continue;
    if (entry.scope === 'session') {
      const matches = entry.resultStage === undefined ? entry.path === session.path :
        entry.path === session.results && entry.resultStage === session.resultsStage;
      if (options?.includeSessionNotes === true && matches) notes.push({scope:'session',note:entry.note});
    } else if (options?.includeLapNotes === true && entry.path === session.path && entry.lapId === lap.id) {
      if (entry.scope === 'lap') notes.push({scope:'lap',note:entry.note});
      else if (entry.scope === 'zone') notes.push({scope:'zone',note:entry.note,from:entry.from,to:entry.to});
      else notes.push({scope:'point',note:entry.note,elapsed:Math.min(entry.elapsed,lap.end - lap.start)});
    }
  }
  return notes;
}

async function exportLapZip(session, lap, destination, {stableArchive = false, notes = []} = {}) {
  await backend('export-lap', {
    path:session.path, destination, start:lap.start, end:lap.end,
    track:session.track, car:session.model || session.car, carClass:session.carClass,
    lmp2Variant:session.lmp2Variant,
    trackName:session.trackName, trackLayout:session.trackLayout, gameVersion:session.gameVersion,
    driver:session.driver, lap:lap.number, time:lap.time, validity:lap.validity, sectors:lap.sectors,
    sessionMode:session.sessionMode, sessionType:lapSessionType(session.resultsStage || session.session), stableArchive, notes
  });
}

function discordLapMessage(session, lap) {
  const lapTime = seconds => {
    const ms = Math.round(seconds * 1000);
    return Math.floor(ms / 60000) + ':' + ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
  };
  const recorded = session.recorded?.replace(/(?:\.duckdb)?$/i, '').replace(/T(\d\d)_(\d\d)_(\d\d)Z$/i, 'T$1:$2:$3Z');
  const date = new Date(recorded);
  const splits = [0, 1, 2].map(index => {
    const seconds = lap.sectors?.[index];
    return Number.isFinite(seconds) && seconds > 0 ? 'S' + (index + 1) + ' ' + seconds.toFixed(3) + ' s' : '';
  }).filter(Boolean).join(' · ');
  const fields = [
    ['Best Lap', lapTime(lap.time)], ['Driver', session.driver],
    ['Track', session.trackName || session.track],
    ['Layout', session.trackLayout !== (session.trackName || session.track) ? session.trackLayout : null],
    ['Car', session.model || session.car],
    ['Entry', session.model && session.car !== session.model ? session.car : null],
    ['Class', session.carClass], ['Session', session.session], ['Lap', lap.number],
    ['Sectors', splits], ['Top Speed', Number.isFinite(lap.topSpeed) ? lap.topSpeed.toFixed(1) + ' km/h' : null],
    ['Validity', lap.validity], ['Timed Laps', session.timed],
    ['Session Duration', Number.isFinite(session.durationSeconds) ? lapTime(session.durationSeconds) : null],
    ['Distance Driven', Number.isFinite(session.distanceKm) ? session.distanceKm.toFixed(1) + ' km' : null],
    ['Recorded', Number.isFinite(+date) ? date.toLocaleString('en-AU') : recorded],
    ['LMU Version', lmuGameVersionLabel(session.gameVersion)]
  ];
  return fields.filter(([, value]) => value !== null && value !== undefined && String(value).trim())
    .map(([label, value]) => '**' + label + '** · ' + String(value).replace(/\s+/g, ' ').trim()
      .slice(0, 80).replace(/[\\*_~`|<>]/g, '\\$&'))
    .join('\n').slice(0, 2000);
}

async function uploadDiscordLap(url, source, filename, content) {
  const form = new FormData();
  form.set('payload_json', JSON.stringify({content, allowed_mentions:{parse:[]}}));
  form.set('files[0]', await fs.openAsBlob(source, {type:'application/zip'}), filename);
  let response;
  try {
    response = await fetch(url, {method:'POST', body:form, redirect:'error', signal:AbortSignal.timeout(60_000)});
  } catch {
    throw new Error('Could not confirm delivery to Discord. Check the channel before trying again.');
  }
  await response.body?.cancel().catch(() => {});
  if (response.ok) return;
  if (response.status === 409 && route.startsWith('/request/')) throw new Error('That record changed. Refresh Track Records and try again.');
    if (response.status === 413) throw new Error('This lap ZIP exceeds the Discord channel’s upload limit.');
  if (response.status === 429) throw new Error('Discord is rate limiting uploads. Try again in a moment.');
  if ([401, 403, 404].includes(response.status)) throw new Error('Discord could not access that webhook or channel. Check the webhook URL.');
  throw new Error('Discord did not accept the upload (HTTP ' + response.status + ').');
}

const communityMaxBytes = 32 * 1024 * 1024;
const communityId = /^[a-f0-9]{64}$/;

function communityOrigin({host, port, https}) {
  const address = typeof host === 'string' ? host.trim() : '';
  if (!/^(?:[a-z0-9._-]+|\[[a-f0-9:]+\])$/i.test(address) ||
      !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Enter a valid server address and port.');
  return new URL((https ? 'https://' : 'http://') + address + ':' + port).origin;
}
const {key:bundledCommunityKey, ...originalCommunityServer} = communityDefaults;
const bundledCommunityServer = app.getName() === 'Total Telemetry TPR Edition'
  ? {host:'TorrensPlaceRacing.asuscomm.com',port:443,https:true} : originalCommunityServer;

function usesBundledCommunityKey(server) {
  return [bundledCommunityServer,originalCommunityServer].some(endpoint =>
    server.host.toLowerCase() === endpoint.host.toLowerCase() && server.port === endpoint.port);
}
function communityToken(server, encrypted) {
  if (encrypted) return safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
  if (usesBundledCommunityKey(server)) return bundledCommunityKey;
  throw new Error('Enter the community server’s shared key in Settings.');
}
function configuredCommunity() {
  const server = config.communityServer ?? bundledCommunityServer;
  return {origin:communityOrigin(server), token:communityToken(server, config.communityKeyEncrypted)};
}
function emitCommunityActivity(event) {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send('community-activity',event);
}

const communitySetupEndpoint = '/v1/setups';
const evoCommunitySetupEndpoint = '/v1/evo/setups';
const communityResponses = new WeakMap();
const maxSetupBytes = 512 * 1024;

async function communityFetch(server, route, options = {}, endpoint = '/v1/laps') {
  const setup = endpoint === communitySetupEndpoint || endpoint === evoCommunitySetupEndpoint;
  const recordSync = endpoint === '/v1/track-records' || endpoint === '/v1/evo/track-records';
  const id = randomUUID();
  const action = setup ? ({POST:'Uploading Setup',DELETE:'Removing Setup'})[options.method] ??
    (route.startsWith('/') ? 'Downloading Setup' : 'Checking Community Setups') : recordSync ? 'Syncing Track Records' :
    endpoint.endsWith('/requests') && !route ? 'Checking Requests' :
    route.startsWith('/request/') ? 'Sending Request' :
    /^\/(accept|deny)\//.test(route) ? 'Sending Response' :
    options.method === 'PUT' ? 'Replacing Shared Lap' :
    route.startsWith('/upload/') || options.method === 'POST' ? 'Uploading Lap' :
    /^\/(download\/)?[a-f0-9-]{36,64}$/.test(route) ? 'Downloading Lap' : 'Checking Community Laps';
  const transferStep = endpoint.endsWith('/requests') && /^\/(upload|download)\//.test(route);
  const signal = options.signal;
  signal?.throwIfAborted();
  emitCommunityActivity({id,action,state:'busy',transferStep});
  try {
    const timeout = AbortSignal.timeout(recordSync ? 10_000 : 120_000);
    const response = await fetch(server.origin + endpoint + route, {
      ...options, headers:{...options.headers, Authorization:'Bearer ' + server.token},
      signal:signal ? AbortSignal.any([signal,timeout]) : timeout, redirect:'error'
    }).catch(() => {
      signal?.throwIfAborted();
      throw new Error('Could not reach the community server. Check its address, port and HTTPS setting.');
    });
    signal?.throwIfAborted();
    const activity = {id,action,status:response.status,transferStep};
    if (response.ok) {
      if (response.body) communityResponses.set(response,{activity,signal});
      else emitCommunityActivity({...activity,state:'connected'});
      return response;
    }
    emitCommunityActivity({...activity,state:'connected'});
    await response.body?.cancel();
    if (response.status === 403 && options.method === 'DELETE') throw new Error('The server did not accept the owner password. Check Settings.');
    if (endpoint === '/v1/laps' && options.method === 'PUT') {
      if (response.status === 403) throw new Error('Only the original uploader can replace this lap.');
      if (response.status === 409) throw new Error('The shared lap changed or no longer matches. Look it up again.');
    }
    if (response.status === 401) throw new Error('The community server rejected the access key.');
    if (response.status === 404) {
      const error = new Error(setup ? 'This setup is unavailable or the server needs an update to support Community Setups.' :
        'This community lap or server route is no longer available.');
      error.code = 'COMMUNITY_NOT_FOUND';
      throw error;
    }
    if (setup && response.status === 400) throw new Error('The server rejected this setup file.');
    if (response.status === 413) throw new Error(setup ? 'Setup files must be 512 KiB or smaller.' :
      'This lap ZIP exceeds the community server’s 32 MiB limit.');
    throw new Error('The community server could not complete the request (HTTP ' + response.status + ').');
  } catch (error) {
    emitCommunityActivity({id,action,state:signal?.aborted ? 'cancelled' : 'error',message:error.message,transferStep});
    throw error;
  }
}
function communityProgress(sender, operation, stage, received, total) {
  if (!sender.isDestroyed()) sender.send('community-progress', {operation, stage, received, total});
}
function finishCommunityResponse(response,error) {
  const pending = communityResponses.get(response);
  if (!pending) return;
  communityResponses.delete(response);
  const {activity,signal} = pending;
  if (signal?.aborted) emitCommunityActivity({...activity,state:'cancelled'});
  else emitCommunityActivity(error ? {...activity,state:'error',message:error.message} : {...activity,state:'connected'});
}

async function discardCommunityBody(response) {
  try {
    await response.body?.cancel();
    finishCommunityResponse(response);
  } catch (error) {
    finishCommunityResponse(response,error);
    throw error;
  }
}

async function readCommunityBody(response, limit, onProgress) {
  try {
    const total = Number(response.headers.get('content-length')) || null;
    if (total > limit) {
      await response.body?.cancel();
      throw new Error('The community server returned more data than expected.');
    }
    onProgress?.(0, total);
    let length = 0;
    const chunks = [];
    for await (const part of response.body) {
      length += part.length;
      if (length > limit) throw new Error('The community server returned more data than expected.');
      chunks.push(part);
      onProgress?.(length, total);
    }
    finishCommunityResponse(response);
    return Buffer.concat(chunks, length);
  } catch (error) {
    finishCommunityResponse(response,error);
    throw error;
  }
}
function shareTrackRecords() {
  return config.shareTrackRecords ?? (app.getName() === 'Total Telemetry TPR Edition');
}


function unpackLmuGameVersion(raw) {
  const version = String(raw ?? '').trim();
  const packed = /^(\d+)\.(\d)(\d{2,3})$/.exec(version);
  return packed ? [packed[1],packed[2],...packed[3].replace(/0+$/, '')].join('.') : version;
}

function lmuGameVersionLabel(raw) {
  const version = unpackLmuGameVersion(raw);
  if (!/^\d+(\.\d+)*$/.test(version)) return version;
  const parts = version.split('.');
  while (parts.length < 4) parts.push('0');
  return parts.join('.');
}

function meetsLmuMinimumGameVersion(raw, minimum) {
  return meetsMinimumGameVersion(unpackLmuGameVersion(raw),unpackLmuGameVersion(minimum));
}

function meetsMinimumGameVersion(raw, minimum) {
  if (!minimum) return true;
  const packed = /^(\d+)\.(\d)(\d{3})$/.exec(raw);
  const version = packed ? [packed[1],packed[2],...packed[3].replace(/0+$/, '')].join('.') : raw;
  if (!/^\d+(\.\d+)*$/.test(version)) return false;
  const actual = version.split('.').map(Number);
  const required = minimum.split('.').map(Number);
  for (let index = 0; index < Math.max(actual.length,required.length); index++) {
    const difference = (actual[index] ?? 0) - (required[index] ?? 0);
    if (difference) return difference > 0;
  }
  return true;
}

function driverIdentity(name) {
  return String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function primaryLapForSharing(session) {
  if (!config.primaryDriver) throw new Error('Confirm your primary driver to share telemetry.');
  if (driverIdentity(session.driver) !== driverIdentity(config.primaryDriver)) {
    throw new Error('Only laps recorded under your primary driver can be shared.');
  }
  return {...session, driver:config.primaryDriver};
}

function recordedDriverChoices() {
  const drivers = new Map();
  for (const session of sessionIndex) {
    const name = session.driver?.trim();
    if (!name || /^(unknown(?: driver)?|n\/a)$/i.test(name)) continue;
    const id = driverIdentity(name);
    const total = drivers.get(id) ?? {name,laps:0};
    total.laps += session.laps.filter(lap => lap.kind === 'complete' && lap.time > 0).length;
    drivers.set(id,total);
  }
  const previous = config.previousRecordDriver;
  const previousKey = driverIdentity(previous);
  const previousLaps = drivers.get(previousKey)?.laps;
  const choices = [...drivers.values()].filter(item => item.laps > 0)
    .sort((a,b) => b.laps - a.laps || a.name.localeCompare(b.name));
  if (previousKey && (previousLaps || resultRecordIndex.some(session => driverIdentity(session.driver) === previousKey))) {
    return [{name:previous,laps:previousLaps || undefined}, ...choices.filter(item => driverIdentity(item.name) !== previousKey)];
  }
  return choices;
}

function trustedUpdateTransport(server) {
  const {protocol,hostname} = new URL(server.origin);
  return protocol === 'https:' || ['localhost','127.0.0.1','[::1]'].includes(hostname);
}

function trackRecordIdentity() {
  if (!config.primaryDriver) return null;
  if (!config.trackRecordSecretEncrypted) {
    if (!safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
      throw new Error('Secure storage is required for private Track Records requests.');
    }
    const next = {...config,trackRecordClientId:randomUUID(),
      trackRecordSecretEncrypted:safeStorage.encryptString(randomBytes(32).toString('hex')).toString('base64')};
    save(next);
    config = next;
  }
  return {client:config.trackRecordClientId,
    secret:safeStorage.decryptString(Buffer.from(config.trackRecordSecretEncrypted,'base64'))};
}

const evoCompetitionCarKey = value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g,"");
const evoCompetitionClasses = new Map(Object.entries({
  GT2:['Audi R8 LMS GT2','KTM X-Bow GT2','Maserati GT2','Mercedes-AMG GT2','Porsche 911 GT2 RS Clubsport Evo (991II)','Porsche 935'],
  GT3:['Audi R8 LMS GT3 Evo II','BMW M4 GT3 Evo','Ferrari 296 GT3','Ford Mustang GT3','Porsche 911 GT3 R Rennsport (992) - GT3'],
  GT4:['Audi R8 LMS GT4 Evo','KTM X-Bow GT4','Porsche 718 Cayman GT4 Clubsport'],
  'F1 2004':['Ferrari F2004','Ferrari F2004 - Standard'],
  'F1 2025':['Ferrari SF-25','Ferrari SF-25 - F1 2025']
}).flatMap(([category,models]) => models.flatMap(model => {
  const keys = [model];
  if (/^GT[234]$/.test(category) && !model.endsWith(' - ' + category)) keys.push(model + ' - ' + category);
  return keys.map(name => [evoCompetitionCarKey(name),category]);
})));

function evoCompetitionClass(car, reported) {
  const known = evoCompetitionClasses.get(evoCompetitionCarKey(car));
  if (known) return known;
  const label = typeof reported === 'string' ? reported.trim() : '';
  if (label && !/^(?:gt[234e]|race(?: car)?|road(?: car)?|track(?: car)?|single make|unknown|other)$/i.test(label)) return label;
  // Keep single-make contests keyed by model.
  return car;
}

function splitEvoResultLayout(value) {
  const layout = typeof value === 'string' ? value.trim() : '';
  const match = /^(.+?)\s+(Time Attack|Hotstint|Race)$/i.exec(layout);
  return match ? {layout:match[1],sessionMode:match[2]} : {layout};
}

function evoTrackRecords(library, primaryDriver, minimumRecordedDate = '') {
  const driverKey = primaryDriver?.trim().toLowerCase();
  const records = new Map();
  function seconds(raw) {
    if (typeof raw !== 'string' && typeof raw !== 'number') return null;
    const parts = String(raw).trim().split(':');
    if (parts.length > 3 || !parts.every(part => /^\d+(?:\.\d+)?$/.test(part))) return null;
    const value = parts.reduce((sum,part) => sum * 60 + Number(part),0);
    return value > 0 && value <= 86400 ? value : null;
  }
  for (const result of library) {
    if (result.kind !== 'results' || !result.track || !Number.isFinite(Date.parse(result.recorded)) ||
        (minimumRecordedDate && result.recorded.slice(0,10) < minimumRecordedDate)) continue;
    for (const item of result.drivers) {
      const name = [item.driver_name,item.driver_surname].filter(value => typeof value === 'string').join(' ').trim();
      const time = seconds(item.best_lap);
      const car = typeof item.car_name === 'string' ? item.car_name.trim() : '';
      if (!name || !time || !car || (driverKey && name.toLowerCase() !== driverKey)) continue;
      const carClass = evoCompetitionClass(car,item.car_class ?? item.carClass);
      const driver = driverKey ? primaryDriver.trim() : name;
      const layout = splitEvoResultLayout(result.layout).layout || result.track;
      const gameVersion = result.gameVersion || '';
      const key = JSON.stringify([result.track,layout,driver,car,gameVersion].map(value => value.toLowerCase()));
      if (records.has(key) && records.get(key).time <= time) continue;
      const sectors = [0,1,2].map(index => {
        const sector = seconds(item.splits?.[index]);
        return sector < time ? sector : null;
      });
      records.set(key,{driver,track:result.track,layout,car,carClass,gameVersion,
        recorded:result.recorded,time,sectors,bestSectors:sectors,validity:'official',resultOnly:true});
    }
  }
  return [...records.values()];
}

function recordingKeyFields(session) {
  return [
    session.filename, session.recorded, session.driver, session.trackName || session.track,
    session.trackLayout || session.track, session.trackLayoutVersion, session.carClass,
    session.model || session.car, session.gameVersion
  ];
}

function recordLapKey(session,lap) {
  return createHash('sha256').update(JSON.stringify([
    ...recordingKeyFields(session),lap.id,lap.start,lap.end,lap.time
  ])).digest('hex');
}

function lapMatchesRequest(session,lap,key) {
  return lap.kind === 'complete' && recordLapKey(session,lap) === key;
}

function recordedTrackRecordDate(session) {
  for (const value of [session.recorded,session.filename]) {
    const text = String(value ?? '').trim();
    const timestamp = text.match(/\d{4}-\d{2}-\d{2}T\d{2}_\d{2}_\d{2}Z(?=\.duckdb$|$)/i)?.[0];
    const date = Date.parse(timestamp ? timestamp.replace(/T(\d\d)_(\d\d)_(\d\d)Z$/i,'T$1:$2:$3Z') : text);
    if (Number.isFinite(date)) return new Date(date).toISOString();
  }
  return '';
}

function officialTimedLaps(session) {
  return session.laps.filter(lap => lap.kind === 'complete' && Number.isFinite(lap.time) &&
    lap.time > 0 && lap.time <= 86400 && lap.validity === 'official');
}

function favouriteSessionKey(session, driver = session.driver) {
  return JSON.stringify([session.filename || session.path,session.recorded,session.session,driver]);
}

function telemetryCleanupGroup(session) {
  const dimensions = [session.trackName || session.track,session.trackLayout || session.track,
    session.model || session.car].map(driverIdentity);
  if (dimensions.some(value => !value || /^unknown(?:\b|$)/.test(value))) return;
  // The WEC and ELMS versions of the Oreca have different performance.
  if (session.carClass === 'LMP2') {
    if (!['WEC','ELMS'].includes(session.lmp2Variant)) return;
    dimensions.push(session.lmp2Variant);
  }
  return JSON.stringify(dimensions);
}

function localTrackRecords(minimumGameVersion, eligibility, supportsResultOnly, supportsLmp2Variants, supportsSessionMode = false, supportsSessionType = false) {
  const records = new Map();
  for (const session of supportsResultOnly ? [...sessionIndex,...resultRecordIndex] : sessionIndex) {
    if (driverIdentity(session.driver) !== driverIdentity(config.primaryDriver)) continue;
    const fields = {
      driver:config.primaryDriver, track:session.trackName || session.track, layout:session.trackLayout || session.track,
      layoutVersion:session.trackLayoutVersion, car:session.model || session.car, carClass:session.carClass,
      gameVersion:session.gameVersion, recorded:recordedTrackRecordDate(session)
    };
    for (const [key,value] of Object.entries(fields)) fields[key] = String(value ?? '').trim().slice(0,160);
    if (fields.carClass === 'LMP2') {
      const variant = session.lmp2Variant;
      if (!['WEC','ELMS'].includes(variant)) continue;
      if (variant === 'ELMS' && !supportsLmp2Variants) {
        if (eligibility) eligibility.elmsRequiresServerUpdate = true;
        continue;
      }
      if (supportsLmp2Variants) fields.lmp2Variant = variant;
    }
    if (!fields.driver || !fields.track || !fields.layout || !fields.car || !fields.recorded) continue;
    const laps = officialTimedLaps(session);
    const lap = laps.reduce((best,entry) => !best || entry.time < best.time ? entry : best,null);
    if (!lap) continue;
    if (!meetsLmuMinimumGameVersion(fields.gameVersion, minimumGameVersion)) {
      if (eligibility) eligibility.excludedSessions++;
      continue;
    }
    const key = JSON.stringify([fields.driver,fields.track,fields.layout,fields.carClass || 'Unknown',fields.lmp2Variant || '']
      .map(value => value.toLowerCase()));
    if (records.has(key) && records.get(key).time <= lap.time) continue;
    const bestSectors = session.bestSectors ?? [0,1,2].map(index => {
      const best = laps.reduce((min,entry) => {
        const time = entry.sectors?.[index];
        return Number.isFinite(time) && time > 0 ? Math.min(min,time) : min;
      },Infinity);
      return Number.isFinite(best) ? best : null;
    });
    const sessionMode = supportsSessionMode ? lapSessionMode(session.sessionMode) : undefined;
    const sessionType = supportsSessionType ? lapSessionType(session.resultsStage || session.session) : undefined;
    records.set(key,{...fields,lapKey:session.resultOnly ? '' : recordLapKey(session,lap),
      ...(sessionMode && {sessionMode}),...(sessionType && {sessionType}),
      ...(session.resultOnly && {resultOnly:true}),time:lap.time,sectors:lap.sectors?.slice(0,3),bestSectors,validity:lap.validity});
  }
  return records;
}

let trackRecordSyncState;
let trackRecordSyncRequest;
let recordSyncConnection = new AbortController();

function resetRecordSyncConnection() {
  const previous = recordSyncConnection;
  recordSyncConnection = new AbortController();
  trackRecordSyncState = undefined;
  trackRecordSyncRequest = undefined;
  previous.abort();
}

function syncTrackRecords() {
  if (trackRecordSyncRequest) return trackRecordSyncRequest;
  const request = refreshTrackRecords(recordSyncConnection.signal).finally(() => {
    if (trackRecordSyncRequest === request) trackRecordSyncRequest = undefined;
  });
  trackRecordSyncRequest = request;
  return request;
}

async function withdrawnTelemetryKeys() {
  const deleted = config.deletedTelemetryRecordings ?? [];
  if (movingTelemetry || indexedTelemetryGeneration !== generation) return [];
  const missing = new Set(missingTelemetryKeys);
  for (const entry of deleted) {
    const removed = entry.removed || await fs.promises.lstat(entry.path).then(() => false,async error =>
      error.code === 'ENOENT' && await fs.promises.stat(path.dirname(entry.path)).then(info => info.isDirectory(),() => false));
    if (removed) for (const key of entry.keys) if (!indexedTelemetryKeys.has(key)) missing.add(key);
  }
  return !movingTelemetry && indexedTelemetryGeneration === generation ? [...missing] : [];
}

async function refreshTrackRecords(signal) {
  if (!publicSettings().communityConfigured) {
    trackRecordSyncState = undefined;
    return {records:[],minimumGameVersion:null};
  }
  const server = configuredCommunity();
  if (trackRecordSyncState?.origin !== server.origin || trackRecordSyncState.token !== server.token) {
    trackRecordSyncState = {...server, sent:new Map(), received:new Map(), withdrawn:new Set(), epoch:null,cursor:0};
  }
  const state = trackRecordSyncState;
  const capabilities = await communityFetch(server,'',{method:'GET',signal},'/v1/track-records').then(async response =>
    JSON.parse((await readCommunityBody(response,8192)).toString('utf8')));
  signal.throwIfAborted();
  const serverVersion = typeof capabilities.serverVersion === 'string' &&
    /^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(capabilities.serverVersion) ? capabilities.serverVersion : '';
  const privateRequestsAvailable = capabilities.privateRecordProtocol === 1;
  const supportsLmp2Variants = capabilities.lmp2Variants === true;
  const supportsSessionMode = capabilities.recordSessionMode === true;
  const supportsSessionType = capabilities.recordSessionType === true;
  if (state.supportsLmp2Variants !== supportsLmp2Variants || state.supportsSessionMode !== supportsSessionMode ||
      state.supportsSessionType !== supportsSessionType) state.sent.clear();
  state.supportsLmp2Variants = supportsLmp2Variants;
  state.supportsSessionMode = supportsSessionMode;
  state.supportsSessionType = supportsSessionType;
  state.communityLapSessionMode = capabilities.communityLapSessionMode === true;
  state.communityLapSessionType = capabilities.communityLapSessionType === true;
  state.privateRequestsAvailable = privateRequestsAvailable;
  const identity = privateRequestsAvailable ? trackRecordIdentity() : null;
  const catalogGeneration = generation;
  const catalogCurrent = () => enabledGames().includes('lmu') && !movingTelemetry && generation === catalogGeneration;
  const withdrawn = identity && capabilities.telemetryAvailability === true ? await withdrawnTelemetryKeys() : [];
  if (catalogCurrent() && indexedTelemetryGeneration === generation) {
    const withdrawnSet = new Set(withdrawn);
    for (const key of state.withdrawn) if (!withdrawnSet.has(key)) state.withdrawn.delete(key);
  }
  let eligibility;
  const unsent = () => {
    if (!identity || config.trackRecordClientId !== identity.client || !shareTrackRecords() || !catalogCurrent()) return [];
    eligibility = {excludedSessions:0,eligibleRecords:0};
    const records = localTrackRecords(state.minimumGameVersion,eligibility,capabilities.resultOnlyTrackRecords === true,
      supportsLmp2Variants,supportsSessionMode,supportsSessionType);
    eligibility.eligibleRecords = records.size;
    return [...records].filter(([key,record]) => {
      const sent = state.sent.get(key);
      return !sent || sent.time > record.time || (sent.time === record.time &&
        ((!sent.lapKey && record.lapKey) || (record.sessionMode && !sent.sessionMode) || (record.sessionType && !sent.sessionType)));
    });
  };
  let pending = [];
  let pendingWithdrawals = [];
  let more = false;
  do {
    const active = !identity || (config.primaryDriver && config.trackRecordClientId === identity.client);
    if (!active || trackRecordSyncState !== state) return {records:[],minimumGameVersion:null};
    if (!shareTrackRecords() || !catalogCurrent()) pending.length = 0;
    if (!catalogCurrent()) pendingWithdrawals.length = 0;
    const batch = pending.splice(0,200);
    const unavailableLapKeys = pendingWithdrawals.splice(0,200);
    signal.throwIfAborted();
    const response = await communityFetch(server,'',{
      method:'POST',signal,headers:{'Content-Type':'application/json'},
      body:JSON.stringify({client:identity?.client ?? null,secret:identity?.secret,driver:identity && config.primaryDriver,epoch:state.epoch,cursor:state.cursor,
        records:batch.map(([,record]) => record),...(unavailableLapKeys.length && {unavailableLapKeys})})
    },'/v1/track-records');
    const data = JSON.parse((await readCommunityBody(response,1024*1024)).toString('utf8'));
    signal.throwIfAborted();
    if (trackRecordSyncState !== state) return {records:[],minimumGameVersion:null};
    if (typeof data.epoch !== 'string' || !Number.isSafeInteger(data.cursor) || data.cursor < 0 ||
        !Array.isArray(data.records) || (data.more && data.epoch === state.epoch && data.cursor <= state.cursor)) {
      throw new Error('Invalid Track Records response.');
    }
    const minimumGameVersion = typeof data.minimumGameVersion === 'string' ? data.minimumGameVersion : '';
    const policyChanged = state.minimumGameVersion !== minimumGameVersion;
    const epochChanged = state.epoch !== data.epoch;
    if (epochChanged) {
      state.sent.clear();
      state.received.clear();
      state.withdrawn.clear();
    }
    state.minimumGameVersion = minimumGameVersion;
    if (typeof data.minimumGameVersion === 'string' &&
        communityOrigin(config.communityServer ?? bundledCommunityServer) === server.origin &&
        config.communityMinimumGameVersion !== minimumGameVersion) {
      config.communityMinimumGameVersion = minimumGameVersion;
      save();
    }
    if (!policyChanged && !epochChanged) {
      for (const [key,record] of batch) state.sent.set(key,record);
    }
    for (const key of unavailableLapKeys) state.withdrawn.add(key);
    if (unavailableLapKeys.length) {
      const withheld = new Set(unavailableLapKeys);
      for (const [key,record] of state.sent) if (withheld.has(record.lapKey)) state.sent.delete(key);
    }
    if (catalogCurrent() && (!unavailableLapKeys.length || epochChanged)) {
      pendingWithdrawals = withdrawn.filter(key => !state.withdrawn.has(key));
    }
    if (policyChanged || epochChanged || !batch.length) pending = unsent();
    for (const record of data.records) {
      if (record?.removed === true) { state.received.delete(record.id); continue; }
      if (/^[a-f0-9]{64}$/.test(record?.id) &&
          ['driver','track','layout','car','carClass','layoutVersion','gameVersion','recorded'].every(key => typeof record[key] === 'string') &&
          Number.isFinite(record.time) && record.time > 0) state.received.set(record.id,record);
    }
    state.epoch = data.epoch;
    state.cursor = data.cursor;
    more = data.more === true;
  } while (pending.length || pendingWithdrawals.length || more);
  return {records:[...state.received.values()],minimumGameVersion:state.minimumGameVersion,privateRequestsAvailable,eligibility,serverVersion};
}

function lapSessionMode(mode) {
  return mode === 'online' || mode === 'offline' ? mode : undefined;
}

const lapSessionTypes = [
  ['practice','Practice'],['qual','Qualifying'],['race','Race'],['warm','Warmup'],['test','Test Day']
];

function lapSessionType(value) {
  if (typeof value !== 'string') return;
  const name = value.trim().toLowerCase();
  return lapSessionTypes.find(([prefix]) => name.startsWith(prefix))?.[1];
}

function communityLapDetails(session,lap) {
  const details = {
    track:session.trackName || session.track, layout:session.trackLayout || session.track,
    driver:session.driver, car:session.model || session.car, gameVersion:session.gameVersion, time:lap.time,
    carClass:session.carClass, lmp2Variant:session.lmp2Variant, sessionMode:lapSessionMode(session.sessionMode),
    sessionType:lapSessionType(session.resultsStage || session.session)
  };
  for (const key of ['track','layout','driver','car','gameVersion','carClass','lmp2Variant']) {
    details[key] = String(details[key] ?? '').slice(0,160);
  }
  return details;
}

function communityLapProof(session,lap,secret) {
  return createHmac('sha256',secret).update('community-lap:' + recordLapKey(session,lap)).digest('hex');
}

function communityLapHeaders(session,lap) {
  const details = communityLapDetails(session,lap);
  const headers = {'x-tt-lap':Buffer.from(JSON.stringify(details)).toString('base64url')};
  try {
    const identity = trackRecordIdentity();
    if (identity) headers['x-tt-lap-proof'] = communityLapProof(session,lap,identity.secret);
  } catch {
    // Public upload remains available on systems without secure credential storage.
  }
  return headers;
}

function communityLapTimingKey(lap) {
  return JSON.stringify([lap.time,...['driver','track','layout','car','gameVersion','carClass','lmp2Variant']
    .map(key => String(lap[key] ?? '').trim().toLowerCase())]);
}

async function backfillCommunityLapModes(state,identity,signal) {
  const driver = config.primaryDriver;
  const indexed = sessionIndex;
  const attempts = state.communityModeBackfill;
  const supportsType = state.communityLapSessionType;
  if (attempts?.driver === driver && attempts.indexed === indexed && attempts.supportsType === supportsType &&
      Date.now() < attempts.next) return;
  const local = new Map();
  for (const recording of sessionIndex) {
    const sessionMode = lapSessionMode(recording.sessionMode);
    const sessionType = supportsType ? lapSessionType(recording.resultsStage || recording.session) : undefined;
    if ((!sessionMode && !sessionType) || driverIdentity(recording.driver) !== driverIdentity(driver)) continue;
    const session = primaryLapForSharing(recording);
    for (const lap of recording.laps) {
      if (!(lap.time > 0)) continue;
      const key = communityLapTimingKey(communityLapDetails(session,lap));
      const matches = local.get(key) ?? [];
      matches.push({session,lap,sessionMode,sessionType});
      local.set(key,matches);
    }
  }
  const current = () => indexed === sessionIndex && driver === config.primaryDriver && !movingTelemetry &&
    indexedTelemetryGeneration === generation && state === trackRecordSyncState;
  let page = 1;
  let pageCount = 0;
  const updates = new Map();
  if (local.size) do {
    if (!current()) return;
    const params = new URLSearchParams({driver,match:'exact',page:String(page),revisions:'1',missingSessionMode:'1'});
    if (supportsType) params.set('missingSessionType','1');
    const response = await communityFetch(state,'?' + params,{signal});
    const data = JSON.parse((await readCommunityBody(response,2*1024*1024)).toString('utf8'));
    if (!Array.isArray(data.laps) || !Number.isSafeInteger(data.pageCount) || data.page !== page) {
      // The catalog can shrink while another uploader fills in their laps.
      if (Number.isSafeInteger(data.page) && data.page < page) break;
      throw new Error('Invalid community lap mode catalog.');
    }
    pageCount = data.pageCount;
    for (const entry of data.laps) {
      if (!communityId.test(entry?.id ?? '') || !communityId.test(entry.revision ?? '')) continue;
      for (const {session,lap,sessionMode,sessionType} of local.get(communityLapTimingKey(entry)) ?? []) {
        const mode = !lapSessionMode(entry.sessionMode) && sessionMode;
        const type = !lapSessionType(entry.sessionType) && sessionType;
        if (!mode && !type) continue;
        const proof = communityLapProof(session,lap,identity.secret);
        updates.set(entry.id + ':' + proof,{id:entry.id,revision:entry.revision,proof,
          ...(mode && {sessionMode:mode}),...(type && {sessionType:type})});
      }
    }
  } while (page++ < pageCount);
  const pending = [...updates.values()];
  while (pending.length && current()) {
    await fetchCommunityLapModes(state,signal,{updates:pending.splice(0,100)});
  }
  if (current()) state.communityModeBackfill = {driver,indexed,supportsType,next:Date.now() + 300_000};
}

async function fetchCommunityLapModes(server,signal,body) {
  const response = await communityFetch(server,'/session-modes',{
    method:'POST',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  });
  const {modes} = JSON.parse((await readCommunityBody(response,128*1024)).toString('utf8'));
  if (!Array.isArray(modes)) throw new Error('Invalid community lap modes.');
  return modes.flatMap(mode => {
    if (!communityId.test(mode?.id ?? '') || !communityId.test(mode.revision ?? '')) return [];
    const sessionMode = lapSessionMode(mode.sessionMode);
    const sessionType = lapSessionType(mode.sessionType);
    return sessionMode || sessionType ? [{id:mode.id,revision:mode.revision,
      ...(sessionMode && {sessionMode}),...(sessionType && {sessionType})}] : [];
  });
}

async function syncCommunityLapModes(ids) {
  const state = trackRecordSyncState;
  const signal = recordSyncConnection.signal;
  const server = configuredCommunity();
  if (state?.communityLapSessionMode !== true || state.origin !== server.origin || state.token !== server.token) return;
  const importPrefix = server.origin + '/v1/laps/';
  const wanted = new Set(ids);
  for (const entry of config.comparisonLaps ?? []) {
    const missingStatus = !lapSessionMode(entry.sessionMode) ||
      (state.communityLapSessionType && !lapSessionType(entry.sessionType));
    if (missingStatus && entry.path?.startsWith(importPrefix)) {
      const id = entry.path.slice(importPrefix.length);
      if (communityId.test(id)) wanted.add(id);
    }
  }
  if (config.primaryDriver && config.trackRecordSecretEncrypted) {
    // An import lookup can still succeed if the owner backfill fails.
    await Promise.resolve().then(() => backfillCommunityLapModes(state,trackRecordIdentity(),signal)).catch(() => {});
  }
  const pending = [...wanted];
  const modes = [];
  while (pending.length) modes.push(...await fetchCommunityLapModes(state,signal,{ids:pending.splice(0,100)}));
  signal.throwIfAborted();
  if (state !== trackRecordSyncState) return;
  const byId = new Map(modes.map(mode => [importPrefix + mode.id,mode]));
  const imports = [];
  const comparisonLaps = (config.comparisonLaps ?? []).map(entry => {
    const match = byId.get(entry.path);
    if (!match || (entry.communityRevision ?? match.id) !== match.revision) return entry;
    const sessionMode = !lapSessionMode(entry.sessionMode) && match.sessionMode;
    const sessionType = !lapSessionType(entry.sessionType) && match.sessionType;
    if (!sessionMode && !sessionType) return entry;
    const status = {...(sessionMode && {sessionMode}),...(sessionType && {sessionType})};
    imports.push({path:entry.path,revision:match.revision,...status});
    return {...entry,...status};
  });
  if (imports.length) {
    const next = {...config,comparisonLaps};
    save(next);
    config = next;
  }
  return {modes,imports,origin:state.origin};
}

async function uploadCommunityLap(server, source, session, lap, sender, replacement, recordShare = false) {
  const operation = recordShare ? 'record-share' : 'upload';
  const archive = await fs.openAsBlob(source, {type:'application/zip'});
  if (archive.size > communityMaxBytes) throw new Error('The lap ZIP exceeds 32 MiB.');
  const headers = communityLapHeaders(session,lap);
  if (replacement) {
    if (!headers['x-tt-lap-proof']) throw new Error('Only the original uploader can replace this lap.');
    headers['If-Match'] = '"' + replacement.revision + '"';
  }
  let sent = 0;
  async function* transfer() {
    for await (const chunk of fs.createReadStream(source)) {
      if (!sent) communityProgress(sender, operation, 'Uploading best lap…', 0, archive.size);
      yield chunk;
      sent += chunk.length;
      const stage = sent === archive.size ? 'Waiting for the server to save the lap…' : 'Uploading best lap…';
      communityProgress(sender, operation, stage, sent, archive.size);
    }
  }
  communityProgress(sender, operation, 'Connecting to the community server…');
  const response = await communityFetch(server,recordShare ? '/record-share' : replacement ? '/' + replacement.id : '',{
    method:replacement ? 'PUT' : 'POST', duplex:'half', body:transfer(),
    headers:{...headers,'Content-Type':'application/zip','Content-Length':String(archive.size)}
  });
  if (recordShare) return JSON.parse((await readCommunityBody(response,8192)).toString('utf8'));
  await discardCommunityBody(response);
  return communityLapDetails(session,lap);
}

function recordShareGroup({track,layout,carClass,lmp2Variant}) {
  if (!track || !layout || !carClass || (carClass === 'LMP2' && !['WEC','ELMS'].includes(lmp2Variant))) return;
  return JSON.stringify([track,layout,carClass,...(carClass === 'LMP2' ? [lmp2Variant] : [])]
    .map(value => value.trim().toLowerCase()));
}

async function planRecordShare(server,driver) {
  let response;
  try {
    response = await communityFetch(server,'/record-share');
  } catch (error) {
    if (error.code === 'COMMUNITY_NOT_FOUND') throw new Error('Update the Community Server to share record laps in bulk.');
    throw error;
  }
  const policy = JSON.parse((await readCommunityBody(response,2 * 1024 * 1024)).toString('utf8'));
  const {minimumGameVersion,best} = policy;
  if (typeof minimumGameVersion !== 'string' ||
      (minimumGameVersion && !/^\d+(?:\.\d+)+$/.test(minimumGameVersion)) || !best || typeof best !== 'object' || Array.isArray(best)) {
    throw new Error('The Community Server returned invalid record sharing rules.');
  }
  const groups = new Map();
  const excluded = new Set();
  for (const session of sessionIndex) {
    if (session.resultOnly || driverIdentity(session.driver) !== driver) continue;
    const lap = officialTimedLaps(session).reduce((fastest,item) => !fastest || item.time < fastest.time ? item : fastest,null);
    if (!lap) continue;
    const details = communityLapDetails(session,lap);
    const group = recordShareGroup(details);
    if (!group) continue;
    if (!meetsLmuMinimumGameVersion(details.gameVersion,minimumGameVersion)) {
      excluded.add(group);
      continue;
    }
    if (!groups.has(group) || groups.get(group).details.time > lap.time) {
      groups.set(group,{sessionPath:session.path,lapId:lap.id,lapKey:recordLapKey(session,lap),details});
    }
  }
  const rows = [...groups].map(([group,row]) => ({...row,state:Math.round(best[group] * 1000) <= Math.round(row.details.time * 1000) ? 'faster' : 'queued'}));
  rows.sort((a,b) => a.details.track.localeCompare(b.details.track) || a.details.layout.localeCompare(b.details.layout) ||
    a.details.carClass.localeCompare(b.details.carClass));
  return {server,driver,minimumGameVersion,versionExcluded:[...excluded].filter(group=>!groups.has(group)).length,rows};
}

function validBackgroundActivityMode(mode) {
  return mode === 'off' || (mode === 'driving-aware' && simTelemetryBetaAvailable);
}

function validControllerBindings(bindings,game) {
  return Array.isArray(bindings) && bindings.length <= 64 && bindings.every(binding =>
    isSettingsObject(binding) && typeof binding.device === 'string' && binding.device.length > 0 &&
    binding.device.length <= 100 && typeof binding.name === 'string' && binding.name.length <= 32 &&
    (binding.label === undefined || typeof binding.label === 'string' && binding.label.length <= 40) &&
    Number.isInteger(binding.button) && binding.button >= 1 && binding.button <= (directInputController(binding.device) ? 160 : 40) &&
    (binding.single === '' || controllerActionSupportsGame(binding.single,game)) &&
    (binding.double === '' || controllerActionSupportsGame(binding.double,game))) &&
    new Set(bindings.map(controllerButtonKey)).size === bindings.length;
}

function controllerProfilesFromSettings(saved) {
  const legacy = Array.isArray(saved.engineerControllerBindings) ? saved.engineerControllerBindings : [];
  const legacyNames = isSettingsObject(saved.engineerControllerButtonNames) ? saved.engineerControllerButtonNames : {};
  return Object.fromEntries(liveEngineerGames.map(game => {
    const stored = saved.engineerControllerProfiles?.[game];
    const candidates = stored?.bindings ?? legacy.flatMap(binding => {
      if (!isSettingsObject(binding)) return [];
      const single = controllerActionSupportsGame(binding.single,game) ? binding.single : '';
      const double = controllerActionSupportsGame(binding.double,game) ? binding.double : '';
      return [{...binding,single,double}];
    });
    const bindings = validControllerBindings(candidates,game) ? candidates : [];
    const buttonNames = stored ? (isSettingsObject(stored.buttonNames) ? stored.buttonNames : {}) : legacyNames;
    return [game,{bindings,buttonNames:rememberControllerButtonNames(buttonNames,bindings)}];
  }));
}

const liveSettingsDefaults = {
  backgroundActivityMode:'off',
  engineerControllerProfiles:{lmu:{bindings:[],buttonNames:{}},evo:{bindings:[],buttonNames:{}}},
  communityRecordAnnouncements:true,
  liveEngineerFeedbackEnabled:false,
  liveEngineerNearOwn:true,
  liveEngineerNearFriend:true,
  liveEngineerOwnBest:true,
  liveEngineerFriendBeatsLap:true,
  muteCommunityRecordsDuringRaces:false,
  liveEngineer:true,
  liveEngineerNearGapMs:1000,
  liveEngineerFullNames:false,
  simTelemetryAnnouncement:true,
  announcementVoice:'english',
  simTelemetrySpeechSpeed:100,
  simTelemetrySpeechPitch:0,
  simTelemetryRadioTone:false,
  simTelemetryVolume:100,
  simTelemetryAudioOutput:''
};
const legacyEngineerDefaults = {
  engineerStartupTime:true,
  engineerPitExitGreeting:true,
  engineerTimeReminders:true,
  engineerFinalLap:true,
  engineerPitFuel:true,
  engineerDamageAnnouncements:true,
  engineerOverheatAnnouncements:true,
  engineerAdjustmentAnnouncements:true,
  engineerAdjustmentMode:'relative',
};
function engineerProfilesFromSettings(settings) {
  return Object.fromEntries(liveEngineerGames.map(game => {
    const stored = settings.liveEngineerProfiles?.[game];
    const base = {...legacyEngineerDefaults,liveEventOverrides:{},liveEventCustomPresets:[]};
    const source = isSettingsObject(stored) ? stored : settings;
    return [game,structuredClone(liveEngineerProfileWithChanges(base,source))];
  }));
}
function newLiveSettings() {
  const defaults = liveEventPresetSettings(liveEventMinimal);
  const announcements = Object.fromEntries(Object.entries(defaults).filter(([key]) => Object.hasOwn(liveSettingsDefaults,key)));
  return {...liveSettingsDefaults,...announcements,liveEngineerProfiles:engineerProfilesFromSettings(defaults)};
}
let config = newLiveSettings();
let sessionIndex = [];
let resultRecordIndex = [];
let resultEventIndex = [];
let activeScan;
let recordingInventory;
let recordingInventoryDirty = false;
let indexedTelemetryKeys = new Set();
let missingTelemetryKeys = new Set();

async function reconcileTelemetryFiles(recordings, folders, inventoryPath, token) {
  if (!recordingInventory) {
    const entries = await fs.promises.readFile(inventoryPath,'utf8')
      .then(text => JSON.parse(text)).catch(() => []);
    recordingInventory = new Map((Array.isArray(entries) ? entries : []).filter(entry =>
      Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1]?.path === 'string' &&
      Array.isArray(entry[1].keys) && Array.isArray(entry[1].previousKeys)));
  }
  const normaliseFilename = name => process.platform === 'win32' ? name.toLowerCase() : name;
  const directoryState = new Map(await Promise.all(folders.filter(Boolean).map(async folder => {
    const resolved = normaliseFilename(path.resolve(folder));
    try {
      const before = await fs.promises.stat(folder,{bigint:true});
      const names = new Set((await fs.promises.readdir(folder)).map(normaliseFilename));
      const after = await fs.promises.stat(folder,{bigint:true});
      if (before.dev === after.dev && before.ino === after.ino) {
        return [resolved,{stamp:`${after.dev}:${after.ino}`,names}];
      }
    } catch { /* An unavailable or replaced folder does not prove that a file was removed. */ }
    return [resolved,undefined];
  })));
  if (token !== generation || movingTelemetry) return;
  const present = new Set();
  const liveKeys = new Set();
  for (const session of recordings) {
    const filename = normaliseFilename(path.resolve(session.path));
    present.add(filename);
    const folder = directoryState.get(path.dirname(filename));
    const laps = session.laps.filter(lap => lap.kind === 'complete' && lap.time > 0);
    const signature = createHash('sha256').update(JSON.stringify([
      session.recordingStamp,recordingKeyFields(session),laps.map(lap => [lap.id,lap.start,lap.end,lap.time])
    ])).digest('hex');
    let entry = recordingInventory.get(filename);
    if (entry?.signature !== signature || (folder && folder.stamp !== entry.folder) || entry.missing) {
      const keys = entry?.signature === signature ? entry.keys : laps.map(lap => recordLapKey(session,lap));
      const previousKeys = [...new Set([...(entry?.previousKeys ?? []),...(entry?.keys ?? [])])]
        .filter(key => !keys.includes(key));
      entry = {path:session.path,signature,keys,previousKeys,folder:folder?.stamp ?? entry?.folder};
      if (folder) {
        recordingInventory.set(filename,entry);
        recordingInventoryDirty = true;
      }
    }
    for (const key of entry.keys) liveKeys.add(key);
  }
  const missing = [];
  const nextMissingKeys = new Set();
  for (const [filename,entry] of recordingInventory) {
    if (present.has(filename)) continue;
    const folder = directoryState.get(path.dirname(filename));
    if (folder && entry.folder === folder.stamp) {
      const absent = !folder.names.has(path.basename(filename));
      if (absent !== Boolean(entry.missing)) {
        entry.missing = absent;
        recordingInventoryDirty = true;
      }
      if (absent) missing.push(entry.path);
    }
    if (entry.missing) {
      for (const key of [...entry.keys,...entry.previousKeys]) if (!liveKeys.has(key)) nextMissingKeys.add(key);
    }
  }
  if (recordingInventoryDirty) {
    const temporary = inventoryPath + '.tmp';
    try {
      await fs.promises.writeFile(temporary,JSON.stringify([...recordingInventory]),'utf8');
      await fs.promises.rename(temporary,inventoryPath);
      recordingInventoryDirty = false;
    } catch { /* Retry persisting the inventory on the next scan. */ }
  }
  return {missing,liveKeys,missingKeys:nextMissingKeys};
}
async function telemetryDigest(filename) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

function fileSignature(stat) {
  return [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
}

async function indexSourcesKey({telemetry,secondaryTelemetry,results}) {
  const folders = [[telemetry,'.duckdb'],[secondaryTelemetry,'.duckdb'],[results,'.xml']];
  try {
    const sources = await Promise.all(folders.filter(([folder]) => folder).map(async ([folder,extension]) => {
      const directory = await fs.promises.stat(folder,{bigint:true});
      const names = (await fs.promises.readdir(folder)).sort();
      const normalize = process.platform === 'win32' ? name => name.toLowerCase() : name => name;
      const entries = new Set(names.map(normalize));
      const files = await Promise.all(names.filter(name => name.toLowerCase().endsWith(extension)).map(async name => {
        const filename = path.join(folder,name);
        const stat = await fs.promises.stat(filename,{bigint:true});
        const journal = extension === '.duckdb' && entries.has(normalize(name + '.wal'))
          ? await fs.promises.stat(filename + '.wal',{bigint:true}) : undefined;
        return [name,fileSignature(stat),journal && fileSignature(journal)];
      }));
      return [folder,directory.dev.toString(),directory.ino.toString(),files];
    }));
    return JSON.stringify(sources);
  } catch {
    // A file changing during enumeration or an unavailable folder needs a normal scan.
    return undefined;
  }
}

async function telemetryFileStat(filename) {
  const stat = await fs.promises.lstat(filename,{bigint:true});
  if (!stat.isFile()) throw new Error('Not a regular telemetry file.');
  return stat;
}

async function telemetryStamp(filename) {
  return fileSignature(await telemetryFileStat(filename));
}

async function telemetryJournal(filename) {
  try {
    return await fs.promises.lstat(filename + '.wal');
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
}

async function checkTelemetryWal(filename) {
  if (await telemetryJournal(filename)) throw new Error('This recording has an active database journal.');
}

async function telemetryMoveDestination(destination) {
  try {
    return await telemetryFileStat(destination);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function moveTelemetryFile(source, destination, plan) {
  await checkTelemetryWal(source);
  const stamp = await telemetryStamp(source);
  if (plan && plan.sourceStamp !== stamp) throw new Error('The source recording changed after the move was reviewed.');
  const original = await telemetryMoveDestination(destination);
  let existing = original && fileSignature(original);
  if (plan && plan.destinationStamp !== existing) throw new Error('The destination changed after the move was reviewed.');
  const hash = await telemetryDigest(source);
  const temp = destination + '.' + randomUUID() + '.tt-moving';
  try {
    if (existing === undefined) {
      await fs.promises.copyFile(source,temp,fs.constants.COPYFILE_EXCL);
      if (await telemetryDigest(temp) !== hash || await telemetryStamp(source) !== stamp) {
        throw new Error('The recording changed during the copy or the copy did not verify.');
      }
      const file = await fs.promises.open(temp,'r+');
      try { await file.sync(); } finally { await file.close(); }
      await checkTelemetryWal(source);
      // Publish the complete copy without replacing an existing recording.
      try {
        await fs.promises.link(temp,destination);
      } catch (error) {
        if (process.platform !== 'win32' || !['EPERM','ENOTSUP','EOPNOTSUPP','ENOSYS'].includes(error.code)) throw error;
        // Windows File.Move can publish without replacement on volumes without hard links.
        await new Promise((resolve,reject) => {
          execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',
            "$ErrorActionPreference = 'Stop'; [IO.File]::Move($env:TT_MOVE_TEMP, $env:TT_MOVE_DESTINATION)"],
          {windowsHide:true,env:{...process.env,TT_MOVE_TEMP:temp,TT_MOVE_DESTINATION:destination}},
          failure => failure ? reject(failure) : resolve());
        });
      }
      existing = await telemetryStamp(destination);
    }
    await checkTelemetryWal(destination);
    if (await telemetryDigest(destination) !== hash || await telemetryStamp(destination) !== existing) {
      throw new Error('The destination contains a different or changing recording with the same name.');
    }
    if (process.platform !== 'win32') {
      const folder = await fs.promises.open(path.dirname(destination),'r');
      try { await folder.sync(); } finally { await folder.close(); }
    }
    await checkTelemetryWal(source);
    if (await telemetryStamp(source) !== stamp) throw new Error('The source recording changed during the move.');
    prepareTelemetryNoteMove(source,destination,stamp,existing);
    await fs.promises.unlink(source);
  } finally {
    await fs.promises.unlink(temp).catch(() => {});
  }
}

let movingTelemetry = false;
let failedImports = [];
let generation = 0;
let indexedTelemetryGeneration;
let configPath;
let lastSavedSettingsText;
let settingsRecoveryNotice;
let settingsFileUnreadable = false;
const lmuFolderWatchers = new Map();
let watchTimer;

function lmuRecordingFolders() {
  return new Set([config.telemetry,config.secondaryTelemetry,config.results].filter(Boolean));
}

function watchingLocalLmuFolders() {
  const folders = lmuRecordingFolders();
  return folders.size > 0 && [...folders].every(folder =>
    lmuFolderWatchers.has(folder) && !folder.startsWith('\\\\'));
}

function watchFolders(win, windowFocus, recordingChanged) {
  for (const [folder,watcher] of lmuFolderWatchers) {
    lmuFolderWatchers.delete(folder);
    watcher.close();
  }
  clearTimeout(watchTimer);
  if (!enabledGames().includes('lmu')) return;
  const notifyChange = () => {
    if (windowFocus() === 'background') return;
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => {
      if (!win.isDestroyed() && windowFocus() !== 'background') win.webContents.send('folder-change');
    },250);
  };
  for (const folder of lmuRecordingFolders()) {
    try {
      const watcher = fs.watch(folder,(event,filename) => {
        if (event === 'rename' && /\.duckdb(?:\.wal)?$/i.test(filename ?? '') &&
            [config.telemetry,config.secondaryTelemetry].includes(folder)) recordingChanged();
        notifyChange();
      });
      watcher.on('error', () => watcher.close());
      watcher.once('close', () => {
        if (lmuFolderWatchers.get(folder) !== watcher) return;
        lmuFolderWatchers.delete(folder);
        notifyChange();
      });
      lmuFolderWatchers.set(folder,watcher);
    } catch {
      // Polling also covers folders that do not exist yet or cannot be watched.
    }
  }
}

function readSettingsDocument(filename) {
  const text = fs.readFileSync(filename,'utf8');
  const values = JSON.parse(text);
  if (!isSettingsObject(values)) throw new Error('Settings must contain a JSON object.');
  return {text,values};
}

function readSavedSettings() {
  let preserved;
  try {
    const {text,values} = readSettingsDocument(configPath);
    lastSavedSettingsText = text;
    return values;
  } catch (error) {
    if (error.code !== 'ENOENT') {
      if (error.code) settingsFileUnreadable = true;
      else {
        const filename = 'settings-unreadable-' + randomUUID() + '.json';
        try {
          fs.renameSync(configPath,path.join(path.dirname(configPath),filename));
          preserved = filename;
        } catch {
          settingsFileUnreadable = true;
        }
      }
    }
  }
  let restored;
  try {
    const {text,values} = readSettingsDocument(configPath + '.bak');
    lastSavedSettingsText = text;
    restored = values;
  } catch { /* A first launch or unreadable backup can use the built-in defaults. */ }
  if (settingsFileUnreadable) {
    settingsRecoveryNotice = restored
      ? 'The settings file could not be opened. Backup settings are loaded and settings changes cannot be saved.'
      : 'The settings file could not be opened. Default settings are loaded and settings changes cannot be saved.';
  } else if (restored || preserved) {
    const recovery = restored ? 'Settings were restored from backup.' : 'Default settings were loaded.';
    settingsRecoveryNotice = preserved ? recovery + ' The previous file was saved as ' + preserved + '.' : recovery;
  }
  return restored;
}

function writeSettingsDocument(filename, text, flush = false) {
  const temporary = filename + '.tmp';
  fs.writeFileSync(temporary,text,{flush});
  fs.renameSync(temporary,filename);
}

function save(values = config, flush = false) {
  if (settingsFileUnreadable) throw new Error('Settings could not be saved. Check access to the settings file.');
  const text = JSON.stringify(values,null,2);
  const backup = configPath + '.bak';
  if (text !== lastSavedSettingsText || !fs.existsSync(configPath)) {
    try { writeSettingsDocument(backup,lastSavedSettingsText ?? text,flush); }
    catch (error) { console.warn('Could not write the settings backup:',error.code); }
    writeSettingsDocument(configPath,text,flush);
    lastSavedSettingsText = text;
  } else if (!fs.existsSync(backup)) {
    writeSettingsDocument(backup,text);
  }
}

function prepareTelemetryNoteMove(source,destination,sourceStamp,destinationStamp) {
  if (!(config.telemetryBookmarks ?? []).some(note => note.path === source || note.reference?.path === source)) return;
  if (config.pendingTelemetryNoteMove) throw new Error('An earlier move still has note paths to recover.');
  // Save the intent before deleting the source so a restart can finish the note update.
  const [sourceDevice,sourceInode] = sourceStamp.split(':');
  const [destinationDevice,destinationInode] = destinationStamp.split(':');
  const next = {...config,pendingTelemetryNoteMove:{source,destination,
    sourceIdentity:sourceDevice + ':' + sourceInode,destinationIdentity:destinationDevice + ':' + destinationInode}};
  save(next,true);
  config = next;
}

function finishTelemetryNoteMove(moved) {
  const {pendingTelemetryNoteMove,...next} = config;
  if (!pendingTelemetryNoteMove) return;
  if (moved) {
    const {source,destination} = pendingTelemetryNoteMove;
    next.telemetryBookmarks = (config.telemetryBookmarks ?? []).map(note => {
      if (note.path !== source && note.reference?.path !== source) return note;
      const bookmark = {...note,path:note.path === source ? destination : note.path};
      if (note.reference?.path === source) bookmark.reference = {...note.reference,path:destination};
      return bookmark;
    });
  }
  save(next,true);
  config = next;
}

function recoverTelemetryNoteMove() {
  const pending = config.pendingTelemetryNoteMove;
  if (!pending) return;
  const {source,destination,sourceIdentity,destinationIdentity} = pending;
  if (!source || !destination || typeof sourceIdentity !== 'string' || typeof destinationIdentity !== 'string') return;
  const identity = stat => stat.dev + ':' + stat.ino;
  let original;
  try { original = fs.lstatSync(source,{bigint:true}); }
  catch (error) { if (error.code !== 'ENOENT') return; }
  if (original?.isFile() && identity(original) === sourceIdentity) {
    finishTelemetryNoteMove(false);
    return;
  }
  // A disconnected primary drive makes an absent source ambiguous.
  try {
    const copy = fs.lstatSync(destination,{bigint:true});
    if (!fs.statSync(path.dirname(source)).isDirectory() || !copy.isFile() || identity(copy) !== destinationIdentity) return;
  } catch { return; }
  finishTelemetryNoteMove(true);
}
const settingsFileFormat = 'total-telemetry-settings';
function isSettingsObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
const settingsMap = validate => value => isSettingsObject(value) && Object.entries(value).every(([key, entry]) =>
  !['__proto__', 'constructor', 'prototype'].includes(key) && validate(entry));
const settingsText = value => typeof value === 'string';
const settingsList = value => Array.isArray(value) && value.every(settingsText);
const settingsNumber = Number.isFinite;
const settingsCornerRadius = value => Number.isInteger(value) && value >= 0 && value <= 28;
const settingsColour = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const temperatureMap = settingsMap(value => value === null || settingsNumber(value));
const measurementUnitKeys = ['speed','distance','temperature','pressure','fuel'];
const colourPresetFields = ['interfaceColourMode','interfaceColour','interfaceBackgroundColour',
  'graphBackgroundColour','linkBorderColours','softThemeAccents','elementColours'];
function validColourPreset(preset) {
  return isSettingsObject(preset) && Object.entries(preset).every(([key,value]) =>
    colourPresetFields.includes(key) && displayFields[key](value));
}
const displayFields = {
  activeColourProfile:value => typeof value === 'string' ? /^(?:builtin|saved):.+$/.test(value) : validColourPreset(value),
  showAllTooltips:value => typeof value === 'boolean',
  notificationSound:value => typeof value === 'boolean',
  autoLoadTelemetry:value => typeof value === 'boolean',
  elementColours:settingsMap(settingsColour),
  linkBorderColours:value => typeof value === 'boolean',
  softThemeAccents:value => typeof value === 'boolean',
  turboPressureReference:value => value === 'absolute' || value === 'gauge',
  measurementUnits:value => isSettingsObject(value) && Object.keys(value).length === measurementUnitKeys.length &&
    measurementUnitKeys.every(key => ['metric','imperial'].includes(value[key])),
  trainerColdTyreTemperature:settingsNumber,
  heights:settingsMap(settingsNumber), enabled:settingsList, tyres:settingsText,
  colors:settingsMap(settingsColour), speedActivations:settingsMap(value => typeof value === 'boolean'),
  smoothSummaryLines:value => typeof value === 'boolean',
  mergeSummaryBrakes:value => typeof value === 'boolean',
  mergeSummaryEngineTemperatures:value => typeof value === 'boolean',
  cornerTimeLossOpen:value => typeof value === 'boolean',
  sessionDetailsPinned:value => typeof value === 'boolean',
  deltaChannels:settingsList, chartOverlays:settingsMap(value => settingsList(value) && value.length <= 3), graphOrder:settingsList, hiddenGraphs:settingsList, hiddenSummary:settingsList,
  interfaceColour:settingsColour, interfaceColourMode:value => ['green', 'orange', 'custom'].includes(value),
  interfaceBackgroundColour:settingsColour, graphBackgroundColour:settingsColour,
  racingLineSpread:value => [1, 2, 3].includes(value),
  interfaceCornerRadius:settingsCornerRadius,
  buttonCornerRadius:settingsCornerRadius,
  textScalePercent:value => Number.isInteger(value) && value >= 75 && value <= 150,
  telemetryGraphScrollPercent:value => Number.isInteger(value) && value >= 10 && value <= 200 &&
    value % (value <= 100 ? 10 : 25) === 0,
  extraSummaryChannels:settingsList, summaryChannelOrder:settingsList, summaryChartHeights:settingsMap(settingsNumber),
  summaryHeight:settingsNumber, telemetrySidebarWidth:value => value === null || (Number.isFinite(value) && value >= 0 && value <= 100), extraGraphChannels:settingsList, telemetryNames:settingsMap(settingsText),
  telemetryDecimals:settingsMap(value => Number.isInteger(value) && value >= 0 && value <= 6)
};
const settingsFileFields = new Map([
  ['display', {...displayFields, presets:settingsMap(preset => isSettingsObject(preset) &&
    settingsList(preset.enabled) && Object.entries(preset).every(([key, value]) =>
      Object.hasOwn(displayFields, key) && displayFields[key](value))),
    colourPresets:settingsMap(validColourPreset),
    graphPresets:settingsMap(preset => isSettingsObject(preset) &&
      settingsList(preset.hiddenGraphs) && settingsList(preset.extraGraphChannels) &&
      displayFields.heights(preset.heights) && (preset.graphOrder === undefined || settingsList(preset.graphOrder)) &&
      (preset.chartOverlays === undefined || displayFields.chartOverlays(preset.chartOverlays)))}],
  ['temperatures', {hotTemperatures:temperatureMap, hotTemperaturesByClass:settingsMap(temperatureMap)}],
  ['evo-temperatures', {evoHotTemperaturesByClass:settingsMap(temperatureMap)}]
]);

function enabledGames() {
  const available = evoBetaBuild === true ? ['lmu','evo'] : ['lmu'];
  if (!Array.isArray(config.enabledGames)) return available;
  const games = available.filter(game => config.enabledGames.includes(game));
  return games.length ? games : available;
}

// Drivable LMU layouts through v1.5. Labels after the first are names used in telemetry.
const lmuElevationLayouts = [
  ['Algarve International Circuit','Portimão','Algarve International Circuit - WEC','Portimão - WEC'],
  ['Algarve International Circuit - ELMS','Portimão - ELMS'],
  ['Autodromo Enzo e Dino Ferrari','Imola','Autodromo Enzo e Dino Ferrari - WEC','Imola - WEC'],
  ['Autodromo Enzo e Dino Ferrari - ELMS','Imola - ELMS'],
  ['Autodromo Nazionale Monza','Monza','Autodromo Nazionale Monza - WEC','Monza - WEC'],
  ['Autódromo José Carlos Pace','Interlagos','Autódromo José Carlos Pace - WEC','Interlagos - WEC'],
  ['Bahrain International Circuit','Bahrain International Circuit - WEC','Bahrain - WEC'],
  ['Bahrain Endurance Circuit','Bahrain International Circuit - Endurance','Bahrain Endurance'],
  ['Bahrain Outer Circuit','Bahrain International Circuit - Outer','Bahrain Outer'],
  ['Bahrain Paddock Circuit','Bahrain International Circuit - Paddock','Bahrain Paddock'],
  ['Circuit de Barcelona-Catalunya - ELMS','Circuit de Barcelona-Catalunya','Barcelona - ELMS'],
  ['Circuit de la Sarthe','Circuit de la Sarthe - WEC','Le Mans - WEC'],
  ['Circuit de la Sarthe Mulsanne','Circuit de la Sarthe - Mulsanne','Le Mans Mulsanne'],
  ['Circuit de Spa-Francorchamps','Circuit de Spa-Francorchamps - WEC','Spa-Francorchamps - WEC'],
  ['Circuit de Spa-Francorchamps - ELMS','Spa-Francorchamps - ELMS'],
  ['Circuit de Spa-Francorchamps - Endurance','Spa-Francorchamps - Endurance'],
  ['Circuit of the Americas','Circuit of the Americas - WEC','COTA - WEC'],
  ['Circuit of the Americas National','Circuit of the Americas - National','COTA National'],
  ['Daytona International Speedway Road Course','Daytona Road Course','Daytona International Speedway - Road Course'],
  ['Fuji Speedway','Fuji Speedway - WEC','Fuji - WEC'],
  ['Fuji Speedway Classic','Fuji Speedway - Classic','Fuji Classic','Fuji Speedway No Chicane'],
  ['Grand Prix of Long Beach','Long Beach - GP','Streets of Long Beach'],
  ['Indianapolis Road Course','Indianapolis Motor Speedway Road Course','Indianapolis Motor Speedway - Road Course'],
  ['Lusail International Circuit','Lusail International Circuit - WEC','Lusail - WEC'],
  ['Lusail Short Circuit','Lusail International Circuit - Short','Lusail Short'],
  ['Michelin Raceway Road Atlanta','Road Atlanta','Michelin Raceway Road Atlanta - Road Course'],
  ['Monza Curva Grande Circuit','Autodromo Nazionale Monza - Curva Grande','Monza Curva Grande'],
  ['Paul Ricard - ELMS','Circuit Paul Ricard - ELMS'],
  ['Paul Ricard - 1A','Circuit Paul Ricard - 1A','Paul Ricard Layout 1A'],
  ['Paul Ricard - 1AV2','Circuit Paul Ricard - 1AV2','Paul Ricard Layout 1AV2','Paul Ricard - 1A-V2'],
  ['Paul Ricard - 1AV2 Short','Circuit Paul Ricard - 1AV2 Short','Paul Ricard Layout 1AV2 Short'],
  ['Paul Ricard - 3A','Circuit Paul Ricard - 3A','Paul Ricard Layout 3A'],
  ['Sebring International Raceway','Sebring International Raceway - WEC','Sebring - WEC'],
  ['Sebring School Circuit','Sebring International Raceway - School','Sebring School'],
  ['Silverstone Grand Prix Circuit - ELMS','Silverstone Grand Prix Circuit','Silverstone - ELMS'],
  ['Silverstone Grand Prix Circuit - WEC','Silverstone - WEC'],
  ['Silverstone International Circuit','Silverstone - International'],
  ['Silverstone National Circuit','Silverstone - National'],
  ['Watkins Glen International','Watkins Glen Grand Prix','Watkins Glen International - Grand Prix'],
  ['Watkins Glen Short','Watkins Glen International - Short'],
  ['WeatherTech Raceway Laguna Seca','Laguna Seca','WeatherTech Raceway Laguna Seca - Road Course']
];

function createElevationLibrary(folder, layouts) {
  const fs = require('node:fs'), path = require('node:path');
  const names = new Map(), complete = new Map(), aliases = new Map();
  const storedKey = s => s.normalize('NFC').trim().toLowerCase();
  const aliasKey = s => s.normalize('NFD').toLowerCase().replace(/\p{M}/gu,'').replace(/[^a-z0-9]+/g,' ').trim();
  const key = s => aliases.get(aliasKey(s)) ?? storedKey(s);
  const valid = s => typeof s === 'string' && s.trim() && s.length <= 64 && !/[\x00-\x1f\ufffd]/.test(s);
  const remember = s => { if (!names.has(key(s))) names.set(key(s), s.trim()); };
  for (const layout of layouts) {
    const [label,...variants] = Array.isArray(layout) ? layout : [layout];
    const id = storedKey(label);
    names.set(id,label);
    for (const name of [label,...variants]) aliases.set(aliasKey(name),id);
  }
  const filename = s => path.join(folder, require('node:crypto').createHash('sha256').update(storedKey(s)).digest('hex') + '.json');
  const gap = (a,b) => Math.hypot(a[1]-b[1],a[3]-b[3]);
  function check(profile) {
    const {game,track,lengthMeters:n,samples:a} = profile;
    if (game !== 'LMU' || !valid(track) || !(n>400 && n<50000) || !Array.isArray(a) || a.length<100 || a.length>50000) return false;
    let length=0;
    for (let i=0;i<a.length;i++) {
      const p=a[i], q=i ? a[i-1] : a[a.length-1];
      if (!Array.isArray(p) || p.length!==7 || !p.every(Number.isFinite) || !Array.isArray(q)) return false;
      const d=gap(p,q), dt=p[0]-q[0];
      if (d>30 || Math.abs(p[2]-q[2])>1+d*0.45 || (i && (dt<=0 || dt>0.36 || d>dt*125+2))) return false;
      length+=d;
    }
    return Math.abs(length/n-1)<0.04 && a.at(-1)[0]>15;
  }
  let last,active,issue='';
  function save(profile) {
    if (!check(profile)) return false;
    const id=key(profile.track);
    if (complete.has(id)) return true;
    const file=filename(profile.track);
    try {
      fs.mkdirSync(folder,{recursive:true});
      fs.writeFileSync(file+'.tmp',JSON.stringify(profile));
      fs.renameSync(file+'.tmp',file);
      remember(profile.track);
      complete.set(id,profile.track);
      issue='';
      return true;
    } catch { issue='Could not save elevation data. Check the profile folder.'; return false; }
  }
  try {
    if (fs.existsSync(folder)) for (const name of fs.readdirSync(folder)) {
      if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
      try {
        const file=path.join(folder,name);
        if (fs.statSync(file).size>8000000) continue;
        const p=JSON.parse(fs.readFileSync(file,'utf8'));
        if (check(p) && filename(p.track)===file) {
          remember(p.track);
          complete.set(key(p.track),p.track);
        }
      } catch { issue='A profile could not be read. Drive another lap to replace it.'; }
    }
  } catch { issue='Cannot read the elevation folder.'; }
  function reset() { last=active=null; }
  function feed(frame) {
    if (!Array.isArray(frame) || frame.length!==9 || !valid(frame[0]) || !frame.slice(1).every(Number.isFinite)) return reset();
    const [track,length,id,t,lap,start,x,y,z]=frame;
    if (length<=400 || length>=50000 || lap<0 || !Number.isInteger(lap) || Math.max(Math.abs(x),Math.abs(y),Math.abs(z))>1e6) return reset();
    const k=key(track);
    remember(track);
    if (complete.has(k)) return reset();
    const prev=last;
    if (prev && prev.k===k && prev.id===id && t===prev.t && lap===prev.lap) return;
    const row=[t,x,y,z,0,0,0];
    last={k,id,length,t,lap,row};
    if (!prev || prev.k!==k || prev.id!==id || Math.abs(prev.length-length)>1 ||
        t<=prev.t || t-prev.t>0.35 || gap(row,prev.row)>Math.min(30,125*(t-prev.t)+2) ||
        Math.abs(y-prev.row[2])>1+gap(row,prev.row)*0.45 || lap<prev.lap || lap>prev.lap+1) {
      active=null;
      return;
    }
    if (lap===prev.lap+1) {
      if (start<t-0.5 || start>t+0.05) { active=null; return; }
      if (active && save({game:'LMU',track:track.trim(),lengthMeters:length,samples:active.rows})) return reset();
      active={rows:[],distance:0,t};
    }
    if (!active) return;
    if (active.rows.length>=50000 || active.distance>length*1.05) { active=null; return; }
    if (active.rows.length) active.distance+=gap(row,prev.row);
    row[0]=t-active.t;
    active.rows.push(row.map(v=>Math.round(v*10000)/10000));
  }
  function status() {
    return {issue,rows:Array.from(names,([k,name])=>({name,done:complete.has(k),
      progress:last?.k!==k ? null : active ? Math.min(99,Math.floor(active.distance*100/last.length)) : -1
    })).sort((a,b)=>a.name.localeCompare(b.name))};
  }
  function profile(layout) {
    if (!valid(layout) || !complete.has(key(layout))) return undefined;
    try {
      const file = filename(complete.get(key(layout)));
      if (fs.statSync(file).size > 8_000_000) return undefined;
      const data = JSON.parse(fs.readFileSync(file,'utf8'));
      return check(data) && filename(data.track) === file && key(data.track) === key(layout)
        ? {...data,track:layout.trim()} : undefined;
    } catch { return undefined; }
  }
  return {feed,status,save,reset,profile};
}

function elevationBeta() {
  return xrViewerBetaAvailable && config.desktopBetaUpdates === true;
}
function publicSettings() {
  const {evoRecordIdentity,evoShareTrackRecords,discordWebhookEncrypted, platinumWebhookEncrypted, platinumWebhookSince, communityKeyEncrypted, communityOwnerEncrypted, trackRecordClientId, trackRecordSecretEncrypted,
    previousRecordDriver, trackRecordDriverProfiles, pendingTelemetryNoteMove, xrViewerDirectory, ...preferences} = config;
  const communityServer = preferences.communityServer ?? bundledCommunityServer;
  const communityUsesBundledKey = Boolean(bundledCommunityKey) && !communityKeyEncrypted && usesBundledCommunityKey(communityServer);
  return {...preferences,
    xrViewerBetaBuild:xrViewerBetaAvailable, xrViewerBetaAvailable:elevationBeta(),
    xrViewerName:elevationBeta() && typeof xrViewerDirectory === 'string' ? path.basename(xrViewerDirectory) : '',
    elevationBeta:elevationBeta(),
    simTelemetryBetaAvailable, windowsStartupAvailable, evoBetaBuild:evoBetaBuild === true, enabledGames:enabledGames(), communityServer, communityUsesBundledKey, shareTrackRecords:shareTrackRecords(),
    notificationSound:config.notificationSound !== false,
    downloadDesktopUpdatesInBackground:config.downloadDesktopUpdatesInBackground !== false,
    discordWebhookConfigured:Boolean(discordWebhookEncrypted ?? defaultDiscordWebhook),
    communityConfigured:Boolean(communityKeyEncrypted || communityUsesBundledKey),
    communityOwnerConfigured:Boolean(communityOwnerEncrypted), desktopUpdateSource:desktopUpdateSource(),
    desktopBetaUpdates:config.desktopBetaUpdates === true, desktopUpdatesSupported:desktopUpdatesSupported(), publicDesktopEdition:app.getName() === publicProduct};
}

async function writeSetupCopy(filename,bytes) {
  const temporary = path.join(path.dirname(filename),'.setup-' + randomUUID() + '.tmp');
  try {
    await fs.promises.writeFile(temporary,bytes,{flag:'wx'});
    // Publish the complete file without replacing an existing name, even if it appeared during the save.
    try { await fs.promises.link(temporary,filename); }
    catch (error) {
      if (!['ENOSYS','ENOTSUP','EOPNOTSUPP','EPERM'].includes(error.code)) throw error;
      await fs.promises.copyFile(temporary,filename,fs.constants.COPYFILE_EXCL);
    }
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('A setup already uses that name. Choose a new filename.');
    throw error;
  } finally {
    await fs.promises.unlink(temporary).catch(() => {});
  }
}

async function readSetupFile(filename) {
  if (path.extname(filename).toLowerCase() !== '.svm') throw new Error('Choose a Le Mans Ultimate .svm setup.');
  const stat = await fs.promises.stat(filename);
  if (!stat.isFile() || stat.size > maxSetupBytes) throw new Error('This file is too large to be a Le Mans Ultimate setup.');
  // Read the bytes without normalizing the encoding, BOM, or line endings on a round trip.
  return parseSetupBytes(filename,await fs.promises.readFile(filename));
}

function parseSetupBytes(filename,bytes) {
  if (bytes.length > maxSetupBytes) throw new Error('Setup files must be 512 KiB or smaller.');
  if (bytes.includes(0)) throw new Error('This setup is not in the expected LMU text format.');
  const raw = bytes.toString('latin1');
  let encoding = 'utf-8';
  try { new TextDecoder(encoding,{fatal:true}).decode(bytes); }
  catch { encoding = 'windows-1252'; }
  const decoder = new TextDecoder(encoding);
  const decode = value => decoder.decode(Buffer.from(value,'latin1'));
  const lines = raw.split(/(\r\n|\n|\r)/);
  const fields = new Map();
  let section = '', notes = '';
  for (let line = 0; line < lines.length; line += 2) {
    const header = /^\s*\[(\w+)\]\s*(?:\/\/.*)?$/i.exec(lines[line]);
    if (header) { section = header[1].toUpperCase(); continue; }
    if (section === 'GENERAL') {
      const note = /^\s*Notes\s*=\s*"((?:[^"\\]|\\.)*)"\s*(?:\/\/.*)?$/i.exec(lines[line]);
      if (note) notes = decode(note[1]).replace(/\\(["\\])/g,'$1').trim();
    }
    const entry = /^(\s*([\w]+Setting)\s*=\s*)(-?\d+)([ \t]*)(?:\/\/(.*))?$/i.exec(lines[line]);
    if (!section || !entry) continue;
    const [,prefix,key,index,space,comment] = entry;
    const label = comment?.trim() ? decode(comment).trim() : `Index ${index}`;
    const id = `${section}.${key}`;
    if (fields.has(id)) throw new Error('This setup contains duplicate settings.');
    fields.set(id,{line,prefix,index,space,comment,label});
  }
  const header = raw.replace(/^\xef\xbb\xbf/,'');
  const vehicleClass = /^[ \t]*VehicleClassSetting\s*=\s*"([^"]+)"/im.exec(header)?.[1];
  if (!vehicleClass || !fields.size) throw new Error('This file does not contain an LMU car setup.');
  const vehicle = /^\/\/VEH=(.+)$/im.exec(header)?.[1].trim().split(/[/\\]/);
  const upgrade = /^UpgradeSetting=(.+)$/im.exec(header)?.[1].trim();
  const bop = /^\/\/BOP=(.+)$/im.exec(header)?.[1].trim();
  const family = vehicle?.length >= 3 ? vehicle.slice(-3,-1) : undefined;
  const identity = family && upgrade ? JSON.stringify([vehicleClass.split(/\s+/).sort(),family,upgrade,bop,encoding]) : undefined;
  const model = decode(vehicleClass.split(/\s+/).find(value => value.includes('_')) ?? family?.[0] ?? vehicleClass);
  const vehicleModel = family?.[0] && decode(family[0]).replace(/[_ -]\d{4}$/,'');
  return {filename,fields,lines,identity,model,vehicleModel,vehicleClass:decode(vehicleClass),notes};
}

const setupGarageKeys = new Map(Object.entries({
  'GENERAL.VirtualEnergySetting':'VM_VIRTUAL_ENERGY', 'GENERAL.FuelSetting':'VM_FUEL_LEVEL',
  'GENERAL.CGHeightSetting':'VM_WEIGHT_VERTICAL', 'GENERAL.CGRightSetting':'VM_WEIGHT_LATERAL',
  'GENERAL.CGRearSetting':'VM_WEIGHT_DISTRIB', 'FRONTWING.FWSetting':'VM_FRONT_WING', 'REARWING.RWSetting':'VM_REAR_WING',
  'BODYAERO.WaterRadiatorSetting':'VM_WATER_RADIATOR', 'BODYAERO.OilRadiatorSetting':'VM_OIL_RADIATOR',
  'BODYAERO.BrakeDuctSetting':'VM_BRAKE_DUCTS', 'BODYAERO.BrakeDuctRearSetting':'VM_BRAKE_DUCTS_REAR',
  'CONTROLS.RearBrakeSetting':'VM_BRAKE_BALANCE', 'CONTROLS.BrakeMigrationSetting':'VM_BRAKE_MIGRATION',
  'CONTROLS.BrakePressureSetting':'VM_BRAKE_PRESSURE', 'CONTROLS.SteerLockSetting':'VM_STEER_LOCK',
  'CONTROLS.TractionControlMapSetting':'VM_TRACTIONCONTROLMAP', 'CONTROLS.TCPowerCutMapSetting':'VM_TRACTIONCONTROLPOWERCUTMAP',
  'CONTROLS.TCSlipAngleMapSetting':'VM_TRACTIONCONTROLSLIPANGLEMAP', 'CONTROLS.AntilockBrakeSystemMapSetting':'VM_ANTILOCKBRAKESYSTEMMAP',
  'ENGINE.RevLimitSetting':'VM_REV_LIMITER', 'ENGINE.EngineMixtureSetting':'VM_ENGINE_MIXTURE',
  'ENGINE.RegenerationMapSetting':'VM_REGEN_LEVEL', 'ENGINE.ElectricMotorMapSetting':'VM_ELECTRIC_MOTOR_MAP',
  'DRIVELINE.DiffPowerSetting':'VM_DIFF_POWER', 'DRIVELINE.DiffCoastSetting':'VM_DIFF_COAST',
  'DRIVELINE.DiffPreloadSetting':'VM_DIFF_PRELOAD', 'DRIVELINE.FrontDiffPowerSetting':'VM_FRONT_DIFF_POWER',
  'DRIVELINE.FrontDiffCoastSetting':'VM_FRONT_DIFF_COAST', 'DRIVELINE.FrontDiffPreloadSetting':'VM_FRONT_DIFF_PRELOAD',
  'SUSPENSION.LeftCasterSetting':'VM_LEFT_CASTER', 'SUSPENSION.RightCasterSetting':'VM_RIGHT_CASTER'
}));
for (const [corner,wheel] of Object.entries({FRONTLEFT:'FL',FRONTRIGHT:'FR',REARLEFT:'RL',REARRIGHT:'RR'})) {
  for (const [field,key] of Object.entries({Compound:'COMPOUND',Pressure:'PRESSURE',Camber:'CAMBER',BrakeDisc:'BRAKEDISC',
      Spring:'SPRING',TenderSpring:'TENDERSPRING',Packer:'PACKERS',RideHeight:'RIDEHEIGHT',SpringRubber:'SRUBBER',
      SlowBump:'SLOWBUMP',SlowRebound:'SLOWREBOUND',FastBump:'FASTBUMP',FastRebound:'FASTREBOUND'})) {
    setupGarageKeys.set(`${corner}.${field}Setting`,`WM_${key}-W_${wheel}`);
  }
}
for (const axle of ['Front','Rear']) {
  for (const [field,key] of Object.entries({WheelTrack:'WHEEL_TRACK',AntiSway:'ANTISWAY',ToeIn:'TOEIN',
      '3rdSpring':'3RD_SPRING','3rdTenderSpring':'3RD_TENDERSPRING','3rdPacker':'3RD_PACKERS',
      '3rdSlowBump':'3RD_SLOWBUMP','3rdSlowRebound':'3RD_SLOWREBOUND','3rdFastBump':'3RD_FASTBUMP','3rdFastRebound':'3RD_FASTREBOUND'})) {
    setupGarageKeys.set(`SUSPENSION.${axle}${field}Setting`,`VM_${axle.toUpperCase()}_${key}`);
  }
}
for (let number = 0; number < 4; number++) setupGarageKeys.set(`SUSPENSION.ChassisAdj0${number}Setting`,`VM_CHASSIS_ADJ_0${number}`);

function setupLabelKey(label) {
  return label.trim().toLowerCase().replace(/\s+/g,' ').replace(/\d+\.\d+/g,value => String(Number(value)));
}

function compatibleSetupSnapshots(document, snapshots) {
  return snapshots.filter(snapshot => {
    const anchors = new Set();
    for (const [id,field] of document.fields) {
      const key = setupGarageKeys.get(id);
      const reading = snapshot[key];
      if (!reading || !field.comment?.trim()) continue;
      const [minimum,maximum,value,label] = reading;
      if (maximum - minimum > 1 && String(value) === field.index && setupLabelKey(label) === setupLabelKey(field.label)) {
        anchors.add(key.replace(/-W_(?:FL|FR|RL|RR)$/,''));
      }
    }
    // Agree on several independent settings before using the recording as a garage index reference.
    return anchors.size >= 4;
  });
}

function addRecordedSetupOptions(choices, field, readings) {
  if (!readings.length) return;
  const index = Number(field.index);
  const labelKey = field.comment?.trim() ? setupLabelKey(field.label) : undefined;
  const observed = new Map();
  let lower = -Infinity, upper = Infinity;
  for (const [minimum,maximum,value,label] of readings) {
    if (!setupAllowsAdjustment({label}) || maximum - minimum > 1024 || index < minimum || index >= maximum) return;
    if (labelKey && (value === index) !== (setupLabelKey(label) === labelKey)) return;
    lower = Math.max(lower,minimum);
    upper = Math.min(upper,maximum);
    if (!observed.has(value)) observed.set(value,label);
  }
  for (let value = lower; value < upper; value++) {
    const key = String(value);
    if (choices.has(key)) continue;
    const label = observed.get(value);
    // The index is authoritative. Only write a comment if LMU actually reported the label for this index.
    choices.set(key,{index:key,label:label ?? `Index ${value}`,comment:label && /^[\x20-\x7e]+$/.test(label) ? label : undefined});
  }
}

function setupOptions(document, matchingFiles, snapshots = []) {
  const options = new Map();
  for (const [id, field] of document.fields) {
    const choices = new Map([[field.index,field]]);
    if (setupAllowsAdjustment(field)) {
      for (const sibling of matchingFiles) {
        const choice = sibling.fields.get(id);
        if (choice?.comment?.trim() && setupAllowsAdjustment(choice) && !choices.has(choice.index)) {
          choices.set(choice.index,choice);
        }
      }
      if (!setupCoupledFields.has(id)) addRecordedSetupOptions(choices,field,
        snapshots.map(snapshot => snapshot[setupGarageKeys.get(id)]).filter(Boolean));
    }
    options.set(id,choices);
  }
  return options;
}

function setupAllowsAdjustment({label}) {
  return !/^(?:N\/A|Fixed|Non-adjustable|Not Adjustable|Unavailable|Not Applicable|Locked)$/i.test(label);
}

// Keep setup editing disabled while the car-specific adjustment values are being verified.
const setupEditingEnabled = false;
const setupFilters = [{name:'Le Mans Ultimate Setup',extensions:['svm']}];
// Fuel capacity is calculated by LMU. A ratio-set change may also affect individual gear entries.
const setupCoupledFields = new Set([
  'GENERAL.FuelCapacitySetting',
  'DRIVELINE.RatioSetSetting','DRIVELINE.FinalDriveSetting','DRIVELINE.ReverseSetting',
  ...Array.from({length:7},(_,index) => 'DRIVELINE.Gear' + (index + 1) + 'Setting')
]);

function setupForViewer(document, options, entry) {
  const fields = Object.fromEntries([...document.fields].map(([id,field]) => {
    const choices = !setupCoupledFields.has(id) && options?.get(id);
    return [id,{index:field.index,label:field.label,locked:!setupAllowsAdjustment(field),options:choices
      ? [...choices.values()].sort((a,b) => Number(a.index) - Number(b.index)).map(({index,label}) => ({index,label})) : []}];
  }));
  const track = setupDocumentTrack(document,entry);
  return {id:entry?.id,filename:path.basename(document.filename),model:document.model,vehicleClass:document.vehicleClass,track,fields,notes:document.notes};
}

function setupDocumentTrack(document, entry) {
  const directory = path.dirname(document.filename);
  return entry?.track ?? (path.basename(path.dirname(directory)).toLowerCase() === 'settings' ? path.basename(directory) : undefined);
}

function lmuUserDataCandidates({lmuUserData,telemetry,results}) {
  const folders = [];
  if (lmuUserData) folders.push(lmuUserData);
  if (path.basename(telemetry ?? '').toLowerCase() === 'telemetry') folders.push(path.dirname(telemetry));
  if (path.basename(results ?? '').toLowerCase() === 'results' && path.basename(path.dirname(results)).toLowerCase() === 'log') {
    folders.push(path.dirname(path.dirname(results)));
  }
  folders.push(path.join(defaultInstallation,'UserData'));
  return [...new Set(folders)];
}

function setupDirectoryCandidates(settings) {
  if (settings.lmuSetupsFolder) return [settings.lmuSetupsFolder];
  const folders = settings.lmuUserData ? [settings.lmuUserData] : lmuUserDataCandidates(settings);
  return folders.map(folder => path.join(folder,'player','Settings'));
}

async function findSetupRoot(settings) {
  for (const candidate of setupDirectoryCandidates(settings)) {
    const root = await fs.promises.realpath(candidate).catch(() => undefined);
    if (root && (await fs.promises.stat(root).catch(() => null))?.isDirectory()) return root;
  }
}

function setupFileId(filename) {
  return createHash('sha256').update(process.platform === 'win32' ? filename.toLowerCase() : filename).digest('hex');
}

function catalogSetup(document, root) {
  if (!root) return;
  const relative = path.relative(root,document.filename);
  const components = relative.split(path.sep);
  if (!relative || path.isAbsolute(relative) || components[0] === '..') return;
  const track = components.length > 1 ? components[0] : undefined;
  return {id:setupFileId(document.filename),filename:path.basename(document.filename),model:document.model,vehicleClass:document.vehicleClass,track,
    folder:components.slice(0,-1).join(' / ')};
}

async function measureTelemetryFolder(root) {
  let bytes = 0;
  const pending = [root];
  while (pending.length) {
    const folder = pending.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(folder,{withFileTypes:true});
    } catch (error) {
      if (folder !== root && error.code === 'ENOENT') continue;
      throw error;
    }
    for (const entry of entries) {
      const filename = path.join(folder,entry.name);
      if (entry.isDirectory()) pending.push(filename);
      else if (entry.isFile()) {
        try {
          const stat = await fs.promises.lstat(filename);
          if (stat.isFile()) bytes += stat.size;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
    }
  }
  return bytes;
}

async function scanSetupDirectory(root) {
  const files = new Map();
  let skipped = 0;
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    let entries;
    try { entries = await fs.promises.readdir(directory,{withFileTypes:true}); }
    catch (error) {
      if (directory === root) throw error;
      skipped++;
      continue;
    }
    for (const entry of entries) {
      const filename = path.join(directory,entry.name);
      if (entry.isDirectory()) pending.push(filename);
      else if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.svm') {
        try {
          const document = await readSetupFile(filename);
          const item = catalogSetup(document,root);
          files.set(item.id,{filename,item});
        } catch { skipped++; }
      }
    }
  }
  return {files,skipped};
}

async function optionsForSetup(document, track) {
  const matches = [];
  if (document.identity) {
    const directory = path.dirname(document.filename);
    const files = await fs.promises.readdir(directory,{withFileTypes:true}).catch(() => []);
    for (const entry of files) {
      if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== '.svm' || entry.name === path.basename(document.filename)) continue;
      const sibling = await readSetupFile(path.join(directory,entry.name)).catch(() => undefined);
      if (sibling?.identity === document.identity) matches.push(sibling);
    }
  }
  const snapshots = track ? await matchingRecordedSetupRanges(document,track) : [];
  return setupOptions(document,matches,compatibleSetupSnapshots(document,snapshots));
}

function setupTrackKey(value) {
  const key = String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g,'');
  if (['autodromonazionalemonza','autodromonazionaledimonza'].includes(key)) return 'monza';
  if (key === 'circuitdelasarthe') return 'lemans';
  if (['algarveinternationalcircuit','autodromointernacionaldoalgarve'].includes(key)) return 'portimao';
  return key;
}

async function matchingRecordedSetupRanges(document, track) {
  const nameKey = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g,'').replace(/lmgt3/g,'gt3');
  const modelKey = value => nameKey(value).replace(/(?:gt3|gte|lmp[23])$/,'');
  const models = new Set([document.model,document.vehicleModel].map(modelKey).filter(Boolean));
  const classes = document.vehicleClass.toLowerCase().split(/\s+/);
  const carClass = classes.map(nameKey).map(value => value === 'innovative' ? 'ic' : value)
    .find(value => ['gt3','gte','hypercar','lmp2','lmp3','ic'].includes(value));
  if (!models.size || !carClass) return [];
  const lmp2Variant = classes.some(value => value.startsWith('elms')) ? 'ELMS' : 'WEC';
  const trackKey = setupTrackKey(track);
  if (!trackKey) return [];
  await activeScan?.catch(() => {});
  const paths = sessionIndex.filter(session => nameKey(session.carClass) === carClass &&
    (carClass !== 'lmp2' || session.lmp2Variant === lmp2Variant) &&
    [session.model,session.car].some(value => models.has(modelKey(value))) &&
    [session.trackName,session.trackLayout].some(value => setupTrackKey(value) === trackKey))
    .slice(0,8).map(session => session.path);
  return paths.length ? backend('setup-ranges',{paths}).catch(() => []) : [];
}

async function suggestedSetupFilename(filename,edited = true) {
  const {dir,name,ext} = path.parse(filename);
  const base = edited ? name.replace(/ - Edited(?: \d+)?$/i,'') + ' - Edited' : name;
  const names = await fs.promises.readdir(dir).catch(() => []);
  const normalize = process.platform === 'win32' ? value => value.toLowerCase() : value => value;
  const existing = new Set(names.map(normalize));
  let candidate = base + ext;
  for (let index = 2; existing.has(normalize(candidate)); index++) candidate = `${base} ${index}${ext}`;
  return path.join(dir,candidate);
}

function savedDiscordWebhook() {
  if (config.discordWebhookEncrypted === undefined && defaultDiscordWebhook) return discordWebhook(defaultDiscordWebhook);
  if (!config.discordWebhookEncrypted) throw new Error('Add a Discord webhook in Settings first.');
  let value;
  try {
    value = safeStorage.decryptString(Buffer.from(config.discordWebhookEncrypted, 'base64'));
  } catch {
    throw new Error('The saved Discord webhook could not be opened. Save it again in Settings.');
  }
  return discordWebhook(value);
}
function savedWindowPlacement(key) {
  if (key === 'main') return config.windowPositions?.main;
  if (config.rememberPopoutPlacement === false) return undefined;
  return (config.lockWindow1080p === true ? config.lockedPopoutPositions?.[key] : undefined) ??
    config.windowPositions?.[key];
}

function maximizedTaskbarOverlap(content, display, primary, displays) {
  const {bounds,workArea,scaleFactor} = display;
  const bottom = rect => rect.y + rect.height;
  let usableBottom = bottom(workArea);

  // Surround can report a full work area for the side screens. For an aligned
  // triple-screen row, use the primary taskbar height when no inset is reported.
  const aligned = displays.filter(({bounds: other}) =>
    other.y === bounds.y && other.height === bounds.height);
  if (display.id !== primary.id && aligned.length >= 3 &&
      aligned.some(other => other.id === primary.id) &&
      workArea.y === bounds.y && workArea.height === bounds.height) {
    const primaryInset = bottom(primary.bounds) - bottom(primary.workArea);
    usableBottom -= Math.round(primaryInset * primary.scaleFactor / scaleFactor);
  }
  return Math.max(0,Math.min(bottom(content),bottom(bounds)) - usableBottom);
}

function layout1080pLimits(workArea, scaleFactor = 1) {
  return {
    width:Math.min(workArea.width,Math.floor(1920 / scaleFactor)),
    height:Math.min(workArea.height,Math.floor(1080 / scaleFactor))
  };
}

function windowPlacement(key, width, height, minWidth, minHeight) {
  const bounds = savedWindowPlacement(key)?.bounds;
  const saved = bounds && ['x', 'y', 'width', 'height'].every(field => Number.isFinite(bounds[field])) &&
    bounds.width > 0 && bounds.height > 0 ? bounds : undefined;
  const display = saved ? screen.getDisplayMatching(saved) : screen.getPrimaryDisplay();
  if (key === 'main') {
    ({width,height} = layout1080pLimits(display.workArea));
    minWidth = width;
    minHeight = height;
  }
  const options = {width, height, minWidth, minHeight};
  if (!saved) return options;
  const {workArea} = display;
  options.width = Math.max(minWidth, Math.min(saved.width, workArea.width));
  options.height = Math.max(minHeight, Math.min(saved.height, workArea.height));
  options.x = Math.max(workArea.x, Math.min(saved.x, workArea.x + workArea.width - options.width));
  options.y = Math.max(workArea.y, Math.min(saved.y, workArea.y + workArea.height - options.height));
  return options;
}
function rememberWindow(key, win) {
  if (key !== 'main' && config.rememberPopoutPlacement === false) return;
  const positions = key !== 'main' && config.lockWindow1080p === true ? 'lockedPopoutPositions' : 'windowPositions';
  config[positions] = {...config[positions],
    [key]: {bounds:win.getNormalBounds(), maximized:win.isMaximized()}};
}

function backend(command, payload, decode = JSON.parse) {
  const runtime = path.join(__dirname, 'runtime', 'python.exe');
  const python = process.platform === 'win32' ? runtime : 'python3';
  return new Promise((resolve, reject) => {
    const child = execFile(python, [path.join(__dirname, 'telemetry.py'), command],
      {maxBuffer: 160 * 1024 * 1024, windowsHide: true}, (error, output, stderr) => {
        if (error) return reject(new Error(stderr.trim() || error.message));
        try { resolve(decode(output)); } catch (err) { reject(err); }
      });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}

const recentLapOutput = new Map();
const pendingLapReads = new Map();
const maxLapCacheBytes = 48 * 1024 * 1024;
let lapCacheBytes = 0;

async function lapCacheKey(command, payload) {
  try {
    const [stats, journal] = await Promise.all([
      fs.promises.stat(payload.path, {bigint:true}),
      command === 'lap' ? fs.promises.stat(payload.path + '.wal').catch(error => {
        if (error.code !== 'ENOENT') throw error;
      }) : undefined
    ]);
    if (journal || !stats.isFile()) return undefined;
    return JSON.stringify([command,payload,fileSignature(stats)]);
  } catch {
    return undefined;
  }
}

async function readTelemetryLap(command, payload, cacheable = true) {
  const key = cacheable && await lapCacheKey(command, payload);
  if (!key) return backend(command, payload);
  const cached = recentLapOutput.get(key);
  if (cached !== undefined) {
    recentLapOutput.delete(key);
    recentLapOutput.set(key, cached);
    return JSON.parse(cached);
  }
  let reading = pendingLapReads.get(key);
  if (!reading) {
    reading = backend(command, payload, output => output);
    pendingLapReads.set(key, reading);
  }
  try {
    const output = await reading;
    const data = JSON.parse(output);
    // The backend serializes this JSON as ASCII, so its length is its size in bytes.
    if (pendingLapReads.get(key) === reading && output.length <= maxLapCacheBytes) {
      while (recentLapOutput.size >= 3 || lapCacheBytes + output.length > maxLapCacheBytes) {
        const oldest = recentLapOutput.keys().next().value;
        lapCacheBytes -= recentLapOutput.get(oldest).length;
        recentLapOutput.delete(oldest);
      }
      recentLapOutput.set(key, output);
      lapCacheBytes += output.length;
    }
    return data;
  } finally {
    if (pendingLapReads.get(key) === reading) pendingLapReads.delete(key);
  }
}

function comparisonStoragePath(filename) {
  return path.join(app.getPath('userData'), 'comparison-laps', filename);
}
async function storeComparisonLap(source, migrate = false, sourceKey = source, communityRevision, sessionMode, sessionType) {
  const stats = await fs.promises.stat(source);
  const extension = path.extname(source).toLowerCase();
  if ((extension !== '.zip' && !(migrate && extension === '.csv')) || !stats.isFile() || stats.size > 200_000_000) {
    throw new Error('Choose a Total Telemetry ZIP under 200 MB.');
  }
  const storedFile = randomUUID() + extension;
  const destination = comparisonStoragePath(storedFile);
  await fs.promises.mkdir(path.dirname(destination), {recursive:true});
  try {
    await fs.promises.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
    const lap = await backend('import-comparison-lap', {path:destination});
    const entries = config.comparisonLaps ?? [];
    const previous = entries.find(item => item.path === sourceKey);
    const type = lapSessionType(sessionType);
    const entry = {...lap, path:sourceKey, storedFile, ...(communityRevision && {communityRevision}),
      ...(lapSessionMode(sessionMode) && {sessionMode}),...(type && {sessionType:type})};
    const comparisonLaps = migrate
      ? entries.map(item => item === previous ? entry : item)
      : [...entries.filter(item => item.path !== sourceKey), entry];
    const next = {...config, comparisonLaps};
    save(next);
    config = next;
    if (previous?.storedFile) {
      void fs.promises.rm(comparisonStoragePath(previous.storedFile), {force:true}).catch(() => {});
    }
  } catch (error) {
    await fs.promises.rm(destination, {force:true}).catch(() => {});
    throw error;
  }
}

const publicProduct = 'Total Telemetry';
const tprProduct = 'Total Telemetry TPR Edition';
const maxUpdateSize = 1024 * 1024 * 1024;
const updateVersionPattern = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;

function desktopUpdatesSupported() {
  return app.isPackaged && process.platform === 'win32' && [tprProduct, publicProduct].includes(app.getName());
}

function desktopUpdateSource() {
  return app.getName() === publicProduct && config.desktopUpdateSource === 'github' ? 'github' : 'community';
}

function communityUpdateEndpoint() {
  return app.getName() === publicProduct ? '/v1/public-updates' : '/v1/tpr-updates';
}
function desktopUpdateFilename(version,channel) {
  const prefix = app.getName() === publicProduct ? 'Total-Telemetry-' : 'Total-Telemetry-TPR-Edition-';
  return prefix + version + (channel === 'beta' ? '-Beta' : '') + '-Setup.exe';
}
function allowedDesktopUpdateChannel(channel,allowBeta) {
  return channel === undefined || (channel === 'beta' && allowBeta);
}
const ttGithubRepository = 'lflem29/totaltelemetry';
let cachedGithubUpdate;

async function availableGithubUpdate(signal,allowBeta = false) {
  const timeout = AbortSignal.timeout(20_000);
  const releasesPath = allowBeta ? '/releases?per_page=30' : '/releases/latest';
  const response = await fetch('https://api.github.com/repos/' + ttGithubRepository + releasesPath,{
    headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'Total-Telemetry'},
    redirect:'error',signal:signal ? AbortSignal.any([signal,timeout]) : timeout
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404) return null;
    if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') {
      throw new Error('GitHub rate limited update checks. Try again later.');
    }
    throw new Error('GitHub could not check for updates (HTTP ' + response.status + ').');
  }
  const data = JSON.parse((await readCommunityBody(response,allowBeta ? 2 * 1024 * 1024 : 512 * 1024)).toString('utf8'));
  const releases = allowBeta && Array.isArray(data) ? data : [data];
  const newest = releases.flatMap(release => {
    const match = /^v(\d{1,9}\.\d{1,9}\.\d{1,9})(-beta)?$/.exec(release?.tag_name ?? '');
    if (!match || release.draft || Boolean(match[2]) !== Boolean(release.prerelease) ||
        (!allowBeta && match[2]) || meetsMinimumGameVersion(app.getVersion(),match[1])) return [];
    const version = match[1];
    const channel = match[2] ? 'beta' : undefined;
    const filename = desktopUpdateFilename(version,channel);
    const asset = Array.isArray(release.assets) && release.assets.find(item => item?.name === filename && item.state === 'uploaded');
    return asset ? [{release,version,channel,filename,asset}] : [];
  }).sort((a,b) => b.version.localeCompare(a.version,'en',{numeric:true}) || Number(Boolean(a.channel)) - Number(Boolean(b.channel)))[0];
  if (!newest) return null;
  const {release,version,channel,filename,asset} = newest;
  const sha256 = /^sha256:([a-f0-9]{64})$/i.exec(asset.digest)?.[1] ??
    /^SHA-256:[ \t]*`?([a-f0-9]{64})`?[ \t]*$/im.exec(release.body ?? '')?.[1];
  if (!sha256 || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > maxUpdateSize) {
    throw new Error('The GitHub release is missing valid installer verification details.');
  }
  return {version,filename,sha256:sha256.toLowerCase(),size:asset.size,...(channel && {channel})};
}

function checkGithubDesktopUpdate(allowBeta) {
  const now = Date.now();
  // Focus and background timers can both request checks. Share those requests on GitHub’s anonymous quota.
  if (!cachedGithubUpdate || cachedGithubUpdate.allowBeta !== allowBeta || now - cachedGithubUpdate.checkedAt >= 120_000) {
    const check = availableGithubUpdate(undefined,allowBeta).catch(error => {
      if (cachedGithubUpdate?.check === check) cachedGithubUpdate = undefined;
      throw error;
    });
    cachedGithubUpdate = {check,allowBeta,checkedAt:now};
  }
  return cachedGithubUpdate.check;
}

async function fetchGithubInstaller(update,signal,headers) {
  const tag = 'v' + update.version + (update.channel === 'beta' ? '-beta' : '');
  const url = 'https://github.com/' + ttGithubRepository + '/releases/download/' + tag + '/' + update.filename;
  const response = await fetch(url,{redirect:'manual',signal,headers});
  if (![301,302,303,307,308].includes(response.status)) return response;
  const location = response.headers.get('location');
  await response.body?.cancel();
  const destination = location && URL.parse(location);
  if (!destination || destination.username || destination.password ||
      !['https://release-assets.githubusercontent.com','https://objects.githubusercontent.com'].includes(destination.origin)) {
    throw new Error('GitHub returned an unexpected installer download location.');
  }
  return fetch(destination,{redirect:'error',signal,headers});
}

function requireCompatibleUpdateServer(serverVersion,minimum) {
  if (typeof minimum !== 'string' || !updateVersionPattern.test(minimum)) {
    throw new Error('Update the Community Server before installing this desktop update. Its compatibility could not be verified.');
  }
  if (typeof serverVersion !== 'string' || !updateVersionPattern.test(serverVersion) || !meetsMinimumGameVersion(serverVersion,minimum)) {
    throw new Error('Update the Community Server to v' + minimum + ' before installing this desktop update.');
  }
}

async function availableCommunityUpdate(server,signal,allowBeta = false) {
  if (!trustedUpdateTransport(server)) throw new Error('Use HTTPS in Community Server settings to check for remote updates.');
  const timeout = AbortSignal.timeout(20_000);
  const endpoint = communityUpdateEndpoint() + (allowBeta ? '?channel=beta' : '');
  const response = await fetch(server.origin + endpoint,{
    headers:{Authorization:'Bearer ' + server.token},redirect:'error',signal:signal ? AbortSignal.any([signal,timeout]) : timeout
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404) return null;
    throw new Error('The Community Server could not check for updates (HTTP ' + response.status + ').');
  }
  const {update,blocked,serverVersion} = JSON.parse((await readCommunityBody(response,8192)).toString('utf8'));
  if (update === null) {
    if (updateVersionPattern.test(blocked?.version ?? '') && !meetsMinimumGameVersion(app.getVersion(),blocked.version)) {
      requireCompatibleUpdateServer(serverVersion,blocked.minimumServerVersion);
    }
    return null;
  }
  if (!updateVersionPattern.test(update?.version ?? '') ||
      !allowedDesktopUpdateChannel(update.channel,allowBeta) ||
      update.filename !== desktopUpdateFilename(update.version,update.channel) ||
      !/^[a-f0-9]{64}$/.test(update.sha256 ?? '') ||
      !Number.isSafeInteger(update.size) || update.size <= 0 || update.size > maxUpdateSize) {
    throw new Error('The Community Server returned invalid update information.');
  }
  if (meetsMinimumGameVersion(app.getVersion(),update.version)) return null;
  requireCompatibleUpdateServer(serverVersion,update.minimumServerVersion);
  return update;
}

const automaticUpdatePaused = new Error('Automatic update download paused.');

async function downloadDesktopUpdate(server,update,installer,progress,signal,resume = false) {
  const inactivity = new AbortController();
  const timeout = AbortSignal.timeout(20 * 60_000);
  const downloadSignal = AbortSignal.any([inactivity.signal,timeout,...(signal ? [signal] : [])]);
  const resetInactivityTimer = () => {
    clearTimeout(inactivityTimer);
    inactivityTimer = setTimeout(() => {
      inactivity.abort(new Error('The download stalled. No installer data arrived for 60 seconds.'));
    },60_000);
  };
  let inactivityTimer;
  try {
    resetInactivityTimer();
    const existing = resume ? await fs.promises.stat(installer).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    }) : undefined;
    let downloaded = existing?.size ?? 0;
    if (downloaded >= update.size) downloaded = 0;
    const range = downloaded ? {Range:'bytes=' + downloaded + '-'} : {};
    const updatePath = communityUpdateEndpoint() + '/' + update.filename + (update.channel === 'beta' ? '?channel=beta' : '');
    const response = server ? await fetch(server.origin + updatePath,{
      headers:{Authorization:'Bearer ' + server.token,...range},redirect:'error',signal:downloadSignal
    }) : await fetchGithubInstaller(update,downloadSignal,range);
    // Servers that ignore Range send the whole installer with status 200.
    const append = downloaded > 0 && response.status === 206;
    if (!append) downloaded = 0;
    if (server && response.status === 409) {
      const {blocked,serverVersion} = JSON.parse((await readCommunityBody(response,8192)).toString('utf8'));
      requireCompatibleUpdateServer(serverVersion,blocked?.minimumServerVersion);
    }
    const length = response.headers.get('content-length');
    const contentRange = 'bytes ' + downloaded + '-' + (update.size - 1) + '/' + update.size;
    if (!(response.status === 200 || append && response.headers.get('content-range') === contentRange) ||
        !response.body || ((server || length !== null) && Number(length) !== update.size - downloaded)) {
      await response.body?.cancel();
      throw new Error('The installer is unavailable or changed. Check for updates again.');
    }
    if (server) {
      try {
        requireCompatibleUpdateServer(response.headers.get('x-tt-server-version'),response.headers.get('x-tt-minimum-server-version'));
      } catch (error) {
        await response.body.cancel();
        throw error;
      }
    }
    const hash = createHash('sha256');
    if (append) {
      for await (const chunk of fs.createReadStream(installer,{signal:downloadSignal})) hash.update(chunk);
    }
    const file = await fs.promises.open(installer,append ? 'a' : resume ? 'w' : 'wx');
    let lastPercent = Math.floor(downloaded * 100 / update.size);
    progress(lastPercent);
    try {
      for await (const chunk of response.body) {
        if (!chunk.byteLength) continue;
        resetInactivityTimer();
        downloaded += chunk.byteLength;
        if (downloaded > update.size) throw new Error('The download exceeded the expected installer size.');
        hash.update(chunk);
        await file.writeFile(chunk);
        const percent = Math.floor(downloaded * 100 / update.size);
        if (percent !== lastPercent) progress(lastPercent = percent);
      }
    } finally {
      clearTimeout(inactivityTimer);
      await file.close();
    }
    downloadSignal.throwIfAborted();
    if (downloaded !== update.size || hash.digest('hex') !== update.sha256) {
      throw new Error('The installer failed verification. Check for updates and try again.');
    }
  } catch (error) {
    if (!resume || signal?.reason !== automaticUpdatePaused) await fs.promises.rm(installer,{force:true}).catch(() => {});
    if (timeout.aborted && error === timeout.reason) throw new Error('The download exceeded the 20-minute time limit.');
    throw inactivity.signal.reason ?? error;
  } finally {
    clearTimeout(inactivityTimer);
  }
}

async function launchDesktopUpdate(installer,directory,update,progress,signal) {
  const log = path.join(app.getPath('userData'),'last-update.log');
  const ready = path.join(directory,'ready');
  await fs.promises.writeFile(log,new Date().toISOString() + ' Starting Windows update to ' + update.version + '\n');
  signal?.throwIfAborted();
  progress(100,'installing');
  const child = spawn(installer,['/S'],{
    cwd:directory,detached:true,windowsHide:true,stdio:'ignore',env:{...process.env,
      TT_UPDATE_PID:String(process.pid),TT_UPDATE_READY:ready,TT_UPDATE_LOG:log,
      TT_UPDATE_INSTALL_DIR:path.dirname(process.execPath)}
  });
  try {
    await once(child,'spawn');
  } catch (error) {
    await fs.promises.appendFile(log,'Could not launch the installer: ' + error.message + '\n');
    throw new Error('Could not launch the Windows installer. See ' + log + ' for details.');
  }
  const deadline = Date.now() + 45_000;
  while (true) {
    if (child.exitCode !== null || child.signalCode || Date.now() >= deadline) {
      const result = child.exitCode !== null ? 'Installer exited with code ' + child.exitCode :
        child.signalCode ? 'Installer exited with signal ' + child.signalCode : 'Timed out waiting for the installer';
      if (child.exitCode === null && !child.signalCode) child.kill();
      await fs.promises.appendFile(log,result + ' before signalling readiness.\n');
      throw new Error('The Windows installer did not start. See ' + log + ' for details.');
    }
    if (await fs.promises.readFile(ready,'utf8').catch(() => '') === 'ready') break;
    await new Promise(resolve => setTimeout(resolve,100));
  }
  child.unref();
}

function validStagedDesktopUpdate(entry) {
  const update = entry?.update;
  return ['community','github'].includes(entry?.source) && typeof entry.origin === 'string' &&
    updateVersionPattern.test(update?.version ?? '') && !meetsMinimumGameVersion(app.getVersion(),update.version) &&
    allowedDesktopUpdateChannel(update.channel,config.desktopBetaUpdates === true) &&
    update.filename === desktopUpdateFilename(update.version,update.channel) &&
    /^[a-f0-9]{64}$/.test(update.sha256 ?? '') &&
    Number.isSafeInteger(update.size) && update.size > 0 && update.size <= maxUpdateSize;
}

async function verifyStagedDesktopInstaller(installer,update,signal) {
  const stat = await fs.promises.lstat(installer).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!stat?.isFile() || stat.size !== update.size) return false;
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(installer,{signal})) hash.update(chunk);
  return hash.digest('hex') === update.sha256;
}

function cleanUpTprUpdate() {
  const ready = process.env.TT_UPDATE_READY;
  delete process.env.TT_UPDATE_READY;
  delete process.env.TT_UPDATE_PID;
  delete process.env.TT_UPDATE_LOG;
  delete process.env.TT_UPDATE_INSTALL_DIR;
  if (process.platform !== 'win32' || !ready || path.basename(ready) !== 'ready') return;
  const directory = path.dirname(ready);
  if (path.relative(os.tmpdir(),path.dirname(directory)) !== '' ||
      !/^tt-tpr-update-[a-z0-9]+$/i.test(path.basename(directory))) return;
  setTimeout(() => {
    fs.promises.rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:500}).catch(() => {});
  },5000).unref();
}

const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();

if (primaryInstance) app.whenReady().then(async () => {
  cleanUpTprUpdate();
  fs.mkdirSync(app.getPath('userData'), {recursive: true});
  configPath = path.join(app.getPath('userData'), 'settings.json');
  let migratedBackgroundActivity = false, removedPausedGreyscale = false, removedLapTimingAnnouncement = false, removedLiveEvents = false, splitLegacyAnnouncements = false;
  let migratedControllerProfiles = false, migratedEngineerProfiles = false;
  const savedSettings = readSavedSettings();
  if (savedSettings) {
    const {allowBackgroundActivity,simTelemetryBeta,greyscaleWhenPaused,liveEngineerLapTiming,liveAnnouncementsEnabled,...saved} = savedSettings;
    removedPausedGreyscale = greyscaleWhenPaused !== undefined;
    removedLapTimingAnnouncement = liveEngineerLapTiming !== undefined;
    if (typeof liveAnnouncementsEnabled === 'boolean') {
      splitLegacyAnnouncements = true;
      if (typeof saved.communityRecordAnnouncements !== 'boolean') {
        saved.communityRecordAnnouncements = liveAnnouncementsEnabled;
        if (!liveAnnouncementsEnabled) saved.simTelemetryAnnouncement = false;
      }
    }
    migratedControllerProfiles = Object.hasOwn(saved,'engineerControllerBindings') || Object.hasOwn(saved,'engineerControllerButtonNames');
    saved.engineerControllerProfiles = controllerProfilesFromSettings(saved);
    delete saved.engineerControllerBindings;
    delete saved.engineerControllerButtonNames;
    for (const options of [saved,...(Array.isArray(saved.liveEventCustomPresets)
      ? saved.liveEventCustomPresets.map(preset => preset?.options).filter(isSettingsObject) : [])]) {
      if (isSettingsObject(options.liveEventOverrides)) {
        for (const id of ['saving-target','time-request','trophy-change','start','blue-flag','pressure-behind','finish','position-change','race-position','tyre-wear-milestone','closing-car']) {
          if (!Object.hasOwn(options.liveEventOverrides,id)) continue;
          delete options.liveEventOverrides[id];
          removedLiveEvents = true;
        }
      }
      for (const key of ['communityTrophyAnnouncements','engineerBlueFlag','engineerClosingCountdown','engineerClosingCountdownTicks']) {
        if (!Object.hasOwn(options,key)) continue;
        delete options[key];
        removedLiveEvents = true;
      }
      if (Object.hasOwn(options,'liveEngineerLapTiming')) {
        delete options.liveEngineerLapTiming;
        removedLapTimingAnnouncement = true;
      }
      if (isSettingsObject(options.liveEventOverrides) && Object.hasOwn(options.liveEventOverrides,'lap-timing')) {
        delete options.liveEventOverrides['lap-timing'];
        removedLapTimingAnnouncement = true;
      }
    }
    if (Array.isArray(saved.liveEventCustomPresets)) {
      const defaults = liveEventPresetSettings(liveEventMinimal);
      saved.liveEventCustomPresets = saved.liveEventCustomPresets.map(preset =>
        isSettingsObject(preset?.options) ? {...preset,options:{...defaults,...preset.options}} : preset);
    }
    migratedEngineerProfiles = liveEngineerGames.some(game => !isSettingsObject(saved.liveEngineerProfiles?.[game]));
    // Built-in presets from before the battery alert was enabled by default stored an explicit false.
    const legacyPreset = saved.liveEventPresetSelection;
    const usingBuiltInPreset = legacyPreset === undefined ||
      typeof legacyPreset === 'string' && legacyPreset.startsWith('built:') && Object.hasOwn(liveEventPresets,legacyPreset.slice(6));
    if (!isSettingsObject(saved.liveEngineerProfiles?.lmu) && usingBuiltInPreset && saved.liveEventPresetEdited !== true &&
        saved.liveEventOverrides?.['battery-low']?.enabled === false) {
      saved.liveEventOverrides['battery-low'].enabled = true;
    }
    saved.liveEngineerProfiles = engineerProfilesFromSettings(saved);
    for (const key of [...liveEngineerBooleanKeys,...Object.keys(engineerEventLimits),'engineerAdjustmentMode',
      'liveEventCustomPresets','liveEventPresetSelection','liveEventPresetEdited']) {
      if (!Object.hasOwn(saved,key)) continue;
      delete saved[key];
      migratedEngineerProfiles = true;
    }
    if (isSettingsObject(saved.liveEventOverrides)) {
      saved.liveEventOverrides = Object.fromEntries(Object.entries(saved.liveEventOverrides)
        .filter(([id]) => liveEventIndependentAnnouncements.includes(id)));
    }
    const previousMode = saved.backgroundActivityMode;
    const backgroundActivityMode = previousMode === 'off' ? 'off' :
      previousMode === 'always' || previousMode === 'driving-aware' ||
      allowBackgroundActivity === true || simTelemetryBeta === true ? 'driving-aware' : 'off';
    migratedBackgroundActivity = previousMode !== backgroundActivityMode ||
      allowBackgroundActivity !== undefined || simTelemetryBeta !== undefined;
    config = {...liveSettingsDefaults,...saved,backgroundActivityMode};
  }
  const resetSessionRowAction = config.sessionRowDefaultVersion !== 1;
  if (resetSessionRowAction) {
    config.sessionRowAction = 'load';
    config.sessionRowDefaultVersion = 1;
  }
  const resetTelemetryOnly = config.showTelemetryOnly === true;
  if (resetTelemetryOnly) config.showTelemetryOnly = false;
  const resetLegacyTextScale = config.textScaleBaseline !== 90;
  if (resetLegacyTextScale) {
    // The old 90% scale is now the renderer's 100% default.
    delete config.textScalePercent;
    config.textScaleBaseline = 90;
  }
  const resetBrakeThresholds = config.brakeThresholdDefaultsVersion !== 1;
  if (resetBrakeThresholds) {
    if (config.hotTemperatures) delete config.hotTemperatures.brakes;
    for (const thresholds of Object.values(config.hotTemperaturesByClass ?? {})) {
      if (thresholds) delete thresholds.brakes;
    }
    config.brakeThresholdDefaultsVersion = 1;
  }
  const savedCommunity = config.communityServer;
  const applyTprDefaults = app.getName() === tprProduct && !config.tprHttpsDefaultsApplied;
  if (applyTprDefaults) {
    const savedHost = savedCommunity?.host?.toLowerCase();
    const previousTprAddress = savedHost === originalCommunityServer.host.toLowerCase() ||
      savedHost === bundledCommunityServer.host.toLowerCase();
    if (savedCommunity && !savedCommunity.https && previousTprAddress && savedCommunity.port === originalCommunityServer.port) {
      config.communityServer = {...bundledCommunityServer};
    }
    config.tprHttpsDefaultsApplied = true;
  }
  try {
    recoverTelemetryNoteMove();
    if (applyTprDefaults || settingsRecoveryNotice || migratedBackgroundActivity || migratedControllerProfiles ||
        migratedEngineerProfiles || removedPausedGreyscale || removedLapTimingAnnouncement || removedLiveEvents ||
        splitLegacyAnnouncements || resetLegacyTextScale || resetBrakeThresholds || resetTelemetryOnly || resetSessionRowAction) {
      save();
    } else if (lastSavedSettingsText && !fs.existsSync(configPath + '.bak')) {
      writeSettingsDocument(configPath + '.bak',lastSavedSettingsText);
    }
  } catch (error) {
    if (!settingsRecoveryNotice) settingsRecoveryNotice = 'Settings could not be saved at startup. ' + error.message;
  }
  const mainPlacement = () => windowPlacement('main');
  const startMinimised = windowsStartupAvailable && process.argv.includes(startMinimisedArg);
  let waitingForStartupRestore = startMinimised;
  const win = new BrowserWindow({
    ...mainPlacement(), show:!startMinimised,
    icon: windowIcon,
    title: app.getName() + ' · v' + app.getVersion(), backgroundColor: '#101513',
    webPreferences: {preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true,
      autoplayPolicy: 'no-user-gesture-required'}
  });
  win.on('page-title-updated', event => event.preventDefault());
  Menu.setApplicationMenu(null);
  const popouts = new Map();
  const hiddenPopouts = new Set();
  let tray, simMonitor, monitorRetryTimer, monitorRetryDelay = 1000;
  const watchLmuFolders = () => watchFolders(win,windowFocus,() => simMonitor?.recordingChanged());
  const liveVoice = createLiveVoice(path.join(app.getPath('userData'),'announcement-voices'),
    voice => sendSimTelemetry('live-voice-unavailable',voice));
  let quitting = false;
  let evoLivePresence, evoLiveConnection;
  let evoLiveQueue = Promise.resolve();

  function restoreFromTray() {
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    for (const child of hiddenPopouts) {
      if (!child.isDestroyed()) child.showInactive();
    }
    hiddenPopouts.clear();
    win.focus();
  }

  app.on('second-instance',(_,argv) => {
    if (!argv?.includes(startMinimisedArg)) restoreFromTray();
  });
  app.on('before-quit', () => { quitting = true; endControllerCapture(); reconcileEvoLiveTiming(); liveVoice.stop(); });

  function windowsStartupOptions() {
    return {name:app.getName(),path:'"' + process.execPath + '"',args:[startMinimisedArg]};
  }

  ipcMain.handle('windows-startup', ({sender,senderFrame},enabled) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame || !windowsStartupAvailable ||
        (enabled !== undefined && typeof enabled !== 'boolean')) return null;
    const options = windowsStartupOptions();
    if (enabled !== undefined) app.setLoginItemSettings({...options,openAtLogin:enabled});
    return app.getLoginItemSettings(options).launchItems.some(item =>
      item.name === options.name && item.scope === 'user' && item.enabled);
  });

  ipcMain.handle('prepare-live-voice', async ({sender,senderFrame},voice) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame ||
        !simTelemetryBetaAvailable || voice !== (config.announcementVoice ?? 'scottish') ||
        !liveVoice.available()) return false;
    await liveVoice.prepare(voice);
    return true;
  });
  ipcMain.handle('speak-live-voice', ({sender,senderFrame},voice,text) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame ||
        voice !== (config.announcementVoice ?? 'scottish')) return null;
    return liveVoice.speak(voice,text);
  });

  const trayAssets = simTelemetryBetaAvailable && {
    normal:nativeImage.createFromPath(path.join(__dirname,'telemetry-tray.png')),
    driving:nativeImage.createFromPath(path.join(__dirname,'telemetry-tray-driving.png')),
    overlay:nativeImage.createFromPath(path.join(__dirname,'telemetry-driving-overlay.png'))
  };

  function sendSimTelemetry(channel,value) {
    if (!win.isDestroyed() && !win.webContents.isLoadingMainFrame()) win.webContents.send(channel,value);
  }

  let stopControllerProbe, controllerCaptureTimer, testingControllerInputs = false, observingControllerInputs = false;
  let controllerProbeRetry;
  let controllerProbeRetryDelay = 1000;
  let foregroundControllerGame, controllerSetupGame, controllerGame, controllerSessionGame, controllerCaptureDevice;
  let controllerDevices = [];
  const engineerInfo = new Map();
  const damageAnnouncements = createDamageAnnouncements((game,damage) => {
    if (!quitting && config.backgroundActivityMode === 'driving-aware' &&
        config.liveEngineerFeedbackEnabled !== false && enabledGames().includes(game)) {
      sendSimTelemetry('engineer-damage-announcement',{game,damage});
    }
  });
  const stintAnnouncements = createStintAnnouncements((kind,info,game) => {
    if (config.liveEngineerFeedbackEnabled === true && config.backgroundActivityMode === 'driving-aware') {
      sendSimTelemetry('engineer-stint-announcement',{game,kind,info});
    }
  });
  let sectorReportingOverride;
  const lapReportingOverrides = new Map();
  const sectorReporting = () => {
    const entry = config.liveEngineerProfiles.lmu.liveEventOverrides['sector-toggle'];
    return entry?.enabled === false ? 'off' : sectorReportingOverride ?? sectorReportingStartMode(entry);
  };
  const lapReporting = game => lapReportingEnabled(config.liveEngineerProfiles[game].liveEventOverrides,lapReportingOverrides.get(game));
  function resetLapReporting(game) {
    if (lapReportingOverrides.delete(game)) sendSimTelemetry('engineer-controller-action',{game});
  }
  function controllerSetupFocused() {
    const setup = popouts.get('events');
    return Boolean(setup && setup === BrowserWindow.getFocusedWindow());
  }

  function syncControllerGame() {
    let game;
    if (stopControllerProbe) {
      const focused = BrowserWindow.getFocusedWindow();
      const games = enabledGames();
      const setup = controllerSetupFocused() && games.includes(controllerSetupGame) ? controllerSetupGame : undefined;
      const foreground = !focused && games.includes(foregroundControllerGame) ? foregroundControllerGame : undefined;
      const sessions = games.filter(game =>
        ['driving','pits','garage','waiting-player','waiting-location','paused','finished'].includes(simMonitor?.state(game)));
      const driving = sessions.filter(game => simMonitor.state(game) === 'driving');
      const active = driving.length ? driving : sessions;
      const previous = games.includes(controllerSessionGame) ? controllerSessionGame : undefined;
      const interrupted = previous && ['disconnected','unreadable'].includes(simMonitor?.state(previous));
      controllerSessionGame = foreground ?? (active.includes(previous) ? previous : active[0]) ??
        (interrupted ? previous : undefined);
      game = setup ?? controllerSessionGame;
    } else {
      controllerSessionGame = undefined;
    }
    if (game !== controllerGame) {
      controllerGame = game;
      controllerGestures.cancel();
    }
    return game;
  }
  const controllerGestures = createControllerGestures(action => {
    const game = syncControllerGame();
    if (config.backgroundActivityMode !== 'driving-aware' || config.liveEngineerFeedbackEnabled === false ||
        quitting || !game || !controllerActionSupportsGame(action,game)) return;
    const reading = engineerInfo.get(game);
    const info = reading && Date.now() - reading.at < 3500 ? reading.info : undefined;
    const overrides = config.liveEngineerProfiles[game].liveEventOverrides;
    if (action === 'sector-toggle') {
      if (overrides['sector-toggle']?.enabled === false) return;
      sectorReportingOverride = sectorReportingModes[(sectorReportingModes.indexOf(sectorReporting()) + 1) % sectorReportingModes.length];
    }
    if (action === 'lap-toggle') {
      if (overrides['lap-toggle']?.enabled === false) return;
      lapReportingOverrides.set(game,!lapReporting(game));
    }
    sendSimTelemetry('engineer-controller-action',{action,game,info,sectorReporting:sectorReporting(),lapReportingOverride:lapReportingOverrides.get(game)});
  });

  function refreshControllerProbe() {
    const bindings = enabledGames().flatMap(game => config.engineerControllerProfiles[game].bindings);
    const needed = simTelemetryBetaAvailable && !quitting && !closingWindow &&
      (controllerCaptureTimer || testingControllerInputs || observingControllerInputs || (config.backgroundActivityMode === 'driving-aware' &&
        config.liveEngineerFeedbackEnabled !== false && bindings.some(binding => binding.single || binding.double)));
    simMonitor?.setBrakeSampling?.(config.liveEngineerFeedbackEnabled === true &&
      config.backgroundActivityMode === 'driving-aware' &&
      (enabledGames().some(game => {
        const overrides = config.liveEngineerProfiles[game].liveEventOverrides;
        return overrides['brake-temp-warning']?.enabled === true || overrides['brake-warmup']?.enabled === true;
      }) ||
        bindings.some(binding => [binding.single,binding.double].includes('braking-temperatures'))));
    if (!needed) {
      clearTimeout(controllerProbeRetry);
      controllerProbeRetry = undefined;
      controllerProbeRetryDelay = 1000;
      const stop = stopControllerProbe;
      stopControllerProbe = undefined;
      controllerDevices = [];
      foregroundControllerGame = undefined;
      stop?.();
      controllerGestures.cancel();
      syncControllerGame();
    } else if (!stopControllerProbe && !controllerProbeRetry) {
      const startedAt = Date.now();
      const stop = stopControllerProbe = startControllerProbe(path.join(__dirname,'runtime','python.exe'),press => {
        if (stopControllerProbe !== stop || !press) return;
        if (Object.hasOwn(press,'foregroundGame')) {
          foregroundControllerGame = press.foregroundGame;
          syncControllerGame();
          return;
        }
        if (Array.isArray(press.controllerDevices)) {
          controllerDevices = press.controllerDevices.filter(item =>
            directInputController(item?.device) && typeof item.name === 'string' && item.name.length <= 32);
          if (observingControllerInputs) sendSimTelemetry('engineer-controller-devices',controllerDevices);
          return;
        }
        const {device,name,button} = press;
        if (!validControllerBindings([{device,name,button,single:'range',double:''}],'lmu')) return;
        if (controllerCaptureTimer) {
          if (!controllerCaptureDevice || controllerCaptureDevice === device) endControllerCapture({device,name,button});
          return;
        }
        const game = syncControllerGame();
        const binding = config.engineerControllerProfiles[game]?.bindings.find(item => item.device === device && item.button === button);
        const testing = testingControllerInputs && controllerSetupFocused();
        if (testing || observingControllerInputs && binding) {
          sendSimTelemetry('engineer-controller-press',{device,name,button});
        }
        if ((binding?.single || binding?.double) && !testing && config.backgroundActivityMode === 'driving-aware') {
          controllerGestures.press(controllerButtonKey(binding),binding);
        }
      },error => {
        if (stopControllerProbe !== stop) return;
        stopControllerProbe = undefined;
        controllerDevices = [];
        foregroundControllerGame = undefined;
        stop();
        controllerGestures.cancel();
        syncControllerGame();
        clearTimeout(controllerCaptureTimer);
        controllerCaptureTimer = undefined;
        controllerCaptureDevice = undefined;
        if (observingControllerInputs) sendSimTelemetry('engineer-controller-devices',controllerDevices);
        sendSimTelemetry('engineer-controller-capture',{error:'Could not read Windows controller buttons.'});
        logRenderIssue('Controller input stopped' + (error instanceof Error ? ' (' + error.message + ')' : ''));
        if (Date.now() - startedAt >= 30000) controllerProbeRetryDelay = 1000;
        controllerProbeRetry = setTimeout(() => {
          controllerProbeRetry = undefined;
          refreshControllerProbe();
        },controllerProbeRetryDelay);
        controllerProbeRetry.unref();
        controllerProbeRetryDelay = Math.min(15000,controllerProbeRetryDelay * 2);
      });
    }
  }

  function endControllerCapture(result) {
    clearTimeout(controllerCaptureTimer);
    controllerCaptureTimer = undefined;
    controllerCaptureDevice = undefined;
    if (result) sendSimTelemetry('engineer-controller-capture',result);
    refreshControllerProbe();
  }

  ipcMain.handle('engineer-controller-test',({sender,senderFrame},enabled,observe,game) => {
    if (!simTelemetryBetaAvailable || sender !== win.webContents || senderFrame !== sender.mainFrame) return false;
    testingControllerInputs = enabled === true;
    observingControllerInputs = observe === true;
    controllerSetupGame = observingControllerInputs && enabledGames().includes(game) ? game : undefined;
    if (observingControllerInputs) sendSimTelemetry('engineer-controller-devices',controllerDevices);
    controllerGestures.cancel();
    syncControllerGame();
    refreshControllerProbe();
    return true;
  });
  ipcMain.handle('engineer-controller-capture',({sender,senderFrame},armed,device) => {
    if (!simTelemetryBetaAvailable || sender !== win.webContents || senderFrame !== sender.mainFrame) return false;
    if (device && !directInputController(device)) return false;
    endControllerCapture();
    if (armed === true) {
      controllerGestures.cancel();
      controllerCaptureDevice = device;
      const error = device ? 'No input from the selected controller. Check that it is connected and sending button presses.' :
        'No controller button or POV direction was detected.';
      controllerCaptureTimer = setTimeout(() => endControllerCapture({error}),20_000);
      refreshControllerProbe();
    }
    return true;
  });

  function queueEvoLiveTiming(task) {
    evoLiveQueue = evoLiveQueue.then(task).catch(() => undefined);
    return evoLiveQueue;
  }

  async function requestEvoLiveTiming(connection,body) {
    const {server,identity} = connection;
    const response = await fetch(server.origin + '/v1/evo/live-timing',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(1800),
      headers:{Authorization:'Bearer ' + server.token,'Content-Type':'application/json',
        'x-tt-record-client':identity.client,'x-tt-record-secret':identity.secret},
      body:JSON.stringify({...body,run:connection.run})
    });
    if (!response.ok) await response.body?.cancel();
    return response;
  }

  function sendEvoLiveTiming(connection,lap) {
    if (Date.now() < (connection.retryAfter ?? 0)) return;
    return queueEvoLiveTiming(async () => {
      if (connection !== evoLiveConnection || shareTrackRecords() !== true ||
          Date.now() < (connection.retryAfter ?? 0)) return;
      const body = {presence:connection.presence,...(lap && {lap:{number:lap.number,timeMs:lap.timeMs}})};
      try {
        let response = await requestEvoLiveTiming(connection,body);
        if (response.status === 428) {
          // Register the installation using the existing identity handshake, without submitting records.
          const {server,identity,driver} = connection;
          const registration = await communityFetch(server,'',{
            method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({...identity,driver,epoch:null,cursor:0,records:[]})
          },'/v1/evo/track-records');
          await discardCommunityBody(registration);
          if (connection !== evoLiveConnection || shareTrackRecords() !== true) return;
          response = await requestEvoLiveTiming(connection,body);
        }
        if (!response.ok) {
          connection.retryAfter = Date.now() + 45_000;
          return;
        }
        const result = JSON.parse((await readCommunityBody(response,64 * 1024)).toString('utf8'));
        connection.joined = true;
        if (Array.isArray(result.provisional) && connection === evoLiveConnection) {
          const rivals = result.provisional.filter(entry =>
            typeof entry?.driver === 'string' && typeof entry.recorded === 'string' &&
            Number.isSafeInteger(entry.timeMs) && entry.timeMs > 0 && entry.timeMs <= 86_400_000);
          sendSimTelemetry('sim-telemetry-rivals',{game:'evo',run:connection.simRun,rivals});
          return rivals;
        }
      } catch {
        connection.retryAfter = Date.now() + 5000;
      }
    });
  }

  function reconcileEvoLiveTiming() {
    const previous = evoLiveConnection;
    const presence = evoLivePresence;
    const driver = config.evoDriver;
    let server;
    if (!quitting && config.backgroundActivityMode === 'driving-aware' && shareTrackRecords() === true && presence && driver &&
        driverIdentity(presence.driver) === driverIdentity(driver) &&
        enabledGames().includes('evo') && publicSettings().communityConfigured) {
      try { server = configuredCommunity(); } catch {}
    }
    if (server && previous?.simRun === presence.run && previous.driver === driver &&
        previous.server.origin === server.origin && previous.server.token === server.token) {
      previous.presence.roster = presence.roster.map(evoLiveCarId);
      return previous;
    }
    evoLiveConnection = undefined;
    if (previous) sendSimTelemetry('sim-telemetry-rivals',{game:'evo',run:null});
    if (previous) void queueEvoLiveTiming(async () => {
      if (!previous.joined) return;
      const response = await requestEvoLiveTiming(previous,{end:true});
      await response.body?.cancel();
    });
    if (!server) return;
    try {
      const identity = evoTrackRecordIdentity();
      const model = evoCompetitionCarKey(presence.car.replace(/^ks[_ -]/i,''));
      const category = evoCompetitionClasses.has(model) ? 'class:' + evoCompetitionClasses.get(model) : 'car:' + model;
      evoLiveConnection = {server,identity,driver,simRun:presence.run,run:randomUUID(),presence:{
        player:evoLiveCarId(presence.player),roster:presence.roster.map(evoLiveCarId),
        track:presence.track,layout:presence.layout,version:presence.version,car:presence.car,category,
        event:presence.event,session:presence.session,type:presence.type,recorded:new Date().toLocaleDateString('en-CA')
      }};
      void sendEvoLiveTiming(evoLiveConnection);
    } catch { /* A missing installation identity leaves the existing record comparisons available. */ }
    return evoLiveConnection;
  }

  function evoLiveCarId(id) {
    return createHash('sha256').update(id).digest('hex');
  }

  function updateEvoLivePresence(presence) {
    evoLivePresence = presence;
    reconcileEvoLiveTiming();
  }

  const evoLiveHeartbeat = setInterval(() => {
    const previous = evoLiveConnection;
    const connection = reconcileEvoLiveTiming();
    if (connection && connection === previous) void sendEvoLiveTiming(connection);
  },12_000);
  evoLiveHeartbeat.unref();

  async function withEvoLiveTimes(lap) {
    const connection = reconcileEvoLiveTiming();
    if (!connection || connection.simRun !== lap.evoLiveRun) return lap;
    let timer;
    try {
      const provisional = await Promise.race([sendEvoLiveTiming(connection,lap),new Promise(resolve => {
        timer = setTimeout(resolve,1000);
      })]);
      if (Array.isArray(provisional) && connection === evoLiveConnection) lap.evoLiveBests = provisional;
    } finally {
      clearTimeout(timer);
    }
    return lap;
  }

  let activeUpdate;
  function automaticBackgroundWorkAllowed() {
    return !(config.backgroundActivityMode === 'driving-aware' && simMonitor?.driving()) &&
      (windowFocus() !== 'background' || simTelemetryBetaAvailable && config.backgroundActivityMode === 'driving-aware');
  }

  function automaticUpdateDownloadAllowed() {
    return windowFocus() !== 'background' && !simMonitor?.driving();
  }

  function pauseAutomaticUpdateIfNeeded() {
    if (activeUpdate?.background && !automaticUpdateDownloadAllowed()) {
      activeUpdate.controller?.abort(automaticUpdatePaused);
    }
  }

  const liveRaceGames = new Set();

  function updateSimTelemetryStatus() {
    if (win.isDestroyed() || !trayAssets) return;
    syncControllerGame();
    const driving = simMonitor?.driving() === true;
    pauseAutomaticUpdateIfNeeded();
    const managedGames = simMonitor?.managing() ?? [];
    const status = monitorRetryTimer ? 'recovering' : driving ? 'driving' :
      managedGames.length ? 'checking' : simMonitor ? 'watching' : 'off';
    tray?.setImage(driving ? trayAssets.driving : trayAssets.normal);
    tray?.setToolTip(app.getName() + (driving ? ' · Driving' : ''));
    win.setOverlayIcon(driving ? trayAssets.overlay : null,driving ? 'Driving' : '');
    const [lmuState,evoState] = ['lmu','evo'].map(game =>
      enabledGames().includes(game) ? simMonitor?.state(game) : undefined);
    for (const game of liveRaceGames) {
      if (!simMonitor || !enabledGames().includes(game) ||
          ['closed','idle','disconnected','unreadable'].includes(simMonitor.state(game))) liveRaceGames.delete(game);
    }
    const raceInProgress = liveRaceGames.size > 0;
    sendSimTelemetry('sim-telemetry-state',{status,managedGames,lmuState,evoState,raceInProgress});
  }

  let elevationLibrary;
  function profiles() {
    if (!elevationLibrary) {
      elevationLibrary=createElevationLibrary(path.join(app.getPath('userData'),'lmu-elevation-v1'),lmuElevationLayouts);
    }
    return elevationLibrary;
  }
  function collectingElevation() {
    return elevationBeta() && enabledGames().includes('lmu') && config.backgroundActivityMode === 'driving-aware';
  }
  function syncElevation() {
    const enabled=collectingElevation();
    simMonitor?.setElevation?.(enabled);
    if (!enabled || !simMonitor) elevationLibrary?.reset();
  }
  ipcMain.handle('lmu-elevation-status',({sender,senderFrame})=>{
    if (!elevationBeta() || sender!==win.webContents || senderFrame!==sender.mainFrame) return null;
    const message=!enabledGames().includes('lmu') ? 'Enable LMU to capture elevation.' :
      !collectingElevation() ? 'Turn on Live Monitoring to collect elevation.' :
      !simMonitor ? 'Waiting for the shared-memory reader.' : 'Live Monitoring is on. Drive an unfinished layout to record it.';
    return {...profiles().status(), message};
  });
  function configureSimTelemetry() {
    if (!simTelemetryBetaAvailable) return;
    const watching = config.backgroundActivityMode === 'driving-aware';
    publishWindowFocus();
    refreshControllerProbe();
    const calloutsEnabled = () => config.communityRecordAnnouncements !== false && liveEngineerPreferences.some(key => config[key] === true);
    if (watching && !tray) {
      tray = new Tray(trayAssets.normal);
      tray.setContextMenu(Menu.buildFromTemplate([
        {label:'Open ' + app.getName(),click:restoreFromTray},
        {label:'Quit',click:() => app.quit()}
      ]));
      tray.on('double-click',restoreFromTray);
    } else if (!watching && tray) {
      tray.destroy();
      tray = undefined;
    }
    if (!watching) {
      clearTimeout(monitorRetryTimer);
      monitorRetryTimer = undefined;
      monitorRetryDelay = 1000;
      const previous = simMonitor;
      simMonitor = undefined;
      previous?.stop();
      engineerInfo.clear();
      damageAnnouncements.reset();
      stintAnnouncements.reset();
      updateEvoLivePresence(null);
    } else if (!simMonitor && !monitorRetryTimer) {
      let monitor;
      const startedAt = Date.now();
      simMonitor = monitor = startSimTelemetryMonitor({
        python:path.join(__dirname,'runtime','python.exe'),
        enabled:game => enabledGames().includes(game),
        autoLoad:() => config.backgroundActivityMode === 'driving-aware' && !movingTelemetry &&
          (config.autoLoadTelemetry !== false ||
           config.simTelemetryAnnouncement === true &&
           config.liveEventOverrides?.['new-telemetry']?.priority !== 'Silent'),
        folders:async game => game === 'evo'
          ? [(await resolveEvoFolders()).motec] : [config.telemetry,config.secondaryTelemetry],
        onElevation:frame => {
          if (simMonitor===monitor && collectingElevation()) profiles().feed(frame);
        },
        onState:updateSimTelemetryStatus,
        onRecording:recording => sendSimTelemetry('sim-telemetry-recording',recording),
        onEvoPresence:updateEvoLivePresence,
        onEngineerInfo:(game,info) => {
          if (simMonitor !== monitor) return;
          const preferences = config.liveEngineerProfiles[game];
          const previousReading = engineerInfo.get(game);
          const previous = previousReading?.info;
          const scope = JSON.stringify([info?.sessionScope,info?.adjustmentScope]);
          const sameScope = previousReading?.scope === scope &&
            !(Number.isFinite(info?.clock) && info.clock < previous.clock - 1) &&
            !(Number.isFinite(info?.seconds) && info.seconds > previous.seconds + 10);
          const startingValues = sameScope ? previousReading.startingValues : new Map();
          const brakeBias = 'Front brake bias';
          const inGarage = info?.state === 'garage';
          if (inGarage) {
            startingValues.delete(brakeBias);
            for (const control of garageBaselineControls) startingValues.delete(control);
          }
          const inCar = ['pits','driving'].includes(info?.state);
          const liveAdjustmentReadings = sameScope && inCar && ['pits','driving'].includes(previous.state);
          for (const [control,value] of Object.entries(info?.adjustments ?? {})) {
            // The first live sample can still carry the previous setup's bias.
            if (control === brakeBias && (!liveAdjustmentReadings || previous.adjustments?.[control] !== value)) continue;
            // Garage samples may still describe the previous setup. Capture these controls once back in the car.
            if (garageBaselineControls.has(control) && !inCar) continue;
            if (!startingValues.has(control)) startingValues.set(control,value);
          }
          if (info) engineerInfo.set(game,{info,at:Date.now(),scope,startingValues});
          else engineerInfo.delete(game);
          if (info && (info.sessionType || typeof info.race === 'boolean')) {
            const race = info.race === true || /^race$/i.test(info.sessionType);
            if (race !== liveRaceGames.has(game)) {
              if (race) liveRaceGames.add(game);
              else liveRaceGames.delete(game);
              updateSimTelemetryStatus();
            }
          }
          if (config.liveEngineerFeedbackEnabled === true && preferences.engineerAdjustmentAnnouncements === true) {
            const changes = liveAdjustmentReadings && info.adjustments && previous.adjustments ? Object.entries(info.adjustments).flatMap(([control,value]) =>
                startingValues.has(control) && Object.hasOwn(previous.adjustments,control) && previous.adjustments[control] !== value
                  ? [{control,value,previous:previous.adjustments[control],starting:startingValues.get(control)}] : []) : [];
            const reset = !sameScope || (inGarage && previous?.state !== 'garage');
            if (changes.length || (reset && previous)) {
              sendSimTelemetry('engineer-adjustment-announcement',{game,changes,reset});
            }
          }
          if (config.liveEngineerFeedbackEnabled === true) {
            if (config.engineerControllerProfiles[game].bindings.some(binding => binding.single || binding.double) || preferences.liveEventOverrides?.['race-range']?.enabled ||
                preferences.liveEventOverrides?.['race-laps']?.enabled) {
              sendSimTelemetry('engineer-reading',{game,info});
            }
            stintAnnouncements.sample(game,info,{...preferences,engineerSectorReporting:game === 'lmu' ? sectorReporting() : 'off'});
            const overheat = info?.temperatures?.overheating;
            const damage = info?.damage;
            if (overheat && !previous?.temperatures?.overheating && preferences.engineerOverheatAnnouncements) {
              sendSimTelemetry('engineer-stint-announcement',{game,kind:'overheat',info:{}});
            }
            if (sameScope && damage) {
              const failures = Object.fromEntries(['flatTyres','detachedWheels'].map(key =>
                [key,(damage[key] ?? []).filter(corner => !previous?.damage?.[key]?.includes(corner))]));
              if (failures.flatTyres.length || failures.detachedWheels.length) {
                sendSimTelemetry('engineer-stint-announcement',{game,kind:'tyre-flat',info:{damage:{zones:[],...failures}}});
              }
            }
            damageAnnouncements.sample(game,preferences.engineerDamageAnnouncements && damage ? info : null);
          }
        },
        onLmuRivalTiming:timing => {
          if (simMonitor === monitor) sendSimTelemetry('sim-telemetry-rivals',{game:'lmu',...timing});
        },
        onLap:lap => {
          if (simMonitor !== monitor) return;
          const reportLap = config.liveEngineerFeedbackEnabled === true && lapReporting(lap.game);
          if (lap.game === 'lmu') {
            const trackSectorPb = config.liveEngineerFeedbackEnabled === true &&
              config.liveEngineerProfiles.lmu.liveEventOverrides['sector-toggle']?.enabled !== false;
            if (calloutsEnabled() || reportLap || trackSectorPb) sendSimTelemetry('sim-telemetry-lap',lap);
            return;
          }
          if (!calloutsEnabled() && shareTrackRecords() !== true) {
            if (reportLap) sendSimTelemetry('sim-telemetry-lap',lap);
            return;
          }
          lap.carClass = evoCompetitionClasses.get(evoCompetitionCarKey(String(lap.car ?? '').replace(/^ks[_ -]/i,'')));
          void withEvoLiveTimes(lap).then(lap => {
            if (simMonitor === monitor && (calloutsEnabled() || reportLap) && enabledGames().includes('evo')) {
              sendSimTelemetry('sim-telemetry-lap',lap);
            }
          });
        },
        onUnavailable:error => {
          if (simMonitor !== monitor) return;
          simMonitor = undefined;
          monitor.stop();
          if (Date.now() - startedAt >= 30000) monitorRetryDelay = 1000;
          monitorRetryTimer = setTimeout(() => {
            monitorRetryTimer = undefined;
            if (!closingWindow && !quitting && !win.isDestroyed()) configureSimTelemetry();
          },monitorRetryDelay);
          elevationLibrary?.reset();
          monitorRetryDelay = Math.min(30000,monitorRetryDelay * 2);
          damageAnnouncements.reset();
          stintAnnouncements.reset();
          engineerInfo.clear();
          updateEvoLivePresence(null);
          logRenderIssue(error);
          updateSimTelemetryStatus();
        }
      });
    }
    syncElevation();
    refreshControllerProbe();
    reconcileEvoLiveTiming();
    updateSimTelemetryStatus();
  }

  ipcMain.handle('sim-telemetry-offer', async ({sender,senderFrame},id,loaded) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame || typeof id !== 'string') return false;
    const acknowledged = loaded === true || loaded === 'announced' && config.simTelemetryAnnouncement === true && config.liveEventOverrides?.['new-telemetry']?.priority !== 'Silent';
    const accepted = await simMonitor?.eligible(id,acknowledged,loaded === 'skipped') === true;
    if (loaded === 'announced' && !acknowledged) return false;
    if (accepted && loaded === true && config.autoLoadTelemetry !== false && config.backgroundActivityMode === 'driving-aware' &&
        config.simTelemetryOpenWindow === true && !quitting && !win.isDestroyed()) {
      if (config.simTelemetryFocusWindow === true) restoreFromTray();
      else {
        win.showInactive();
        win.moveTop();
      }
    }
    return accepted;
  });
  function windowFocus() {
    const focused = BrowserWindow.getFocusedWindow();
    if (focused === win) return 'main';
    return focused && [...popouts.values()].includes(focused) ? 'popout' : 'background';
  }
  function mainWindowIsShowing() {
    return !closingWindow && !win.isDestroyed() && win.isVisible() && !win.isMinimized();
  }
  function refreshMainWindow() {
    if (mainWindowIsShowing() && !win.webContents.isLoadingMainFrame() && !win.webContents.isCrashed()) {
      win.webContents.invalidate();
    }
  }
  let publishedFocus, focusTimer;
  function publishWindowFocus() {
    clearTimeout(focusTimer);
    // A panel can gain focus immediately after the main window loses it.
    focusTimer = setTimeout(() => {
      if (win.isDestroyed() || win.webContents.isLoadingMainFrame()) return;
      const focus = windowFocus();
      syncControllerGame();
      pauseAutomaticUpdateIfNeeded();
      // Speech dispatch also uses renderer timers when the window is minimised or in the tray.
      const keepAudio = simTelemetryBetaAvailable && config.backgroundActivityMode === 'driving-aware' &&
        (config.liveEngineerFeedbackEnabled === true || config.communityRecordAnnouncements !== false ||
         config.simTelemetryAnnouncement === true);
      // Detached telemetry panels share a cursor even when only one window has focus.
      const keepFrames = focus !== 'background' && (popouts.has('aero') || popouts.has('suspension'));
      for (const panel of [win, popouts.get('graphs'), popouts.get('aero'), popouts.get('suspension')]) {
        if (!panel || panel.isDestroyed()) continue;
        // A visible window on another Windows display still needs compositor frames.
        const keepVisibleMain = panel === win && process.platform === 'win32' && mainWindowIsShowing();
        const throttle = !keepFrames && !keepVisibleMain && !(panel === win && keepAudio);
        if (panel.webContents.getBackgroundThrottling() !== throttle) {
          panel.webContents.setBackgroundThrottling(throttle);
        }
      }
      if (focus === 'main' || process.platform === 'win32') refreshMainWindow();
      if (focus === publishedFocus) return;
      publishedFocus = focus;
      win.webContents.send('window-focus',focus);
    }, 50);
  }
  win.on('focus',publishWindowFocus);
  win.on('blur',publishWindowFocus);
  win.on('minimize',publishWindowFocus);
  win.on('restore',publishWindowFocus);
  win.on('hide',publishWindowFocus);
  win.on('show', () => {
    publishWindowFocus();
    updateSimTelemetryStatus();
  });
  win.webContents.on('did-finish-load', () => {
    publishedFocus = undefined;
    publishWindowFocus();
    updateSimTelemetryStatus();
  });
  let taskbarOverlap = 0;
  if (process.platform === 'win32') {
    let taskbarTimer;
    let sentOverlap;
    const updateTaskbarOverlap = () => {
      if (win.isDestroyed() || win.isMinimized()) return;
      const content = win.getContentBounds();
      taskbarOverlap = win.isMaximized() && !win.isFullScreen()
        ? maximizedTaskbarOverlap(content,screen.getDisplayMatching(content),
          screen.getPrimaryDisplay(),screen.getAllDisplays())
        : 0;
      const cssOverlap = Math.ceil(taskbarOverlap / win.webContents.getZoomFactor());
      if (sentOverlap === cssOverlap || win.webContents.isLoadingMainFrame()) return;
      sentOverlap = cssOverlap;
      win.webContents.send('taskbar-overlap',cssOverlap);
    };
    const queueTaskbarUpdate = () => {
      clearTimeout(taskbarTimer);
      taskbarTimer = setTimeout(updateTaskbarOverlap,80);
    };
    for (const event of ['maximize','unmaximize','resize','move','restore','enter-full-screen','leave-full-screen']) {
      win.on(event,queueTaskbarUpdate);
    }
    const displayEvents = ['display-metrics-changed','display-added','display-removed'];
    for (const event of displayEvents) screen.on(event,queueTaskbarUpdate);
    win.webContents.on('did-finish-load', () => {
      sentOverlap = undefined;
      queueTaskbarUpdate();
    });
    win.once('closed', () => {
      clearTimeout(taskbarTimer);
      for (const event of displayEvents) screen.off(event,queueTaskbarUpdate);
    });
  }
  const panelTitles = {track:'Track View', channels:'Telemetry Channels', bookmarks:'Notes', segments:'Segments',
    summary:'Session Summary', graphs:'Telemetry Graphs', aero:'Aero Platform', suspension:'Suspension Visualiser', colours:'Custom Colours', events:'Live Engineer Setup'};
  const popoutMinWidth = 360, popoutMinHeight = 260;
  function popoutPlacement(key) {
    const bounds = win.getBounds();
    if (key === 'events') {
      const {workArea} = screen.getDisplayMatching(bounds);
      return windowPlacement(key,Math.min(1400,workArea.width),Math.min(860,workArea.height),popoutMinWidth,popoutMinHeight);
    }
    if (key === 'colours') {
      const {workArea} = screen.getDisplayMatching(bounds);
      const width = Math.min(420,workArea.width);
      const height = Math.min(680,workArea.height);
      const placement = windowPlacement(key,width,height,popoutMinWidth,popoutMinHeight);
      if (placement.x !== undefined) return placement;
      return {...placement, x:Math.max(workArea.x,workArea.x + workArea.width - width - 16),
        y:workArea.y + Math.min(16,workArea.height - height)};
    }
    return windowPlacement(key, Math.round(bounds.width * .75), Math.round(bounds.height * .75),
      popoutMinWidth, popoutMinHeight);
  }
  win.webContents.setWindowOpenHandler(({url, frameName}) => {
    if (url !== 'about:blank' || !Object.hasOwn(panelTitles, frameName)) return {action:'deny'};
    return {action:'allow', overrideBrowserWindowOptions:{
      ...popoutPlacement(frameName),
      icon: windowIcon,
      title: app.getName() + ' · ' + panelTitles[frameName],
      alwaysOnTop:frameName === 'colours',
      backgroundColor:'#101513',
      webPreferences:{nodeIntegration:false, contextIsolation:true, sandbox:true}
    }};
  });
  win.webContents.on('did-create-window', (child, {frameName}) => {
    popouts.set(frameName, child);
    if (frameName === 'colours' || config.keepPopoutsAboveMain !== false) child.setParentWindow(win);
    child.on('focus',publishWindowFocus);
    child.on('blur',publishWindowFocus);
    child.on('minimize',publishWindowFocus);
    publishWindowFocus();
    child.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    child.webContents.on('will-navigate', (event,url) => {
      event.preventDefault();
      if (['track','segments'].includes(frameName) && url === 'https://www.openstreetmap.org/copyright') {
        void shell.openExternal(url).catch(() => {});
      }
    });
    if (config.lockWindow1080p === true) {
      fit1080pPopout(child);
    } else if (savedWindowPlacement(frameName)?.maximized) child.maximize();
    child.on(process.platform === 'linux' ? 'move' : 'moved', () => {
      if (config.lockWindow1080p === true) fit1080pPopout(child, false);
    });
    child.on('restore', () => {
      if (config.lockWindow1080p === true) fit1080pPopout(child);
    });
    child.on('close', () => {
      rememberWindow(frameName, child);
      save();
    });
    child.on('closed', () => {
      popouts.delete(frameName);
      publishWindowFocus();
    });
  });
  function updateMainWindowMinimum() {
    if (config.lockWindow1080p === true || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    const bounds = win.getBounds();
    const {workArea} = screen.getDisplayMatching(bounds);
    const {width:minWidth,height:minHeight} = layout1080pLimits(workArea);
    const [previousWidth,previousHeight] = win.getMinimumSize();
    if (minWidth !== previousWidth || minHeight !== previousHeight) win.setMinimumSize(minWidth,minHeight);
    if (win.isMaximized() || (bounds.width >= minWidth && bounds.height >= minHeight)) return;
    const width = Math.max(bounds.width,minWidth), height = Math.max(bounds.height,minHeight);
    win.setBounds({
      x:Math.max(workArea.x,Math.min(bounds.x,workArea.x + workArea.width - width)),
      y:Math.max(workArea.y,Math.min(bounds.y,workArea.y + workArea.height - height)),
      width,height
    });
  }

  function fit1080pWindow() {
    const {workArea,scaleFactor} = screen.getDisplayMatching(win.getBounds());
    const {width,height} = layout1080pLimits(workArea,scaleFactor);
    if (win.isMaximized()) win.unmaximize();
    win.setMinimumSize(width,height);
    win.setBounds({
      x:workArea.x + Math.floor((workArea.width - width) / 2),
      y:workArea.y + Math.floor((workArea.height - height) / 2),
      width,height
    });
    win.setMaximizable(false);
    win.setResizable(false);
  }

  function fit1080pPopout(child, keepOnScreen = true) {
    if (child.isDestroyed() || child.isMinimized()) return;
    if (child.isMaximized()) child.unmaximize();
    const bounds = child.getBounds();
    const {workArea,scaleFactor} = screen.getDisplayMatching(bounds);
    const {width,height} = layout1080pLimits(workArea,scaleFactor);
    const [maxWidth,maxHeight] = child.getMaximumSize();
    if (maxWidth !== width || maxHeight !== height) {
      child.setMinimumSize(Math.min(popoutMinWidth,width),Math.min(popoutMinHeight,height));
      child.setMaximumSize(width,height);
    }
    child.setMaximizable(false);
    const nextWidth = Math.min(bounds.width,width), nextHeight = Math.min(bounds.height,height);
    if (!keepOnScreen && nextWidth === bounds.width && nextHeight === bounds.height) return;
    const x = Math.max(workArea.x,Math.min(bounds.x,workArea.x + workArea.width - nextWidth));
    const y = Math.max(workArea.y,Math.min(bounds.y,workArea.y + workArea.height - nextHeight));
    if (x !== bounds.x || y !== bounds.y || nextWidth !== bounds.width || nextHeight !== bounds.height) {
      child.setBounds({x,y,width:nextWidth,height:nextHeight});
    }
  }

  function restoreWindow(window, key, {x,y,width,height,minWidth,minHeight}) {
    window.setResizable(true);
    window.setMaximizable(true);
    window.setMinimumSize(minWidth,minHeight);
    if (x === undefined || y === undefined) {
      window.setSize(width,height);
      window.center();
    } else window.setBounds({x,y,width,height});
    if (savedWindowPlacement(key)?.maximized) window.maximize();
  }

  function fit1080pWindows() {
    if (config.lockWindow1080p !== true || win.isDestroyed()) return;
    fit1080pWindow();
    for (const child of popouts.values()) fit1080pPopout(child);
  }

  function restoreWindowLayouts() {
    restoreWindow(win,'main',mainPlacement());
    for (const [key, child] of popouts) {
      if (child.isDestroyed()) continue;
      child.setMaximumSize(0,0);
      restoreWindow(child,key,popoutPlacement(key));
    }
  }

  if (config.lockWindow1080p === true) {
    if (!config.windowPositions?.main) rememberWindow('main',win);
    fit1080pWindow();
  } else if (!startMinimised && config.windowPositions?.main?.maximized) win.maximize();
  if (startMinimised) {
    win.once('restore',() => {
      waitingForStartupRestore = false;
      if (config.lockWindow1080p !== true && config.windowPositions?.main?.maximized) win.maximize();
    });
    win.minimize();
  }
  const displayEvents = ['display-metrics-changed','display-added','display-removed'];
  const fitDesktopWindow = () => {
    if (config.lockWindow1080p === true) fit1080pWindows();
    else updateMainWindowMinimum();
  };
  for (const event of displayEvents) screen.on(event,fitDesktopWindow);
  for (const event of ['move','restore','unmaximize','leave-full-screen']) win.on(event,updateMainWindowMinimum);
  win.once('closed', () => {
    for (const event of displayEvents) screen.off(event,fitDesktopWindow);
  });
  let closingWindow = false;
  win.on('close', event => {
    if (!quitting && tray && config.simTelemetryCloseToTray === true) {
      event.preventDefault();
      for (const child of popouts.values()) {
        if (!child.isDestroyed() && child.isVisible()) {
          hiddenPopouts.add(child);
          child.hide();
        }
      }
      endControllerCapture();
      win.hide();
      return;
    }
    closingWindow = true;
    clearTimeout(monitorRetryTimer);
    endControllerCapture();
    damageAnnouncements.reset();
    stintAnnouncements.reset();
    const previous = simMonitor;
    simMonitor = undefined;
    previous?.stop();
    tray?.destroy();
    tray = undefined;
    if (config.lockWindow1080p !== true && !waitingForStartupRestore) rememberWindow('main', win);
    for (const [key, child] of popouts) if (!child.isDestroyed()) rememberWindow(key, child);
    save();
    for (const child of popouts.values()) if (!child.isDestroyed()) child.close();
  });
  win.webContents.on('will-navigate', (event,url) => {
    event.preventDefault();
    if (url === 'https://www.openstreetmap.org/copyright') {
      void shell.openExternal(url).catch(() => {});
    }
    if (win.webContents.getURL() === recoveryURL && url === 'https://total-telemetry.invalid/reload') {
      void win.loadFile(path.join(__dirname,'index.html')).catch(error => logRenderIssue(`reload failed: ${error.code ?? error.message}`));
    }
  });

  const renderLog = path.join(app.getPath('userData'),'render-diagnostics.log');
  function logRenderIssue(issue) {
    const line = `${new Date().toISOString()} ${issue} (app ${app.getVersion()}, Electron ${process.versions.electron}, ${process.platform})\n`;
    try {
      const size = fs.statSync(renderLog,{throwIfNoEntry:false})?.size ?? 0;
      fs.writeFileSync(renderLog,line,{flag:size < 32_768 ? 'a' : 'w'});
    } catch (error) {
      console.warn('Could not write render diagnostics:',error.code);
    }
  }
  let transitionRepaint;
  function queueTransitionRepaint() {
    clearTimeout(transitionRepaint);
    // Give Windows time to restore the display and compositor before asking for a frame.
    transitionRepaint = setTimeout(refreshMainWindow,500).unref();
  }
  const logGpuExit = (_, {type,reason,exitCode}) => {
    if (closingWindow || type !== 'GPU' || reason === 'clean-exit') return;
    logRenderIssue(`GPU process exited: ${reason} (${exitCode})`);
    if (process.platform === 'win32') queueTransitionRepaint();
  };
  app.on('child-process-gone',logGpuExit);
  win.once('closed', () => app.off('child-process-gone',logGpuExit));
  if (process.platform === 'win32') {
    // A visible window can stop receiving compositor frames even when it has focus.
    const idleRepaint = setInterval(refreshMainWindow,15_000).unref();
    const transitions = [
      [powerMonitor,'resume','Windows resumed from sleep'],
      [powerMonitor,'unlock-screen','Windows screen unlocked'],
      [screen,'display-metrics-changed','Display metrics changed'],
      [screen,'display-added','Display added'],
      [screen,'display-removed','Display removed']
    ];
    const removeListeners = transitions.map(([source,event,message]) => {
      const listener = () => {
        logRenderIssue(message);
        queueTransitionRepaint();
      };
      source.on(event,listener);
      return () => source.off(event,listener);
    });
    win.once('closed', () => {
      clearInterval(idleRepaint);
      clearTimeout(transitionRepaint);
      for (const remove of removeListeners) remove();
    });
  }
  win.on('unresponsive', () => logRenderIssue('window unresponsive'));
  win.on('responsive', () => logRenderIssue('window responding again'));

  let confirmationSequence = 0;
  function askRendererConfirmation(options) {
    if (closingWindow || win.isDestroyed()) return Promise.resolve(false);
    const id = ++confirmationSequence;
    const contents = win.webContents;
    return new Promise(resolve => {
      const finish = confirmed => {
        ipcMain.removeListener('app-confirmation-answer',answer);
        contents.removeListener('render-process-gone',cancel);
        contents.removeListener('did-start-navigation',navigate);
        win.removeListener('closed',cancel);
        resolve(confirmed);
      };
      const cancel = () => finish(false);
      const navigate = (_event,_url,isInPlace,isMainFrame) => {
        if (isMainFrame && !isInPlace) cancel();
      };
      const answer = (event,answerId,confirmed) => {
        if (event.sender === contents && event.senderFrame === contents.mainFrame && answerId === id) {
          finish(confirmed === true);
        }
      };
      ipcMain.on('app-confirmation-answer',answer);
      contents.once('render-process-gone',cancel);
      contents.on('did-start-navigation',navigate);
      win.once('closed',cancel);
      contents.send('app-confirmation',id,options);
    });
  }

  let lastRendererReload = 0;
  const recoveryURL = 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html>
    <html lang="en"><meta charset="utf-8"><title>Total Telemetry Recovery</title>
    <style>body{background:#101513;color:#edf4ed;font:16px system-ui}
    dialog{background:#1b2520;color:inherit;border:1px solid #46534a;border-radius:8px;padding:24px}
    button{font:inherit;padding:7px 12px;margin-right:8px}</style>
    <dialog aria-labelledby="recovery-title">
    <h2 id="recovery-title">The App Window Stopped Working</h2><p>Reloading returns you to My Sessions.</p>
    <button autofocus onclick="location.href='https://total-telemetry.invalid/reload'">Reload Window</button>
    <button onclick="window.close()">Close App</button></dialog>
    <script>document.querySelector('dialog').showModal()</script></html>`);
  win.webContents.on('render-process-gone', (_, {reason,exitCode}) => {
    if (closingWindow || win.isDestroyed() || reason === 'clean-exit') return;
    logRenderIssue(`renderer exited: ${reason} (${exitCode})`);
    if (win.webContents.getURL() === recoveryURL) return;
    if (Date.now() - lastRendererReload < 60_000) {
      void win.loadURL(recoveryURL).catch(error => logRenderIssue(`recovery window failed: ${error.code ?? error.message}`));
      return;
    }
    lastRendererReload = Date.now();
    setImmediate(() => {
      if (!closingWindow && !win.isDestroyed()) win.webContents.reload();
    });
  });

  const raceControlStartupPaths = new Map([['schedule','/schedule'],['daily-races','/races/daily']]);
  const raceControlUrl = new URL('https://www.racecontrol.gg/');
  if (config.launchGame === 'lmu' && config.launchPage === 'schedule' && enabledGames().includes('lmu')) {
    raceControlUrl.pathname = raceControlStartupPaths.get(config.raceControlStartupPage) ?? raceControlStartupPaths.get('schedule');
  }
  ipcMain.handle('launch-sim', async ({sender,senderFrame},game) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame ||
        !Object.hasOwn(steamGameIds,game) || !enabledGames().includes(game)) return;
    const minimise = config[game + 'MinimiseOnLaunch'] === true;
    try {
      const mode = config[game + 'LaunchInVr'] === true ? '/openxr' : '';
      await shell.openExternal(`steam://launch/${steamGameIds[game]}${mode}`);
    } catch {
      throw new Error('Could not open Steam. Make sure Steam is installed.');
    }
    if (minimise && !win.isDestroyed()) win.minimize();
  });

  const scheduleSources = {
    lmu:{url:raceControlUrl,partition:'persist:lmu-schedule',name:'RaceControl'},
    evo:{url:new URL('https://acevo.gg/daily-races'),partition:'persist:evo-schedule',name:'EVO Daily Racing'}
  };
  const scheduleHistories = new Map();
  const scheduleFailures = new Map();
  const scheduleZoom = {lmu:100,evo:100};
  ipcMain.handle('set-schedule-zoom', ({sender,senderFrame}, game, percent) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame ||
        !Object.hasOwn(scheduleZoom,game) || !Number.isInteger(percent) || percent < 60 || percent > 160) return;
    scheduleZoom[game] = percent;
    if (scheduleGame === game && scheduleView) scheduleView.webContents.setZoomFactor(percent/100);
  });
  let scheduleGame;
  let scheduleView;
  let scheduleReady = false;
  let scheduleRequested = false;
  let scheduleSnapshot;
  let schedulePresentation = 0;
  function publishScheduleNavigation() {
    if (!scheduleGame || win.isDestroyed() || win.webContents.isDestroyed()) return;
    const contents = scheduleView?.webContents;
    const available = Boolean(scheduleReady && scheduleRequested && contents &&
      !contents.isDestroyed() && !contents.isCrashed() && !contents.isLoadingMainFrame());
    win.webContents.send('schedule-navigation',{game:scheduleGame,
      back:Boolean(available && contents.navigationHistory.canGoBack()),
      forward:Boolean(available && contents.navigationHistory.canGoForward())
    });
  }

  function restorableScheduleUrl(url,game) {
    const destination = URL.parse(url);
    if (destination?.origin === scheduleSources[game].url.origin && !destination.searchParams.has('code') &&
        !destination.pathname.startsWith('/users/auth/') &&
        !new URLSearchParams(destination.hash.slice(1)).has('access_token')) return destination.href;
  }

  function rememberScheduleHistory(contents,game) {
    const history = contents.navigationHistory;
    const active = history.getActiveIndex();
    const entries = [];
    let index;
    for (const [position,{url,title}] of history.getAllEntries().entries()) {
      const destination = restorableScheduleUrl(url,game);
      if (!destination) continue;
      if (position <= active) index = entries.length;
      entries.push({url:destination,title});
    }
    if (index !== undefined) scheduleHistories.set(game,{entries,index});
  }

  function closeSchedule() {
    scheduleReady = scheduleRequested = false;
    scheduleSnapshot = undefined;
    ++schedulePresentation;
    if (!scheduleView) return;
    const {webContents:contents} = scheduleView;
    if (!contents.isDestroyed()) rememberScheduleHistory(contents,scheduleGame);
    if (!win.isDestroyed()) win.contentView.removeChildView(scheduleView);
    scheduleView = undefined;
    publishScheduleNavigation();
    if (!contents.isDestroyed()) contents.close();
  }
  function failSchedule(contents,game,error,url) {
    if (scheduleView?.webContents !== contents || win.isDestroyed() || win.webContents.isDestroyed()) return;
    const focusRetry = webContents.getFocusedWebContents() === contents;
    console.warn(scheduleSources[game].name + ' load failed:',error);
    closeSchedule();
    scheduleFailures.set(game,restorableScheduleUrl(url,game) ?? null);
    if (focusRetry) win.webContents.focus();
    win.webContents.send('schedule-failure',{game,focusRetry});
  }
  win.on('closed', closeSchedule);
  win.webContents.on('did-start-navigation', () => {
    closeSchedule();
    scheduleFailures.clear();
  });
  ipcMain.handle('refresh-schedule', ({sender,senderFrame}, game) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame ||
        game !== scheduleGame || !scheduleRequested || !scheduleReady || !scheduleView) return;
    const contents = scheduleView.webContents;
    if (!contents.isDestroyed() && !contents.isLoadingMainFrame()) contents.reload();
  });
  ipcMain.handle('navigate-schedule', ({sender,senderFrame}, game, direction) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame ||
        game !== scheduleGame || !scheduleRequested || !scheduleReady || !scheduleView ||
        (direction !== 'back' && direction !== 'forward')) return;
    const contents = scheduleView.webContents;
    if (contents.isDestroyed() || contents.isLoadingMainFrame()) return;
    const history = contents.navigationHistory;
    if (direction === 'back' && history.canGoBack()) history.goBack();
    if (direction === 'forward' && history.canGoForward()) history.goForward();
  });
  ipcMain.handle('show-schedule', async ({sender, senderFrame}, top, game = 'lmu', keepBackdrop = false, backdropReady = false, retry = false) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame ||
        !['lmu','evo'].includes(game) || (game === 'evo' && evoBetaBuild !== true)) return;
    if (top === false) {
      closeSchedule();
      return;
    }
    if (scheduleView && scheduleGame !== game) closeSchedule();
    const presentation = ++schedulePresentation;
    if (!Number.isInteger(top) || top < 0) {
      scheduleRequested = false;
      publishScheduleNavigation();
      const current = scheduleView;
      let backdrop;
      if (keepBackdrop === true && backdropReady !== true && scheduleReady && current) {
        scheduleSnapshot ??= (async () => {
          const {y,width,height} = current.getBounds();
          if (!width || !height) return;
          const frame = await current.webContents.capturePage();
          if (frame.isEmpty()) return;
          return {top:y,width,height,src:'data:image/png;base64,'+frame.toPNG().toString('base64')};
        })().catch(() => undefined);
        backdrop = await scheduleSnapshot;
      }
      if (schedulePresentation !== presentation || scheduleView !== current) return;
      if (!backdrop) current?.setVisible(false);
      return backdrop;
    }
    if (scheduleFailures.has(game) && retry !== true) return;
    const retryUrl = scheduleFailures.get(game);
    scheduleFailures.delete(game);
    scheduleSnapshot = undefined;
    const source = scheduleSources[game];
    scheduleRequested = true;
    if (!scheduleView) {
      scheduleGame = game;
      scheduleView = new WebContentsView({webPreferences:{
        partition:source.partition, nodeIntegration:false, contextIsolation:true, sandbox:true
      }});
      scheduleView.setVisible(false);
      scheduleView.setBackgroundColor('#00000000');
      const contents = scheduleView.webContents;
      const updateNavigation = () => {
        if (scheduleView?.webContents === contents) publishScheduleNavigation();
      };
      contents.on('did-navigate',updateNavigation);
      contents.on('did-start-loading',updateNavigation);
      contents.on('did-stop-loading',updateNavigation);
      contents.on('did-finish-load', () => contents.setZoomFactor(scheduleZoom[game]/100));
      contents.on('did-navigate-in-page', (event,url,isMainFrame) => {
        if (isMainFrame) updateNavigation();
      });
      contents.on('did-fail-load', (_,code,description,url,isMainFrame) => {
        if (isMainFrame && code !== -3) failSchedule(contents,game,description,url);
      });
      contents.on('render-process-gone', (_, {reason}) => {
        failSchedule(contents,game,reason,contents.getURL());
      });
      contents.session.setPermissionCheckHandler(() => false);
      contents.session.setPermissionRequestHandler((_, __, callback) => callback(false));
      contents.setWindowOpenHandler(() => ({action:'deny'}));
      const allowScheduleNavigation = (event, url, _, isMainFrame) => {
        if ((event.isMainFrame ?? isMainFrame) === false) return;
        const destination = URL.parse(event.url ?? url);
        if (destination?.origin === source.url.origin) return;
        // Both schedule sites use Steam sign-in and return to their own origin.
        if (destination?.origin === 'https://steamcommunity.com' ||
            destination?.origin === 'https://login.steampowered.com') return;
        event.preventDefault();
      };
      contents.on('will-navigate', allowScheduleNavigation);
      contents.on('will-redirect', allowScheduleNavigation);
      win.contentView.addChildView(scheduleView);
    }
    const [width, contentHeight] = win.getContentSize();
    const height = Math.max(0,contentHeight - taskbarOverlap);
    scheduleView.setBounds({x:0, y:Math.min(top,height), width, height:Math.max(0,height-top)});
    scheduleView.setVisible(scheduleReady);
    publishScheduleNavigation();
    const current = scheduleView;
    if (!current.webContents.getURL() && !current.webContents.isLoadingMainFrame()) {
      const retryTarget = retryUrl ?? source.url.href;
      try {
        let history = scheduleHistories.get(game);
        if (history && retryUrl && history.entries[history.index].url !== retryUrl) {
          const entries = [...history.entries.slice(0,history.index + 1),{url:retryUrl,title:''}];
          history = {entries,index:entries.length - 1};
        }
        if (history) await current.webContents.navigationHistory.restore(history);
        else await current.webContents.loadURL(retryTarget);
        if (scheduleView === current) {
          scheduleReady = true;
          current.setVisible(scheduleRequested);
          publishScheduleNavigation();
        }
      } catch (error) {
        if (scheduleView === current) failSchedule(current.webContents,game,error.code ?? error.message,retryTarget);
      }
    }
  });

  ipcMain.handle('focus-panel', ({sender, senderFrame}, key) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame) return;
    const child = key === 'main' ? win : popouts.get(key);
    if (!child || child.isDestroyed()) return;
    if (child.isMinimized()) child.restore();
    if (!child.isVisible()) child.show();
    child.moveTop();
    child.focus();
  });
  ipcMain.handle('dock-panel', (event, key) => {
    if (event.sender !== win.webContents) return;
    const child = popouts.get(key);
    if (child && !child.isDestroyed()) child.close();
  });
  ipcMain.handle('settings', () => ({...publicSettings(), appVersion: app.getVersion(), settingsRecoveryNotice}));
  const trackMapsDirectory = path.join(app.isPackaged ? process.resourcesPath : __dirname,'track-maps');
  const trackMapKey = value => value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
  let trackMapIndex, cornerCatalogue;
  const readCornerCatalogue = () => (cornerCatalogue ??= fs.promises.readFile(path.join(trackMapsDirectory,'track-corners.json'),'utf8')
    .then(JSON.parse).catch(() => ({places:[],maps:{},circuits:[]})));
  ipcMain.handle('track-corner-catalogue', async ({sender,senderFrame}) => {
    if (sender !== win.webContents || senderFrame !== sender.mainFrame) return null;
    const {places,circuits} = await readCornerCatalogue();
    return {places,circuits};
  });
  ipcMain.handle('evo-track-map', async ({sender,senderFrame},track,layout) => {
    if (sender !== win.webContents || senderFrame !== sender.mainFrame || !enabledGames().includes('evo') ||
        typeof track !== 'string' || !track || (layout !== undefined && typeof layout !== 'string')) return null;
    try {
      trackMapIndex ??= fs.promises.readFile(path.join(trackMapsDirectory,'index.json'),'utf8').then(JSON.parse);
      const index = await trackMapIndex;
      const trackKey = trackMapKey(track), layoutKey = trackMapKey(layout ?? '');
      const entry = index.find(map => {
        const layouts = [map.layout,...(map.layoutAliases ?? [])].map(trackMapKey);
        return [map.track,...(map.trackAliases ?? [])].map(trackMapKey).some(key =>
          trackKey === key && (layouts.includes(layoutKey) || (!layoutKey && map.defaultLayout)) ||
          !layoutKey && layouts.some(variant => trackKey === key + variant));
      });
      if (!entry || !/^[a-z0-9-]+\.json$/.test(entry.file)) return null;
      const [map,corners] = await Promise.all([
        fs.promises.readFile(path.join(trackMapsDirectory,entry.file),'utf8').then(JSON.parse),
        readCornerCatalogue()
      ]);
      return {...map,namedCorners:corners.maps[entry.file] ?? []};
    } catch {
      return null;
    }
  });
  ipcMain.handle('lmu-recording-rates', async ({sender, senderFrame}) => {
    if (sender !== win.webContents || senderFrame !== sender.mainFrame || !enabledGames().includes('lmu')) return null;
    const folders = config.lmuUserData ? [config.lmuUserData] : lmuUserDataCandidates(config);
    for (const folder of folders) {
      const filename = path.join(folder,'Telemetry','config.json');
      try {
        const {Channels} = JSON.parse((await fs.promises.readFile(filename,'utf8')).replace(/^\uFEFF/,''));
        if (!Channels || typeof Channels !== 'object' || Array.isArray(Channels)) {
          return {error:'No channel rates were found in the LMU configuration.'};
        }
        const rates = Object.entries(Channels).flatMap(([name,channel]) =>
          Number.isFinite(channel?.Frequency) && channel.Frequency > 0
            ? [[typeof channel.Name === 'string' && channel.Name || name,channel.Frequency]] : []);
        return {rates};
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') {
          return {error:'The LMU telemetry configuration could not be read.'};
        }
      }
    }
    return {error:'LMU telemetry configuration was not found in UserData/Telemetry/config.json.'};
  });
  const updateCache = path.join(app.getPath('userData'),'desktop-update-cache');
  const updateManifest = path.join(updateCache,'update.json');
  const stagedInstallerPath = update => path.join(updateCache,update.sha256 + '.exe');
  let stagedUpdate, desktopUpdateNotice;
  if (desktopUpdatesSupported()) {
    try {
      const stored = JSON.parse(fs.readFileSync(updateManifest,'utf8'));
      if (validStagedDesktopUpdate(stored)) {
        const file = fs.lstatSync(stagedInstallerPath(stored.update));
        if (file.isFile() && file.size === stored.update.size) stagedUpdate = stored;
      }
    } catch { /* The app can check for an update without a staged installer. */ }
  }
  const updateCacheReady = desktopUpdatesSupported()
    ? pruneStagedDesktopUpdates(stagedUpdate?.update.sha256) : Promise.resolve();

  async function pruneStagedDesktopUpdates(keep) {
    const entries = await fs.promises.readdir(updateCache).catch(() => []);
    await Promise.all(entries.filter(name =>
      (/^[a-f0-9]{64}\.(exe|part)$/.test(name) && name !== keep + '.exe') ||
      name === 'update.json.tmp' || (!keep && name === 'update.json')
    ).map(name => fs.promises.rm(path.join(updateCache,name),{force:true}).catch(() => {})));
  }

  function stagedMatches(source,origin,update) {
    return stagedUpdate?.source === source && stagedUpdate.origin === origin &&
      stagedUpdate.update.channel === update.channel &&
      stagedUpdate.update.version === update.version && stagedUpdate.update.sha256 === update.sha256 &&
      stagedUpdate.update.size === update.size;
  }

  function showDesktopUpdateNotice(version) {
    if (!Notification.isSupported()) return;
    desktopUpdateNotice?.close();
    desktopUpdateNotice = new Notification({
      title:app.getName(),
      body:'Version ' + version + ' is ready to install.',
      icon:windowIcon,silent:true
    });
    desktopUpdateNotice.on('click', () => {
      if (win.isDestroyed()) return;
      restoreFromTray();
      win.webContents.send('tpr-update-notice');
    });
    desktopUpdateNotice.show();
  }

  win.once('closed',() => activeUpdate?.controller?.abort());
  ipcMain.handle('tpr-update',async ({sender,senderFrame}, action, expectedVersion, expectedSource, expectedChannel = 'stable') => {
    if (sender !== win.webContents || senderFrame !== sender.mainFrame || !desktopUpdatesSupported()) return null;
    if (action === 'cancel') {
      if (!activeUpdate?.controller) return false;
      activeUpdate.controller.abort();
      return true;
    }
    const source = desktopUpdateSource();
    const allowBeta = config.desktopBetaUpdates === true;
    const github = source === 'github';
    if (!github && !publicSettings().communityConfigured) {
      if (action === 'check') return null;
      throw new Error('Connect a Community Server to download updates.');
    }
    const server = github ? null : configuredCommunity();
    const origin = server?.origin ?? 'https://github.com';
    if (action === 'check') {
      const update = await (github ? checkGithubDesktopUpdate(allowBeta) : availableCommunityUpdate(server,undefined,allowBeta));
      if ((config.desktopBetaUpdates === true) !== allowBeta) return null;
      return update && {...update,ready:stagedMatches(source,origin,update)};
    }
    if (action !== 'install' && action !== 'download') return null;
    if (expectedSource !== source) throw new Error('The update source changed. Check for updates again.');
    if (activeUpdate) throw new Error('An update is already in progress.');
    const background = action === 'download';
    if (background && config.downloadDesktopUpdatesInBackground === false) return {cancelled:true};
    if (background && !automaticUpdateDownloadAllowed()) return {paused:true};
    const controller = new AbortController();
    activeUpdate = {controller,background};
    let installDirectory;
    const progress = (percent,stage) => {
      if (!sender.isDestroyed()) sender.send('tpr-update-progress',percent,stage);
    };
    try {
      await updateCacheReady;
      const update = await (github ? availableGithubUpdate(controller.signal,allowBeta) : availableCommunityUpdate(server,controller.signal,allowBeta));
      if (!update || update.version !== expectedVersion || (update.channel ?? 'stable') !== expectedChannel) {
        throw new Error('The available update changed. Check for updates again.');
      }
      const cached = stagedMatches(source,origin,update) && stagedInstallerPath(update);
      if (background) {
        if (cached && await verifyStagedDesktopInstaller(cached,update,controller.signal)) return {ready:true};
        await fs.promises.mkdir(updateCache,{recursive:true});
        const partial = path.join(updateCache,update.sha256 + '.part');
        try {
          if (!automaticUpdateDownloadAllowed()) controller.abort(automaticUpdatePaused);
          controller.signal.throwIfAborted();
          await downloadDesktopUpdate(server,update,partial,progress,controller.signal,true);
          if (desktopUpdateSource() !== source || (server &&
              (!publicSettings().communityConfigured || configuredCommunity().origin !== origin))) controller.abort();
          controller.signal.throwIfAborted();
          await fs.promises.rename(partial,stagedInstallerPath(update));
          const entry = {source,origin,update};
          await fs.promises.writeFile(updateManifest + '.tmp',JSON.stringify(entry));
          controller.signal.throwIfAborted();
          await fs.promises.rename(updateManifest + '.tmp',updateManifest);
          stagedUpdate = entry;
        } catch (error) {
          if (controller.signal.reason !== automaticUpdatePaused) {
            await fs.promises.rm(partial,{force:true}).catch(() => {});
            await pruneStagedDesktopUpdates(stagedUpdate?.update.sha256);
          }
          throw error;
        }
        await pruneStagedDesktopUpdates(update.sha256);
        if (!controller.signal.aborted) {
          try { showDesktopUpdateNotice(update.version + (update.channel === 'beta' ? ' Beta' : '')); } catch { /* Keep the verified installer available in the app. */ }
        }
        return {ready:true};
      }
      installDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(),'tt-tpr-update-'));
      let installer = cached;
      if (!cached || !await verifyStagedDesktopInstaller(cached,update,controller.signal)) {
        installer = path.join(installDirectory,update.filename);
        await downloadDesktopUpdate(server,update,installer,progress,controller.signal);
      }
      await launchDesktopUpdate(installer,installDirectory,update,(percent,stage) => {
        activeUpdate.controller = undefined;
        progress(percent,stage);
      },controller.signal);
      app.quit();
    } catch (error) {
      if (installDirectory) await fs.promises.rm(installDirectory,{recursive:true,force:true}).catch(() => {});
      if (controller.signal.reason === automaticUpdatePaused) return {paused:true};
      if (controller.signal.aborted) return {cancelled:true};
      throw error;
    } finally {
      activeUpdate = undefined;
    }
  });
  ipcMain.handle('save-settings', (_, changes) => {
    if (Object.hasOwn(changes,'liveEngineerProfileUpdate')) {
      const {game,options} = changes.liveEngineerProfileUpdate ?? {};
      if (!liveEngineerGames.includes(game) || !isSettingsObject(options)) {
        throw new Error('Choose a game for these Live Engineer settings.');
      }
      const previous = config.liveEngineerProfiles[game];
      const profile = liveEngineerProfileWithChanges(previous,options);
      const next = {...config,liveEngineerProfiles:{...config.liveEngineerProfiles,[game]:profile}};
      save(next);
      config = next;
      const before = previous.liveEventOverrides;
      const after = profile.liveEventOverrides;
      if (game === 'lmu' && (after['sector-toggle']?.enabled === false ||
          sectorReportingStartMode(before['sector-toggle']) !== sectorReportingStartMode(after['sector-toggle']))) {
        sectorReportingOverride = undefined;
      }
      if (after['lap-toggle']?.enabled === false || before['last-lap']?.enabled !== after['last-lap']?.enabled) {
        resetLapReporting(game);
      }
      if (['engineerDamageAnnouncements','engineerOverheatAnnouncements'].some(key => previous[key] !== profile[key])) {
        damageAnnouncements.reset(game);
      }
      if (['engineerStartupTime','engineerTimeReminders','engineerFinalLap','engineerPitFuel'].some(key => previous[key] !== profile[key])) {
        stintAnnouncements.reset(game);
      }
      if (before !== after) refreshControllerProbe();
      return publicSettings();
    }
    if (Object.hasOwn(changes,'enabledGames')) {
      const requested = changes.enabledGames;
      if (evoBetaBuild !== true || !Array.isArray(requested) ||
          (!requested.includes('lmu') && !requested.includes('evo')) ||
          !requested.every(game => game === 'lmu' || game === 'evo')) {
        throw new Error('Choose at least one available game.');
      }
      const wasLmuEnabled = enabledGames().includes('lmu');
      const next = {...config,enabledGames:['lmu','evo'].filter(game => requested.includes(game))};
      save(next);
      config = next;
      if (wasLmuEnabled !== next.enabledGames.includes('lmu')) {
        watchLmuFolders();
        automaticRecordSharePreference++;
        lastAutomaticRecordShareCheck = undefined;
      }
      configureSimTelemetry();
      return publicSettings();
    }
    const gameLaunchChanges = Object.entries(changes).filter(([key,value]) =>
      ['lmuLaunchInVr','evoLaunchInVr','lmuMinimiseOnLaunch','evoMinimiseOnLaunch','showGameStartButton'].includes(key) && typeof value === 'boolean');
    if (gameLaunchChanges.length) {
      const next = {...config,...Object.fromEntries(gameLaunchChanges)};
      save(next);
      config = next;
      return publicSettings();
    }
    if (Object.hasOwn(changes,'launchGame')) {
      if (changes.launchGame !== 'last-used' && !enabledGames().includes(changes.launchGame)) throw new Error('Choose an enabled game.');
      const launchPage = changes.launchGame === 'last-used' ? 'sessions' : changes.launchPage ?? 'sessions';
      if (!['sessions','schedule'].includes(launchPage)) throw new Error('Choose a startup page.');
      const next = {...config,launchGame:changes.launchGame,launchPage};
      if (Object.hasOwn(changes,'raceControlStartupPage')) {
        if (!raceControlStartupPaths.has(changes.raceControlStartupPage)) throw new Error('Choose a RaceControl startup page.');
        next.raceControlStartupPage = changes.raceControlStartupPage;
      }
      save(next);
      config = next;
      return publicSettings();
    }
    const autoUploadPreferenceChanged = typeof changes.autoUploadFastestTelemetry === 'boolean' &&
      config.autoUploadFastestTelemetry !== changes.autoUploadFastestTelemetry;
    const popoutPreferenceChanged = typeof changes.keepPopoutsAboveMain === 'boolean' &&
      config.keepPopoutsAboveMain !== changes.keepPopoutsAboveMain;
    const allowed = ['shareTrackRecords', 'notificationSound', 'autoLoadTelemetry', 'suspensionLimits', 'trainerColdTyreTemperature', 'measurementUnits', 'turboPressureReference', 'limit', 'heights', 'enabled', 'presets', 'graphPresets', 'graphOrder', 'cornerTimeLossOpen', 'tyres', 'colors', 'speedActivations', 'deltaChannels', 'chartOverlays', 'hotTemperatures', 'hotTemperaturesByClass', 'hiddenGraphs', 'hiddenSummary', 'mergeSummaryBrakes', 'mergeSummaryEngineTemperatures', 'interfaceColour', 'elementColours', 'colourPresets', 'interfaceColourMode', 'interfaceBackgroundColour', 'graphBackgroundColour', 'textScalePercent', 'racingLineSpread', 'extraSummaryChannels', 'summaryChannelOrder', 'summaryChartHeights', 'summaryHeight', 'telemetrySidebarWidth', 'extraGraphChannels', 'telemetryNames', 'telemetryDecimals', 'telemetryReminderSeen'];
    for (const key of allowed) if (Object.hasOwn(changes, key)) config[key] = changes[key];
    for (const key of ['linkBorderColours','softThemeAccents']) {
      if (displayFields[key](changes[key])) config[key] = changes[key];
    }
    if (displayFields.activeColourProfile(changes.activeColourProfile)) {
      config.activeColourProfile = changes.activeColourProfile;
    }
    for (const key of ['interfaceCornerRadius','buttonCornerRadius']) {
      if (displayFields[key](changes[key])) config[key] = changes[key];
    }
    if (displayFields.telemetryGraphScrollPercent(changes.telemetryGraphScrollPercent)) {
      config.telemetryGraphScrollPercent = changes.telemetryGraphScrollPercent;
    }
    for (const key of ['sortCornersByNumber', 'sessionDetailsPinned', 'smoothSummaryLines']) {
      if (typeof changes[key] === 'boolean') config[key] = changes[key];
    }
    if (['load', 'telemetry', 'results'].includes(changes.sessionRowAction)) config.sessionRowAction = changes.sessionRowAction;
    if (typeof changes.ignoreZeroLapSessions === 'boolean') config.ignoreZeroLapSessions = changes.ignoreZeroLapSessions;
    if (Array.isArray(changes.favouriteSessions)) {
      config.favouriteSessions = [...new Set(changes.favouriteSessions.filter(key => typeof key === 'string' && key))];
    }
    if (evoBetaBuild === true) {
      if (isSettingsObject(changes.evoChannelView)) {
        const keys = [
          'enabled','presets','tyres','heights','hiddenGraphs','extraGraphChannels','graphOrder','graphPresets',
          'chartOverlays','deltaChannels','hiddenSummary','extraSummaryChannels','summaryChannelOrder','summaryChartHeights',
          'mergeSummaryBrakes','mergeSummaryEngineTemperatures','smoothSummaryLines','colors','speedActivations','cornerTimeLossOpen'
        ];
        const fields = settingsFileFields.get('display');
        config.evoChannelView = Object.fromEntries(keys
          .filter(key => Object.hasOwn(changes.evoChannelView,key) && fields[key](changes.evoChannelView[key]))
          .map(key => [key, changes.evoChannelView[key]]));
      }
      if (typeof changes.evoDriver === 'string') config.evoDriver = changes.evoDriver.trim().slice(0,160);
      for (const [key,validate] of [['evoTelemetryNames',displayFields.telemetryNames],
        ['evoTelemetryDecimals',displayFields.telemetryDecimals],['evoHotTemperaturesByClass',settingsMap(temperatureMap)],
        ['evoSuspensionLimits',settingsMap(limits => Array.isArray(limits) && limits.length === 6 &&
          limits.every(value => value === null || Number.isFinite(value)))]]) {
        if (Object.hasOwn(changes,key) && validate(changes[key])) config[key] = changes[key];
      }
    }
    if (evoBetaBuild === true && Array.isArray(changes.evoFavouriteSessions)) {
      config.evoFavouriteSessions = [...new Set(changes.evoFavouriteSessions.filter(key => typeof key === 'string' && key))];
    }
    if (Array.isArray(changes.telemetrySegments)) {
      config.telemetrySegments = changes.telemetrySegments.filter(validTelemetrySegment);
    }
    if (typeof changes.showTrackCorners === 'boolean') config.showTrackCorners = changes.showTrackCorners;
    if (Array.isArray(changes.telemetryBookmarks)) {
      config.telemetryBookmarks = changes.telemetryBookmarks.filter(validTelemetryNote);
    }
    if (typeof changes.previousStatsDriver === 'string' && config.primaryDriver) {
      const previous = changes.previousStatsDriver.trim().slice(0, 160);
      config.previousStatsDriver = driverIdentity(previous) === driverIdentity(config.primaryDriver) ? '' : previous;
    }
    if (changes.welcomeV13Seen === true) config.welcomeV13Seen = true;
    if (changes.liveMonitoringIntroSeen === true) config.liveMonitoringIntroSeen = true;
    if (changes.liveEngineerIntroSeen === true) config.liveEngineerIntroSeen = true;
    if (changes.evoTelemetryReminderSeen === true) config.evoTelemetryReminderSeen = true;
    const backgroundActivityChanged = validBackgroundActivityMode(changes.backgroundActivityMode) &&
      config.backgroundActivityMode !== changes.backgroundActivityMode;
    if (backgroundActivityChanged) config.backgroundActivityMode = changes.backgroundActivityMode;
    const controllerProfiles = changes.engineerControllerProfiles;
    const controllerBindingsChanged = liveEngineerGames.every(game =>
      validControllerBindings(controllerProfiles?.[game]?.bindings,game));
    if (controllerBindingsChanged) {
      config.engineerControllerProfiles = Object.fromEntries(liveEngineerGames.map(game => {
        const previous = config.engineerControllerProfiles[game];
        const bindings = controllerProfiles[game].bindings;
        const buttonNames = rememberControllerButtonNames(previous.buttonNames,[...previous.bindings,...bindings]);
        return [game,{bindings,buttonNames}];
      }));
    }
    if (typeof changes.downloadDesktopUpdatesInBackground === 'boolean') {
      config.downloadDesktopUpdatesInBackground = changes.downloadDesktopUpdatesInBackground;
      if (!config.downloadDesktopUpdatesInBackground && activeUpdate?.background) activeUpdate.controller?.abort();
    }
    const simPreferences = [...liveEngineerPreferences,'liveEngineerFullNames',
      'simTelemetryCloseToTray','simTelemetryAnnouncement','communityRecordAnnouncements','muteCommunityRecordsDuringRaces','liveEngineerFeedbackEnabled',
      'simTelemetryOpenWindow','simTelemetryFocusWindow'];
    for (const key of simPreferences) {
      if (typeof changes[key] === 'boolean') config[key] = changes[key];
    }
    if (changes.liveEngineerFeedbackEnabled === false || changes.backgroundActivityMode === 'off') {
      sectorReportingOverride = undefined;
      for (const game of lapReportingOverrides.keys()) resetLapReporting(game);
    }
    const nearGap = changes.liveEngineerNearGapMs;
    if (Number.isInteger(nearGap) && nearGap >= 500 && nearGap <= 5000 && nearGap % 500 === 0) {
      config.liveEngineerNearGapMs = nearGap;
    }
    if (typeof changes.announcementVoice === 'string' && Object.hasOwn(voiceSpecs,changes.announcementVoice) &&
        changes.announcementVoice !== config.announcementVoice) {
      config.announcementVoice = changes.announcementVoice;
      liveVoice.stop();
    }
    if (Number.isInteger(changes.simTelemetryVolume) && changes.simTelemetryVolume >= 0 && changes.simTelemetryVolume <= 100) {
      config.simTelemetryVolume = changes.simTelemetryVolume;
    }
    if ([80,90,100,110,120].includes(changes.simTelemetrySpeechSpeed)) {
      config.simTelemetrySpeechSpeed = changes.simTelemetrySpeechSpeed;
    }
    if ([-2,0,2].includes(changes.simTelemetrySpeechPitch)) {
      config.simTelemetrySpeechPitch = changes.simTelemetrySpeechPitch;
    }
    if (typeof changes.simTelemetryRadioTone === 'boolean') {
      config.simTelemetryRadioTone = changes.simTelemetryRadioTone;
    }
    if (typeof changes.simTelemetryAudioOutput === 'string' && changes.simTelemetryAudioOutput.length <= 256) {
      config.simTelemetryAudioOutput = changes.simTelemetryAudioOutput;
    }
    if (app.getName() === publicProduct && ['community','github'].includes(changes.desktopUpdateSource)) {
      config.desktopUpdateSource = changes.desktopUpdateSource;
    }
    if (typeof changes.desktopBetaUpdates === 'boolean' && changes.desktopBetaUpdates !== (config.desktopBetaUpdates === true)) {
      config.desktopBetaUpdates = changes.desktopBetaUpdates;
      syncElevation();
      activeUpdate?.controller?.abort();
      if (!config.desktopBetaUpdates) {
        if (stagedUpdate?.update.channel === 'beta') desktopUpdateNotice?.close();
        xrReplayWindow?.close();
      }
    }
    if (elevationBeta() && typeof changes.xrIncludeReference === 'boolean') {
      config.xrIncludeReference = changes.xrIncludeReference;
    }
    if (popoutPreferenceChanged) config.keepPopoutsAboveMain = changes.keepPopoutsAboveMain;
    if (typeof changes.showAllTooltips === 'boolean') config.showAllTooltips = changes.showAllTooltips;
    if (typeof changes.rememberPopoutPlacement === 'boolean') config.rememberPopoutPlacement = changes.rememberPopoutPlacement;
    if (typeof changes.lockWindow1080p === 'boolean' && (config.lockWindow1080p === true) !== changes.lockWindow1080p) {
      if (changes.lockWindow1080p) {
        rememberWindow('main',win);
        for (const [key, child] of popouts) if (!child.isDestroyed()) rememberWindow(key,child);
      }
      if (!changes.lockWindow1080p) {
        for (const [key, child] of popouts) if (!child.isDestroyed()) rememberWindow(key,child);
      }
      config.lockWindow1080p = changes.lockWindow1080p;
      if (config.lockWindow1080p) fit1080pWindows();
      else restoreWindowLayouts();
    }
    if (autoUploadPreferenceChanged) {
      const next = {...config,autoUploadFastestTelemetry:changes.autoUploadFastestTelemetry};
      save(next);
      config = next;
      automaticRecordSharePreference++;
      lastAutomaticRecordShareCheck = undefined;
      void checkAutomaticRecordShare();
    } else save();
    if (Object.hasOwn(changes,'liveEngineerFeedbackEnabled')) {
      damageAnnouncements.reset();
      stintAnnouncements.reset();
    }
    if (controllerBindingsChanged || Object.hasOwn(changes,'liveEngineerFeedbackEnabled')) {
      controllerGestures.cancel();
      refreshControllerProbe();
    }
    if (backgroundActivityChanged) pauseAutomaticUpdateIfNeeded();
    if (backgroundActivityChanged || simPreferences.some(key => Object.hasOwn(changes,key))) {
      configureSimTelemetry();
    } else if (Object.hasOwn(changes,'evoDriver') || Object.hasOwn(changes,'shareTrackRecords')) {
      reconcileEvoLiveTiming();
    }
    if (Object.hasOwn(changes,'autoLoadTelemetry')) updateSimTelemetryStatus();
    if (popoutPreferenceChanged) {
      for (const [key,child] of popouts) {
        if (key !== 'colours' && !child.isDestroyed()) child.setParentWindow(config.keepPopoutsAboveMain ? win : null);
      }
    }
    return publicSettings();
  });
  let setupDocument, setupOptionIndex, setupLibraryRoot;
  let setupLibraryFiles = new Map(), setupFileBusy = false;
  async function refreshSetupLibrary() {
    setupLibraryRoot = undefined;
    setupLibraryFiles = new Map();
    const candidates = setupDirectoryCandidates(config);
    for (const folder of candidates) {
      const root = await fs.promises.realpath(folder).catch(() => undefined);
      if (!root) continue;
      try {
        const {files,skipped} = await scanSetupDirectory(root);
        setupLibraryFiles = files;
        setupLibraryRoot = root;
        return {entries:[...files.values()].map(({item}) => item),skipped};
      } catch (error) {
        if (config.lmuUserData || error.code !== 'ENOTDIR') throw new Error('The LMU Setups folder could not be read.');
      }
    }
    return {entries:[],unavailable:true};
  }

  function rememberSetupDocument(document) {
    const item = catalogSetup(document,setupLibraryRoot);
    if (item) setupLibraryFiles.set(item.id,{filename:document.filename,item});
    return item;
  }

  async function listedSetupFilename(id) {
    const listed = setupLibraryFiles.get(id)?.filename;
    const filename = listed && await fs.promises.realpath(listed).catch(error => {
      if (!['ENOENT','ENOTDIR'].includes(error.code)) throw error;
    });
    if (filename && filename === listed) return filename;
  }

  ipcMain.handle('setup-file', async ({sender}, action, value) => {
    if (sender !== win.webContents || setupFileBusy) return;
    if (!setupEditingEnabled && action !== 'library' && action !== 'load') throw new Error('Setups is read-only.');
    setupFileBusy = true;
    try {
      if (action === 'library') return await refreshSetupLibrary();
      if (action === 'open' || action === 'load') {
        let filename;
        if (action === 'open') {
          const result = await dialog.showOpenDialog(win, {title:'Open Setup',filters:setupFilters,properties:['openFile'],
            defaultPath:setupDocument?.filename ?? setupLibraryRoot ?? setupDirectoryCandidates(config)[0]});
          if (result.canceled || !result.filePaths[0]) return;
          filename = await fs.promises.realpath(result.filePaths[0]);
        } else filename = await listedSetupFilename(value);
        if (!filename) {
          setupLibraryFiles.delete(value);
          return {unavailable:true};
        }
        const document = await readSetupFile(filename).catch(error => {
          if (action !== 'load' || !['ENOENT','ENOTDIR'].includes(error.code)) throw error;
        });
        if (!document) {
          setupLibraryFiles.delete(value);
          return {unavailable:true};
        }
        const entry = rememberSetupDocument(document);
        if (setupEditingEnabled) {
          setupOptionIndex = await optionsForSetup(document,setupDocumentTrack(document,entry));
          setupDocument = document;
        }
        return {setup:setupForViewer(document,setupOptionIndex,entry),entry};
      }
      if (action !== 'save' || !setupDocument || !isSettingsObject(value)) throw new Error('Open a setup before saving.');
      const lines = setupDocument.lines.slice();
      const fields = new Map(setupDocument.fields);
      let fuelChanged = false;
      for (const [id,index] of Object.entries(value)) {
        const field = setupDocument.fields.get(id);
        const choice = setupOptionIndex.get(id)?.get(index);
        if (!field || !choice || setupCoupledFields.has(id)) throw new Error('This setup option is unavailable.');
        if (field.index !== choice.index) {
          const suffix = choice.comment !== undefined ? '//' + choice.comment : '';
          lines[field.line] = field.prefix + choice.index + field.space + suffix;
          fields.set(id,{...field,index:choice.index,comment:choice.comment,label:choice.label});
          if (id === 'GENERAL.FuelSetting' || id === 'GENERAL.VirtualEnergySetting') fuelChanged = true;
        }
      }
      if (fuelChanged) {
        const key = 'GENERAL.FuelCapacitySetting';
        const capacity = fields.get(key);
        if (capacity?.comment !== undefined) {
          lines[capacity.line] = capacity.prefix + capacity.index + capacity.space;
          fields.set(key,{...capacity,comment:undefined,label:`Index ${capacity.index}`});
        }
      }
      const dir = path.dirname(setupDocument.filename);
      const result = await dialog.showSaveDialog(win, {title:'Save Setup As',filters:setupFilters,
        defaultPath:await suggestedSetupFilename(setupDocument.filename)});
      if (result.canceled || !result.filePath) return;
      const filename = path.extname(result.filePath) ? result.filePath : result.filePath + '.svm';
      if (path.extname(filename).toLowerCase() !== '.svm') throw new Error('Save with the .svm file extension.');
      await writeSetupCopy(filename,Buffer.from(lines.join(''),'latin1'));
      const saved = await fs.promises.realpath(filename).catch(() => filename);
      const document = {...setupDocument,filename:saved,lines,fields};
      const libraryEntry = catalogSetup(document,setupLibraryRoot);
      if (path.dirname(saved) !== dir) setupOptionIndex = await optionsForSetup(document,setupDocumentTrack(document,libraryEntry));
      setupDocument = document;
      const entry = rememberSetupDocument(document);
      return {setup:setupForViewer(document,setupOptionIndex,entry),entry};
    } finally {
      setupFileBusy = false;
    }
  });
  const readSetupReply = async response => JSON.parse((await readCommunityBody(response,256 * 1024)).toString('utf8'));

  async function setupDownloadLocation(track) {
    if (!track || track !== track.trim() || track.endsWith('.') || /[<>:"/\\|?*\x00-\x1f]/.test(track) ||
        /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(track)) {
      throw new Error('This setup has no valid LMU track variant folder.');
    }
    const root = await findSetupRoot(config);
    if (!root) throw new Error('The LMU Setups folder was not found. Check the LMU installation location in Settings.');
    const folder = path.join(root,track);
    await fs.promises.mkdir(folder).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    if (!(await fs.promises.lstat(folder)).isDirectory()) throw new Error('The LMU track variant folder is unavailable.');
    return fs.promises.realpath(folder);
  }

  const communitySetupTransfers = new Set();
  async function evoSetupRoot() {
    const {setups} = await resolveEvoFolders();
    if (!setups) return;
    const root = await fs.promises.realpath(setups).catch(() => undefined);
    if (root && (await fs.promises.stat(root).catch(() => null))?.isDirectory()) return root;
  }

  function safeEvoSetupName(value) {
    return typeof value === 'string' && value.length <= 160 && /^[^<>:"/\\|?*\x00-\x1f\x7f]+$/.test(value) &&
      value === value.trim() && !value.endsWith('.') && !/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(value);
  }

  async function evoSetupFiles(root) {
    const entries = new Map();
    if (!root) return entries;
    async function list(folder) {
      return fs.promises.readdir(folder,{withFileTypes:true}).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
    }
    for (const car of await list(root)) {
      if (!car.isDirectory() || !safeEvoSetupName(car.name)) continue;
      const carFolder = path.join(root,car.name);
      for (const track of await list(carFolder)) {
        if (!track.isDirectory() || !safeEvoSetupName(track.name)) continue;
        const trackFolder = path.join(carFolder,track.name);
        for (const file of await list(trackFolder)) {
          if (!file.isFile() || !safeEvoSetupName(file.name) || !/\.carsetup$/i.test(file.name)) continue;
          const fullPath = path.join(trackFolder,file.name);
          const id = setupFileId(fullPath);
          entries.set(id,{id,fullPath,filename:file.name,car:car.name,track:track.name});
        }
      }
    }
    return entries;
  }

  async function evoSetupDownloadFolder(root, ...components) {
    let folder = root;
    for (const component of components) {
      folder = path.join(folder,component);
      await fs.promises.mkdir(folder).catch(error => { if (error.code !== 'EEXIST') throw error; });
      const stat = await fs.promises.lstat(folder);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Choose a regular EVO setup folder.');
    }
    return folder;
  }

  ipcMain.handle('evo-setup-library',async (event,id) => {
    requireEvo(event);
    const root = await evoSetupRoot();
    const entries = await evoSetupFiles(root);
    let values;
    const selected = entries.get(id);
    if (selected) {
      try {
        const [filename,stat] = await Promise.all([
          fs.promises.realpath(selected.fullPath), fs.promises.lstat(selected.fullPath)
        ]);
        const relative = path.relative(root,filename);
        if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative) ||
            !stat.isFile() || stat.size > maxSetupBytes) {
          throw new Error('The EVO setup file is unavailable.');
        }
        values = await backend('evo-setup-values',{path:filename});
      } catch {
        values = {};
      }
    }
    return {root,values, entries:[...entries.values()].map(({fullPath,...entry}) => entry).sort((a,b) =>
      a.car.localeCompare(b.car) || a.track.localeCompare(b.track) || a.filename.localeCompare(b.filename))};
  });

  ipcMain.handle('community-setup',async ({sender,senderFrame},action,value,game) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame) return;
    if (!['list','upload','preview','download','remove'].includes(action)) throw new Error('Invalid community setup action.');
    const evo = game === 'evo';
    if (evo && !evoBetaBuild) throw new Error('This EVO setup action is unavailable.');
    const endpoint = evo ? evoCommunitySetupEndpoint : communitySetupEndpoint;
    const server = configuredCommunity();
    if (action === 'list') {
      const params = new URLSearchParams({page:Number.isSafeInteger(value?.page) ? String(Math.max(1,value.page)) : '1'});
      if (typeof value?.query === 'string' && value.query.trim()) params.set('q',value.query.trim().slice(0,160));
      const filters = ['track','class','car','driver'];
      for (const key of filters) {
        if (typeof value?.[key] === 'string' && value[key].trim()) params.set(key,value[key].trim().slice(0,160));
      }
      const data = await readSetupReply(await communityFetch(server,'?' + params,{},endpoint));
      if (!Array.isArray(data?.setups) || ![data.page,data.pageCount,data.total].every(Number.isSafeInteger)) {
        throw new Error('The server returned an invalid setup catalog.');
      }
      const setups = data.setups.filter(item => communityId.test(item?.id ?? '') &&
        typeof item.filename === 'string' && item.filename.length <= 200).map(item => ({
        id:item.id,filename:item.filename,...Object.fromEntries(['track','driver','model','vehicleClass','uploadedAt'].map(key =>
          [key, typeof item[key] === 'string' ? item[key].slice(0,160) : '']))
      }));
      const filterOptions = Object.fromEntries(filters.map(key => [key,Array.isArray(data.filterOptions?.[key])
        ? data.filterOptions[key].filter(option => typeof option === 'string' && option.length > 0 && option.length <= 160) : []]));
      return {setups,page:data.page,pageCount:data.pageCount,total:data.total,filterOptions,
        ownerActions:data.ownerActions === true && Boolean(config.communityOwnerEncrypted)};
    }
    if (typeof value !== 'string' || !communityId.test(value)) throw new Error('Invalid setup.');
    const transfer = endpoint + ':' + action + ':' + value;
    if (communitySetupTransfers.has(transfer)) throw new Error('This setup action is already in progress.');
    communitySetupTransfers.add(transfer);
    try {
      if (action === 'upload') {
        if (evo) {
          const root = await evoSetupRoot();
          const entry = (await evoSetupFiles(root)).get(value);
          if (!entry) return {unavailable:true};
          const real = await fs.promises.realpath(entry.fullPath);
          if (path.relative(root,real).startsWith('..' + path.sep) || path.isAbsolute(path.relative(root,real))) {
            throw new Error('Choose a setup from the EVO setup library.');
          }
          const stat = await fs.promises.stat(real);
          if (!stat.isFile() || !stat.size || stat.size > maxSetupBytes) throw new Error('Choose a setup file of 512 KiB or smaller.');
          const bytes = await fs.promises.readFile(real);
          const {filename,car,track} = entry;
          const headers = {'content-type':'application/octet-stream',
            'x-tt-setup':Buffer.from(JSON.stringify({filename,car,track,driver:config.evoDriver})).toString('base64url')};
          const result = await readSetupReply(await communityFetch(server,'',{method:'POST',headers,body:bytes},endpoint));
          if (!communityId.test(result?.id ?? '')) throw new Error('The server did not confirm the setup upload.');
          return result;
        }
        const filename = await listedSetupFilename(value);
        if (!filename) {
          setupLibraryFiles.delete(value);
          return {unavailable:true};
        }
        const stat = await fs.promises.stat(filename);
        if (!stat.isFile() || !stat.size || stat.size > maxSetupBytes) throw new Error('Choose a setup file of 512 KiB or smaller.');
        const bytes = await fs.promises.readFile(filename);
        const document = parseSetupBytes(filename,bytes);
        const entry = catalogSetup(document,setupLibraryRoot);
        if (!entry) throw new Error('This setup is no longer in the local library.');
        const headers = {'content-type':'application/octet-stream',
          'x-tt-setup':Buffer.from(JSON.stringify({filename:entry.filename,track:entry.track,driver:config.primaryDriver})).toString('base64url')};
        const result = await readSetupReply(await communityFetch(server,'',{method:'POST',headers,body:bytes},endpoint));
        if (!communityId.test(result?.id ?? '')) throw new Error('The server did not confirm the setup upload.');
        return result;
      }
      if (action === 'remove') {
        if (!config.communityOwnerEncrypted) throw new Error('Save the owner password in Settings → Sharing first.');
        if (!await askRendererConfirmation({title:'Remove Community Setup?',
          detail:'This removes the setup from the Community Server. Anyone who already saved a copy keeps it.',
          action:'Remove Setup'})) return;
        const password = safeStorage.decryptString(Buffer.from(config.communityOwnerEncrypted,'base64'));
        const result = await communityFetch(server,'/' + value,{method:'DELETE',headers:{'x-tt-owner-password':password}},endpoint);
        await discardCommunityBody(result);
        return {removed:true};
      }
      const response = await communityFetch(server,'/' + value,{},endpoint);
      const bytes = await readCommunityBody(response,maxSetupBytes).catch(error => {
        if (error instanceof TypeError || ['AbortError','TimeoutError'].includes(error.name)) {
          throw new Error(action === 'preview' ? 'The setup preview was interrupted. Select Preview to try again.'
            : 'The setup download was interrupted. Select Download to try again.');
        }
        throw error;
      });
      const header = response.headers.get('x-tt-setup') ?? '';
      const details = JSON.parse(Buffer.from(header,'base64url').toString('utf8') || '{}');
      if (evo) {
        if (details.id !== value || !safeEvoSetupName(details.filename) || !/\.carsetup$/i.test(details.filename) ||
            !safeEvoSetupName(details.track) || !safeEvoSetupName(details.model)) {
          throw new Error('The server returned invalid EVO setup details.');
        }
        const digest = createHash('sha256').update(details.track.toLowerCase()).update('\0')
          .update(details.model.toLowerCase()).update('\0').update(bytes).digest('hex');
        if (digest !== value) throw new Error('The downloaded setup did not match the server listing.');
        if (action === 'preview') {
          const fields = await backend('evo-setup-values',{base64:bytes.toString('base64')});
          if (!Object.keys(fields).length) throw new Error('Setup values are unavailable for this file.');
          return {setup:{id:value,filename:details.filename,track:details.track,model:details.model,
            car:details.model,vehicleClass:'',evo:true,fields}};
        }
        const root = await evoSetupRoot();
        if (!root) throw new Error('Save a setup in EVO first so its Car Setups folder exists.');
        const location = await evoSetupDownloadFolder(root,details.model,details.track);
        const filename = await suggestedSetupFilename(path.join(location,details.filename),false);
        await writeSetupCopy(filename,bytes);
        return {filename:path.basename(filename),track:details.track};
      }
      if (details.id !== value || typeof details.filename !== 'string' || details.filename.length > 200 ||
          typeof details.track !== 'string' || !/^[^<>:"/\\|?*\x00-\x1f]+\.svm$/i.test(details.filename)) {
        throw new Error('The server returned invalid setup details.');
      }
      const digest = createHash('sha256').update(details.track.toLowerCase()).update('\0').update(bytes).digest('hex');
      if (digest !== value) throw new Error('The downloaded setup did not match the server listing.');
      const document = parseSetupBytes(details.filename,bytes);
      if (action === 'preview') return {setup:setupForViewer(document,undefined,{id:value,track:details.track})};
      const location = await setupDownloadLocation(details.track);
      const filename = await suggestedSetupFilename(path.join(location,details.filename),false);
      await writeSetupCopy(filename,bytes);
      return {filename:path.basename(filename),localSetupId:setupFileId(filename),track:details.track};
    } catch (error) {
      if (action !== 'upload' && error.code === 'COMMUNITY_NOT_FOUND') return {unavailable:true};
      if (action === 'upload' && ['ENOENT','ENOTDIR'].includes(error.code)) {
        if (!evo) setupLibraryFiles.delete(value);
        return {unavailable:true};
      }
      throw error;
    } finally {
      communitySetupTransfers.delete(transfer);
    }
  });
  ipcMain.handle('export-telemetry-segments', async ({sender}, entries) => {
    if (sender !== win.webContents || !Array.isArray(entries) || !entries.length) {
      throw new Error('Select a track layout with segments.');
    }
    const saved = new Map((config.telemetrySegments ?? []).filter(validTelemetrySegment).map(segment => [segment.id,segment]));
    const segments = entries.map(entry => typeof entry === 'string' ? saved.get(entry) : entry);
    if (segments.some((segment,index) => !validTelemetrySegment(segment) ||
        (typeof entries[index] !== 'string' && !['map','estimated'].includes(segment.source)))) {
      throw new Error('The segments changed. Try exporting again.');
    }

    const {game,track,layout} = segments[0];
    const trackLabel = [track, ...(track === layout ? [] : [layout])].join(' - ')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').trim().slice(0, 120).trimEnd();
    const filename = game.toUpperCase() + ' - ' + trackLabel + ' - Segments.json';
    const parent = popouts.get('segments') ?? win;
    const result = await dialog.showSaveDialog(parent, {
      title:'Export Segments', filters:[{name:'Total Telemetry Segments', extensions:['json']}],
      defaultPath:path.join(app.getPath('downloads'),filename)
    });
    if (result.canceled || !result.filePath) return null;
    if (path.extname(result.filePath).toLowerCase() !== '.json') throw new Error('Choose a .json filename for the export.');
    await fs.promises.writeFile(result.filePath, JSON.stringify({
      format:'total-telemetry-segments', version:1, game, track, layout,
      ...(segments.some(segment => segment.source === 'map') ? {
        attribution:'© OpenStreetMap contributors', license:'ODbL-1.0', licenseUrl:'https://www.openstreetmap.org/copyright'
      } : {}),
      segments:segments.map(({name,from,to,source}) => ({name,startFraction:from,endFraction:to,...(source ? {source} : {})}))
    }, null, 2) + '\n');
    return path.basename(result.filePath);
  });
  ipcMain.handle('transfer-settings-file', async (_, action, category) => {
    const fields = settingsFileFields.get(category);
    if (category === 'evo-temperatures' && evoBetaBuild !== true) throw new Error('EVO settings are unavailable.');
    if (!fields || !['import', 'export'].includes(action)) throw new Error('Invalid settings file request.');
    const title = category === 'display' ? 'Display Settings' : 'Temperature Settings';
    const filters = [{name:'JSON settings file', extensions:['json']}];
    if (action === 'export') {
      const result = await dialog.showSaveDialog(win, {
        title:'Export ' + title, filters,
        defaultPath:path.join(app.getPath('downloads'), 'Total-Telemetry-' + category + '.json')
      });
      if (result.canceled || !result.filePath) return null;
      const settings = Object.fromEntries(Object.keys(fields).map(key => [key, config[key] ?? null]));
      await fs.promises.writeFile(result.filePath, JSON.stringify({
        format:settingsFileFormat, version:1, category, settings
      }, null, 2) + '\n');
      return path.basename(result.filePath);
    }

    const result = await dialog.showOpenDialog(win, {title:'Import ' + title, filters, properties:['openFile']});
    if (result.canceled || !result.filePaths.length) return null;
    const filename = result.filePaths[0];
    if ((await fs.promises.stat(filename)).size > 1024 * 1024) throw new Error('The settings file exceeds 1 MB.');
    let data;
    try {
      data = JSON.parse(await fs.promises.readFile(filename, 'utf8'));
    } catch {
      throw new Error('Could not read a valid JSON settings file.');
    }
    if (data?.format !== settingsFileFormat || data.version !== 1 || data.category !== category ||
        !isSettingsObject(data.settings) || !Object.keys(data.settings).length) {
      throw new Error('Choose a Total Telemetry ' + title + ' file.');
    }
    const next = {...config};
    for (const [key, value] of Object.entries(data.settings)) {
      if (category === 'display' && key === 'driverTrainerEnabled') continue;
      if (!Object.hasOwn(fields, key) || (value !== null && !fields[key](value))) {
        throw new Error('The settings file contains an invalid setting.');
      }
      if (value === null) delete next[key];
      else next[key] = value;
    }
    if (category === 'display' && colourPresetFields.some(key => Object.hasOwn(data.settings,key))) {
      if (!Object.hasOwn(data.settings,'activeColourProfile')) delete next.activeColourProfile;
      if (!Object.hasOwn(data.settings,'linkBorderColours')) delete next.linkBorderColours;
      if (!Object.hasOwn(data.settings,'softThemeAccents')) delete next.softThemeAccents;
    }
    save(next);
    config = next;
    return {filename:path.basename(filename), settings:{...publicSettings(), appVersion:app.getVersion()}};
  });
  ipcMain.handle('set-discord-webhook', ({sender}, value) => {
    if (sender !== win.webContents) throw new Error('Open Settings in the main window.');
    const next = {...config};
    if (value === null) {
      next.discordWebhookEncrypted = '';
    } else {
      discordWebhook(value);
      if (!safeStorage.isEncryptionAvailable() ||
          (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
        throw new Error('Secure storage is unavailable on this computer.');
      }
      next.discordWebhookEncrypted = safeStorage.encryptString(value).toString('base64');
    }
    save(next);
    config = next;
    return Boolean(config.discordWebhookEncrypted);
  });
  ipcMain.handle('reset-settings', async () => {
    if (movingTelemetry) throw new Error('Wait for the telemetry move to finish.');
    const result = await dialog.showMessageBox(win, {
      type: 'warning', title: 'Reset All Settings', message: 'Reset all Total Telemetry settings?',
      detail: 'This clears saved preferences, presets and folder locations. Your community server address, shared key and Discord webhook settings are kept. You must confirm your driver again. Confirming the same driver restores your Track Records identity and open requests. Your telemetry recordings and results files stay on disk.',
      buttons: ['Cancel', 'Reset All Settings'], defaultId: 0, cancelId: 0
    });
    if (result.response !== 1 || win.isDestroyed()) return;
    if (windowsStartupAvailable) app.setLoginItemSettings({...windowsStartupOptions(),openAtLogin:false});
    const {communityServer, communityKeyEncrypted, discordWebhookEncrypted, tprHttpsDefaultsApplied, colourSchemePromptVersion, welcomeV13Seen} = config;
    const {trackRecordClientId,trackRecordSecretEncrypted,primaryDriver,previousRecordDriver,trackRecordDriverProfiles} = config;
    const retained = {...newLiveSettings(), communityServer, communityKeyEncrypted, discordWebhookEncrypted, tprHttpsDefaultsApplied, colourSchemePromptVersion, welcomeV13Seen,
      liveMonitoringIntroSeen:true,liveEngineerIntroSeen:true,requestedLapReadyResetAt:Date.now(),
      telemetryBookmarks:config.telemetryBookmarks,
      pendingTelemetryNoteMove:config.pendingTelemetryNoteMove,
      deletedTelemetryRecordings:config.deletedTelemetryRecordings,
      trackRecordClientId,trackRecordSecretEncrypted,trackRecordDriverProfiles,previousRecordDriver:primaryDriver || previousRecordDriver};
    const wasLocked1080p = config.lockWindow1080p === true;
    config.lockWindow1080p = false;
    if (wasLocked1080p) restoreWindowLayouts();
    save(retained);
    config = retained;
    liveVoice.stop();
    if (activeUpdate?.background) activeUpdate.controller?.abort();
    configureSimTelemetry();
    closeSchedule();
    trackRecordSyncState = undefined;
    generation++;
    sessionIndex = [];
    resultRecordIndex = [];
    recentLapOutput.clear();
    pendingLapReads.clear();
    lapCacheBytes = 0;
    watchLmuFolders();
    win.webContents.reload();
  });
  ipcMain.handle('folder', async (_, type) => {
    if (movingTelemetry) throw new Error('Wait for the telemetry move to finish.');
    const automatic = type === 'first-run-installation';
    const detection = /^detect-(telemetry|results|setups)$/.exec(type)?.[1];
    if (!automatic && !detection && !['installation', 'telemetry', 'secondaryTelemetry', 'remove-secondary-telemetry', 'results', 'setups'].includes(type)) return publicSettings();
    if (automatic && (process.platform !== 'win32' || config.telemetry || config.secondaryTelemetry || config.results)) return publicSettings();
    let folder;
    const userData = automatic
      ? await fs.promises.stat(path.join(defaultInstallation, 'UserData')).catch(() => null)
      : null;
    if (detection === 'setups') {
      const detectedFolder = await findSetupRoot({...config,lmuSetupsFolder:undefined});
      if (!detectedFolder) throw new Error('LMU Setups folder not found. Choose the LMU installation to locate it.');
      delete config.lmuSetupsFolder;
      save();
      return {...publicSettings(),detectedFolder};
    } else if (detection) {
      const suffix = detection === 'telemetry' ? ['Telemetry'] : ['Log','Results'];
      for (const root of lmuUserDataCandidates(config)) {
        const candidate = path.join(root,...suffix);
        if ((await fs.promises.stat(candidate).catch(() => null))?.isDirectory()) {
          folder = candidate;
          break;
        }
      }
      if (!folder) throw new Error('LMU folder not found. Choose the installation or select the folder manually.');
    } else if (type === 'remove-secondary-telemetry') {
      config.secondaryTelemetry = '';
    } else if (userData?.isDirectory()) {
      folder = defaultInstallation;
    } else {
      const title = automatic || type === 'installation' ? 'Select your Le Mans Ultimate installation' :
        type === 'telemetry' ? 'Select your telemetry folder' :
        type === 'secondaryTelemetry' ? 'Select your secondary telemetry folder' :
        type === 'setups' ? 'Select your Le Mans Ultimate setups folder' : 'Select your session results folder';
      const result = await dialog.showOpenDialog(win, {title, properties:['openDirectory']});
      if (result.canceled || !result.filePaths[0]) return publicSettings();
      folder = result.filePaths[0];
    }
    if (automatic || type === 'installation') {
      const root = path.basename(folder).toLowerCase() === 'userdata' ? folder : path.join(folder, 'UserData');
      config.lmuUserData = root;
      config.telemetry = path.join(root, 'Telemetry');
      config.results = path.join(root, 'Log', 'Results');
      config.lmuFolderSources = {...config.lmuFolderSources,telemetry:'detected',results:'detected'};
    } else if (folder) {
      const key = detection ?? type;
      config[key === 'setups' ? 'lmuSetupsFolder' : key] = folder;
      if (key === 'telemetry' || key === 'results') {
        config.lmuFolderSources = {...config.lmuFolderSources,[key]:detection ? 'detected' : 'manual'};
      }
    }
    generation++;
    failedImports = [];
    watchLmuFolders();
    save();
    return detection ? {...publicSettings(),detectedFolder:folder} : publicSettings();
  });
  ipcMain.handle('settings-folder-status', async ({sender,senderFrame},game) => {
    if (sender !== win.webContents || senderFrame !== sender.mainFrame) return null;
    const current = config;
    let folders, sources;
    if (game === 'lmu') {
      folders = {
        telemetry:current.telemetry,
        secondaryTelemetry:current.secondaryTelemetry,
        results:current.results,
        setups:current.lmuSetupsFolder || await findSetupRoot(current)
      };
      sources = {...current.lmuFolderSources,secondaryTelemetry:'manual',
        setups:current.lmuSetupsFolder ? 'manual' : 'detected'};
    } else if (game === 'evo' && enabledGames().includes('evo')) {
      const resolved = await resolveEvoFolders(current.evoFolders,current.evoFolder);
      folders = Object.fromEntries(Object.keys(evoFolderNames).map(key => [key,resolved[key]]));
      sources = Object.fromEntries(Object.keys(folders).map(key => [key,current.evoFolders?.[key] ? 'manual' : 'detected']));
    } else return null;
    const status = await Promise.all(Object.entries(folders).map(async ([key,folder]) => {
      const exists = folder && (await fs.promises.stat(folder).catch(() => null))?.isDirectory();
      return [key,{path:folder || '',source:exists ? sources[key] || 'configured' : folder ? 'missing' : 'unset'}];
    }));
    return Object.fromEntries(status);
  });
  const pendingTelemetryFolderSizes = new Map();
  ipcMain.handle('telemetry-folder-sizes', async ({sender,senderFrame},game) => {
    if (sender !== win.webContents || senderFrame !== sender.mainFrame || !enabledGames().includes(game)) return null;
    let folders;
    if (game === 'lmu') {
      folders = {telemetry:config.telemetry,secondaryTelemetry:config.secondaryTelemetry};
    } else {
      const {motec} = await resolveEvoFolders(config.evoFolders,config.evoFolder);
      folders = {motec};
    }
    return Object.fromEntries(await Promise.all(Object.entries(folders).filter(([,folder]) => folder).map(async ([key,folder]) => {
      let measurement = pendingTelemetryFolderSizes.get(folder);
      if (!measurement) {
        measurement = measureTelemetryFolder(folder).catch(() => null).finally(() => pendingTelemetryFolderSizes.delete(folder));
        pendingTelemetryFolderSizes.set(folder,measurement);
      }
      return [key,{path:folder,bytes:await measurement}];
    })));
  });
  ipcMain.handle('open-game-folder', async ({sender,senderFrame}, game, type) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame) return;
    let folder;
    if (game === 'lmu' && ['telemetry','secondaryTelemetry','results','setups'].includes(type)) {
      folder = type === 'setups' ? await findSetupRoot(config) : config[type];
    } else if (game === 'evo' && enabledGames().includes('evo') && Object.hasOwn(evoFolderNames,type)) {
      folder = (await resolveEvoFolders())[type];
    } else return;
    if (!folder || !(await fs.promises.stat(folder).catch(() => null))?.isDirectory()) {
      throw new Error(game === 'lmu' && type === 'setups' ? 'The LMU Setups folder was not found. Check the LMU installation location.'
        : 'This folder is unavailable. Choose its location again.');
    }
    if (await shell.openPath(folder)) throw new Error('The folder could not be opened.');
  });
  let distanceScan, distanceKey, distanceResult;
  ipcMain.handle('confirm-primary-driver', ({sender}, name) => {
    if (sender !== win.webContents) throw new Error('Confirm your driver from the main window.');
    if (typeof name !== 'string' || !recordedDriverChoices().some(driver => driver.name === name)) {
      throw new Error('Choose a driver with a completed timed lap in your telemetry folder.');
    }
    const key = driverIdentity(name);
    if (key === driverIdentity(config.primaryDriver)) return publicSettings();
    const profiles = new Map(Object.entries(config.trackRecordDriverProfiles ?? {}));
    const current = config.primaryDriver || config.previousRecordDriver;
    if (current) profiles.set(driverIdentity(current), {
      name:current, profile:config.primaryDriverProfile,
      client:config.trackRecordClientId, secret:config.trackRecordSecretEncrypted, statsAlias:config.previousStatsDriver
    });
    const restored = profiles.get(key);
    profiles.delete(key);
    const next = {...config, primaryDriver:restored?.name ?? name, primaryDriverProfile:restored?.profile ?? randomUUID(),
      previousStatsDriver:restored?.statsAlias ?? '',
      trackRecordDriverProfiles:Object.fromEntries(profiles)};
    delete next.previousRecordDriver;
    delete next.trackRecordClientId;
    delete next.trackRecordSecretEncrypted;
    if (restored?.client && restored.secret) {
      next.trackRecordClientId = restored.client;
      next.trackRecordSecretEncrypted = restored.secret;
    }
    save(next);
    config = next;
    trackRecordSyncState = undefined;
    generation++;
    resultRecordIndex = [];
    return publicSettings();
  });
  ipcMain.handle('results-distance', async () => {
    const folder = config.results;
    const {primaryDriver, previousStatsDriver} = config;
    if (!folder) return {drivers:[], errors:0};
    let files;
    try {
      const names = await fs.promises.readdir(folder);
      files = await Promise.all(names.filter(name => name.toLowerCase().endsWith('.xml')).sort().map(async name => {
        const stats = await fs.promises.stat(path.join(folder,name),{bigint:true}).catch(() => null);
        return [name,stats && fileSignature(stats)];
      }));
    } catch (error) {
      if (error.code === 'ENOENT') return {drivers:[], errors:0};
      throw error;
    }
    const key = JSON.stringify([folder, files, primaryDriver, previousStatsDriver]);
    if (distanceKey === key && distanceResult) return distanceResult;
    if (distanceScan?.key === key) return distanceScan.promise;
    const scan = {key, promise:backend('results-distance', {results:folder, primaryDriver, previousStatsDriver})};
    distanceScan = scan;
    try {
      const result = await scan.promise;
      if (distanceScan === scan) {
        distanceKey = key;
        distanceResult = result;
      }
      return result;
    } finally {
      if (distanceScan === scan) distanceScan = undefined;
    }
  });
  ipcMain.handle('move-telemetry', async ({sender}) => {
    if (sender !== win.webContents) throw new Error('Open Maintenance in the main window.');
    if (movingTelemetry) throw new Error('A telemetry move is already in progress.');
    const {telemetry,secondaryTelemetry} = config;
    if (!telemetry || !secondaryTelemetry) throw new Error('Choose both telemetry folders first.');
    movingTelemetry = true;
    try {
      recoverTelemetryNoteMove();
      const sourceFolder = await fs.promises.realpath(telemetry);
      const targetFolder = await fs.promises.realpath(secondaryTelemetry);
      if (path.relative(sourceFolder,targetFolder) === '') throw new Error('Choose two different folders.');
      const [sourceDirectory,targetDirectory] = await Promise.all([
        fs.promises.stat(sourceFolder,{bigint:true}),fs.promises.stat(targetFolder,{bigint:true})
      ]);
      if (!targetDirectory.isDirectory()) throw new Error('The secondary folder is unavailable.');
      const sameDrive = sourceDirectory.dev === targetDirectory.dev;
      const entries = await fs.promises.readdir(sourceFolder,{withFileTypes:true});
      const files = [], issues = [], moved = [];
      let bytes = 0n, freeBytes = 0n;
      for (const entry of entries) {
        if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== '.duckdb') continue;
        const source = path.join(telemetry,entry.name), destination = path.join(secondaryTelemetry,entry.name);
        try {
          await Promise.all([checkTelemetryWal(source),checkTelemetryWal(destination)]);
          const [original,existing] = await Promise.all([telemetryFileStat(source),telemetryMoveDestination(destination)]);
          if (existing) {
            if (original.size !== existing.size || await telemetryDigest(source) !== await telemetryDigest(destination)) {
              throw new Error('The destination contains a different recording with the same name.');
            }
          }
          files.push({source,destination,name:entry.name,sourceStamp:fileSignature(original),
            destinationStamp:existing && fileSignature(existing)});
          bytes += original.size;
          // Moving within a drive uses the same space unless a verified copy is already there.
          if (original.nlink === 1n && (!sameDrive || existing)) freeBytes += original.blocks * 512n;
        } catch (error) {
          issues.push(entry.name + ': ' + error.message);
        }
      }
      const total = files.length + issues.length;
      if (!files.length) return {moved,issues,total,cancelled:false,telemetryBookmarks:config.telemetryBookmarks};
      const telemetryMove = {count:files.length,bytes:Number(bytes),freeBytes:Number(freeBytes),sameDrive,skipped:issues.length};
      for (const [title,detail,action] of [
        ['Move Telemetry Recordings?', 'From ' + telemetry + '\nTo ' + secondaryTelemetry, 'Continue'],
        ['Confirm Recording Move', 'Close Le Mans Ultimate before moving recordings. Each original is removed after its copy is verified.', 'Move Recordings']
      ]) {
        if (!await askRendererConfirmation({title,detail,action,telemetryMove})) {
          return {moved:[],issues:[],cancelled:true,telemetryBookmarks:config.telemetryBookmarks};
        }
      }
      generation++;
      await activeScan?.catch(() => {});
      const [currentSource,currentTarget] = await Promise.all([
        fs.promises.realpath(telemetry),fs.promises.realpath(secondaryTelemetry)
      ]);
      if (path.relative(sourceFolder,currentSource) || path.relative(targetFolder,currentTarget)) {
        throw new Error('A telemetry folder changed after the move was reviewed.');
      }
      const progress = (completed,filename) => {
        if (!sender.isDestroyed()) sender.send('telemetry-move-progress',{completed,total:files.length,filename});
      };
      let completed = 0;
      for (const [index,file] of files.entries()) {
        if (sender.isDestroyed()) break;
        const {source,destination,name} = file;
        progress(index,name);
        completed++;
        const hadPendingNotes = Boolean(config.pendingTelemetryNoteMove);
        try {
          await moveTelemetryFile(source,destination,file);
        } catch (error) {
          issues.push(name + ': ' + error.message);
          if (!hadPendingNotes && config.pendingTelemetryNoteMove) {
            try { recoverTelemetryNoteMove(); } catch { /* Retry from the saved move on restart. */ }
          }
          continue;
        }
        moved.push({source,destination});
        if (!hadPendingNotes && config.pendingTelemetryNoteMove) {
          try { finishTelemetryNoteMove(true); }
          catch (error) {
            issues.push(name + ': Recording moved. Note paths could not be saved and will be recovered. ' + error.message);
          }
        }
      }
      progress(completed,'');
      return {moved,issues,total,cancelled:false,telemetryBookmarks:config.telemetryBookmarks};
    } finally {
      movingTelemetry = false;
    }
  });
  async function recycleTelemetryRecordings(files,sender,{verify,recoverJournal = false} = {}) {
    const entries = new Map();
    for (const {session} of files) {
      const keys = session.laps.filter(lap => lap.kind === 'complete' && lap.time > 0).map(lap => recordLapKey(session,lap));
      if (keys.length) entries.set(session.path,{path:session.path,keys});
    }
    const pending = new Set(entries.values());
    if (pending.size) {
      const next = {...config,deletedTelemetryRecordings:[...(config.deletedTelemetryRecordings ?? []),...pending]};
      save(next);
      config = next;
    }
    const deleted = [], issues = [];
    try {
      for (const file of files) {
        if (sender.isDestroyed()) break;
        const {session,stats} = file;
        const filename = session.path;
        try {
          if (verify) await verify(file);
          if (await telemetryStamp(filename) !== fileSignature(stats)) {
            throw new Error('This recording changed. Review it again before deleting.');
          }
          const journal = await telemetryJournal(filename);
          if (journal && (!recoverJournal || !journal.isFile())) {
            throw new Error('This recording has an active database journal.');
          }
          const stamp = session.recordingStamp;
          const expectedStamp = journal ? await backend('checkpoint-recording',{path:filename,stamp}) : stamp;
          await checkTelemetryWal(filename);
          const current = await telemetryFileStat(filename);
          if (current.dev !== stats.dev || current.ino !== stats.ino ||
              `${current.mtimeNs}:${current.size}` !== expectedStamp || (!journal && current.ctimeNs !== stats.ctimeNs)) {
            throw new Error('This recording changed. Review it again before deleting.');
          }
          await shell.trashItem(filename);
          deleted.push(filename);
          const entry = entries.get(filename);
          if (entry) entry.removed = true;
        } catch (error) {
          issues.push({filename,message:error.message});
        }
      }
    } finally {
      if (deleted.length) {
        generation++;
        const removed = new Set(deleted);
        sessionIndex = sessionIndex.filter(session => !removed.has(session.path));
      }
      if (pending.size) {
        config = {...config,deletedTelemetryRecordings:config.deletedTelemetryRecordings
          .filter(entry => !pending.has(entry) || entry.removed)};
        try { save(); } catch { /* The persisted entries can be recovered by checking the paths. */ }
      }
    }
    return {deleted,issues};
  }

  ipcMain.handle('trash-telemetry-recording', async ({sender,senderFrame},filename,stamp) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame || movingTelemetry) {
      throw new Error('Telemetry maintenance is unavailable.');
    }
    if (typeof stamp !== 'string' || typeof filename !== 'string' || path.extname(filename).toLowerCase() !== '.duckdb' ||
        ![config.telemetry,config.secondaryTelemetry].some(folder => folder &&
          path.relative(path.resolve(folder),path.dirname(path.resolve(filename))) === '')) {
      throw new Error('Choose a recording from My Recent Sessions.');
    }
    movingTelemetry = true;
    try {
      await activeScan?.catch(() => {});
      const session = sessionIndex.find(item => item.path === filename);
      if (session?.recordingStamp !== stamp) throw new Error('This recording changed. Review it again before deleting.');
      const stats = await telemetryFileStat(filename);
      if (`${stats.mtimeNs}:${stats.size}` !== stamp) {
        throw new Error('This recording changed. Review it again before deleting.');
      }
      const {issues} = await recycleTelemetryRecordings([{session,stats}],sender,{recoverJournal:true});
      if (issues.length) throw new Error(issues[0].message);
    } finally {
      movingTelemetry = false;
    }
  });

  ipcMain.handle('clean-up-telemetry', async ({sender,senderFrame}) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame ||
        !enabledGames().includes('lmu') || movingTelemetry) throw new Error('Telemetry maintenance is unavailable.');
    const options = indexOptions();
    const driver = driverIdentity(options.primaryDriver);
    if (!driver) throw new Error('Confirm your primary driver in General settings first.');
    const folders = [options.telemetry,options.secondaryTelemetry];
    if (!folders.some(Boolean)) throw new Error('Choose a telemetry folder first.');
    const favourites = config.favouriteSessions;
    const favouriteKeys = new Set(favourites ?? []);
    const optionsKey = JSON.stringify(options);
    const current = () => config.favouriteSessions === favourites &&
      JSON.stringify(indexOptions()) === optionsKey && enabledGames().includes('lmu');
    const changed = () => new Error('The telemetry library changed. Review the cleanup again before moving files.');
    movingTelemetry = true;
    try {
      await activeScan?.catch(() => {});
      const sources = await indexSourcesKey(options);
      if (sources === undefined) throw new Error('Check that your telemetry and results folders are available.');
      const {sessions,resultEvents} = await indexTelemetry(options);
      const favouriteResultPaths = new Set(resultEvents.filter(event => event.telemetryPath &&
        (favouriteKeys.has(favouriteSessionKey(event)) || favouriteKeys.has(favouriteSessionKey(event,event.resultsDriver))))
        .map(event => event.telemetryPath));
      const groups = new Map();
      for (const session of sessions) {
        if (driverIdentity(session.driver) !== driver) continue;
        const key = telemetryCleanupGroup(session);
        if (!key) continue;
        const group = groups.get(key) ?? [];
        groups.set(key,group);
        group.push(session);
      }
      const files = [];
      for (const group of groups.values()) {
        const recordings = await Promise.all(group.map(async session => {
          const folder = folders.findIndex(folder => folder && !path.relative(folder,path.dirname(session.path)));
          if (folder < 0) return;
          const stats = await telemetryFileStat(session.path).catch(() => null);
          if (!stats || `${stats.mtimeNs}:${stats.size}` !== session.recordingStamp ||
              await telemetryJournal(session.path).catch(() => true)) return;
          const time = officialTimedLaps(session).reduce((best,lap) => Math.min(best,lap.time),Infinity);
          return {session,stats,time,secondary:folder === 1};
        }));
        const stable = recordings.filter(Boolean);
        const best = stable.reduce((time,recording) => Math.min(time,recording.time),Infinity);
        if (!Number.isFinite(best)) continue;
        const keepers = stable.filter(recording => recording.time === best);
        for (const recording of stable) {
          const {session,time} = recording;
          const favourite = favouriteKeys.has(favouriteSessionKey(session)) || favouriteResultPaths.has(session.path);
          if (time === best || favourite || session.laps.some(lap => lap.kind === 'complete' &&
              lap.validity === 'unconfirmed' && lap.time > 0 && lap.time <= best)) continue;
          files.push({...recording,keepers});
        }
      }
      if (!current() || await indexSourcesKey(options) !== sources) throw changed();
      if (!files.length) return {deleted:[],issues:[],cancelled:false};
      const estimatedBlocks = files.reduce((sum,{stats}) => sum + (stats.nlink === 1n ? stats.blocks : 0n),0n);
      const count = files.length;
      const telemetryCleanup = {freeBytes:Number(estimatedBlocks * 512n),files:files.map(({session,stats,secondary}) =>
        ({name:path.basename(session.path),bytes:Number(stats.size),secondary}))};
      if (!await askRendererConfirmation({title:'Clean Up Telemetry?',
        detail:`${count.toLocaleString()} ${count === 1 ? 'recording will' : 'recordings will'} move to the Recycle Bin.`,
        action:'Move to Recycle Bin',telemetryCleanup})) return {deleted:[],issues:[],cancelled:true};
      if (!current() || await indexSourcesKey(options) !== sources) throw changed();
      const verify = async ({keepers}) => {
        if (!current()) throw changed();
        for (const {session,stats} of keepers) {
          try {
            if (await telemetryStamp(session.path) === fileSignature(stats) && !await telemetryJournal(session.path)) return;
          } catch { /* Another recording with the same fastest lap may still be available. */ }
        }
        throw new Error('The fastest recording for this car and track layout changed.');
      };
      const {deleted,issues} = await recycleTelemetryRecordings(files,sender,{verify});
      return {deleted,issues:issues.map(({filename,message}) => path.basename(filename) + ': ' + message),cancelled:false};
    } finally {
      movingTelemetry = false;
    }
  });

  ipcMain.handle('trash-failed-imports', async ({sender}) => {
    if (sender !== win.webContents || movingTelemetry) throw new Error('Telemetry maintenance is unavailable.');
    const candidates = [...new Map(failedImports.map(file => [file.path,file])).values()];
    if (!candidates.length) return {trashed:0,issues:[],cancelled:false};
    movingTelemetry = true;
    try {
      const failedImportReview = candidates.map(file =>
        ({name:path.basename(file.path),folder:path.dirname(file.path),kind:file.kind,reason:file.reason}));
      if (!await askRendererConfirmation({title:'Move Failed Imports to the Recycle Bin?',
        detail:`${candidates.length.toLocaleString()} ${candidates.length === 1 ? 'file' : 'files'} will move to the Recycle Bin. Files that changed or now import successfully will stay in their folders.`,
        action:'Move to Recycle Bin',failedImportReview})) return {trashed:0,issues:[],cancelled:true};
      generation++;
      await activeScan?.catch(() => {});
      const index = await indexTelemetry();
      const stillFailing = new Map((index.failedImports ?? []).map(file => [file.path,file.stamp]));
      const issues = [];
      let trashed = 0;
      for (const file of candidates) {
        try {
          if (!stillFailing.has(file.path)) throw new Error('The file is no longer a failed import.');
          const info = await fs.promises.lstat(file.path,{bigint:true});
          if (!info.isFile() || stillFailing.get(file.path) !== file.stamp ||
              info.size.toString() !== file.size || info.mtimeNs.toString() !== file.modified) {
            throw new Error('The file changed since the scan.');
          }
          if (path.extname(file.path).toLowerCase() === '.duckdb') await checkTelemetryWal(file.path);
          await shell.trashItem(file.path);
          trashed++;
        } catch (error) {
          issues.push(path.basename(file.path) + ': ' + error.message);
        }
      }
      return {trashed,issues,cancelled:false};
    } finally {
      movingTelemetry = false;
    }
  });
  function indexOptions() {
    return {telemetry:config.telemetry, secondaryTelemetry:config.secondaryTelemetry,
      results: config.results, primaryDriver: config.primaryDriver, previousStatsDriver: config.previousStatsDriver,
      cache:path.join(app.getPath('userData'),'lap-index-v1.json')};
  }
  function indexTelemetry(options = indexOptions()) {
    return backend('index',options);
  }
  let indexSnapshot, indexRevision = 0;
  async function scanSessionIndex() {
    const token = generation;
    const options = indexOptions();
    const optionsKey = JSON.stringify(options);
    const stale = () => token !== generation || movingTelemetry || optionsKey !== JSON.stringify(indexOptions());
    const sources = await indexSourcesKey(options);
    if (stale()) return {stale:true};
    if (sources !== undefined && !recordingInventoryDirty &&
        indexSnapshot?.generation === token && indexSnapshot.options === optionsKey && indexSnapshot.sources === sources) {
      return indexSnapshot.response;
    }
    const result = await indexTelemetry(options);
    if (stale()) return {stale:true};
    const folders = [options.telemetry,options.secondaryTelemetry];
    const inventoryPath = path.join(app.getPath('userData'),'telemetry-inventory-v1.json');
    const files = await reconcileTelemetryFiles(result.sessions,folders,inventoryPath,token);
    if (!files || stale()) return {stale:true};
    sessionIndex = result.sessions;
    if (files.missingKeys.size !== missingTelemetryKeys.size ||
        [...files.missingKeys].some(key => !missingTelemetryKeys.has(key))) generation++;
    indexedTelemetryGeneration = generation;
    indexedTelemetryKeys = files.liveKeys;
    missingTelemetryKeys = files.missingKeys;
    failedImports = result.failedImports ?? [];
    resultRecordIndex = result.resultRecords ?? [];
    resultEventIndex = result.resultEvents ?? [];
    const response = {...result,indexRevision:++indexRevision,missingTelemetryPaths:files.missing,recordedDrivers:recordedDriverChoices()};
    // Failed imports may recover without a file change, for example when LMU closes a recording.
    indexSnapshot = result.errors.length ? undefined : {generation,options:optionsKey,sources,response};
    return response;
  }
  ipcMain.handle('scan', async (_, knownRevision) => {
    if (movingTelemetry) return {moving:true};
    activeScan ??= scanSessionIndex().finally(() => { activeScan = null; });
    const response = await activeScan;
    if (response.indexRevision !== undefined) void checkAutomaticRecordShare();
    const watchingLocalFolders = watchingLocalLmuFolders();
    return response.indexRevision !== undefined && response.indexRevision === knownRevision
      ? {unchanged:true,watchingLocalFolders} : {...response,watchingLocalFolders};
  });
  ipcMain.handle('event-results-details', ({sender}, filename, stage, detail) => {
    if (sender !== win.webContents || !resultEventIndex.some(event =>
      event.path === filename && event.session === stage)) {
      throw new Error('Results are no longer in the library.');
    }
    return backend('event-results-details',{path:filename,stage,source:detail === true,activity:detail === 'activity'});
  });
  ipcMain.handle('read-summary-channels', (_, sessionPath, channels, lapIds) => {
    const session = sessionIndex.find(item => item.path === sessionPath);
    if (!session) throw new Error('Session is no longer in the library.');
    const requested = new Set(Array.isArray(channels) ? channels : []);
    const ids = Array.isArray(lapIds) ? new Set(lapIds) : null;
    const laps = ids ? session.laps.filter(lap => ids.has(lap.id) && lap.kind === 'complete' && lap.time > 0) : session.laps;
    return backend('summary', {path: session.path, laps, stintMetrics: ids !== null,
      channels: session.summaryChannels.filter(name => requested.has(name))});
  });
  ipcMain.handle('practice-review', (_, sessionPath, lapIds, corners) => {
    const session = sessionIndex.find(item => item.path === sessionPath);
    if (!session) throw new Error('Session is no longer in the library.');
    if (!Array.isArray(lapIds) || !Array.isArray(corners) || corners.length > 200 ||
        corners.some(pair => !Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isFinite) ||
          pair[0] < 0 || pair[1] <= pair[0])) throw new Error('Invalid practice review selection.');
    const ids = new Set(lapIds);
    const laps = session.laps.filter(item => ids.has(item.id) && item.kind === 'complete' && Number.isFinite(item.time) && item.time > 0);
    return backend('practice-corners', {path:session.path, laps, corners});
  });
  ipcMain.handle('set-community-server', (_, fields) => {
    const {host, port, https, key, ownerPassword} = fields;
    const communityServer = {host:typeof host === 'string' ? host.trim() : '', port:Number(port), https:https === true};
    const origin = communityOrigin(communityServer);
    const next = {...config, communityServer};
    let previous;
    try { previous = configuredCommunity(); } catch { /* No usable previous connection. */ }
    const changedServer = previous?.origin !== origin;
    if (changedServer) {
      delete next.communityKeyEncrypted;
      delete next.communityOwnerEncrypted;
      delete next.communityMinimumGameVersion;
    }
    const encrypt = secret => {
      if (!safeStorage.isEncryptionAvailable() ||
          (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
        throw new Error('Secure storage is unavailable on this computer.');
      }
      return safeStorage.encryptString(secret).toString('base64');
    };
    if (key) {
      delete next.communityMinimumGameVersion;
      if (typeof key !== 'string' || !/^[!-~]{24,256}$/.test(key)) throw new Error('Enter a shared key of 24–256 characters without spaces.');
      next.communityKeyEncrypted = encrypt(key);
    }
    if (ownerPassword) {
      if (typeof ownerPassword !== 'string' || !/^[!-~]{12,256}$/.test(ownerPassword)) {
        throw new Error('Enter an owner password of 12–256 characters without spaces.');
      }
      next.communityOwnerEncrypted = encrypt(ownerPassword);
    }
    const token = communityToken(communityServer, next.communityKeyEncrypted);
    save(next);
    config = next;
    if (changedServer || token !== previous?.token) resetRecordSyncConnection();
    reconcileEvoLiveTiming();
    return publicSettings();
  });
  ipcMain.handle('sync-track-records', ({sender}) => {
    if (sender !== win.webContents) throw new Error('Track Records are available from the main window.');
    return syncTrackRecords();
  });
  ipcMain.handle('sync-community-lap-modes', ({sender},ids) => {
    if (sender !== win.webContents || !Array.isArray(ids) || ids.length > 2000 ||
        ids.some(id => typeof id !== 'string' || !communityId.test(id))) return;
    return syncCommunityLapModes(ids);
  });
  ipcMain.handle('read-trophy-standings', async ({sender}) => {
    if (sender !== win.webContents) throw new Error('Trophy Standings are available from the main window.');
    if (!publicSettings().communityConfigured) throw new Error('Connect a Community Server to see Trophy Standings.');
    return (await readSharedRecordStandings('/v1/track-records')).records;
  });
  ipcMain.handle('live-engineer-records', async ({sender,senderFrame},game) => {
    if (sender !== win.webContents || senderFrame !== win.webContents.mainFrame ||
        !liveEngineerPreferences.some(key => config[key] === true) ||
        !['lmu','evo'].includes(game) || !enabledGames().includes(game) ||
        !publicSettings().communityConfigured) throw new Error('Live Engineer records are unavailable.');
    const standings = await readSharedRecordStandings(game === 'evo' ? '/v1/evo/track-records' : '/v1/track-records');
    if (game === 'evo') {
      standings.records = normalizeEvoSharedRecords(standings.records);
    }
    return standings;
  });
  async function readSharedRecordStandings(endpoint,server = configuredCommunity(),signal = recordSyncConnection.signal) {
    const records = new Map();
    let epoch = null, cursor = 0, minimumGameVersion = null, minimumRecordedDate = '';
    let more;
    do {
      const response = await communityFetch(server,'',{
        method:'POST',signal,headers:{'Content-Type':'application/json'},
        body:JSON.stringify({client:null,epoch,cursor,records:[]})
      },endpoint);
      const page = JSON.parse((await readCommunityBody(response,1024*1024)).toString('utf8'));
      signal.throwIfAborted();
      if (typeof page.epoch !== 'string' || !Number.isSafeInteger(page.cursor) || page.cursor < 0 ||
          !Array.isArray(page.records) || (page.more && page.epoch === epoch && page.cursor <= cursor)) {
        throw new Error('Invalid Track Records response.');
      }
      if (page.epoch !== epoch || page.reset) records.clear();
      for (const record of page.records) {
        if (record.removed) records.delete(record.id);
        else records.set(record.id,record);
      }
      ({epoch,cursor,more} = page);
      if (typeof page.minimumGameVersion === 'string') minimumGameVersion = page.minimumGameVersion;
      minimumRecordedDate = typeof page.minimumRecordedDate === 'string' ? page.minimumRecordedDate : '';
    } while (more);
    return {records:[...records.values()],minimumGameVersion,minimumRecordedDate};
  }
  const recordRequestDownloads = new Set();
  const recordRequestUploads = new Set();
  const recordRequestEndpoint = '/v1/track-records/requests';
  const recordRequestCall = (server,route,method = 'GET',options = {}) => {
    const {identity} = server;
    if (!config.primaryDriver || identity.client !== config.trackRecordClientId) throw new Error('The confirmed driver was reset.');
    return communityFetch(server,route,{...options,method,headers:{...options.headers,
      'x-tt-record-client':identity.client,'x-tt-record-secret':identity.secret}},recordRequestEndpoint);
  };
  async function requestList(server) {
    const response = await recordRequestCall(server,'');
    return JSON.parse((await readCommunityBody(response,1024*1024)).toString('utf8'));
  }

  ipcMain.handle('manage-track-records', async ({sender},action,id) => {
    if (sender !== win.webContents || !config.communityOwnerEncrypted) throw new Error('Save the owner password in Sharing first.');
    if (action !== 'list' && (!['remove','revoke'].includes(action) || typeof id !== 'string' ||
        !/^(?:[a-f0-9]{64}|[a-f0-9-]{36})$/.test(id))) throw new Error('Invalid owner action.');
    const server = configuredCommunity();
    const password = safeStorage.decryptString(Buffer.from(config.communityOwnerEncrypted,'base64'));
    const headers = {'x-tt-owner-password':password};
    const endpoint = '/v1/track-records/owner';
    if (action !== 'list') {
      const response = await communityFetch(server,'/' + action + '/' + id,{method:'DELETE',headers},endpoint);
      await discardCommunityBody(response);
    }
    const response = await communityFetch(server,'',{headers},endpoint);
    return JSON.parse((await readCommunityBody(response,2*1024*1024)).toString('utf8'));
  });

  ipcMain.handle('track-record-request', async ({sender},action,id,lapKey,shareWithCommunity) => {
    if (sender !== win.webContents) throw new Error('Open Track Records in the main window.');
    const connection = configuredCommunity();
    if (trackRecordSyncState?.origin !== connection.origin || trackRecordSyncState.token !== connection.token ||
        !trackRecordSyncState.privateRequestsAvailable) {
      if (action === 'list') return [];
      throw new Error('Private requests require an updated Community Server.');
    }
    const identity = trackRecordIdentity();
    if (!identity && action === 'list') return [];
    if (!identity) throw new Error('Confirm your primary driver before requesting telemetry.');
    const server = {...connection,identity};
    if (action === 'list') return requestList(server);
    if (action === 'request' && typeof id === 'string' && /^[a-f0-9]{64}$/.test(id) && typeof lapKey === 'string' && /^[a-f0-9]{64}$/.test(lapKey)) {
      const response = await recordRequestCall(server,'/request/' + id,'POST',{headers:{
        'x-tt-record-lap':lapKey
      }});
      await discardCommunityBody(response);
      return requestList(server);
    }
    if (!['accept','deny','download','retry-community'].includes(action) || typeof id !== 'string' ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw new Error('Invalid telemetry request.');
    const entry = (await requestList(server)).find(item => item.id === id);
    if (!entry || entry.incoming === (action === 'download')) throw new Error('This telemetry request is unavailable.');
    const retryCommunity = action === 'retry-community';
    if (retryCommunity && entry.status !== 'uploaded') throw new Error('Send the requested lap before sharing it in Community Laps.');
    if (action === 'deny') {
      const response = await recordRequestCall(server,'/deny/' + id,'POST');
      await discardCommunityBody(response);
      return requestList(server);
    }

    const active = action === 'download' ? recordRequestDownloads : recordRequestUploads;
    if (active.has(id)) throw new Error('This lap transfer is already in progress.');
    active.add(id);
    const activity = action === 'download' ? 'Downloading Requested Lap' :
      retryCommunity ? 'Sharing Requested Lap' : 'Uploading Requested Lap';
    const activityId = randomUUID();
    emitCommunityActivity({id:activityId,action:activity,state:'busy'});
    let temporary, transferError;
    try {
      const sourceKey = server.origin + recordRequestEndpoint + '/download/' + id;
      if (action === 'download' && config.comparisonLaps?.some(lap => lap.path === sourceKey)) return config.comparisonLaps;
      temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(),'tt-record-request-'));
      const source = path.join(temporary,'lap.zip');
      if (action === 'download') {
        if (entry.status !== 'uploaded') throw new Error('The requested lap is still being prepared.');
        const response = await recordRequestCall(server,'/download/' + id);
        const archive = await readCommunityBody(response,communityMaxBytes);
        if (createHash('sha256').update(archive).digest('hex') !== entry.sha256) throw new Error('The requested lap failed verification.');
        await fs.promises.writeFile(source,archive);
        if (!config.primaryDriver || identity.client !== config.trackRecordClientId) throw new Error('The confirmed driver was reset.');
        await storeComparisonLap(source,false,sourceKey);
        return config.comparisonLaps;
      }
      if (!retryCommunity && !['pending','accepted'].includes(entry.status)) throw new Error('This request has already been resolved.');
      const record = entry.record;
      const session = sessionIndex.find(item => recordedTrackRecordDate(item) === recordedTrackRecordDate(record) &&
        driverIdentity(item.driver) === driverIdentity(record.driver) &&
        item.laps.some(lap => lapMatchesRequest(item,lap,record.lapKey)));
      const lap = session?.laps.find(item => lapMatchesRequest(session,item,record.lapKey));
      const unavailable = retryCommunity ? 'Reconnect the recording folder to share this lap in Community Laps.' :
        'Lap No Longer Available. Reconnect its recording folder or deny the request.';
      if (!lap) throw new Error(unavailable);
      const sharedSession = primaryLapForSharing(session);
      if (!retryCommunity) {
        const accepted = await recordRequestCall(server,'/accept/' + id,'POST');
        await discardCommunityBody(accepted);
      }
      try {
        await fs.promises.access(session.path);
      } catch {
        throw new Error(unavailable);
      }
      const operation = 'requested-lap:' + id;
      communityProgress(sender,operation,'preparing');
      await exportLapZip(sharedSession,lap,source,{stableArchive:true});
      if (identity.client !== config.trackRecordClientId) throw new Error('The primary driver changed. Open the request again.');
      if (!retryCommunity) {
        const archive = await fs.openAsBlob(source,{type:'application/zip'});
        if (archive.size > communityMaxBytes) throw new Error('The lap ZIP exceeds 32 MiB.');
        let received = 0, percent = 0;
        communityProgress(sender,operation,'uploading',0,archive.size);
        const body = archive.stream().pipeThrough(new TransformStream({
          transform(chunk,controller) {
            received += chunk.byteLength;
            const next = Math.floor(received * 100 / archive.size);
            if (next !== percent) {
              percent = next;
              communityProgress(sender,operation,'uploading',received,archive.size);
            }
            controller.enqueue(chunk);
          }
        }));
        const upload = await recordRequestCall(server,'/upload/' + id,'POST',{
          body,duplex:'half',headers:{'Content-Type':'application/zip','Content-Length':String(archive.size)}
        });
        await discardCommunityBody(upload);
        if (shareWithCommunity !== true) return await requestList(server).catch(() => ({requests:null}));
      }
      let communityLap, communityShareError;
      try {
        if (identity.client !== config.trackRecordClientId || !config.primaryDriver) {
          throw new Error('The confirmed driver was reset.');
        }
        communityProgress(sender,operation,'sharing');
        communityLap = await uploadCommunityLap(connection,source,sharedSession,lap,sender);
      } catch (error) {
        communityShareError = error.message;
      }
      const requests = await requestList(server).catch(() => null);
      return {requests,communityShared:Boolean(communityLap),communityLap,communityShareError};
    } catch (error) {
      transferError = error;
      throw error;
    } finally {
      active.delete(id);
      if (action !== 'download') communityProgress(sender,'requested-lap:' + id,'done');
      emitCommunityActivity({id:activityId,action:activity,state:transferError ? 'error' : 'connected',message:transferError?.message});
      if (temporary) await fs.promises.rm(temporary,{recursive:true,force:true}).catch(() => {});
    }
  });
  ipcMain.handle('list-community-laps', async (event, filters = {}, game) => {
    const {sender} = event;
    const evo = game === 'evo';
    if (evo) requireEvo(event);
    const endpoint = evo ? '/v1/evo/laps' : '/v1/laps';
    const page = Number.isSafeInteger(filters.page) ? Math.max(1, filters.page) : 1;
    const sort = filters.sort === 'fastest' ? 'fastest' : 'newest';
    const params = new URLSearchParams({page:String(page), sort, match:'exact', revisions:'1'});
    const fields = ['track','layout','driver','gameVersion'];
    for (const key of fields) {
      if (typeof filters[key] === 'string' && filters[key].trim()) params.set(key, filters[key].trim().slice(0, 160));
    }
    if (!filters.background) communityProgress(sender, 'list', 'Connecting to the community server…');
    const server = configuredCommunity();
    let response;
    try {
      response = await communityFetch(server, '?' + params, {}, endpoint);
    } catch (error) {
      if (error.code !== 'COMMUNITY_NOT_FOUND') throw error;
      response = await communityFetch(server, '', {}, endpoint);
    }
    const readList = async result => JSON.parse((await readCommunityBody(result, 2 * 1024 * 1024,
      filters.background ? undefined : (received, total) =>
        communityProgress(sender, 'list', 'Loading community laps…', received, total))).toString('utf8'));
    const data = await readList(response);
    const clean = items => items.filter(item => item && typeof item.id === 'string' && communityId.test(item.id) &&
      Number.isFinite(item.time) && item.time > 0).map(item => ({
        id:item.id, time:item.time, revision:communityId.test(item.revision ?? '') ? item.revision : item.id,
        ...(!evo && lapSessionMode(item.sessionMode) && {sessionMode:item.sessionMode}),
        ...(!evo && lapSessionType(item.sessionType) && {sessionType:lapSessionType(item.sessionType)}),
        ...Object.fromEntries(['track','layout','driver','car','gameVersion','carClass','lmp2Variant'].map(key =>
          [key, typeof item[key] === 'string' ? item[key].slice(0, 160) : '']))
      }));
    if (data?.filterOptions && Array.isArray(data.laps) && [data.page, data.pageCount, data.total].every(Number.isSafeInteger)) {
      const filterOptions = Object.fromEntries(fields.map(key => {
        const options = Array.isArray(data.filterOptions[key]) ? data.filterOptions[key] : [];
        return [key, options.filter(value => typeof value === 'string' && value.length > 0 && value.length <= 160)];
      }));
      if (params.has('track') && data.layoutOptionsScoped !== true) {
        const trackParams = new URLSearchParams({track:params.get('track'), match:'exact'});
        const catalog = clean(await readList(await communityFetch(server, '?' + trackParams, {}, endpoint)));
        const layouts = new Set(catalog.map(lap => lap.layout).filter(Boolean));
        if (catalog.length >= 1000) {
          let trackPageCount = 1;
          for (let trackPage = 1; trackPage <= trackPageCount; trackPage++) {
            trackParams.set('page', String(trackPage));
            const result = await readList(await communityFetch(server, '?' + trackParams, {}, endpoint));
            if (!Array.isArray(result.laps) || !Number.isSafeInteger(result.pageCount) || result.pageCount < 1) {
              throw new Error('Invalid community track layout list.');
            }
            trackPageCount = result.pageCount;
            for (const lap of clean(result.laps)) if (lap.layout) layouts.add(lap.layout);
          }
        }
        filterOptions.layout = [...layouts].sort((a, b) => a.localeCompare(b, undefined, {numeric:true}));
      }
      return {...data, filterOptions, laps:clean(data.laps.slice(0, 25))};
    }

    // Older servers expose their latest 1,000 uploads through the original endpoint.
    const catalog = Array.isArray(data) ? data : await readList(await communityFetch(server, '', {}, endpoint));
    if (!Array.isArray(catalog)) throw new Error('Invalid community lap list.');
    const all = clean(catalog.slice(0, 1000));
    const filterOptions = Object.fromEntries(fields.map(key => [key, [...new Set(all.filter(lap => key !== 'layout' || !params.has('track') ||
      lap.track.toLowerCase() === params.get('track').toLowerCase()).map(lap => lap[key]).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, undefined, {numeric:true}))]));
    const matching = all.filter(lap => fields.every(key => !params.has(key) ||
      lap[key].toLowerCase() === params.get(key).toLowerCase()));
    if (sort === 'fastest') matching.sort((a, b) => a.time - b.time);
    const pageCount = Math.max(1, Math.ceil(matching.length / 25));
    const current = Math.min(page, pageCount);
    return {laps:matching.slice((current - 1) * 25, current * 25), total:matching.length,
      page:current, pageCount, limited:catalog.length >= 1000, ownerActions:data?.ownerActions === true, filterOptions};
  });
  ipcMain.handle('remove-community-lap', async (event,id,game) => {
    if (game === 'evo') requireEvo(event);
    if (typeof id !== 'string' || !communityId.test(id)) throw new Error('Invalid community lap.');
    const server = configuredCommunity();
    if (!config.communityOwnerEncrypted) throw new Error('Enter the owner password in Settings first.');
    const password = safeStorage.decryptString(Buffer.from(config.communityOwnerEncrypted, 'base64'));
    const response = await communityFetch(server, '/' + id, {method:'DELETE', headers:{'x-tt-owner-password':password}},
      game === 'evo' ? '/v1/evo/laps' : '/v1/laps');
    await discardCommunityBody(response);
  });
  const communityImports = new Set();
  ipcMain.handle('import-community-lap', async ({sender}, id, revision) => {
    if (typeof id !== 'string' || !communityId.test(id) ||
        (revision !== undefined && !communityId.test(revision))) throw new Error('Invalid community lap.');
    const server = configuredCommunity();
    const sourceKey = server.origin + '/v1/laps/' + id;
    const existing = config.comparisonLaps?.find(lap => lap.path === sourceKey);
    if (existing && (!revision || (existing.communityRevision ?? id) === revision)) return config.comparisonLaps;
    if (communityImports.has(sourceKey)) throw new Error('This community lap is already downloading.');
    communityImports.add(sourceKey);
    let temporary;
    try {
      communityProgress(sender, 'download', 'Connecting to the community server…');
      const response = await communityFetch(server, '/' + id);
      const digest = response.headers.get('x-tt-archive-sha256') ?? id;
      const archive = await readCommunityBody(response, communityMaxBytes, (received, total) =>
        communityProgress(sender, 'download', 'Downloading lap…', received, total));
      communityProgress(sender, 'download', 'Checking and saving lap…');
      if (createHash('sha256').update(archive).digest('hex') !== digest) throw new Error('The downloaded lap did not match the server listing.');
      temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tt-community-'));
      const source = path.join(temporary, 'lap.zip');
      await fs.promises.writeFile(source, archive);
      await storeComparisonLap(source,false,sourceKey,digest,response.headers.get('x-tt-session-mode'),
        response.headers.get('x-tt-session-type'));
      return config.comparisonLaps;
    } finally {
      communityImports.delete(sourceKey);
      if (temporary) await fs.promises.rm(temporary, {recursive:true, force:true}).catch(() => {});
    }
  });
  const exportCandidate = (sessionPath,recordLapId) => {
    const session = sessionIndex.find(item => item.path === sessionPath);
    const lap = recordLapId === undefined
      ? session?.laps.find(item => item.time > 0 && item.time === session.best)
      : session?.laps.find(item => item.id === recordLapId && item.kind === 'complete' && item.validity === 'official' && item.time > 0);
    if (!lap) throw new Error('This session has no timed lap to export.');
    return {session,lap};
  };
  function requireXrBeta({sender,senderFrame}) {
    if (!elevationBeta() || sender !== win.webContents || senderFrame !== win.webContents.mainFrame) {
      throw new Error('The local XR viewer is unavailable.');
    }
  }

  ipcMain.handle('configure-xr-viewer', async (event,action) => {
    requireXrBeta(event);
    let directory;
    if (action === 'choose') {
      const {canceled,filePaths} = await dialog.showOpenDialog(win,{
        title:'Choose the Total Telemetry XR viewer directory',properties:['openDirectory']
      });
      requireXrBeta(event);
      if (canceled || !filePaths[0]) return publicSettings().xrViewerName;
      directory = await fs.promises.realpath(filePaths[0]);
      await discoverXrViewer(directory);
    } else if (action !== 'clear') {
      throw new Error('Unknown XR viewer setting.');
    }
    const next = {...config,xrViewerDirectory:directory};
    save(next);
    config = next;
    return publicSettings().xrViewerName;
  });

  async function readXrLap(session,selectedLap) {
    if (session.lap) {
      const source = session.storedFile ? comparisonStoragePath(session.storedFile) : session.path;
      const {channels} = await readTelemetryLap('import-comparison-lap',{path:source,includeChannels:true});
      return xrLapPacket(session,selectedLap,channels);
    }
    const channels = await readTelemetryLap('lap',
      {path:session.path,start:selectedLap.start,end:selectedLap.end},true);
    return xrLapPacket(session,selectedLap,channels);
  }

  const isXrLap = lap => lap?.kind === 'complete' && Number.isFinite(lap.time) && lap.time > 0;
  const xrLapDimensions = session => [session.trackName || session.track,session.trackLayout || session.track,
    session.carClass,session.lmp2Variant].map(value => typeof value === 'string' ? value.trim().toLowerCase() : '');
  let xrOpening = false;
  let xrReplayWindow;
  function openIntegratedXrReplay(replay) {
    const viewer = new BrowserWindow({
      title:'Total Telemetry XR', width:1250, height:850, backgroundColor:'#090e16', show:false,
      icon:path.join(__dirname,'total-telemetry-icon.png'),
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}
    });
    viewer.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    viewer.webContents.on('will-navigate', event => event.preventDefault());
    viewer.on('page-title-updated', event => event.preventDefault());
    viewer.once('closed', () => {
      replay.close();
      if (xrReplayWindow === viewer) xrReplayWindow = undefined;
    });
    return viewer;
  }
  ipcMain.handle('open-lap-in-xr', async (event,sessionPath,lapId,comparison) => {
    requireXrBeta(event);
    if (xrOpening) throw new Error('A lap is already being prepared for the XR viewer.');
    const directory = config.xrViewerDirectory;
    const session = sessionIndex.find(item => item.path === sessionPath);
    const selectedLap = session?.laps.find(item => item.id === lapId);
    if (!isXrLap(selectedLap)) throw new Error('Open a complete local LMU lap to view it in XR.');
    const dimensions = xrLapDimensions(session);
    let referenceSession, referenceLap;
    if (comparison && config.xrIncludeReference !== false) {
      referenceSession = config.comparisonLaps?.find(item => item.path === comparison.path) ??
        sessionIndex.find(item => item.path === comparison.path);
      referenceLap = referenceSession?.lap ?? referenceSession?.laps.find(item => item.id === comparison.lapId);
      if (!referenceSession || referenceLap?.id !== comparison.lapId || !isXrLap(referenceLap) ||
          !xrLapDimensions(referenceSession).every((field,index) => field === dimensions[index]) ||
          (session.path === referenceSession.path && selectedLap.id === referenceLap.id)) {
        throw new Error('The XR comparison needs a different complete lap from the same track, layout and class.');
      }
    }
    xrOpening = true;
    let temporary;
    try {
      const customViewer = typeof directory === 'string' && path.isAbsolute(directory)
        ? await discoverXrViewer(directory)
        : undefined;
      const [primary,reference] = await Promise.all([
        readXrLap(session,selectedLap),
        referenceSession && readXrLap(referenceSession,referenceLap)
      ]);
      const track = session.trackName || session.track;
      const layout = session.trackLayout || session.track;
      const packet = {schema:'total-telemetry-xr',version:1,
        game:'LMU',track,layout,carClass:session.carClass,sync:'distance',primary,reference,
        elevation:profiles().profile(layout)};
      requireXrBeta(event);
      if (!customViewer) {
        const {serveReplay} = require('./xr-viewer/serve.cjs');
        const replay = await serveReplay(packet);
        let viewer;
        try {
          requireXrBeta(event);
          viewer = openIntegratedXrReplay(replay);
          await viewer.loadURL(replay.url + '?integrated=1');
          requireXrBeta(event);
          xrReplayWindow?.close();
          xrReplayWindow = viewer;
          viewer.show();
          viewer.focus();
          return '';
        } catch (error) {
          if (viewer && !viewer.isDestroyed()) viewer.destroy();
          else replay.close();
          throw error;
        }
      }
      temporary = await fs.promises.mkdtemp(path.join(app.getPath('temp'),'tt-xr-'));
      const filename = path.join(temporary,'lap.json');
      await fs.promises.writeFile(filename,JSON.stringify(packet),{mode:0o600});
      requireXrBeta(event);
      const {executable,version} = customViewer;
      const viewer = spawn(executable,['--tt-handoff',filename],{
        cwd:path.dirname(executable),detached:true,stdio:'ignore',windowsHide:false
      });
      await once(viewer,'spawn');
      viewer.unref();
      return version;
    } catch (error) {
      if (temporary) await fs.promises.rm(temporary,{recursive:true,force:true}).catch(() => {});
      if (error.code === 'ENOENT' || error.code === 'EACCES') throw new Error('Could not open the XR viewer. Check its directory in Settings → VR.');
      throw error;
    } finally {
      xrOpening = false;
    }
  });

  ipcMain.handle('find-shared-lap-replacements', async (_,sessionPath,recordLapId) => {
    const {session,lap} = exportCandidate(sessionPath,recordLapId);
    const headers = communityLapHeaders(primaryLapForSharing(session),lap);
    if (!headers['x-tt-lap-proof']) return [];
    let response;
    try {
      response = await communityFetch(configuredCommunity(),'/replace',{headers});
    } catch (error) {
      if (error.code === 'COMMUNITY_NOT_FOUND') throw new Error('Update the Community Server to replace shared laps.');
      throw error;
    }
    const data = JSON.parse((await readCommunityBody(response,2 * 1024 * 1024)).toString('utf8'));
    if (!Array.isArray(data?.laps)) throw new Error('The server returned an invalid list of shared laps.');
    return data.laps.filter(item => communityId.test(item?.id ?? '') && communityId.test(item.revision ?? '') &&
      Number.isFinite(Date.parse(item.uploadedAt))).map(({id,revision,uploadedAt}) => ({id,revision,uploadedAt}));
  });
  let recordShare;
  let reviewingRecordShare = false;
  let automaticRecordShareRunning = false;
  let automaticUploadingRecordLap;
  let manualCommunityLap;
  const sameUploadLap = (row,path,id) => row?.sessionPath === path && row.lapId === id;
  let automaticRecordSharePreference = 0;
  let lastAutomaticRecordShareCheck;
  const recordShareView = () => recordShare && ({
    id:recordShare.id,minimumGameVersion:recordShare.minimumGameVersion,versionExcluded:recordShare.versionExcluded,
    running:recordShare.running,stopping:recordShare.stopping,index:recordShare.index,total:recordShare.total,
    rows:recordShare.rows.map(({details,state,error}) => ({...details,state,error}))
  });
  const reportRecordShare = () => {
    if (!win.isDestroyed()) win.webContents.send('record-share-status',recordShareView());
  };
  const recordShareCurrent = batch => {
    const server = configuredCommunity();
    return batch.driver === driverIdentity(config.primaryDriver) &&
      batch.server.origin === server.origin && batch.server.token === server.token;
  };
  ipcMain.handle('record-share-review', async () => {
    if (recordShare?.running) return recordShareView();
    if (reviewingRecordShare) throw new Error('Record laps are already being checked.');
    const driver = driverIdentity(config.primaryDriver);
    if (!driver) throw new Error('Confirm your primary driver before sharing record laps.');
    if (movingTelemetry) throw new Error('Wait for telemetry files to finish moving.');
    reviewingRecordShare = true;
    try {
      const batch = await planRecordShare(configuredCommunity(),driver);
      if (!recordShareCurrent(batch)) throw new Error('Your driver or server changed. Check the laps again.');
      recordShare = {...batch,id:randomUUID(),running:false};
      return recordShareView();
    } finally {
      reviewingRecordShare = false;
    }
  });
  ipcMain.handle('record-share-stop', (_,id) => {
    if (recordShare?.id === id && recordShare.running) {
      recordShare.stopping = true;
      reportRecordShare();
    }
  });
  ipcMain.handle('record-share-upload', async ({sender},id,options = {}) => {
    const batch = recordShare;
    if (!batch || batch.id !== id || batch.running || reviewingRecordShare) return recordShareView();
    if (automaticRecordShareRunning || bestLapExportInProgress) {
      throw new Error('Telemetry sharing is in progress. Try again when it finishes.');
    }
    if (!recordShareCurrent(batch)) throw new Error('Your driver or server changed. Check the laps again.');
    await runRecordShare(batch,sender,options,reportRecordShare);
    return recordShareView();
  });

  async function runRecordShare(batch,sender,options,report = () => {},mayContinue = () => true) {
    const rows = batch.rows.filter(row => options.retry ? row.state === 'failed' : row.state === 'queued');
    batch.running = true;
    batch.stopping = false;
    batch.index = 0;
    batch.total = rows.length;
    report();
    try {
      for (const row of rows) {
        if (batch.stopping || win.isDestroyed() || !mayContinue()) break;
        if (sameUploadLap(manualCommunityLap,row.sessionPath,row.lapId)) continue;
        let temporary;
        row.state = 'uploading';
        batch.index++;
        delete row.error;
        report(row);
        try {
          if (!recordShareCurrent(batch) || movingTelemetry) throw new Error('Your driver, server or telemetry folder changed.');
          const {session,lap} = exportCandidate(row.sessionPath,row.lapId);
          if (recordLapKey(session,lap) !== row.lapKey) throw new Error('The recording changed. Check the laps again.');
          const shared = primaryLapForSharing(session);
          const notes = notesForLapExport(session,lap,options);
          temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(),'tt-record-share-'));
          const archive = path.join(temporary,'lap.zip');
          await exportLapZip(shared,lap,archive,{notes,stableArchive:true});
          if (!mayContinue() || win.isDestroyed()) {
            row.state = 'queued';
            break;
          }
          if (!recordShareCurrent(batch)) throw new Error('Your driver or server changed. Check the laps again.');
          const result = await uploadCommunityLap(batch.server,archive,shared,lap,sender,undefined,true);
          if (['version','faster'].includes(result?.skipped)) row.state = result.skipped;
          else if (communityId.test(result?.id ?? '')) row.state = 'uploaded';
          else throw new Error('The Community Server did not confirm the upload.');
        } catch (error) {
          row.state = 'failed';
          row.error = error.message;
        } finally {
          if (temporary) await fs.promises.rm(temporary,{recursive:true,force:true}).catch(()=>{});
          report(row);
        }
      }
    } finally {
      batch.running = batch.stopping = false;
      report();
    }
  }

  async function checkAutomaticRecordShare() {
    if (!automaticBackgroundWorkAllowed() ||
        !enabledGames().includes('lmu') ||
        config.autoUploadFastestTelemetry !== true || automaticRecordShareRunning ||
        recordShare?.running || bestLapExportInProgress || reviewingRecordShare || movingTelemetry || !sessionIndex.length ||
        win.isDestroyed() || !publicSettings().communityConfigured) return;
    const now = Date.now();
    if (lastAutomaticRecordShareCheck &&
        now - lastAutomaticRecordShareCheck.time < (indexRevision === lastAutomaticRecordShareCheck.indexRevision ? 120_000 : 15_000)) return;
    const driver = driverIdentity(config.primaryDriver);
    if (!driver || !sessionIndex.some(session => !session.resultOnly &&
        driverIdentity(session.driver) === driver && officialTimedLaps(session).length)) return;
    lastAutomaticRecordShareCheck = {time:now,indexRevision};
    const preference = automaticRecordSharePreference;
    const mayContinue = () => automaticBackgroundWorkAllowed() &&
      config.autoUploadFastestTelemetry === true && preference === automaticRecordSharePreference;
    automaticRecordShareRunning = true;
    try {
      const batch = await planRecordShare(configuredCommunity(),driver);
      if (!mayContinue() || movingTelemetry || !recordShareCurrent(batch) || !batch.rows.some(row => row.state === 'queued')) return;
      const report = row => {
        if (!row || win.isDestroyed()) return;
        automaticUploadingRecordLap = row.state === 'uploading' ? row : undefined;
        // Ignore results belonging to a server or driver that is no longer selected.
        try {
          if (!recordShareCurrent(batch)) return;
        } catch {
          return;
        }
        const {sessionPath,lapId,details,state,error} = row;
        win.webContents.send('automatic-record-share-status',{sessionPath,lapId,details,state,error});
      };
      await runRecordShare(batch,win.webContents,{},report,mayContinue);
      if (!win.isDestroyed() && batch.rows.some(row => row.state === 'uploaded')) {
        win.webContents.send('automatic-record-share-complete');
      }
    } catch (error) {
      console.warn('Could not check for automatic telemetry uploads:',error.message);
    } finally {
      automaticUploadingRecordLap = undefined;
      automaticRecordShareRunning = false;
    }
  }
  let bestLapExportInProgress = false;
  ipcMain.handle('export-best-lap', async ({sender}, sessionPath, target = 'local', recordLapId, options) => {
    if (bestLapExportInProgress) throw new Error('A best lap export is already in progress.');
    if (!['discord', 'local', 'community'].includes(target)) throw new Error('Choose an export destination.');
    const {session,lap} = exportCandidate(sessionPath,recordLapId);
    if (target === 'community' && (sameUploadLap(automaticUploadingRecordLap,session.path,lap.id) || recordShare?.running)) {
      throw new Error('Record telemetry is being uploaded. Try again when it finishes.');
    }
    const sharedSession = target === 'local' ? session : primaryLapForSharing(session);
    const notes = notesForLapExport(session,lap,options);
    const replacement = options?.replacement;
    if (replacement !== undefined && (target !== 'community' || !communityId.test(replacement?.id ?? '') ||
        !communityId.test(replacement?.revision ?? ''))) throw new Error('Choose a shared lap to replace.');
    const url = target === 'discord' ? savedDiscordWebhook() : null;
    const community = target === 'community' ? configuredCommunity() : null;
    const filename = lapZipFilename(sharedSession, lap);
    bestLapExportInProgress = true;
    if (community) manualCommunityLap = {sessionPath:session.path,lapId:lap.id};
    let temporary;
    try {
      if (target === 'local') {
        const result = await dialog.showSaveDialog(win, {
          title:'Export Best Lap',
          defaultPath:path.join(app.getPath('downloads'), filename),
          filters:[{name:'Total Telemetry ZIP', extensions:['zip']}]
        });
        if (result.canceled || !result.filePath) return null;
        if (path.extname(result.filePath).toLowerCase() !== '.zip') throw new Error('Choose a .zip filename for the export.');
        await exportLapZip(session, lap, result.filePath,{notes});
        return path.basename(result.filePath);
      }
      temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tt-export-'));
      const source = path.join(temporary, 'lap.zip');
      await exportLapZip(sharedSession, lap, source,{notes,stableArchive:Boolean(community)});
      primaryLapForSharing(sharedSession);
      if (community) await uploadCommunityLap(community, source, sharedSession, lap, sender, replacement);
      else await uploadDiscordLap(url, source, filename, discordLapMessage(sharedSession, lap));
      return filename;
    } finally {
      if (temporary) await fs.promises.rm(temporary, {recursive:true, force:true}).catch(() => {});
      manualCommunityLap = undefined;
      bestLapExportInProgress = false;
    }
  });
  ipcMain.handle('graph-export-font', () =>
    fs.promises.readFile(path.join(__dirname, 'geist-latin.woff2'), 'base64'));
  ipcMain.handle('export-graph-image', async (_, name, png) => {
    const signature = '89504e470d0a1a0a';
    if (!(png instanceof ArrayBuffer) || png.byteLength > 32 * 1024 * 1024 ||
        Buffer.from(png).subarray(0, 8).toString('hex') !== signature) {
      throw new Error('Could not export the graph as a PNG.');
    }
    const filename = String(name || 'LMU graph').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').trim().slice(0, 120);
    const result = await dialog.showSaveDialog(win, {
      title: 'Export graph image',
      defaultPath: path.join(app.getPath('downloads'), 'LMU - ' + filename + '.png'),
      filters: [{name:'PNG image', extensions:['png']}]
    });
    if (result.canceled || !result.filePath) return null;
    if (path.extname(result.filePath).toLowerCase() !== '.png') throw new Error('Choose a .png filename for the export.');
    await fs.promises.writeFile(result.filePath, Buffer.from(png));
    return path.basename(result.filePath);
  });
  const evoLibraryPath = path.join(app.getPath('userData'), 'evo-library-v1.json');
  function normalizeEvoLibraryEntry(entry) {
    if (entry.kind === 'results') return {...entry,...splitEvoResultLayout(entry.layout)};
    if (entry.kind === 'recording' && !entry.layout && entry.track?.toLowerCase() === 'oulton parkfosters') {
      return {...entry,track:'Oulton Park',layout:'Fosters'};
    }
    return entry;
  }
  function readEvoLibrary() {
    try {
      return JSON.parse(fs.readFileSync(evoLibraryPath, 'utf8')).map(normalizeEvoLibraryEntry);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }
  function requireEvo(event) {
    if (event.sender !== win.webContents || evoBetaBuild !== true) {
      throw new Error('Assetto Corsa EVO support is unavailable in this build.');
    }
  }
  function evoTrackRecordIdentity() {
    const driver = config.evoDriver;
    if (!driver) throw new Error('Choose your AC EVO driver first.');
    let identity = config.evoRecordIdentity;
    if (identity?.driver !== driver) {
      if (!safeStorage.isEncryptionAvailable() ||
          (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
        throw new Error('Secure storage is required for AC EVO Track Records.');
      }
      identity = {driver,client:randomUUID(),
        encrypted:safeStorage.encryptString(randomBytes(32).toString('hex')).toString('base64')};
      const next = {...config,evoRecordIdentity:identity};
      save(next);
      config = next;
    }
    return {client:identity.client,secret:safeStorage.decryptString(Buffer.from(identity.encrypted,'base64'))};
  }

  ipcMain.handle('sync-evo-track-records', async (event) => {
    requireEvo(event);
    if (!publicSettings().communityConfigured) throw new Error('Connect a Community Server to see shared EVO records.');
    const endpoint = '/v1/evo/track-records';
    const server = configuredCommunity();
    const {signal} = recordSyncConnection;
    let standings = await readSharedRecordStandings(endpoint,server,signal);
    signal.throwIfAborted();
    const driver = config.evoDriver;
    if (shareTrackRecords() && enabledGames().includes('evo') && driver) {
      const candidates = evoTrackRecords(readEvoLibrary(),driver,standings.minimumRecordedDate);
      let identity;
      for (let offset = 0; offset < candidates.length; offset += 200) {
        signal.throwIfAborted();
        if (!shareTrackRecords() || !enabledGames().includes('evo') || config.evoDriver !== driver) break;
        identity ??= evoTrackRecordIdentity();
        const response = await communityFetch(server,'',{
          method:'POST',signal,headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...identity,driver,epoch:null,cursor:0,
            records:candidates.slice(offset,offset+200)})
        },endpoint);
        await discardCommunityBody(response);
      }
      if (identity) standings = await readSharedRecordStandings(endpoint,server,signal);
    }
    signal.throwIfAborted();
    return {...standings,records:normalizeEvoSharedRecords(standings.records)};
  });
  function normalizeEvoSharedRecords(records) {
    const unique = new Map();
    for (const record of records) {
      const carClass = evoCompetitionClass(record.car,record.carClass);
      const layout = splitEvoResultLayout(record.layout).layout || record.track;
      const key = JSON.stringify([record.driver,record.track,layout,record.car,record.gameVersion]
        .map(value => String(value ?? '').trim().toLowerCase()));
      const previous = unique.get(key);
      if (!previous || record.time < previous.time || (record.time === previous.time && record.carClass === carClass)) {
        unique.set(key,{...record,layout,carClass});
      }
    }
    return [...unique.values()];
  }
  ipcMain.handle('evo-local-track-records', (event,minimumRecordedDate) => {
    requireEvo(event);
    return evoTrackRecords(readEvoLibrary(),config.evoDriver,
      /^\d{4}-\d{2}-\d{2}$/.test(minimumRecordedDate) ? minimumRecordedDate : '');
  });
  const evoLapCache = path.join(app.getPath('userData'),'evo-shared-laps');
  const evoLapTransfers = new Set();
  ipcMain.handle('evo-community-lap', async (event,action,id,segment) => {
    requireEvo(event);
    const server = configuredCommunity();
    const endpoint = '/v1/evo/laps';
    const operation = action+':'+id;
    if (evoLapTransfers.has(operation)) throw new Error('This lap transfer is already running.');
    evoLapTransfers.add(operation);
    let temporary;
    try {
      temporary = await fs.promises.mkdtemp(path.join(app.getPath('temp'),'tt-evo-lap-'));
      const archive = path.join(temporary,'lap.zip');
      if (action === 'upload') {
        const entry = readEvoLibrary().find(item => item.id === id && item.kind === 'recording' && !item.communityId && !item.singleLapArchive);
        if (!entry || !Number.isInteger(segment) || segment < 1 || segment >= entry.intervals.length) {
          throw new Error('Select a timed beacon interval to share.');
        }
        const data = await backend('evo-shared-lap',{archive,source:entry.path,sidecar:entry.sidecar,segment,driver:config.evoDriver});
        const bytes = await fs.promises.readFile(archive);
        if (bytes.length > communityMaxBytes) throw new Error('Lap ZIPs must be under 32 MiB.');
        const details = {track:entry.track || data.track,layout:entry.layout || data.layout || data.track,car:data.car,
          carClass:/\b(GT[234]|GTE)\b/i.exec(data.car)?.[1].toUpperCase() || '',driver:config.evoDriver,time:data.duration};
        const headers = {'content-type':'application/zip','x-tt-lap':Buffer.from(JSON.stringify(details)).toString('base64url')};
        const response = await communityFetch(server,'',{method:'POST',headers,body:bytes},endpoint);
        return JSON.parse((await readCommunityBody(response,8192)).toString('utf8'));
      }
      if (action !== 'download' || !communityId.test(id)) throw new Error('Choose a community lap.');
      const source = createHash('sha256').update(server.origin).digest('hex')+'-'+id;
      const response = await communityFetch(server,'/'+id,{},endpoint);
      const bytes = await readCommunityBody(response,communityMaxBytes);
      if (createHash('sha256').update(bytes).digest('hex') !== id) throw new Error('The downloaded lap did not match the server listing.');
      await fs.promises.writeFile(archive,bytes);
      const metadata = await backend('evo-shared-lap',{archive,metadataOnly:true});
      await fs.promises.mkdir(evoLapCache,{recursive:true});
      const destination = path.join(evoLapCache,source+'.zip');
      const staging = destination+'.'+randomUUID()+'.tmp';
      try {
        await fs.promises.copyFile(archive,staging,fs.constants.COPYFILE_EXCL);
        await fs.promises.rename(staging,destination);
      } finally { await fs.promises.rm(staging,{force:true}); }
      const library = new Map(readEvoLibrary().map(entry => [entry.id,entry]));
      const entry = normalizeEvoLibraryEntry({...metadata,id:'shared-'+source,kind:'recording',path:destination,communityId:id,
        communityOrigin:server.origin,name:metadata.track+' · '+metadata.car,manualImport:true,intervals:[[0,metadata.duration]]});
      library.set(entry.id,entry);
      const entries = [...library.values()];
      fs.writeFileSync(evoLibraryPath+'.tmp',JSON.stringify(entries));
      fs.renameSync(evoLibraryPath+'.tmp',evoLibraryPath);
      return entries;
    } finally {
      evoLapTransfers.delete(operation);
      if (temporary) await fs.promises.rm(temporary,{recursive:true,force:true}).catch(() => {});
    }
  });
  const evoStem = filename => path.basename(filename, path.extname(filename)).replace(/\s+/g, ' ').toLowerCase();
  const deletingEvoPaths = new Set();
  ipcMain.handle('evo-open', (event, id, segment, viewer) => {
    requireEvo(event);
    const entry = readEvoLibrary().find(item => item.id === id && item.kind === 'recording');
    if (!entry || !Number.isInteger(segment) || segment < 0 || segment >= entry.intervals.length) {
      throw new Error('Choose an imported recording and interval.');
    }
    if (!fs.existsSync(entry.path) || (entry.sidecar && !fs.existsSync(entry.sidecar))) {
      throw new Error('The source file moved or was deleted. Import it again from its current location.');
    }
    if (entry.communityId || entry.singleLapArchive) return backend('evo-shared-lap',{archive:entry.path});
    return backend('import-evo-lap', {path:entry.path, sidecar:entry.sidecar, segment, viewer:viewer === true});
  });
  ipcMain.handle('evo-summary', (event,id,channels) => {
    requireEvo(event);
    if (!Array.isArray(channels) || channels.length > 4096 || channels.some(name => typeof name !== 'string' || name.length > 64)) {
      throw new Error('Choose valid EVO summary channels.');
    }
    const entry = readEvoLibrary().find(item => item.id === id && item.kind === 'recording');
    if (!entry) throw new Error('Recording is no longer in the EVO library.');
    return backend('evo-summary', {path:entry.path, sidecar:entry.sidecar, archive:entry.communityId || entry.singleLapArchive ? entry.path : undefined, channels});
  });
  ipcMain.handle('remove-evo-imported-lap', (event,id,filename) => {
    requireEvo(event);
    if (event.senderFrame !== win.webContents.mainFrame || !enabledGames().includes('evo')) {
      throw new Error('EVO imported laps are unavailable.');
    }
    const entries = readEvoLibrary();
    const index = entries.findIndex(item => item.id === id && item.path === filename &&
      item.kind === 'recording' && (item.manualImport ?? !item.sourceStamp));
    if (index < 0) throw new Error('This lap is no longer in Imported Laps.');
    const entry = entries[index];
    if (entry.sourceStamp) entries[index] = {...entry,manualImport:false};
    else entries.splice(index,1);
    fs.writeFileSync(evoLibraryPath+'.tmp',JSON.stringify(entries));
    fs.renameSync(evoLibraryPath+'.tmp',evoLibraryPath);
    return entries;
  });
  ipcMain.handle('trash-evo-recording', async (event,id,filename) => {
    requireEvo(event);
    if (event.senderFrame !== win.webContents.mainFrame || !enabledGames().includes('evo')) {
      throw new Error('EVO telemetry maintenance is unavailable.');
    }
    const entry = readEvoLibrary().find(item => item.id === id && item.path === filename &&
      item.kind === 'recording' && !item.communityId);
    if (!entry || !['.ld','.csv'].includes(path.extname(entry.path).toLowerCase()) || deletingEvoPaths.has(filename)) {
      throw new Error('Choose a local EVO recording from My Sessions.');
    }
    deletingEvoPaths.add(filename);
    try {
      const stamp = await telemetryStamp(filename);
      const unchanged = entry.sourceStamp
        ? await evoSourceStamp(filename,entry.sidecar) === entry.sourceStamp
        : 'recording-' + (await backend('import-evo-lap',{path:filename,sidecar:entry.sidecar})).fingerprint === id;
      if (!unchanged || await telemetryStamp(filename) !== stamp) {
        throw new Error('This recording changed. Review it again before deleting.');
      }
      await shell.trashItem(filename);
      const entries = readEvoLibrary().filter(item => item.kind !== 'recording' || item.path !== filename);
      fs.writeFileSync(evoLibraryPath+'.tmp',JSON.stringify(entries));
      fs.renameSync(evoLibraryPath+'.tmp',evoLibraryPath);
      return entries;
    } finally {
      deletingEvoPaths.delete(filename);
    }
  });
  async function importEvoFiles(filePaths,{discovery = false} = {}) {
    const errors = [];
    const imported = [];
    const existing = discovery ? new Map(readEvoLibrary().map(entry => [entry.path,entry])) : null;
    const sidecars = filePaths.filter(file => path.extname(file).toLowerCase() === '.ldx');
    const sources = filePaths.filter(file => path.extname(file).toLowerCase() !== '.ldx');
    for (const sidecar of sidecars) {
      if (sources.some(source => path.extname(source).toLowerCase() === '.ld' && evoStem(source) === evoStem(sidecar))) continue;
      const folder = path.dirname(sidecar);
      const sibling = fs.readdirSync(folder).find(file => path.extname(file).toLowerCase() === '.ld' && evoStem(file) === evoStem(sidecar));
      const stored = readEvoLibrary().find(entry => entry.kind === 'recording' && evoStem(entry.path) === evoStem(sidecar));
      if (sibling) sources.push(path.join(folder,sibling));
      else if (stored && fs.existsSync(stored.path)) sources.push(stored.path);
      else errors.push(path.basename(sidecar) + ' · Select its matching .ld recording.');
    }
    for (const source of new Set(sources)) {
      if (discovery && !enabledGames().includes('evo')) return null;
      if (deletingEvoPaths.has(source)) continue;
      try {
        const kind = source.toLowerCase().endsWith('.sessionresults.json') ? 'results' : 'recording';
        let sidecar;
        if (path.extname(source).toLowerCase() === '.ld') {
          const folder = path.dirname(source);
          const sibling = fs.readdirSync(folder).find(file => path.extname(file).toLowerCase() === '.ldx' && evoStem(file) === evoStem(source));
          sidecar = sidecars.find(file => evoStem(file) === evoStem(source)) || (sibling && path.join(folder,sibling));
        }
        const sourceStamp = discovery ? await evoSourceStamp(source,sidecar) : undefined;
        const previous = existing?.get(source);
        if (discovery && (!sourceStamp || (previous?.sourceStamp === sourceStamp &&
            (kind === 'results' ? Object.hasOwn(previous,'gameVersion') : Array.isArray(previous.channelNames))))) continue;
        const metadata = await backend('import-evo-lap', {path:source, sidecar});
        if (discovery && sourceStamp !== await evoSourceStamp(source,sidecar)) continue;
        imported.push(normalizeEvoLibraryEntry({
          ...metadata,kind,id:kind+'-'+metadata.fingerprint,path:source,sidecar,sourceStamp
        }));
      } catch (error) {
        errors.push(path.basename(source) + ' · ' + error.message);
      }
    }
    if (discovery && !enabledGames().includes('evo')) return null;
    const library = new Map(readEvoLibrary().map(entry => [entry.id,entry]));
    for (const item of imported) {
      if (deletingEvoPaths.has(item.path) || !fs.existsSync(item.path)) continue;
      const replaced = existing?.get(item.path);
      if (replaced && replaced.id !== item.id && library.get(replaced.id)?.path === item.path) library.delete(replaced.id);
      const previous = library.get(item.id);
      if (item.kind === 'recording') {
        item.manualImport = !discovery || Boolean(previous && (previous.manualImport ?? !previous.sourceStamp));
        if (!discovery && previous?.path === item.path) item.sourceStamp = previous.sourceStamp;
      }
      const sidecarUsable = previous?.sidecar && fs.existsSync(previous.sidecar);
      if (!item.sidecar && sidecarUsable && fs.existsSync(previous.path)) {
        if (!discovery) library.set(item.id,{...previous,manualImport:true});
        continue;
      }
      library.set(item.id, !item.sidecar && sidecarUsable ? {...previous,path:item.path,manualImport:item.manualImport} : item);
    }
    const entries = [...library.values()];
    if (imported.length) {
      fs.writeFileSync(evoLibraryPath+'.tmp', JSON.stringify(entries));
      fs.renameSync(evoLibraryPath+'.tmp',evoLibraryPath);
    }
    const importedResultId = imported.find(item => item.kind === 'results' && library.has(item.id))?.id;
    return {entries,errors,imported:imported.length,importedResultId};
  }

  async function evoSourceStamp(source,sidecar) {
    const files = sidecar ? [source,sidecar] : [source];
    const stats = await Promise.all(files.map(file => fs.promises.lstat(file)));
    if (stats.some(stat => !stat.isFile() || !stat.size || stat.mtimeMs > Date.now() - 3000)) return null;
    return JSON.stringify(stats.map((stat,index) => [files[index],stat.size,stat.mtimeMs]));
  }

  const evoFolderNames = {motec:'MoTeC',results:'Results',setups:'Car Setups'};

  async function resolveEvoFolders(overrides = config.evoFolders, customRoot = config.evoFolder) {
    const roots = [customRoot,path.join(app.getPath('home'),'Saved Games','ACE'),
      path.join(app.getPath('documents'),'ACE')].filter(Boolean);
    let root = '';
    let contents = [];
    for (const candidate of new Set(roots)) {
      const found = await fs.promises.readdir(candidate,{withFileTypes:true}).catch(() => undefined);
      if (found) {
        root = candidate;
        contents = found;
        break;
      }
    }
    const detected = {root};
    for (const [key,name] of Object.entries(evoFolderNames)) {
      const entry = contents.find(item => item.name.toLowerCase() === name.toLowerCase() &&
        (item.isDirectory() || item.isSymbolicLink()));
      // Earlier versions accepted a direct recording/results folder as the root.
      const direct = customRoot === root && key !== 'setups' &&
        !contents.some(item => Object.values(evoFolderNames).some(label => label.toLowerCase() === item.name.toLowerCase()));
      detected[key] = overrides?.[key] || (entry ? path.join(root,entry.name) : direct ? root : '');
    }
    return detected;
  }

  async function scanEvoFolders(overrides, customRoot) {
    if (!enabledGames().includes('evo')) return null;
    const detected = await resolveEvoFolders(overrides,customRoot);
    const folders = [...new Set([detected.motec,detected.results].filter(Boolean))];
    const sources = [];
    const folderErrors = [];
    async function scan(folder,pattern) {
      if (!enabledGames().includes('evo')) return;
      try {
        for (const entry of await fs.promises.readdir(folder,{withFileTypes:true})) {
          const filename = path.join(folder,entry.name);
          if (entry.isDirectory()) await scan(filename,pattern);
          else if (entry.isFile() && pattern.test(entry.name)) sources.push(filename);
        }
      } catch (error) {
        folderErrors.push(folder + ' · ' + error.message);
      }
    }
    if (detected.motec) await scan(detected.motec,/\.ld$/i);
    if (detected.results) await scan(detected.results,/\.sessionresults\.json$/i);
    if (!enabledGames().includes('evo')) return null;
    const imported = await importEvoFiles(sources,{discovery:true});
    if (!imported) return null;
    const sourcePaths = new Set(sources);
    const recordings = imported.entries.filter(entry =>
      entry.kind === 'recording' && entry.sourceStamp && sourcePaths.has(entry.path)
    ).sort((a,b) => (b.recorded || '').localeCompare(a.recorded || '') || a.name.localeCompare(b.name));
    return {...imported, recordings, folders, detected, errors:[...folderErrors,...imported.errors]};
  }

  let pendingEvoScan;
  let pendingEvoFolder;
  function discoverEvoFiles() {
    const overrides = config.evoFolders;
    const customRoot = config.evoFolder;
    const key = JSON.stringify([customRoot,overrides]);
    if (pendingEvoScan && pendingEvoFolder === key) return pendingEvoScan;
    const previous = pendingEvoScan;
    pendingEvoFolder = key;
    const scan = Promise.resolve(previous).catch(() => {}).then(() => scanEvoFolders(overrides,customRoot));
    pendingEvoScan = scan;
    const clear = () => { if (pendingEvoScan === scan) pendingEvoScan = undefined; };
    void scan.then(clear,clear);
    return scan;
  }

  ipcMain.handle('evo-discover',event => {
    requireEvo(event);
    return discoverEvoFiles();
  });
  ipcMain.handle('evo-choose-folder',async (event,kind = 'root',reset = false) => {
    requireEvo(event);
    if (kind !== 'root' && !Object.hasOwn(evoFolderNames,kind)) throw new Error('Unknown AC EVO folder.');
    const current = await resolveEvoFolders();
    const next = {...config,evoFolders:{...config.evoFolders}};
    if (reset === true) {
      if (kind === 'root') delete next.evoFolder;
      else delete next.evoFolders[kind];
    } else {
      const result = await dialog.showOpenDialog(win,{
        title:'Choose the AC EVO ' + (evoFolderNames[kind] || 'game') + ' folder',
        defaultPath:current[kind] || current.root || app.getPath('home'),properties:['openDirectory']
      });
      if (result.canceled || !result.filePaths[0]) return null;
      if (kind === 'root') next.evoFolder = result.filePaths[0];
      else next.evoFolders[kind] = result.filePaths[0];
    }
    save(next);
    config = next;
    return discoverEvoFiles();
  });

  ipcMain.handle('import-evo-lap', async event => {
    requireEvo(event);
    const result = await dialog.showOpenDialog(win, {
      title:'Import Assetto Corsa EVO Files', properties:['openFile','multiSelections'],
      filters:[{name:'EVO telemetry and results', extensions:['ld','ldx','csv','json','zip']}]
    });
    return result.canceled ? null : importEvoFiles(result.filePaths);
  });
  ipcMain.handle('import-comparison-laps', async () => {
    const result = await dialog.showOpenDialog(win, {
      title:'Import Comparison Laps', properties:['openFile', 'multiSelections'],
      filters:[{name:'Total Telemetry ZIP', extensions:['zip']}]
    });
    const errors = [];
    for (const source of result.filePaths ?? []) {
      try {
        await storeComparisonLap(source);
      } catch (error) {
        errors.push(path.basename(source) + ': ' + error.message);
      }
    }
    return {laps:config.comparisonLaps ?? [], errors};
  });
  ipcMain.handle('remove-comparison-lap', (_, source) => {
    const entries = config.comparisonLaps ?? [];
    const entry = entries.find(item => item.path === source);
    if (!entry) return entries;
    const next = {...config, comparisonLaps:entries.filter(item => item.path !== source)};
    save(next);
    try {
      if (entry.storedFile && /^[a-f0-9-]{36}\.(zip|csv)$/.test(entry.storedFile)) {
        fs.rmSync(comparisonStoragePath(entry.storedFile), {force:true});
      }
    } catch (error) {
      save(config);
      throw error;
    }
    config = next;
    return config.comparisonLaps;
  });
  ipcMain.handle('read-comparison-lap', async (_, source) => {
    const entry = config.comparisonLaps?.find(item => item.path === source);
    if (!entry) throw new Error('This comparison lap is no longer imported.');
    const storedPath = entry.storedFile ? comparisonStoragePath(entry.storedFile) : source;
    const lap = await readTelemetryLap('import-comparison-lap', {path:storedPath, includeChannels:true});
    return lap.channels;
  });
  ipcMain.handle('read-lap', async (_, sessionPath, lapId, gpsOnly, recordingStamp) => {
    const session = sessionIndex.find(item => item.path === sessionPath);
    const lap = session?.laps.find(item => item.id === lapId);
    if (!lap) throw new Error('Lap is no longer in the library.');
    if (gpsOnly === true) return backend('lap', {path:session.path,start:lap.start,end:lap.end,gpsOnly:true});
    const read = () => readTelemetryLap('lap',{path:session.path,start:lap.start,end:lap.end},lap.kind === 'complete');
    if (recordingStamp === undefined) return read();
    if (recordingStamp !== session.recordingStamp || lap.kind !== 'complete' || !(lap.time > 0)) return null;
    const ready = async () => {
      const stat = await telemetryFileStat(session.path);
      return `${stat.mtimeNs}:${stat.size}` === recordingStamp &&
        Date.now() - Number(stat.mtimeNs / 1_000_000n) >= 3000 && !await telemetryJournal(session.path);
    };
    if (!await ready()) return null;
    const channels = await read();
    return await ready() ? channels : null;
  });
  for (const entry of config.comparisonLaps ?? []) {
    if (entry.storedFile) continue;
    try {
      await storeComparisonLap(entry.path, true);
    } catch {
      // Leave unavailable or changed legacy files in the library so they can be reimported.
    }
  }
  if (win.isDestroyed()) return;
  watchLmuFolders();
  configureSimTelemetry();
  win.loadFile(path.join(__dirname, 'index.html'));
});

app.on('window-all-closed', () => app.quit());
