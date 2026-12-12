'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {installerPattern, betaInstallerPattern, publicInstallerPattern, publicBetaInstallerPattern,
  maxInstallerBytes, supportsDesktopUpdate,
  desktopInstallerMetadataPath, installerFileStamp, publishedInstallerMetadata} = require('./server.cjs');

const repository = 'lflem29/totaltelemetrytpr';
const publicRepository = 'lflem29/totaltelemetry';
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
  if (!stat.isFile() || stat.size !== release.asset.size) throw Object.assign(new Error(mismatch),{code:'SERVER_ZIP_MISMATCH'});
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(archive,{signal})) hash.update(chunk);
  if (hash.digest('hex') !== releaseDigest(release)) throw Object.assign(new Error(mismatch),{code:'SERVER_ZIP_MISMATCH'});
}

async function unpackServerRelease(release,archive,root,signal,report,expand,edition) {
  const destination = path.join(root,(edition === 'Public' ? 'Total Telemetry Public Server ' : 'Total Telemetry Server ') + release.version);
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

function createReleasePuller(directory, request = fetch, expand = expandWindowsZip, serverVersion = require('./package.json').version, publicEdition = false) {
  const edition = publicEdition ? 'Public' : 'TPR';
  const api = 'https://api.github.com/repos/' + (publicEdition ? publicRepository : repository);
  const desktopTag = publicEdition ? /^v(\d{1,9}\.\d{1,9}\.\d{1,9})(-beta)?$/ : /^tpr-v(\d{1,9}\.\d{1,9}\.\d{1,9})(-beta)?$/;
  const serverTag = publicEdition ? /^community-server-v(\d{1,9}\.\d{1,9}\.\d{1,9})$/ : /^community-server-tpr-v(\d{1,9}\.\d{1,9}\.\d{1,9})$/;
  const desktopAsset = publicEdition ? publicInstallerPattern : installerPattern;
  const betaDesktopAsset = publicEdition ? publicBetaInstallerPattern : betaInstallerPattern;
  const desktopLabel = edition + ' Desktop';
  let cached, cachedBeta, cachedServer, etag, cachedToken, retryAfter = 0;
  const verifiedDesktopInstallers = new Map();

  return async function pull(token, signal, report, {autoDownload = true, onServerRelease, serverDownload} = {}) {
    if (cachedToken !== token) {
      cachedToken = token;
      cached = cachedBeta = cachedServer = etag = undefined;
      retryAfter = 0;
    }
    if (Date.now() < retryAfter) throw new Error('GitHub asked us to retry after ' + new Date(retryAfter).toLocaleTimeString() + '.');

    const headers = {...(token ? {Authorization:'Bearer ' + token} : {}), 'User-Agent':'Total-Telemetry-' + edition,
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

    if (serverDownload?.extractRoot || serverDownload?.install) {
      if (cachedServer?.version !== serverDownload.version) {
        throw new Error('Check for updates again before installing the server.');
      }
      let archive = path.join(serverDownload.directory,cachedServer.asset.name);
      let retryDirectory;
      try {
        if (serverDownload.downloadIfMissing && !(await storedPath(archive))) {
          await downloadRelease(cachedServer,serverDownload.directory,'Community Server');
        }
        report('Verifying Community Server ' + cachedServer.version + '…');
        try {
          await verifyServerZip(cachedServer,archive,signal);
        } catch (error) {
          if (!serverDownload.downloadIfMissing || error.code !== 'SERVER_ZIP_MISMATCH') throw error;
          retryDirectory = await fs.promises.mkdtemp(path.join(serverDownload.directory,'.server-verified-update-'));
          await downloadRelease(cachedServer,retryDirectory,'Community Server');
          archive = path.join(retryDirectory,cachedServer.asset.name);
          await verifyServerZip(cachedServer,archive,signal);
        }
        if (serverDownload.install) {
          signal.throwIfAborted();
          report('Installing Community Server in Program Files…');
          return await serverDownload.install(archive,releaseDigest(cachedServer),cachedServer.version);
        }
        return unpackServerRelease(cachedServer,archive,serverDownload.extractRoot,signal,report,expand,edition);
      } finally {
        if (retryDirectory) await fs.promises.rm(retryDirectory,{recursive:true,force:true}).catch(console.error);
      }
    }

    const releases = await github(api + '/releases?per_page=30',{headers:{...headers,
      Accept:'application/vnd.github+json',...(etag ? {'If-None-Match':etag} : {})}});
    if (releases.status !== 304) {
      if (!releases.ok) {
        await releases.body?.cancel();
        throw new Error('GitHub release check returned HTTP ' + releases.status + '. Check repository access.');
      }
      const published = await releases.json();
      const desktopReleases = published.flatMap(release => {
        const tag = desktopTag.exec(release.tag_name);
        if (!tag || release.draft || Boolean(tag[2]) !== Boolean(release.prerelease)) return [];
        const version = tag[1];
        if (publicEdition && compare(version,'1.4.40') < 0) return [];
        const beta = Boolean(tag[2]);
        return release.assets.flatMap(asset => {
          const match = (beta ? betaDesktopAsset : desktopAsset).exec(asset.name);
          return match?.[1] === version && asset.state === 'uploaded' ?
            [{version,minimumServerVersion:match[2] ?? '1.4.5',asset,body:release.body ?? '',tag:release.tag_name,beta}] : [];
        });
      }).sort((a,b) => compare(b.version,a.version) || compare(b.minimumServerVersion,a.minimumServerVersion));
      cached = desktopReleases.find(release => !release.beta);
      cachedBeta = desktopReleases.find(release => release.beta && (!cached || compare(release.version,cached.version) > 0));
      cachedServer = published.flatMap(release => {
        const version = serverTag.exec(release.tag_name)?.[1];
        if (!version || release.draft || release.prerelease) return [];
        const filename = 'Total-Telemetry-Community-Server-' + (publicEdition ? '' : 'TPR-Edition-') + version + '-win-x64.zip';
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
    if (!cached && !cachedBeta) return publicEdition ? 'No published Public desktop installer with update support was found.' : 'No published TPR desktop installer with a server version requirement was found.';
    const results = [];
    if (cached) results.push(await stageDesktop(cached,desktopLabel,edition + ' Updates'));
    if (cachedBeta) results.push(await stageDesktop(cachedBeta,desktopLabel + ' Beta',edition + ' Beta Updates'));
    return results.join(' ');

    async function stageDesktop(release,label,updatesLabel) {
      const {version,minimumServerVersion,asset,beta} = release;
      if (!supportsDesktopUpdate(serverVersion,minimumServerVersion)) {
        return 'Update the Community Server to v' + minimumServerVersion + ' before staging ' + label + ' ' + version + '.';
      }
      try {
        await fs.promises.mkdir(directory,{recursive:true});
      } catch {
        return updatesLabel + ' folder is unavailable: ' + directory + '. Check that it exists and this Windows account can write to it.';
      }
      const file = path.join(directory,asset.name);
      const published = {size:asset.size,sha256:releaseDigest(release)};
      const recorded = await publishedInstallerMetadata(file);
      if (recorded?.size !== published.size || recorded?.sha256 !== published.sha256) {
        const sidecar = desktopInstallerMetadataPath(file);
        const temporary = sidecar + '.' + randomUUID() + '.tmp';
        try {
          await fs.promises.writeFile(temporary,JSON.stringify(published),{flag:'wx'});
          await fs.promises.rename(temporary,sidecar);
        } finally {
          await fs.promises.rm(temporary,{force:true});
        }
      }
      signal.throwIfAborted();

      const stat = await storedPath(file);
      if (stat && !stat.isFile()) throw new Error('Move the item named ' + asset.name + ' out of the updates folder before staging this release.');
      if (stat?.size === published.size) {
        const stamp = installerFileStamp(stat);
        const key = JSON.stringify([asset.name,published.sha256,stamp]);
        if (verifiedDesktopInstallers.get(beta) === key) return updatesLabel + ' already has version ' + version + '.';
        try {
          const hash = createHash('sha256');
          for await (const chunk of fs.createReadStream(file,{signal})) hash.update(chunk);
          if (hash.digest('hex') === published.sha256 && installerFileStamp(await storedPath(file)) === stamp) {
            verifiedDesktopInstallers.set(beta,key);
            return updatesLabel + ' already has version ' + version + '.';
          }
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      return downloadRelease(release,directory,label,published.sha256);
    }

    async function downloadRelease(release,target,label,publishedDigest) {
      const {version,asset} = release;
      await fs.promises.mkdir(target,{recursive:true});
      const finalPath = path.join(target,asset.name);
      const alreadyExists = asset.name + ' is already in Downloads.';
      if (!publishedDigest && await storedPath(finalPath)) {
        await verifyServerZip(release,finalPath,signal);
        return alreadyExists;
      }
      const temporary = path.join(target,'.github-update-' + randomUUID() + '.part');
      const idle = new AbortController();
      const downloadSignal = AbortSignal.any([signal,idle.signal]);
      const idleTimer = setTimeout(() => {
        idle.abort(new Error(label + ' ' + version + ' download stalled. No data arrived for 60 seconds.'));
      },60_000);
      try {
        await downloadVerified(release,label,temporary,downloadSignal,() => idleTimer.refresh(),publishedDigest);
        signal.throwIfAborted();
        if (publishedDigest) {
          await fs.promises.rename(temporary,finalPath);
          return label + ' ' + version + ' verified and ready for clients.';
        }
        try {
          await fs.promises.link(temporary,finalPath);
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          await verifyServerZip(release,finalPath,signal);
          return alreadyExists;
        }
        return 'Saved ' + asset.name + ' to Downloads.';
      } catch (error) {
        if (idle.signal.aborted && !signal.aborted) throw idle.signal.reason;
        throw error;
      } finally {
        clearTimeout(idleTimer);
        await fs.promises.rm(temporary,{force:true});
      }
    }

    async function downloadVerified(release, label, destination, downloadSignal, onData, expected = releaseDigest(release)) {
      const {asset,version} = release;
      let size = 0;
      let lastReport = 0;
      const reportProgress = () => {
        const megabytes = bytes => (bytes/1_000_000).toFixed(1);
        report('Downloading ' + label + ' ' + version + ' · ' + Math.floor(size/asset.size*100) +
          '% (' + megabytes(size) + ' of ' + megabytes(asset.size) + '\u00a0MB)');
        lastReport = Date.now();
      };
      reportProgress();
      const tag = release.tag ?? ('community-server-v' + version);
      const url = publicEdition && !token
        ? 'https://github.com/' + publicRepository + '/releases/download/' + tag + '/' + encodeURIComponent(asset.name)
        : api + '/releases/assets/' + asset.id;
      let download = await github(url,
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
