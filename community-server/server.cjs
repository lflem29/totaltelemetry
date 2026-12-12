'use strict';

const http = require('node:http');
const fs = require('node:fs');
const {promises: files} = fs;
const path = require('node:path');
const {createHash, randomUUID, timingSafeEqual} = require('node:crypto');
const {Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');

const maxBytes = 32 * 1024 * 1024;
const validId = /^[a-f0-9]{64}$/;
const validKey = /^[!-~]{24,256}$/;

function reply(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {'Content-Type':'application/json; charset=utf-8',
    'Content-Length':Buffer.byteLength(body), 'Cache-Control':'no-store'});
  response.end(body);
}

function lapSessionMode(mode) {
  return mode === 'online' || mode === 'offline' ? mode : undefined;
}

const lapSessionTypes = new Set(['Practice','Qualifying','Race','Warmup','Test Day']);

function lapSessionStatus(value) {
  const sessionMode = lapSessionMode(value.sessionMode);
  const sessionType = lapSessionTypes.has(value.sessionType) ? value.sessionType : undefined;
  return {...(sessionMode && {sessionMode}),...(sessionType && {sessionType})};
}

function missingLapSessionStatus(previous,incoming) {
  const have = lapSessionStatus(previous);
  const {sessionMode,sessionType} = lapSessionStatus(incoming);
  return {...(!have.sessionMode && sessionMode && {sessionMode}),...(!have.sessionType && sessionType && {sessionType})};
}

function metadata(header,isLmu = true) {
  if (typeof header !== 'string' || header.length > 8192) throw new Error('Missing lap details.');
  const value = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
  const result = {};
  for (const key of ['track', 'layout', 'driver', 'gameVersion', 'car', 'carClass']) {
    result[key] = typeof value?.[key] === 'string' ? value[key].trim().slice(0, 160) : '';
  }
  if (!result.track || !result.car || !Number.isFinite(value?.time) || value.time <= 0) {
    throw new Error('Invalid lap details.');
  }
  const lmp2 = result.carClass.toUpperCase() === 'LMP2';
  if (lmp2) result.carClass = 'LMP2';
  const variant = typeof value.lmp2Variant === 'string' ? value.lmp2Variant.trim().toUpperCase() : '';
  return {...result, ...(lmp2 && ['WEC','ELMS'].includes(variant) ? {lmp2Variant:variant} : {}), time:value.time,
    ...(isLmu && lapSessionStatus(value))};
}

async function readLapDetails(root, id) {
  try {
    return JSON.parse(await files.readFile(path.join(root, id, 'details.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function lapForListing(lap, revisions) {
  const {uploaderHash, revision, ...details} = lap;
  return revisions ? {...details, revision:revision ?? lap.id} : {...details, id:revision ?? lap.id};
}

function canReplaceLap(request, lap) {
  return ownsRecordIdentity(lap.uploaderHash && {hash:lap.uploaderHash}, request.headers['x-tt-lap-proof']);
}

function matchesLapDetails(lap, incoming) {
  return lap.time === incoming.time && ['driver','track','layout','car','gameVersion','carClass','lmp2Variant']
    .every(key => (lap[key] ?? '').toLowerCase() === (incoming[key] ?? '').toLowerCase());
}

async function completeLapZip(archive,size) {
  const trailerSize = Math.min(size,22 + 0xffff);
  const trailer = Buffer.alloc(trailerSize);
  const file = await files.open(archive,'r');
  try {
    await file.read(trailer,0,trailerSize,size - trailerSize);
    for (let offset = trailerSize - 22; offset >= 0; offset--) {
      if (trailer.readUInt32LE(offset) !== 0x06054b50 || offset + 22 + trailer.readUInt16LE(offset + 20) !== trailerSize) continue;
      const start = trailer.readUInt32LE(offset + 16);
      const length = trailer.readUInt32LE(offset + 12);
      return trailer.readUInt32LE(offset + 4) === 0 && trailer.readUInt16LE(offset + 10) > 0 &&
        start > 0 && length > 0 && start + length === size - trailerSize + offset;
    }
    return false;
  } finally {
    await file.close();
  }
}

function recordShareGroup({track,layout,carClass,lmp2Variant}) {
  if (!track || !layout || !carClass || (carClass === 'LMP2' && !['WEC','ELMS'].includes(lmp2Variant))) return;
  return JSON.stringify([track,layout,carClass,...(carClass === 'LMP2' ? [lmp2Variant] : [])]
    .map(value => value.trim().toLowerCase()));
}

async function downloadableRecordShares(root,minimumGameVersion,group) {
  const laps = await listLaps(root,new URLSearchParams(),{unpaged:true,select:lap => {
    const key = recordShareGroup(lap);
    return key && (!group || group === key) && meetsMinimumGameVersion(lap.gameVersion,minimumGameVersion);
  }});
  const best = Object.create(null);
  for (const lap of laps.sort((a,b) => a.time - b.time)) {
    const key = recordShareGroup(lap);
    if (!(key in best) && (await files.stat(lapArchive(root,lap)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    }))?.isFile()) best[key] = lap.time;
  }
  return best;
}

async function upload(request, response, root, replacement, publish, recordShare, isLmu = true) {
  const size = Number(request.headers['content-length']);
  if (!Number.isInteger(size) || size < 4 || size > maxBytes) {
    reply(response, 413, {error:'Lap ZIPs must be under 32 MiB.'});
    return;
  }
  let details;
  try {
    details = metadata(request.headers['x-tt-lap'],isLmu);
  } catch {
    reply(response, 400, {error:'Invalid lap details.'});
    return;
  }
  const temporary = await files.mkdtemp(path.join(root, '.upload-'));
  try {
    const archive = path.join(temporary, 'lap.zip');
    const hash = createHash('sha256');
    let total = 0;
    let signature = Buffer.alloc(0);
    const collect = new Transform({
      transform(chunk, _, callback) {
        total += chunk.length;
        if (total > size) return callback(new Error('Upload exceeds the declared size.'));
        if (signature.length < 4) signature = Buffer.concat([signature, chunk.subarray(0, 4 - signature.length)]);
        hash.update(chunk);
        callback(null, chunk);
      }
    });
    await pipeline(request, collect, fs.createWriteStream(archive, {flags:'wx'}));
    if (total !== size || signature.toString('hex') !== '504b0304' ||
        ((replacement || recordShare) && !await completeLapZip(archive,size))) {
      reply(response, 400, {error:'Choose a Total Telemetry lap ZIP.'});
      return;
    }
    const id = hash.digest('hex');
    if (replacement) return await publish(() => commitLapReplacement(response,root,temporary,archive,id,replacement,details));
    return await publish(async () => {
      if (recordShare) {
        const {minimumGameVersion} = recordShare;
        const group = recordShareGroup(details);
        if (!group || !meetsMinimumGameVersion(details.gameVersion,minimumGameVersion)) {
          return reply(response,200,{skipped:'version'});
        }
        const best = await downloadableRecordShares(root,minimumGameVersion,group);
        if (Math.round(best[group] * 1000) <= Math.round(details.time * 1000)) return reply(response,200,{skipped:'faster'});
      }
      const uploaderHash = clientSecretHash(request.headers['x-tt-lap-proof']);
      await files.writeFile(path.join(temporary, 'details.json'), JSON.stringify({
        ...details, id, uploadedAt:new Date().toISOString(), ...(uploaderHash && {uploaderHash})
      }));
      try {
        await files.rename(temporary, path.join(root, id));
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code) ||
            !(await files.stat(path.join(root, id, 'details.json')).catch(() => null))?.isFile()) throw error;
        if (recordShare) {
          const existing = await readLapDetails(root,id);
          if (!existing) throw error;
          const target = lapArchive(root,existing);
          if (!(await files.stat(target).catch(error => {
            if (error.code !== 'ENOENT') throw error;
          }))?.isFile()) {
            if (existing.revision) return reply(response,409,{error:'The replacement archive for this lap is missing.'});
            await files.rename(archive,target);
          }
        }
      }
      reply(response, 201, {id});
    });
  } finally {
    await files.rm(temporary, {recursive:true, force:true});
  }
}

function lapArchive(root, lap) {
  return path.join(root, lap.id, lap.revision ? 'lap-' + lap.revision + '.zip' : 'lap.zip');
}

async function commitLapReplacement(response,root,temporary,archive,revision,previous,details) {
  const current = await readLapDetails(root, previous.id);
  if (!current) return reply(response,404,{error:'This lap is no longer available.'});
  if ((current.revision ?? current.id) !== (previous.revision ?? previous.id)) {
    return reply(response,409,{error:'This lap changed. Look up the shared lap again.'});
  }
  const status = missingLapSessionStatus(current,details);
  if (revision === (current.revision ?? current.id)) {
    if (Object.keys(status).length) await writeLapSessionStatus(root,current,status);
    return reply(response,200,{id:current.id,revision});
  }
  const updated = {...current,revision,...status};
  const pendingDetails = path.join(temporary,'details.json');
  await files.writeFile(pendingDetails,JSON.stringify(updated));
  await files.rename(archive,lapArchive(root,updated));
  try {
    await files.rename(pendingDetails,path.join(root,current.id,'details.json'));
  } catch (error) {
    await files.rm(lapArchive(root,updated),{force:true}).catch(() => {});
    throw error;
  }
  await files.rm(lapArchive(root,current),{force:true}).catch(() => {});
  return reply(response,200,{id:current.id,revision});
}

async function findLapRevision(root,id) {
  const direct = await readLapDetails(root,id);
  if (direct) return direct;
  return (await listLaps(root,new URLSearchParams(),{unpaged:true, select:lap => lap.revision === id}))[0];
}

async function downloadLap(response,root,lap) {
  if (lap) {
    let archive = await files.open(lapArchive(root,lap),'r').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!archive) {
      // A replacement may have retired the archive between reading metadata and opening it.
      lap = await readLapDetails(root,lap.id);
      if (lap) archive = await files.open(lapArchive(root,lap),'r').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
    }
    if (archive) {
      try {
        const stats = await archive.stat();
        response.writeHead(200,{'Content-Type':'application/zip','Content-Length':stats.size,
          'Cache-Control':'no-store','X-TT-Archive-SHA256':lap.revision ?? lap.id,
          ...(lapSessionMode(lap.sessionMode) && {'X-TT-Session-Mode':lap.sessionMode}),
          ...(lapSessionTypes.has(lap.sessionType) && {'X-TT-Session-Type':lap.sessionType})});
        return await pipeline(archive.createReadStream({autoClose:false}),response);
      } finally {
        await archive.close();
      }
    }
  }
  return reply(response,404,{error:'Lap is unavailable.'});
}

async function writeLapSessionStatus(root,lap,status) {
  const directory = path.join(root,lap.id);
  const temporary = path.join(directory,'.mode-' + randomUUID());
  try {
    await files.writeFile(temporary,JSON.stringify({...lap,...status}),{flag:'wx'});
    await files.rename(temporary,path.join(directory,'details.json'));
  } finally {
    await files.rm(temporary,{force:true});
  }
}

async function syncLapSessionModes(request,response,root,publish) {
  let ids, updates;
  try {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of request) {
      bytes += chunk.length;
      if (bytes > 64 * 1024) return reply(response,413,{error:'Lap mode batch is too large.'});
      chunks.push(chunk);
    }
    ({ids = [],updates = []} = JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => typeof id !== 'string' || !validId.test(id)) ||
        !Array.isArray(updates) || updates.length > 100 || updates.some(update => !update ||
        ![update.id,update.revision,update.proof].every(value => typeof value === 'string' && validId.test(value)) ||
        (update.sessionMode !== undefined && !lapSessionMode(update.sessionMode)) ||
        (update.sessionType !== undefined && !lapSessionTypes.has(update.sessionType)) ||
        (update.sessionMode === undefined && update.sessionType === undefined))) throw new Error('Invalid lap mode batch.');
  } catch {
    return reply(response,400,{error:'Invalid lap mode batch.'});
  }

  if (updates.length) await publish(async () => {
    for (const update of updates) {
      const {id,revision,proof} = update;
      const lap = await readLapDetails(root,id);
      if (!lap || (lap.revision ?? id) !== revision ||
          !ownsRecordIdentity(lap.uploaderHash && {hash:lap.uploaderHash},proof)) continue;
      const status = missingLapSessionStatus(lap,update);
      if (Object.keys(status).length) await writeLapSessionStatus(root,lap,status);
    }
  });
  const modes = [];
  const aliases = new Set();
  for (const id of new Set([...ids,...updates.map(update => update.id)])) {
    const lap = await readLapDetails(root,id);
    if (!lap) aliases.add(id);
    else if (lapSessionMode(lap.sessionMode) || lapSessionTypes.has(lap.sessionType)) {
      modes.push({id,revision:lap.revision ?? id,...lapSessionStatus(lap)});
    }
  }
  if (aliases.size) {
    const laps = await listLaps(root,new URLSearchParams(),{unpaged:true,select:lap =>
      aliases.has(lap.revision) && (lapSessionMode(lap.sessionMode) || lapSessionTypes.has(lap.sessionType))});
    for (const lap of laps) modes.push({id:lap.revision,revision:lap.revision,...lapSessionStatus(lap)});
  }
  return reply(response,200,{modes});
}

async function listLaps(root, params, {unpaged = false, select = () => true} = {}) {
  const ids = (await files.readdir(root)).filter(id => validId.test(id));
  const fields = ['track','layout','driver','gameVersion'];
  const choices = Object.fromEntries(fields.map(field => [field, new Set()]));
  const exact = params.get('match') === 'exact';
  const filters = fields.map(field =>
    [field, (params.get(field) || '').trim().toLowerCase().slice(0, 160)]);
  const matchesTrack = ([field, term]) => field === 'track' && term;
  const trackFilter = filters.find(matchesTrack)?.[1];
  const laps = [];
  for (let offset = 0; offset < ids.length; offset += 32) {
    const batch = await Promise.all(ids.slice(offset, offset + 32).map(id => readLapDetails(root,id)));
    for (const lap of batch) {
      if (!lap || !select(lap)) continue;
      const track = lap.track?.toLowerCase() || '';
      const matchingTrack = !trackFilter || (exact ? track === trackFilter : track.includes(trackFilter));
      for (const field of fields) {
        if (lap[field] && (field !== 'layout' || matchingTrack)) choices[field].add(lap[field]);
      }
      if (filters.every(([field, term]) => {
        const value = lap[field]?.toLowerCase() || '';
        return !term || (exact ? value === term : value.includes(term));
      })) laps.push(lap);
    }
  }
  if (unpaged) return laps;
  const revisions = params.get('revisions') === '1';
  const fastest = params.get('sort') === 'fastest';
  laps.sort((a, b) => (fastest ? a.time - b.time : 0) || b.uploadedAt.localeCompare(a.uploadedAt) || a.id.localeCompare(b.id));
  // Keep the original response for desktop builds that predate pagination.
  if (!params.has('page')) return laps.slice(0, 1000).map(lap => lapForListing(lap,revisions));
  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(laps.length / pageSize));
  const page = Math.max(1, Math.min(pageCount, Math.trunc(Number(params.get('page'))) || 1));
  const filterOptions = Object.fromEntries(fields.map(field => [field,
    [...choices[field]].sort((a, b) => a.localeCompare(b, undefined, {numeric:true}))]));
  return {laps:laps.slice((page - 1) * pageSize, page * pageSize).map(lap => lapForListing(lap,revisions)), page, pageCount, total:laps.length, filterOptions, layoutOptionsScoped:true};
}

const maxSetupBytes = 512 * 1024;
const setupFields = ['filename','track','driver','model','vehicleClass'];
const setupFilterFields = ['track','class','car','driver'];
function setupFilterValues(entry) {
  const classes = entry.vehicleClass.toLowerCase().split(/\s+/).map(value => value === 'innovative' ? 'ic' : value);
  const known = ['GTE','GT3','LMP3','LMP2','Hypercar','IC'].find(label => classes.includes(label.toLowerCase()));
  const carClass = known ?? (classes.includes('lmgt3') ? 'GT3' :
    classes.includes('lmh') || classes.includes('lmdh') ? 'Hypercar' : 'Unknown');
  return {track:entry.track,car:entry.model.replaceAll('_',' '),driver:entry.driver,
    class:carClass === 'LMP2' ? (classes.some(label => label.startsWith('elms')) ? 'LMP2 ELMS' : 'LMP2 WEC') : carClass};
}

async function setupMetadata(root,id) {
  try {
    const entry = JSON.parse(await files.readFile(path.join(root,id,'details.json'),'utf8'));
    if (entry?.id !== id || typeof entry.uploadedAt !== 'string' ||
        !setupFields.every(key => typeof entry[key] === 'string')) throw new Error('Invalid setup metadata.');
    return entry;
  }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function storedSetup(root,id,onError) {
  try {
    const entry = await setupMetadata(root,id);
    if (!entry) {
      const directory = await files.stat(path.join(root,id)).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!directory) return null;
      throw new Error('Setup metadata is missing.');
    }
    const file = await files.stat(path.join(root,id,setupStorageName(entry)));
    if (!file.isFile() || !file.size || file.size > maxSetupBytes) throw new Error('Invalid setup file.');
    return entry;
  } catch (error) {
    onError(`Setup ${id}: ${error.code === 'ENOENT' ? 'Setup file is missing.' : error.message}`);
    return null;
  }
}

async function* storedSetups(root,onError) {
  const ids = (await files.readdir(root,{withFileTypes:true})).filter(entry => entry.isDirectory() && validId.test(entry.name));
  for (let offset = 0; offset < ids.length; offset += 32) {
    const entries = await Promise.all(ids.slice(offset,offset+32).map(entry => storedSetup(root,entry.name,onError)));
    for (const entry of entries) if (entry) yield entry;
  }
}

async function listSetups(root,params,onError) {
  const terms = (params.get('q') ?? '').trim().toLowerCase().slice(0,160).replaceAll('_',' ').split(/\s+/).filter(Boolean);
  const filters = setupFilterFields.map(key => [key,(params.get(key) ?? '').trim().slice(0,160)]);
  const options = Object.fromEntries(setupFilterFields.map(key => [key,new Set()]));
  const setups = [];
  for await (const entry of storedSetups(root,onError)) {
    const values = setupFilterValues(entry);
    for (const key of setupFilterFields) {
      if (values[key]) options[key].add(values[key]);
    }
    const text = setupFields.map(key => entry[key]).join(' ').toLowerCase().replaceAll('_',' ');
    if (filters.every(([key,value]) => !value || value === values[key]) && terms.every(term => text.includes(term))) setups.push(entry);
  }
  setups.sort((a,b) => b.uploadedAt.localeCompare(a.uploadedAt) || a.id.localeCompare(b.id));
  const pageSize = 25;
  const pageCount = Math.max(1,Math.ceil(setups.length/pageSize));
  const page = Math.min(pageCount,Math.max(1,Math.trunc(Number(params.get('page'))) || 1));
  const filterOptions = Object.fromEntries(setupFilterFields.map(key =>
    [key,[...options[key]].sort((a,b) => a.localeCompare(b,undefined,{numeric:true}))]));
  return {setups:setups.slice((page-1)*pageSize,page*pageSize),page,pageCount,total:setups.length,filterOptions};
}

function setupStorageName(entry) {
  return /\.carsetup$/i.test(entry.filename) ? 'setup.carsetup' : 'setup.svm';
}

function evoSetupVehicle(bytes) {
  // EVO writes a protobuf envelope. The car preset identifier is field 9.
  let offset = 0;
  let vehicle;
  let hasSettings = false;
  function readVarint() {
    let value = 0;
    for (let shift = 0; shift < 35 && offset < bytes.length; shift += 7) {
      const byte = bytes[offset++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new Error('Invalid EVO setup field.');
  }
  while (offset < bytes.length) {
    const tag = readVarint();
    const field = Math.floor(tag / 8);
    const type = tag % 8;
    if (!field) throw new Error('Invalid EVO setup field.');
    if (type === 0) readVarint();
    else if (type === 1) offset += 8;
    else if (type === 5) offset += 4;
    else if (type === 2) {
      const length = readVarint();
      const end = offset + length;
      if (end > bytes.length) throw new Error('Truncated EVO setup.');
      if (field === 1 && length) hasSettings = true;
      if (field === 9) {
        if (vehicle) throw new Error('Duplicate EVO vehicle identifier.');
        vehicle = bytes.toString('latin1',offset,end);
        if (!/^ks_[a-z0-9_]{1,157}$/i.test(vehicle)) throw new Error('Invalid EVO vehicle identifier.');
      }
      offset = end;
    } else throw new Error('Unsupported EVO setup field.');
    if (offset > bytes.length) throw new Error('Truncated EVO setup.');
  }
  if (!hasSettings || !vehicle) throw new Error('EVO setup metadata is missing.');
}

function safeEvoSetupName(value) {
  return typeof value === 'string' && value.length <= 160 && /^[^<>:"/\\|?*\x00-\x1f\x7f]+$/.test(value) &&
    value === value.trim() && !value.endsWith('.') && !/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(value);
}

function setupUploadMetadata(header, bytes, evo) {
  if (typeof header !== 'string' || header.length > 4096) throw new Error('Invalid setup.');
  const {filename,track,driver,car} = JSON.parse(Buffer.from(header,'base64url').toString('utf8'));
  if (evo) {
    if (!safeEvoSetupName(filename) || !/\.carsetup$/i.test(filename) ||
        !safeEvoSetupName(car) || !safeEvoSetupName(track)) throw new Error('Invalid EVO setup paths.');
    evoSetupVehicle(bytes);
    const uploader = typeof driver === 'string' ? driver.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,160) : '';
    return {filename,track,model:car,vehicleClass:'',driver:uploader};
  }
  if (bytes.includes(0)) throw new Error('Invalid setup.');
  if (typeof filename !== 'string' || filename.length > 200 ||
      !/^[^<>:"/\\|?*\x00-\x1f]+\.svm$/i.test(filename) || filename === '..svm') throw new Error('Invalid setup filename.');
  let text;
  try { text = new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
  catch { text = new TextDecoder('windows-1252').decode(bytes); }
  const clean = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,160) : '';
  const vehicleClass = clean(/^[ \t]*VehicleClassSetting\s*=\s*"([^"\r\n]+)"/im.exec(text)?.[1]);
  const fields = new Set();
  let section = '';
  for (const line of text.split(/\r\n|\n|\r/)) {
    const heading = /^\s*\[(\w+)\]\s*(?:\/\/.*)?$/i.exec(line);
    if (heading) {
      section = heading[1].toUpperCase();
      continue;
    }
    const setting = /^[ \t]*(\w+Setting)\s*=\s*-?\d+[ \t]*(?:\/\/.*)?$/i.exec(line);
    if (!section || !setting) continue;
    const key = section + '.' + setting[1];
    if (fields.has(key)) throw new Error('Duplicate setup setting.');
    fields.add(key);
  }
  if (!vehicleClass || !fields.size) throw new Error('Invalid setup content.');
  const vehicle = /^\/\/VEH=(.+)$/im.exec(text)?.[1].trim().split(/[/\\]/);
  const model = clean(vehicleClass.split(/\s+/).find(value => value.includes('_')) ?? vehicle?.at(-3) ?? vehicleClass);
  return {filename,track:clean(track),driver:clean(driver),model,vehicleClass};
}

async function uploadSetup(request,response,root,onError,evo) {
  const size = Number(request.headers['content-length']);
  if (!Number.isInteger(size) || size < 1 || size > maxSetupBytes) {
    return reply(response,413,{error:'Setup files must be 512 KiB or smaller.'});
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > size) return reply(response,400,{error:'Invalid upload size.'});
    chunks.push(chunk);
  }
  if (total !== size) return reply(response,400,{error:'Incomplete setup upload.'});
  const bytes = Buffer.concat(chunks,total);
  let details;
  try { details = setupUploadMetadata(request.headers['x-tt-setup'],bytes,evo); }
  catch { return reply(response,400,{error:evo ? 'Choose a valid Assetto Corsa EVO .carsetup.' : 'Choose a valid Le Mans Ultimate .svm setup.'}); }
  const hash = createHash('sha256').update(details.track.toLowerCase()).update('\0');
  if (evo) hash.update(details.model.toLowerCase()).update('\0');
  const id = hash.update(bytes).digest('hex');
  const temporary = await files.mkdtemp(path.join(root,'.upload-'));
  try {
    await files.writeFile(path.join(temporary,setupStorageName(details)),bytes);
    await files.writeFile(path.join(temporary,'details.json'),JSON.stringify({...details,id,uploadedAt:new Date().toISOString()}));
    try { await files.rename(temporary,path.join(root,id)); }
    catch (error) {
      if (!['EEXIST','ENOTEMPTY','EPERM'].includes(error.code) || !await storedSetup(root,id,onError)) throw error;
      return reply(response,200,{id,alreadyShared:true});
    }
    return reply(response,201,{id,alreadyShared:false});
  } finally { await files.rm(temporary,{recursive:true,force:true}); }
}

async function removeCommunityItem(response,root,id,kind) {
  const removed = path.join(root,'.removed-' + randomUUID());
  try { await files.rename(path.join(root,id),removed); }
  catch (error) {
    if (error.code === 'ENOENT') return reply(response,404,{error:kind + ' is already unavailable.'});
    throw error;
  }
  await files.rm(removed,{recursive:true,force:true});
  return reply(response,200,{removed:true});
}

function ownerCanRemove(request,response,owner) {
  const password = Buffer.from(request.headers['x-tt-owner-password'] || '');
  if (!owner) reply(response,403,{error:'Owner access is not configured.'});
  else if (password.length !== owner.length || !timingSafeEqual(password,owner)) reply(response,403,{error:'Incorrect owner password.'});
  else return true;
  return false;
}

async function downloadSetup(response,root,id,onError) {
  const details = await storedSetup(root,id,onError);
  if (!details) return reply(response,404,{error:'Setup is unavailable.'});
  let bytes;
  try { bytes = await files.readFile(path.join(root,id,setupStorageName(details))); }
  catch (error) {
    if (error.code === 'ENOENT') return reply(response,404,{error:'Setup is unavailable.'});
    throw error;
  }
  response.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length,'Cache-Control':'no-store',
    'X-TT-Setup':Buffer.from(JSON.stringify(details)).toString('base64url')});
  response.end(bytes);
}

function recordHasKnownClassVariant(record) {
  return record.carClass?.toLowerCase() !== 'lmp2' || ['WEC','ELMS'].includes(record.lmp2Variant);
}

function timingRecord(raw, isLmu) {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid timing record.');
  const text = key => typeof raw[key] === 'string' ? raw[key].trim().slice(0,160) : '';
  const record = Object.fromEntries(['driver','track','layout','layoutVersion','car','carClass','gameVersion','recorded'].map(key => [key,text(key)]));
  const validTime = time => Number.isFinite(time) && time > 0 && time <= 86400;
  if (!record.driver || !record.track || !record.layout || !record.car ||
      !Number.isFinite(Date.parse(record.recorded)) || !validTime(raw.time)) throw new Error('Invalid timing record.');
  const sectors = key => [0,1,2].map(index => validTime(raw[key]?.[index]) ? raw[key][index] : null);
  const lapKey = recordLapKeyPattern.test(raw.lapKey ?? '') ? raw.lapKey : '';
  const variant = record.carClass.toLowerCase() === 'lmp2' && ['WEC','ELMS'].includes(raw.lmp2Variant) ? raw.lmp2Variant : '';
  return {...record,...(variant && {lmp2Variant:variant}),lapKey,...(!lapKey && raw.resultOnly === true && {resultOnly:true}),
    ...(isLmu && lapSessionStatus(raw)),
    time:raw.time,sectors:sectors('sectors'),bestSectors:sectors('bestSectors'),
    validity:raw.validity === 'official' ? 'official' : 'unconfirmed'};
}

const recordLapKeyPattern = /^[a-f0-9]{64}$/;

const recordClientId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function clientSecretHash(secret) {
  return typeof secret === 'string' && recordLapKeyPattern.test(secret)
    ? createHash('sha256').update(secret).digest('hex') : null;
}

function ownsRecordIdentity(identity, secret) {
  const hash = clientSecretHash(secret);
  return Boolean(identity && hash && timingSafeEqual(Buffer.from(identity.hash,'hex'),Buffer.from(hash,'hex')));
}

function sharedRecordId(client,record) {
  return createHash('sha256').update(JSON.stringify([client,...['driver','track','layout','carClass']
    .map(field => (record[field].trim() || (field === 'carClass' ? 'Unknown' : '')).toLowerCase()),
    ...(record.lmp2Variant ? [record.lmp2Variant] : [])])).digest('hex');
}

function exactTrackRecordKey(record) {
  return JSON.stringify([
    record.driver.trim().toLowerCase(),record.lapKey || 'results',record.track,record.layout,record.carClass,
    record.car,record.gameVersion,record.time,Date.parse(record.recorded)
  ]);
}

function trackRecordGroups(records) {
  const groups = new Map();
  for (const [id,entry] of Object.entries(records)) {
    const {record} = entry;
    const key = !entry.removed && (record.resultOnly || record.lapKey)
      ? JSON.stringify([exactTrackRecordKey(record),record.lmp2Variant || '']) : id;
    const group = groups.get(key);
    if (group) group.push([id,entry]);
    else groups.set(key,[[id,entry]]);
  }
  return [...groups.values()];
}

function hasDuplicateTrackRecords(records) {
  return trackRecordGroups(records).some(group => group.length > 1);
}

function migrateTrackRecords(store) {
  if (store.schema === 2) return store;
  const records = {};
  const ids = new Map();
  for (const [oldId,entry] of Object.entries(store.records)) {
    if (entry.record.validity !== 'official') continue;
    const id = sharedRecordId(entry.client,entry.record);
    ids.set(oldId,id);
    if (!records[id] || records[id].record.time > entry.record.time) records[id] = entry;
  }
  const requests = Object.fromEntries(Object.entries(store.requests ?? {}).map(([id,entry]) =>
    [id,{...entry,recordId:ids.get(entry.recordId) ?? entry.recordId,updatedAt:entry.updatedAt ?? Date.now()}]));
  return {...store,schema:2,epoch:randomUUID(),records,requests};
}

const requestExpiry = 14 * 24 * 60 * 60 * 1000;
function activeRequest(entry) {
  return ['pending','accepted','uploaded'].includes(entry.status);
}

async function trackRecordRequest(request,response,root,store,client,action,id) {
  const requests = store.requests ?? {};
  const now = Date.now();
  if (action === 'owner-list') return reply(response,200,{
    records:Object.entries(store.records).filter(([,item]) => !item.removed).map(([id,item]) => ({id,...item.record})),
    requests:Object.values(requests).filter(item => item.status === 'uploaded')
      .map(({id,record,requesterName,updatedAt}) => ({id,record,requesterName,updatedAt}))
  });
  if (action === 'owner-remove') {
    const current = store.records[id];
    if (!current || current.removed) return reply(response,404,{error:'Record unavailable.'});
    const revision = store.revision + 1;
    return {...store,revision,records:{...store.records,[id]:{...current,revision,removed:true}}};
  }
  if (action === 'list') return reply(response,200,Object.values(requests)
    .filter(entry => entry.owner === client || entry.requester === client)
    .map(({owner,requester,...entry}) => ({...entry,incoming:owner === client})));

  const entry = requests[id];
  if (action === 'download') {
    if (!entry || entry.requester !== client || entry.status !== 'uploaded') return reply(response,404,{error:'Requested lap unavailable.'});
    const archive = path.join(root,'.request-' + id + '.zip');
    const size = (await files.stat(archive)).size;
    response.writeHead(200,{'Content-Type':'application/zip','Content-Length':size,'Cache-Control':'no-store'});
    return pipeline(fs.createReadStream(archive),response);
  }
  let updated;
  if (action === 'request') {
    const record = store.records[id];
    if (!record || record.removed || record.telemetryUnavailable || record.client === client ||
        !record.record.lapKey || !store.identities?.[record.client]) return reply(response,404,{error:'Record telemetry unavailable.'});
    if (record.record.lapKey !== request.headers['x-tt-record-lap']) return reply(response,409,{error:'Record changed.'});
    const existing = Object.values(requests).find(item => item.requester === client && item.recordId === id &&
      item.record.lapKey === record.record.lapKey && activeRequest(item));
    if (existing) return reply(response,200,{id:existing.id});
    const requesterName = store.identities[client].driver;
    updated = {id:randomUUID(),recordId:id,record:record.record,owner:record.client,requester:client,
      requesterName:requesterName || 'Unknown Driver',status:'pending',updatedAt:now};
  } else if (action === 'owner-revoke') {
    if (!entry || entry.status !== 'uploaded') return reply(response,404,{error:'Uploaded lap unavailable.'});
    updated = {...entry,status:'revoked'};
  } else {
    if (!entry || entry.owner !== client) return reply(response,404,{error:'Request unavailable.'});
    if (action === 'deny' && ['pending','accepted'].includes(entry.status)) updated = {...entry,status:'denied'};
    if (action === 'accept' && ['pending','accepted'].includes(entry.status)) updated = {...entry,status:'accepted'};
    if (action === 'upload' && entry.status === 'accepted') {
      const length = Number(request.headers['content-length']);
      if (!Number.isInteger(length) || length < 4 || length > maxBytes) return reply(response,413,{error:'Invalid lap archive size.'});
      const temporary = path.join(root,'.request-' + id + '.tmp');
      const archive = path.join(root,'.request-' + id + '.zip');
      const hash = createHash('sha256');
      let bytes = 0;
      let signature = Buffer.alloc(0);
      const collect = new Transform({transform(chunk,_,done) {
        bytes += chunk.length;
        if (bytes > length) return done(new Error('Lap exceeds the declared size.'));
        signature = Buffer.concat([signature,chunk.subarray(0,Math.max(0,4-signature.length))]);
        hash.update(chunk);
        done(null,chunk);
      }});
      try {
        await pipeline(request,collect,fs.createWriteStream(temporary));
        if (bytes !== length || signature.toString('hex') !== '504b0304') return reply(response,400,{error:'Invalid lap ZIP.'});
        await files.rename(temporary,archive);
        updated = {...entry,status:'uploaded',sha256:hash.digest('hex')};
      } finally {
        await files.rm(temporary,{force:true});
      }
    }
  }
  if (!updated) return reply(response,409,{error:'Request already resolved.'});
  return {...store,requests:{...requests,[updated.id]:{...updated,updatedAt:now}}};
}


function unpackLmuGameVersion(raw) {
  const version = String(raw ?? '').trim();
  const packed = /^(\d+)\.(\d)(\d{2,3})$/.exec(version);
  return packed ? [packed[1],packed[2],...packed[3].replace(/0+$/, '')].join('.') : version;
}

function meetsMinimumGameVersion(raw, minimum) {
  if (!minimum) return true;
  const version = unpackLmuGameVersion(raw);
  const cutoff = unpackLmuGameVersion(minimum);
  if (!/^\d+(\.\d+)*$/.test(version) || !/^\d+(\.\d+)*$/.test(cutoff)) return false;
  const actual = version.split('.').map(Number);
  const required = cutoff.split('.').map(Number);
  for (let index = 0; index < Math.max(actual.length,required.length); index++) {
    const difference = (actual[index] ?? 0) - (required[index] ?? 0);
    if (difference) return difference > 0;
  }
  return true;
}

const trophyEventTypes = {
  contest:'Trophies Unlocked',
  platinum:'Platinum Unlocked',
  earned:'Trophy Earned',
  moved:'Trophy Changed',
  lost:'Trophy Lost',
  improved:'Platinum Lap Improved',
  platinumAward:'Platinum Earned or Promoted'
};

function trophyContests(records, minimumGameVersion) {
  const contests = new Map();
  const identity = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g,' ');
  for (const {record,removed} of Object.values(records)) {
    if (removed || !recordHasKnownClassVariant(record) || record.validity !== 'official' ||
        !meetsMinimumGameVersion(record.gameVersion,minimumGameVersion)) continue;
    const category = identity(record.carClass) === 'lmp2' ? 'LMP2 ' + record.lmp2Variant : record.carClass || 'Unknown';
    const key = JSON.stringify([record.track,record.layout,category].map(identity));
    if (!contests.has(key)) contests.set(key,{category,drivers:new Map(),medals:new Map(),record});
    const driver = identity(record.driver);
    const {drivers} = contests.get(key);
    if (!drivers.has(driver) || drivers.get(driver).time > record.time) drivers.set(driver,record);
  }
  for (const {drivers,medals} of contests.values()) {
    const ranked = [...drivers].sort((a,b) => a[1].time - b[1].time);
    if (ranked.length < 2) continue;
    let rank = 0;
    for (const [index,[key,record]] of ranked.entries()) {
      if (index && record.time !== ranked[index - 1][1].time) rank = index;
      if (rank >= 3) break;
      const medal = rank === 0 ? ranked.length >= 3 ? 0 : 1 : rank + 1;
      medals.set(key,{medal,record});
    }
  }
  return contests;
}

function trophyEvents(previous, current, minimumGameVersion) {
  const before = trophyContests(previous,minimumGameVersion);
  const after = trophyContests(current,minimumGameVersion);
  const labels = ['Platinum','Gold','Silver','Bronze'];
  const colours = [0xbba3e7,0xeab622,0xc7d2dc,0xcd895b];
  const events = [];
  for (const key of new Set([...before.keys(),...after.keys()])) {
    const old = before.get(key), next = after.get(key);
    const {record,category} = next ?? old;
    const description = [record.track,record.layout !== record.track ? record.layout : '',category].filter(Boolean).join(' · ');
    const previousCount = old?.drivers.size ?? 0, count = next?.drivers.size ?? 0;
    const add = (type,title,medal,time) => {
      const milliseconds = Math.round(time * 1000);
      const lap = Number.isFinite(milliseconds)
        ? ' · ' + Math.floor(milliseconds / 60000) + ':' + ((milliseconds % 60000) / 1000).toFixed(3).padStart(6,'0')
        : '';
      events.push({key,type,platinumAward:medal === 0 && (type === 'earned' || type === 'moved'),
        contest:description,title:('🏆 ' + title).slice(0,256),lap,color:colours[medal] ?? colours[0]});
    };
    if (previousCount < 2 && count >= 2) add('contest',trophyEventTypes.contest);
    if (previousCount < 3 && count >= 3) add('platinum',trophyEventTypes.platinum);
    for (const driver of new Set([...(old?.medals.keys() ?? []),...(next?.medals.keys() ?? [])])) {
      const prior = old?.medals.get(driver), earned = next?.medals.get(driver);
      const to = earned?.medal;
      const from = prior?.medal ?? (previousCount === 1 && old.drivers.has(driver) && to > 1 ? 1 : undefined);
      const name = (earned ?? prior).record.driver;
      const time = to === 0 ? earned.record.time : undefined;
      if (from !== to) {
        if (from === undefined) add('earned',name + ' Earned ' + labels[to],to,time);
        else if (to === undefined) add('lost',name + ' Lost ' + labels[from]);
        else add('moved',name + ' Moved from ' + labels[from] + ' to ' + labels[to],to,time);
      } else if (to === 0 && time < prior.record.time) add('improved',name + ' Improved Their Platinum Lap',to,time);
    }
  }
  return events;
}

function trophyDiscordEmbeds(events) {
  const contests = new Map();
  for (const event of events) {
    if (!contests.has(event.key)) contests.set(event.key,[]);
    contests.get(event.key).push(event);
  }
  return Array.from(contests.values(),group => {
    const [first] = group;
    const title = ('🏆 ' + first.contest).slice(0,256);
    const lines = group.map(event => event.title.slice('🏆 '.length) + event.lap);
    let description = '';
    for (const [index,line] of lines.entries()) {
      const remaining = lines.length - index;
      if (description.length + line.length + 1 > 4040) {
        description += '… and ' + remaining + ' more trophy changes';
        break;
      }
      description += line + '\n';
    }
    return {title,description:description.trimEnd(),color:first.color};
  });
}

function trackRecordsStore(root, minimumGameVersion, onRecordsChanged, minimumRecordedDate = '', isLmu = true) {
  const eligible = record => Boolean(record && (!isLmu || recordHasKnownClassVariant(record)) &&
    (minimumRecordedDate
      ? /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(record.recorded) && Number.isFinite(Date.parse(record.recorded)) &&
        record.recorded.slice(0,10) >= minimumRecordedDate
      : meetsMinimumGameVersion(record.gameVersion ?? '',minimumGameVersion)));
  const filename = path.join(root,'track-records.json');
  let store;
  let queue = Promise.resolve();
  const run = task => {
    const current = queue.then(async () => {
      if (!store) {
        const loaded = await files.readFile(filename,'utf8').then(JSON.parse,error => {
          if (error.code !== 'ENOENT') throw error;
          return {schema:2,epoch:randomUUID(),revision:0,records:{}};
        });
        store = migrateTrackRecords(loaded);
        if (!store.exactLapGrouping) store = {...store,exactLapGrouping:true,epoch:randomUUID()};
        if (isLmu && !store.explicitLmp2Variants) store = {...store,explicitLmp2Variants:true,epoch:randomUUID()};
        if (isLmu && !store.recordSessionMode) store = {...store,recordSessionMode:true,epoch:randomUUID()};
        if ((store.minimumGameVersion ?? '') !== minimumGameVersion ||
            (store.minimumRecordedDate ?? '') !== minimumRecordedDate) {
          store = {...store,minimumGameVersion,minimumRecordedDate,epoch:randomUUID()};
        }
        if (store !== loaded) await persist(store);
      }
      const requests = {...store.requests};
      let changed = false;
      const expiredArchives = [];
      for (const [id,entry] of Object.entries(requests)) {
        if (Date.now() - entry.updatedAt < requestExpiry) continue;
        if (activeRequest(entry)) {
          requests[id] = {...entry,status:'expired',updatedAt:Date.now()};
          if (entry.status === 'uploaded') expiredArchives.push(id);
        } else delete requests[id];
        changed = true;
      }
      if (changed) await persist({...store,requests});
      for (const id of expiredArchives) await files.rm(path.join(root,'.request-' + id + '.zip'),{force:true});
      return task();
    });
    queue = current.catch(() => {});
    return current;
  };
  const persist = async next => {
    if (store && store.records !== next.records &&
        (hasDuplicateTrackRecords(store.records) || hasDuplicateTrackRecords(next.records))) {
      next = {...next,epoch:randomUUID()};
    }
    const previous = store;
    const temporary = filename + '.tmp';
    await files.writeFile(temporary,JSON.stringify(next));
    await files.rename(temporary,filename);
    store = next;
    if (previous && previous.records !== next.records) onRecordsChanged?.(previous.records,next.records,minimumGameVersion);
  };
  const sync = async (request,response,requestRoute) => {
    if (requestRoute) {
      const client = request.headers['x-tt-record-client'];
      const [action,id] = requestRoute;
      if (!action.startsWith('owner-') && (typeof client !== 'string' || !recordClientId.test(client))) return reply(response,400,{error:'Invalid record client.'});
      return run(async () => {
        if (!action.startsWith('owner-') && !ownsRecordIdentity(store.identities?.[client],request.headers['x-tt-record-secret'])) {
          return reply(response,403,{error:'Private Track Records access requires a verified installation.'});
        }
        if (action === 'request' && !eligible(store.records[id]?.record)) {
          return reply(response,404,{error:minimumRecordedDate ? 'Record unavailable for the session date cutoff.'
            : 'Record unavailable for the minimum game version.'});
        }
        const next = await trackRecordRequest(request,response,root,store,client,action,id);
        if (next) {
          await persist(next);
          if (action === 'owner-revoke') await files.rm(path.join(root,'.request-' + id + '.zip'),{force:true});
          reply(response,200,{saved:true});
        }
      });
    }
    let data;
    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 256 * 1024) return reply(response,413,{error:'Track record batch is too large.'});
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if ((input.client !== null && (typeof input.client !== 'string' || !recordClientId.test(input.client))) ||
          !Array.isArray(input.records) || input.records.length > 200) throw new Error('Invalid record batch.');
      const unavailableLapKeys = input.unavailableLapKeys ?? [];
      if (!Array.isArray(unavailableLapKeys) || unavailableLapKeys.length > 200 ||
          unavailableLapKeys.some(key => typeof key !== 'string' || !validId.test(key))) throw new Error('Invalid telemetry keys.');
      data = {...input,records:input.records.map(record => timingRecord(record,isLmu)),unavailableLapKeys};
    } catch {
      return reply(response,400,{error:'Invalid track record batch.'});
    }

    return run(async () => {
      let identity = store.identities?.[data.client];
      if (data.secret !== undefined) {
        const hash = clientSecretHash(data.secret);
        const driver = typeof data.driver === 'string' ? data.driver.trim().slice(0,160) : '';
        if (!hash || !data.client || !driver || (identity && (!ownsRecordIdentity(identity,data.secret) || identity.driver !== driver))) {
          return reply(response,403,{error:'The installation credentials could not be verified.'});
        }
        if (!identity) {
          const legacy = Object.values(store.records).some(entry => entry.client === data.client) ||
            Object.values(store.requests ?? {}).some(entry => entry.owner === data.client || entry.requester === data.client);
          if (legacy) return reply(response,403,{error:'Legacy installation IDs cannot be claimed.'});
          identity = {driver,hash};
          await persist({...store,identities:{...store.identities,[data.client]:identity}});
        }
      }
      const verified = data.secret !== undefined && Boolean(identity);
      const changes = {};
      let revision = store.revision;
      for (const record of verified ? data.records : []) {
        if (record.driver !== identity.driver || (!record.lapKey && !record.resultOnly)) continue;
        if (record.validity !== 'official' || !eligible(record)) continue;
        const key = sharedRecordId(data.client,record);
        const previous = changes[key] ?? store.records[key];
        const sameLap = previous && exactTrackRecordKey(previous.record) === exactTrackRecordKey(record);
        if (!previous || !eligible(previous.record) || previous.record.time > record.time ||
            (previous.record.time === record.time && (previous.record.resultOnly || previous.telemetryUnavailable) && record.lapKey)) {
          changes[key] = {client:data.client,revision:++revision,
            record:sameLap ? {...record,...lapSessionStatus(previous.record)} : record};
        } else if (sameLap && !previous.removed) {
          const status = missingLapSessionStatus(previous.record,record);
          if (Object.keys(status).length) {
            changes[key] = {...previous,revision:++revision,record:{...previous.record,...status}};
          }
        }
      }
      const unavailable = new Set(verified ? data.unavailableLapKeys : []);
      let requestChanges;
      if (unavailable.size) {
        for (const [key,entry] of Object.entries({...store.records,...changes})) {
          if (entry.client === data.client && !entry.removed && !entry.telemetryUnavailable &&
              unavailable.has(entry.record.lapKey)) changes[key] = {...entry,telemetryUnavailable:true,revision:++revision};
        }
        for (const [id,entry] of Object.entries(store.requests ?? {})) {
          if (entry.owner === data.client && unavailable.has(entry.record.lapKey) &&
              ['pending','accepted'].includes(entry.status)) {
            requestChanges ??= {...store.requests};
            requestChanges[id] = {...entry,status:'denied',reason:'telemetry-unavailable',updatedAt:Date.now()};
          }
        }
      }
      if (revision !== store.revision || requestChanges) {
        const next = {...store,revision,records:{...store.records,...changes},...(requestChanges && {requests:requestChanges})};
        await persist(next);
      }
      const reset = data.epoch !== store.epoch || !Number.isSafeInteger(data.cursor) ||
        data.cursor < 0 || data.cursor > store.revision;
      const changed = trackRecordGroups(store.records).flatMap(group => {
        if (verified && group.some(([,value]) => value.client === data.client)) return [];
        const visible = group.filter(([,value]) => eligible(value.record));
        if (!visible.length) return [];
        const newest = visible.reduce((latest,entry) => entry[1].revision > latest[1].revision ? entry : latest);
        return reset || newest[1].revision > data.cursor ? [newest] : [];
      }).sort((a,b) => a[1].revision - b[1].revision);
      const page = changed.slice(0,500);
      const more = changed.length > page.length;
      reply(response,200,{epoch:store.epoch,reset,more,minimumGameVersion,minimumRecordedDate,
        cursor:more ? page.at(-1)[1].revision : store.revision,
        records:page.map(([id,value]) => value.removed ? {id,removed:true} : {id,...value.record,
          requestable:Boolean(!value.telemetryUnavailable && value.record.lapKey && store.identities?.[value.client])})});
    });

  };
  sync.liveDriver = (client,secret) => run(() => {
    const identity = store.identities?.[client];
    if (!identity) return null;
    return ownsRecordIdentity(identity,secret) ? identity.driver : '';
  });
  return sync;
}

function evoLiveTiming(verifyDriver, minimumRecordedDate) {
  const entries = new Map();
  const ttl = 45_000;
  const roomKey = presence => JSON.stringify(['track','layout','version','event','session','type','category']
    .map(key => presence[key]));
  const expire = () => {
    const now = Date.now();
    for (const [client,entry] of entries) {
      if (entry.expires <= now) entries.delete(client);
    }
  };
  const timer = setInterval(expire,15_000);
  timer.unref();

  async function exchange(request,response) {
    const client = request.headers['x-tt-record-client'];
    const secret = request.headers['x-tt-record-secret'];
    if (typeof client !== 'string' || !recordClientId.test(client) || !clientSecretHash(secret)) {
      return reply(response,400,{error:'Invalid EVO installation credentials.'});
    }
    let input;
    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 8192) return reply(response,413,{error:'Live timing payload is too large.'});
        chunks.push(chunk);
      }
      input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!input || typeof input.run !== 'string' || !recordClientId.test(input.run)) throw new Error();
    } catch {
      return reply(response,400,{error:'Invalid EVO live timing request.'});
    }
    const driver = await verifyDriver(client,secret);
    if (driver === null) return reply(response,428,{error:'Register the EVO installation first.'});
    if (!driver) return reply(response,403,{error:'The EVO installation could not be verified.'});
    expire();
    const prior = entries.get(client);
    if (input.end === true) {
      if (prior?.run === input.run) entries.delete(client);
      return reply(response,200,{provisional:[]});
    }
    const {presence,lap} = input;
    const isText = (value,max) => typeof value === 'string' && value.length <= max && Boolean(value.trim());
    const isInteger = (value,min,max) => Number.isInteger(value) && value >= min && value <= max;
    if (!presence || !['track','layout','version','car','category'].every(key => isText(presence[key],160)) ||
        !isInteger(presence.event,0,255) || !isInteger(presence.session,0,255) || !isInteger(presence.type,-1,255) ||
        typeof presence.player !== 'string' || !validId.test(presence.player) ||
        !Array.isArray(presence.roster) || presence.roster.length > 59 ||
        presence.roster.some(id => typeof id !== 'string' || !validId.test(id) || id === presence.player) ||
        typeof presence.recorded !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(presence.recorded) ||
        !Number.isFinite(Date.parse(presence.recorded)) ||
        new Date(presence.recorded).toISOString().slice(0,10) !== presence.recorded ||
        (lap !== undefined && (!lap || !isInteger(lap.number,1,1000000) || !isInteger(lap.timeMs,1,86400000)))) {
      return reply(response,400,{error:'Invalid EVO session or lap details.'});
    }
    if (minimumRecordedDate && presence.recorded < minimumRecordedDate) {
      if (prior?.run === input.run) entries.delete(client);
      return reply(response,200,{provisional:[]});
    }
    if (!prior && entries.size >= 512) return reply(response,503,{error:'The live timing relay is full.'});
    const room = roomKey(presence);
    const same = prior?.run === input.run && prior.room === room && prior.player === presence.player;
    const entry = {
      run:input.run,room,driver,player:presence.player,roster:new Set(presence.roster),car:presence.car,
      recorded:presence.recorded,expires:Date.now() + ttl,number:same ? prior.number : 0,best:same ? prior.best : Infinity
    };
    if (lap && lap.number > entry.number) {
      entry.number = lap.number;
      entry.best = Math.min(entry.best,lap.timeMs);
    }
    entries.set(client,entry);
    const provisional = [];
    for (const [other,rival] of entries) {
      if (other !== client && rival.room === room && rival.player !== entry.player &&
          entry.roster.has(rival.player) && rival.roster.has(entry.player) && Number.isFinite(rival.best)) {
        provisional.push({driver:rival.driver,car:rival.car,recorded:rival.recorded,timeMs:rival.best});
      }
    }
    return reply(response,200,{provisional});
  }
  return {exchange,close:() => clearInterval(timer)};
}

const releaseVersionPattern = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;
const installerPattern = /^Total-Telemetry-TPR-Edition-(\d{1,9}\.\d{1,9}\.\d{1,9})-Requires-Server-(\d{1,9}\.\d{1,9}\.\d{1,9})-Setup\.exe$/;
const installerRequestPattern = /^Total-Telemetry-TPR-Edition-(\d{1,9}\.\d{1,9}\.\d{1,9})-Setup\.exe$/;
const publicInstallerPattern = /^Total-Telemetry-(\d{1,9}\.\d{1,9}\.\d{1,9})-Setup\.exe$/;
const betaInstallerPattern = /^Total-Telemetry-TPR-Edition-(\d{1,9}\.\d{1,9}\.\d{1,9})-Beta-Requires-Server-(\d{1,9}\.\d{1,9}\.\d{1,9})-Setup\.exe$/;
const betaInstallerRequestPattern = /^Total-Telemetry-TPR-Edition-(\d{1,9}\.\d{1,9}\.\d{1,9})-Beta-Setup\.exe$/;
const publicBetaInstallerPattern = /^Total-Telemetry-(\d{1,9}\.\d{1,9}\.\d{1,9})-Beta-Setup\.exe$/;
const maxInstallerBytes = 1024 * 1024 * 1024;
const compareReleaseVersions = (a,b) => a.localeCompare(b,'en',{numeric:true});
const supportsDesktopUpdate = (serverVersion,minimum) =>
  typeof serverVersion === 'string' && releaseVersionPattern.test(serverVersion) &&
  compareReleaseVersions(serverVersion,minimum) >= 0;

const desktopInstallerMetadataPath = filename => filename + '.github.json';
const installerFileStamp = stat => stat ? JSON.stringify([stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs]) : '';

async function publishedInstallerMetadata(filename) {
  let text;
  try {
    text = await files.readFile(desktopInstallerMetadataPath(filename),'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined; // Installers copied manually by the operator.
    throw error;
  }
  try {
    const {size,sha256} = JSON.parse(text);
    if (Number.isSafeInteger(size) && size > 0 && size <= maxInstallerBytes && typeof sha256 === 'string' && validId.test(sha256)) {
      return {size,sha256};
    }
  } catch { /* Invalid mirror metadata prevents serving this file. */ }
  return null;
}

function desktopUpdates(directory,serverVersion,publicEdition = false) {
  const sourcePattern = publicEdition ? publicInstallerPattern : installerPattern;
  const betaSourcePattern = publicEdition ? publicBetaInstallerPattern : betaInstallerPattern;
  const requestPattern = publicEdition ? publicInstallerPattern : installerRequestPattern;
  const betaRequestPattern = publicEdition ? publicBetaInstallerPattern : betaInstallerRequestPattern;
  const prefix = publicEdition ? 'Total-Telemetry' : 'Total-Telemetry-TPR-Edition';
  const filenameFor = (version,beta) => prefix + '-' + version + (beta ? '-Beta' : '') + '-Setup.exe';
  const cached = new Map();
  return async (response, filename, allowBeta) => {
    if (filename && !requestPattern.test(filename) && !(allowBeta && betaRequestPattern.test(filename))) {
      return reply(response,404,{error:'Update unavailable.'});
    }
    let entries;
    try {
      entries = await files.readdir(directory,{withFileTypes:true});
    } catch (error) {
      if (error.code === 'ENOENT') {
        return filename ? reply(response,404,{error:'Update unavailable.'}) : reply(response,200,{update:null,serverVersion});
      }
      return reply(response,503,{error:'The desktop updates folder is unavailable.'});
    }
    const releases = entries.flatMap(entry => {
      if (!entry.isFile()) return [];
      const stable = sourcePattern.exec(entry.name);
      const match = stable ?? (allowBeta ? betaSourcePattern.exec(entry.name) : null);
      if (!match) return [];
      const [,version,minimumServerVersion = '1.4.0'] = match;
      const beta = !stable;
      if (filename && filename !== filenameFor(version,beta)) return [];
      return [{sourceName:entry.name,version,minimumServerVersion,beta}];
    });
    releases.sort((a,b) => compareReleaseVersions(b.version,a.version) ||
      Number(a.beta) - Number(b.beta) || compareReleaseVersions(b.minimumServerVersion,a.minimumServerVersion));
    for (const {sourceName,version,minimumServerVersion,beta} of releases) {
      const source = path.join(directory,sourceName);
      const stat = await files.lstat(source).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!stat?.isFile() || !stat.size || stat.size > maxInstallerBytes) continue;
      const published = await publishedInstallerMetadata(source);
      if (published === null || (published && published.size !== stat.size)) continue;

      let sha256;
      if (published || !filename) {
        const stamp = installerFileStamp(stat);
        const key = JSON.stringify([sourceName,stamp]);
        let entry = cached.get(beta);
        if (entry?.key !== key) {
          const digest = (async () => {
            try {
              const hash = createHash('sha256');
              for await (const chunk of fs.createReadStream(source)) hash.update(chunk);
              const after = await files.lstat(source);
              if (installerFileStamp(after) === stamp) return hash.digest('hex');
            } catch (error) {
              if (error.code !== 'ENOENT') throw error;
            }
          })();
          const pending = {key,digest};
          entry = pending;
          cached.set(beta,pending);
          const invalidate = () => { if (cached.get(beta) === pending) cached.delete(beta); };
          void digest.then(value => { if (!value) invalidate(); },invalidate);
        }
        sha256 = await entry.digest;
        if (!sha256 || (published && published.sha256 !== sha256)) continue;
      }

      if (!supportsDesktopUpdate(serverVersion,minimumServerVersion)) {
        const blocked = {version,minimumServerVersion};
        return filename ? reply(response,409,{blocked,serverVersion}) : reply(response,200,{update:null,blocked,serverVersion});
      }
      if (filename) {
        response.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':stat.size,'Cache-Control':'no-store',
          'X-TT-Server-Version':serverVersion,'X-TT-Minimum-Server-Version':minimumServerVersion});
        return pipeline(fs.createReadStream(source),response);
      }
      return reply(response,200,{serverVersion,update:{
        version,minimumServerVersion,filename:filenameFor(version,beta),
        size:stat.size,sha256,...(beta && {channel:'beta'})
      }});
    }
    return filename ? reply(response,404,{error:'Update unavailable.'}) : reply(response,200,{update:null,serverVersion});
  };
}

async function serve(request, response, {root, setupRoot, evoSetupRoot, evoLapRoot, expected, owner, replacingLaps, publish, minimumGameVersion, syncTrackRecords, syncEvoTrackRecords, liveEvo, serveUpdates, servePublicUpdates, serverVersion, onError}) {
  const supplied = Buffer.from(request.headers.authorization || '');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    reply(response, 401, {error:'Incorrect community access key.'});
    return;
  }
  const url = new URL(request.url, 'http://localhost');
  const updateRoute = /^\/v1\/tpr-updates(?:\/([^/]+))?$/.exec(url.pathname);
  if (serveUpdates && updateRoute && request.method === 'GET') {
    return serveUpdates(response,updateRoute[1],url.searchParams.get('channel') === 'beta');
  }
  const publicUpdateRoute = /^\/v1\/public-updates(?:\/([^/]+))?$/.exec(url.pathname);
  if (servePublicUpdates && publicUpdateRoute && request.method === 'GET') {
    return servePublicUpdates(response,publicUpdateRoute[1],url.searchParams.get('channel') === 'beta');
  }
  const recordOwnerRoute = /^\/v1\/track-records\/owner(?:\/(remove|revoke)\/([a-f0-9-]{36}|[a-f0-9]{64}))?$/.exec(url.pathname);
  if (recordOwnerRoute && request.method === (recordOwnerRoute[1] ? 'DELETE' : 'GET')) {
    const password = Buffer.from(request.headers['x-tt-owner-password'] || '');
    if (!owner || password.length !== owner.length || !timingSafeEqual(password,owner))
      return reply(response,403,{error:'Incorrect owner password.'});
    return syncTrackRecords(request,response,['owner-' + (recordOwnerRoute[1] || 'list'),recordOwnerRoute[2]]);
  }
  if (url.pathname === '/v1/evo/track-records' && request.method === 'POST') {
    return syncEvoTrackRecords(request,response);
  }
  if (url.pathname === '/v1/evo/live-timing' && request.method === 'POST') {
    return liveEvo.exchange(request,response);
  }
  if (url.pathname === '/v1/track-records' && request.method === 'GET') {
    return reply(response,200,{privateRecordProtocol:1,resultOnlyTrackRecords:true,lmp2Variants:true,telemetryAvailability:true,recordSessionMode:true,communityLapSessionMode:true,
      recordSessionType:true,communityLapSessionType:true,serverVersion});
  }
  if (url.pathname === '/v1/track-records' && request.method === 'POST') return syncTrackRecords(request,response);
  if (url.pathname === '/v1/track-records/requests' && request.method === 'GET') return syncTrackRecords(request,response,['list']);
  const recordRequest = /^\/v1\/track-records\/requests\/(request|accept|deny|upload|download)\/([a-f0-9-]{36}|[a-f0-9]{64})$/.exec(url.pathname);
  if (recordRequest && request.method === (recordRequest[1] === 'download' ? 'GET' : 'POST'))
    return syncTrackRecords(request,response,recordRequest.slice(1));
  const evoSetup = url.pathname === '/v1/evo/setups' || url.pathname.startsWith('/v1/evo/setups/');
  const setupDirectory = evoSetup ? evoSetupRoot : setupRoot;
  if (url.pathname === '/v1/setups' || url.pathname === '/v1/evo/setups') {
    if (request.method === 'POST' && !url.search) return uploadSetup(request,response,setupDirectory,onError,evoSetup);
    if (request.method === 'GET') return reply(response,200,{...await listSetups(setupDirectory,url.searchParams,onError),ownerActions:Boolean(owner)});
  }
  const setupId = /^\/v1\/(?:evo\/)?setups\/([a-f0-9]{64})$/.exec(url.pathname)?.[1];
  if (setupId && request.method === 'GET') return downloadSetup(response,setupDirectory,setupId,onError);
  if (setupId && request.method === 'DELETE') {
    if (ownerCanRemove(request,response,owner)) return removeCommunityItem(response,setupDirectory,setupId,'Setup');
    return;
  }
  if (url.pathname === '/v1/evo/laps') {
    if (request.method === 'POST' && !url.search) return upload(request,response,evoLapRoot,undefined,publish,undefined,false);
    if (request.method === 'GET') {
      const result = await listLaps(evoLapRoot,url.searchParams);
      return reply(response,200,Array.isArray(result) ? result : {...result,ownerActions:Boolean(owner)});
    }
  }
  const evoLap = /^\/v1\/evo\/laps\/([a-f0-9]{64})$/.exec(url.pathname)?.[1];
  if (evoLap && request.method === 'GET') return downloadLap(response,evoLapRoot,await readLapDetails(evoLapRoot,evoLap));
  if (evoLap && request.method === 'DELETE') {
    if (ownerCanRemove(request,response,owner)) return removeCommunityItem(response,evoLapRoot,evoLap,'Lap');
    return;
  }
  if (url.pathname === '/v1/laps/session-modes' && request.method === 'POST') {
    return syncLapSessionModes(request,response,root,publish);
  }
  if (url.pathname === '/v1/laps') {
    if (request.method === 'POST' && !url.search) return upload(request,response,root,undefined,publish);
    if (request.method === 'GET') {
      const unknownMode = url.searchParams.get('missingSessionMode') === '1';
      const unknownType = url.searchParams.get('missingSessionType') === '1';
      const result = await listLaps(root,url.searchParams,{select:lap =>
        !(unknownMode || unknownType) || Boolean(lap.uploaderHash &&
          ((unknownMode && !lapSessionMode(lap.sessionMode)) || (unknownType && !lapSessionTypes.has(lap.sessionType))))});
      return reply(response, 200, Array.isArray(result) ? result : {...result, ownerActions:Boolean(owner)});
    }
  }
  if (url.pathname === '/v1/laps/record-share') {
    if (request.method === 'GET') {
      const best = await downloadableRecordShares(root,minimumGameVersion);
      return reply(response,200,{minimumGameVersion,best});
    }
    if (request.method === 'POST') return upload(request,response,root,undefined,publish,{minimumGameVersion});
  }
  if (url.pathname === '/v1/laps/replace' && request.method === 'GET') {
    if (!validId.test(request.headers['x-tt-lap-proof'] ?? '')) return reply(response,200,{laps:[]});
    let incoming;
    try { incoming = metadata(request.headers['x-tt-lap']); }
    catch { return reply(response,400,{error:'Invalid lap details.'}); }
    const laps = await listLaps(root,new URLSearchParams(),{unpaged:true,
      select: lap => matchesLapDetails(lap,incoming) && canReplaceLap(request,lap)});
    laps.sort((a,b) => b.uploadedAt.localeCompare(a.uploadedAt) || a.id.localeCompare(b.id));
    return reply(response,200,{laps:laps.map(lap => lapForListing(lap,true))});
  }
  const id = /^\/v1\/laps\/([a-f0-9]{64})$/.exec(url.pathname)?.[1];
  if (id && request.method === 'PUT') {
    const lap = await readLapDetails(root,id);
    if (!lap) return reply(response,404,{error:'This lap is no longer available.'});
    if (!canReplaceLap(request,lap)) return reply(response,403,{error:'Only the original uploader can replace this lap.'});
    let incoming;
    try { incoming = metadata(request.headers['x-tt-lap']); }
    catch { return reply(response,400,{error:'Invalid lap details.'}); }
    if (!matchesLapDetails(lap,incoming)) return reply(response,409,{error:'This upload does not match the selected shared lap.'});
    if (replacingLaps.has(id) || request.headers['if-match'] !== '"' + (lap.revision ?? id) + '"') {
      return reply(response,409,{error:'This lap changed or is already being replaced.'});
    }
    replacingLaps.add(id);
    try { return await upload(request,response,root,lap,publish); }
    finally { replacingLaps.delete(id); }
  }
  if (id && request.method === 'DELETE') {
    if (!ownerCanRemove(request,response,owner)) return;
    return publish(async () => {
      const lap = await findLapRevision(root,id);
      if (lap && replacingLaps.has(lap.id)) return reply(response,409,{error:'This lap is being replaced.'});
      return removeCommunityItem(response,root,lap?.id ?? id,'Lap');
    });
  }
  if (id && request.method === 'GET') return downloadLap(response,root,await findLapRevision(root,id));
  reply(response, 404, {error:'Lap or route is unavailable.'});
}

function createCommunityServer({directory, key, ownerPassword, minimumGameVersion = '', minimumEvoRecordDate = '', updatesDirectory, publicUpdatesDirectory, serverVersion, onRecordsChanged, onError = console.error}) {
  if (typeof key !== 'string' || !validKey.test(key)) throw new Error('Enter an access key of 24–256 characters without spaces.');
  if (ownerPassword && (typeof ownerPassword !== 'string' || !/^[!-~]{12,256}$/.test(ownerPassword) || ownerPassword === key)) {
    throw new Error('Enter a separate owner password of 12–256 characters without spaces.');
  }
  if (typeof minimumGameVersion !== 'string' || (minimumGameVersion && !/^\d{1,9}(\.\d{1,9}){1,5}$/.test(minimumGameVersion))) {
    throw new Error('Enter a LMU minimum game version such as 1.1.2 or leave it blank.');
  }
  if (minimumEvoRecordDate && (typeof minimumEvoRecordDate !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(minimumEvoRecordDate) || !Number.isFinite(Date.parse(minimumEvoRecordDate)) ||
      new Date(minimumEvoRecordDate).toISOString().slice(0,10) !== minimumEvoRecordDate)) {
    throw new Error('Choose a valid EVO session date or leave it blank.');
  }
  const root = path.resolve(directory);
  const setupRoot = path.join(root,'.setups');
  const evoSetupRoot = path.join(root,'.evo-setups');
  const evoRecordRoot = path.join(root,'.evo-records');
  const evoLapRoot = path.join(root,'.evo-laps');
  fs.mkdirSync(evoLapRoot,{recursive:true});
  fs.mkdirSync(evoRecordRoot,{recursive:true});
  fs.mkdirSync(setupRoot,{recursive:true});
  fs.mkdirSync(evoSetupRoot,{recursive:true});
  for (const folder of [updatesDirectory,publicUpdatesDirectory]) {
    if (!folder) continue;
    try {
      fs.mkdirSync(folder,{recursive:true});
    } catch (error) {
      onError('The desktop updates folder is unavailable. ' + error.message);
    }
  }
  const serveUpdates = updatesDirectory ? desktopUpdates(updatesDirectory,serverVersion) : null;
  const servePublicUpdates = publicUpdatesDirectory ? desktopUpdates(publicUpdatesDirectory,serverVersion,true) : null;
  let publication = Promise.resolve();
  const publish = operation => {
    const result = publication.then(operation);
    publication = result.catch(() => {});
    return result;
  };
  const syncEvoTrackRecords = trackRecordsStore(evoRecordRoot,'',undefined,minimumEvoRecordDate,false);
  const liveEvo = evoLiveTiming(syncEvoTrackRecords.liveDriver,minimumEvoRecordDate);
  const options = {root,setupRoot,evoSetupRoot,evoLapRoot,serveUpdates,servePublicUpdates,serverVersion,onError,publish,minimumGameVersion,replacingLaps:new Set(),syncTrackRecords:trackRecordsStore(root, minimumGameVersion, onRecordsChanged),
    syncEvoTrackRecords,liveEvo,
    expected:Buffer.from('Bearer ' + key),owner:ownerPassword ? Buffer.from(ownerPassword) : null};
  return http.createServer({requestTimeout:120_000}, (request, response) => {
    serve(request, response, options).catch(error => {
      onError(error.message);
      if (response.destroyed) return;
      if (response.headersSent) response.destroy();
      else reply(response, 500, {error:'Community server could not complete the request.'});
    });
  }).once('close',liveEvo.close);
}

async function sharedLapSummary(directory,onError = console.error,game = 'lmu') {
  const evo = game === 'evo';
  const recordsRoot = evo ? path.join(directory,'.evo-records') : directory;
  const lapsRoot = evo ? path.join(directory,'.evo-laps') : directory;
  const stored = await files.readFile(path.join(recordsRoot,'track-records.json'),'utf8')
    .then(JSON.parse,error => {
      if (error.code === 'ENOENT') return {records:{}};
      throw error;
    });
  const records = trackRecordGroups(stored.records).map(group => group[0][1])
    .filter(entry => !entry.removed && (evo || recordHasKnownClassVariant(entry.record)));
  const shared = await listLaps(lapsRoot,new URLSearchParams(),{unpaged:true}).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const now = Date.now();
  const requested = Object.values(stored.requests ?? {}).filter(entry =>
    entry.status === 'uploaded' && now - entry.updatedAt < requestExpiry);
  const drivers = new Map();
  function countDriver(rawName, field) {
    const name = rawName?.trim() || 'Unknown Driver';
    const key = name.toLowerCase();
    const driver = drivers.get(key) ?? {name,records:0,telemetry:0,setups:0};
    driver[field]++;
    drivers.set(key,driver);
  }
  for (const {record} of records) countDriver(record.driver,'records');
  for (const lap of shared) countDriver(lap.driver,'telemetry');
  for (const {record} of requested) countDriver(record.driver,'telemetry');
  let setups = 0;
  try {
    for await (const setup of storedSetups(path.join(directory,evo ? '.evo-setups' : '.setups'),onError)) {
      countDriver(setup.driver,'setups');
      setups++;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const gameVersions = evo ? [] : [...new Set(records.map(({record}) => record.gameVersion)
    .filter(version => /^\d{1,9}(\.\d{1,9}){1,5}$/.test(version)))].sort((a,b) => b.localeCompare(a,undefined,{numeric:true}));
  return {records:records.length,telemetry:shared.length + requested.length,setups,gameVersions,
    drivers:[...drivers.values()].sort((a,b) => a.name.localeCompare(b.name))};
}

module.exports = {trophyEventTypes,trophyEvents,trophyDiscordEmbeds,createCommunityServer,sharedLapSummary,
  installerPattern,publicInstallerPattern,betaInstallerPattern,publicBetaInstallerPattern,maxInstallerBytes,supportsDesktopUpdate,
  desktopInstallerMetadataPath,installerFileStamp,publishedInstallerMetadata};

if (require.main === module) {
  const host = process.env.TT_COMMUNITY_BIND || '127.0.0.1';
  const port = Number(process.env.TT_COMMUNITY_PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Set a valid TT_COMMUNITY_PORT.');
  const server = createCommunityServer({
    directory:process.env.TT_COMMUNITY_DATA || path.join(__dirname, 'data'),
    serverVersion:require('./package.json').version,
    updatesDirectory:process.env.TT_TPR_UPDATES_DIRECTORY,
    publicUpdatesDirectory:process.env.TT_PUBLIC_UPDATES_DIRECTORY,
    key:process.env.TT_COMMUNITY_KEY, ownerPassword:process.env.TT_COMMUNITY_OWNER_PASSWORD, minimumGameVersion:process.env.TT_COMMUNITY_MINIMUM_GAME_VERSION,
    minimumEvoRecordDate:process.env.TT_COMMUNITY_MINIMUM_EVO_RECORD_DATE
  });
  server.listen(port, host, () => console.log('Total Telemetry Community Server listening on ' + host + ':' + port));
}
