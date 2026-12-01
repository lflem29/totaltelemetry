'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {installerPattern, maxInstallerBytes, supportsDesktopUpdate} = require('./server.cjs');

const repository = 'lflem29/totaltelemetrytpr';
const api = 'https://api.github.com/repos/' + repository;
const compare = (a,b) => a.localeCompare(b,'en',{numeric:true});
const run = promisify(execFile);

async function expandWindowsZip(archive,directory,signal) {
  await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; " +
    "[System.IO.Compression.ZipFile]::ExtractToDirectory($env:TT_SERVER_ZIP, $env:TT_SERVER_EXTRACT_DIRECTORY)"],
  {signal,windowsHide:true,timeout:120_000,
    env:{...process.env,TT_SERVER_ZIP:archive,TT_SERVER_EXTRACT_DIRECTORY:directory}});
}

async function storedPath(file) {
  return fs.promises.lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
}

function releaseDigest({asset,body}) {
  const expected = /^sha256:([a-f0-9]{64})$/i.exec(asset.digest)?.[1] ??
    /^SHA-256:\s*`?([a-f0-9]{64})`?\s*$/im.exec(body)?.[1];
  if (!expected || !Number.isSafeInteger(asset.size) || asset.size < 1 ||
      asset.size > maxInstallerBytes || !Number.isSafeInteger(asset.id) || asset.id < 1) {
    throw new Error('The release is missing a valid download size or SHA-256 checksum.');
  }
  return expected.toLowerCase();
}

async function verifyServerZip(release,archive,signal) {
  const stat = await storedPath(archive);
  if (!stat) throw new Error('Download the server ZIP before installing.');
  const mismatch = 'The ZIP in Downloads does not match this release. Move it before trying again.';
  if (!stat.isFile() || stat.size !== release.asset.size) throw new Error(mismatch);
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(archive,{signal})) hash.update(chunk);
  if (hash.digest('hex') !== releaseDigest(release)) throw new Error(mismatch);
}

async function unpackServerRelease(release,archive,root,signal,report,expand) {
  const destination = path.join(root,'Total Telemetry Server ' + release.version);
  const alreadyExists = destination + ' already exists. The ZIP is available in Downloads.';
  let temporary;
  try {
    if (await storedPath(destination)) return alreadyExists;
    temporary = await fs.promises.mkdtemp(path.join(root,'.server-extract-'));
    report('Extracting Community Server ' + release.version + '…');
    const contents = path.join(temporary,'contents');
    await expand(archive,contents,signal);
    signal.throwIfAborted();
    if (await storedPath(destination)) return alreadyExists;
    await fs.promises.rename(contents,destination);
    return 'Installed Community Server ' + release.version + ' to ' + destination + '.';
  } catch (error) {
    if (signal.aborted) throw error;
    if (['EACCES','EPERM'].includes(error.code)) {
      throw new Error('Permission was denied for ' + destination + '. The verified ZIP is in Downloads.');
    }
    throw new Error('The server ZIP is in Downloads, but could not be extracted to ' + destination + '.');
  } finally {
    if (temporary) await fs.promises.rm(temporary,{recursive:true,force:true});
  }
}

function createReleasePuller(directory, request = fetch, expand = expandWindowsZip, serverVersion = require('./package.json').version) {
  let cached, cachedServer, etag, cachedToken, retryAfter = 0;

  return async function pull(token, signal, report, {autoDownload = true, onServerRelease, serverDownload} = {}) {
    if (cachedToken !== token) {
      cachedToken = token;
      cached = cachedServer = etag = undefined;
      retryAfter = 0;
    }
    if (serverDownload?.extractRoot) {
      if (cachedServer?.version !== serverDownload.version) {
        throw new Error('Check for updates again before installing the server.');
      }
      const archive = path.join(serverDownload.directory,cachedServer.asset.name);
      report('Verifying Community Server ' + cachedServer.version + '…');
      await verifyServerZip(cachedServer,archive,signal);
      return unpackServerRelease(cachedServer,archive,serverDownload.extractRoot,signal,report,expand);
    }
    if (Date.now() < retryAfter) throw new Error('GitHub asked us to retry after ' + new Date(retryAfter).toLocaleTimeString() + '.');

    const headers = {Authorization:'Bearer ' + token, 'User-Agent':'Total-Telemetry-TPR',
      'X-GitHub-Api-Version':'2022-11-28'};
    async function github(url, options) {
      const response = await request(url,{redirect:'manual',...options,
        signal:AbortSignal.any([options.signal ?? signal,AbortSignal.timeout(20 * 60_000)])});
      if (response.status === 429 || (response.status === 403 &&
          (response.headers.has('retry-after') || response.headers.get('x-ratelimit-remaining') === '0'))) {
        const seconds = Number(response.headers.get('retry-after'));
        const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
        retryAfter = Math.max(Date.now() + (seconds || 300) * 1000,reset || 0);
        await response.body?.cancel();
        throw new Error('GitHub rate limited this check. Retrying after ' + new Date(retryAfter).toLocaleTimeString() + '.');
      }
      return response;
    }

    const releases = await github(api + '/releases?per_page=30',{headers:{...headers,
      Accept:'application/vnd.github+json',...(etag ? {'If-None-Match':etag} : {})}});
    if (releases.status !== 304) {
      if (!releases.ok) {
        await releases.body?.cancel();
        throw new Error('GitHub release check returned HTTP ' + releases.status + '. Check repository access.');
      }
      const published = await releases.json();
      cached = published.flatMap(release => {
        const version = /^tpr-v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1];
        if (!version || release.draft || release.prerelease) return [];
        return release.assets.flatMap(asset => {
          const match = installerPattern.exec(asset.name);
          return match?.[1] === version && asset.state === 'uploaded' ?
            [{version,minimumServerVersion:match[2],asset,body:release.body ?? ''}] : [];
        });
      }).sort((a,b) => compare(b.version,a.version) || compare(b.minimumServerVersion,a.minimumServerVersion))[0];
      cachedServer = published.flatMap(release => {
        const version = /^community-server-tpr-v(\d{1,9}\.\d{1,9}\.\d{1,9})$/.exec(release.tag_name)?.[1];
        if (!version || release.draft || release.prerelease) return [];
        const filename = 'Total-Telemetry-Community-Server-TPR-Edition-' + version + '-win-x64.zip';
        const asset = release.assets.find(entry => entry.name === filename && entry.state === 'uploaded');
        return asset ? [{version,asset,body:release.body ?? ''}] : [];
      }).sort((a,b) => compare(b.version,a.version))[0];
      etag = releases.headers.get('etag');
    }
    signal.throwIfAborted();
    onServerRelease?.(cachedServer?.version);
    if (serverDownload) {
      if (cachedServer?.version !== serverDownload.version) throw new Error('The available server release changed. Check for updates again.');
      return downloadRelease(cachedServer,serverDownload.directory,'Community Server');
    }
    if (!autoDownload) return 'GitHub release check complete.';
    if (!cached) return 'No published TPR desktop installer with a server version requirement was found.';

    const {version,minimumServerVersion} = cached;
    if (!supportsDesktopUpdate(serverVersion,minimumServerVersion)) {
      return 'Update the Community Server to v' + minimumServerVersion + ' before staging TPR Desktop ' + version + '.';
    }
    await fs.promises.mkdir(directory,{recursive:true});
    const entries = await fs.promises.readdir(directory,{withFileTypes:true});
    if (entries.some(entry => {
      const installed = installerPattern.exec(entry.name)?.[1];
      return entry.isFile() && installed && (entry.name === cached.asset.name || compare(installed,version) > 0);
    })) return 'TPR Updates already has version ' + version + ' or newer.';
    return downloadRelease(cached,directory,'TPR Desktop');

    async function downloadRelease(release,target,label) {
      const {version,asset} = release;
      await fs.promises.mkdir(target,{recursive:true});
      const finalPath = path.join(target,asset.name);
      const alreadyExists = label === 'Community Server'
        ? asset.name + ' is already in Downloads.'
        : 'TPR Desktop ' + version + ' is already in the updates folder.';
      if (await storedPath(finalPath)) {
        if (label === 'Community Server') await verifyServerZip(release,finalPath,signal);
        return alreadyExists;
      }
      const temporary = path.join(target,'.github-update-' + randomUUID() + '.part');
      const idle = new AbortController();
      const downloadSignal = AbortSignal.any([signal,idle.signal]);
      const idleTimer = setTimeout(() => {
        idle.abort(new Error(label + ' ' + version + ' download stalled. No data arrived for 60 seconds.'));
      },60_000);
      try {
        await downloadVerified(release,label,temporary,downloadSignal,() => idleTimer.refresh());
        try {
          await fs.promises.link(temporary,finalPath);
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          if (label === 'Community Server') await verifyServerZip(release,finalPath,signal);
          return alreadyExists;
        }
        return label === 'Community Server' ? 'Saved ' + asset.name + ' to Downloads.'
          : 'TPR Desktop ' + version + ' verified and ready for clients.';
      } catch (error) {
        if (idle.signal.aborted && !signal.aborted) throw idle.signal.reason;
        throw error;
      } finally {
        clearTimeout(idleTimer);
        await fs.promises.rm(temporary,{force:true});
      }
    }

    async function downloadVerified(release, label, destination, downloadSignal, onData) {
      const {asset,version} = release;
      const expected = releaseDigest(release);
      let size = 0;
      let lastReport = 0;
      const reportProgress = () => {
        const megabytes = bytes => (bytes/1_000_000).toFixed(1);
        report('Downloading ' + label + ' ' + version + ' · ' + Math.floor(size/asset.size*100) +
          '% (' + megabytes(size) + ' of ' + megabytes(asset.size) + '\u00a0MB)');
        lastReport = Date.now();
      };
      reportProgress();
      let download = await github(api + '/releases/assets/' + asset.id,
        {signal:downloadSignal,headers:{...headers,Accept:'application/octet-stream'}});
      if (download.status === 302 || download.status === 307) {
        const location = download.headers.get('location');
        await download.body?.cancel();
        const redirect = location && new URL(location);
        if (!redirect || redirect.protocol !== 'https:' || redirect.username || redirect.password ||
            !['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(redirect.hostname)) {
          throw new Error('GitHub returned an unexpected download location.');
        }
        download = await github(redirect,{signal:downloadSignal});
      }
      if (!download.ok || !download.body) {
        await download.body?.cancel();
        throw new Error('Download returned HTTP ' + download.status + '.');
      }
      const hash = createHash('sha256');
      const verify = new Transform({
        transform(chunk,encoding,done) {
          size += chunk.length;
          if (size > asset.size) return done(new Error('The download exceeded the expected size.'));
          onData();
          if (size === asset.size || Date.now() - lastReport >= 1000) reportProgress();
          hash.update(chunk);
          done(null,chunk);
        }
      });
      await pipeline(download.body,verify,fs.createWriteStream(destination,{flags:'wx'}),{signal:downloadSignal});
      report('Verifying ' + label + ' ' + version + '…');
      if (size !== asset.size || hash.digest('hex') !== expected) {
        throw new Error('The download failed SHA-256 verification.');
      }
      signal.throwIfAborted();
    }
  };
}

module.exports = {createReleasePuller, repository};
