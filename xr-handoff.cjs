'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const manifestName = 'ttxr-launch.json';
const manifestVersion = /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})(?:-([a-z0-9.-]{1,40}))?$/i;

function within(parent, child) {
  const relative = path.relative(parent,child);
  return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

async function discoverXrViewer(directory) {
  const root = await fs.realpath(directory);
  const entries = await fs.readdir(root,{withFileTypes:true});
  const candidates = [root,...entries.filter(entry => entry.isDirectory()).map(entry => path.join(root,entry.name))];
  const ready = [];
  for (const candidate of candidates) {
    try {
      const manifest = path.join(candidate,manifestName);
      const manifestInfo = await fs.lstat(manifest);
      if (!manifestInfo.isFile() || manifestInfo.size > 4096) continue;
      const {version,executable,handoffVersion} = JSON.parse(await fs.readFile(manifest,'utf8'));
      const match = typeof version === 'string' && manifestVersion.exec(version);
      if (!match || handoffVersion !== 1 || typeof executable !== 'string' || path.isAbsolute(executable)) continue;
      const launchFile = await fs.realpath(path.resolve(candidate,executable));
      if (!within(candidate,launchFile) || !(await fs.stat(launchFile)).isFile()) continue;
      if (process.platform === 'win32' && path.extname(launchFile).toLowerCase() !== '.exe') continue;
      ready.push({executable:launchFile,version,numbers:match.slice(1,4).map(Number),prerelease:match[4]});
    } catch (error) {
      if (!['ENOENT','ENOTDIR'].includes(error.code) && !(error instanceof SyntaxError)) throw error;
    }
  }
  ready.sort((a,b) => b.numbers[0] - a.numbers[0] || b.numbers[1] - a.numbers[1] || b.numbers[2] - a.numbers[2] ||
    Number(Boolean(a.prerelease)) - Number(Boolean(b.prerelease)) ||
    (b.prerelease ?? '').localeCompare(a.prerelease ?? '', 'en', {numeric:true}) ||
    a.executable.localeCompare(b.executable));
  if (!ready.length) throw new Error('No compatible Total Telemetry XR launcher was found. Check the viewer directory.');
  return ready[0];
}

const channelsForXr = ['Lap Dist','GPS Latitude','GPS Longitude','Ground Speed','Throttle Pos','Brake Pos','Steering Pos','Gear','Engine RPM'];

function xrLapPacket(session,lap,channels) {
  const relevant = Object.fromEntries(channelsForXr.filter(key => channels[key]).map(key => [key,channels[key]]));
  if (!relevant['Lap Dist'] || !relevant['GPS Latitude'] || !relevant['GPS Longitude']) {
    throw new Error('This lap has no recorded track position for the XR viewer.');
  }
  return {driver:session.driver,car:session.model || session.car,number:lap.number,
    start:lap.start,end:lap.end,duration:lap.time,sectors:lap.sectors,channels:relevant};
}

module.exports = {discoverXrViewer,xrLapPacket};
