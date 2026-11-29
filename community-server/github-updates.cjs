'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {installerPattern, maxInstallerBytes} = require('./server.cjs');

const repository = 'lflem29/totaltelemetrytpr';
const api = 'https://api.github.com/repos/' + repository;
const compare = (a,b) => a.localeCompare(b,'en',{numeric:true});

function createReleasePuller(directory, request = fetch) {
  let cached, cachedServer, etag, cachedToken, retryAfter = 0;

  return async function pull(token, signal, report, {autoDownload = true, onServerRelease} = {}) {
    if (cachedToken !== token) {
      cachedToken = token;
      cached = cachedServer = etag = undefined;
      retryAfter = 0;
    }
    if (Date.now() < retryAfter) throw new Error('GitHub asked us to retry after ' + new Date(retryAfter).toLocaleTimeString() + '.');

    const headers = {Authorization:'Bearer ' + token, 'User-Agent':'Total-Telemetry-TPR',
      'X-GitHub-Api-Version':'2022-11-28'};
    async function github(url, options) {
      const response = await request(url,{redirect:'manual',...options,
        signal:AbortSignal.any([signal,AbortSignal.timeout(20 * 60_000)])});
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
        const match = release.assets.find(asset => installerPattern.exec(asset.name)?.[1] === version && asset.state === 'uploaded');
        return match ? [{version,asset:match,body:release.body ?? ''}] : [];
      }).sort((a,b) => compare(b.version,a.version))[0];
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
    if (!autoDownload) return 'GitHub release check complete.';
    if (!cached) return 'No published TPR desktop installer found.';

    const {version,asset} = cached;
    await fs.promises.mkdir(directory,{recursive:true});
    const entries = await fs.promises.readdir(directory,{withFileTypes:true});
    if (entries.some(entry => {
      const installed = installerPattern.exec(entry.name)?.[1];
      return entry.isFile() && installed && compare(installed,version) >= 0;
    })) return 'TPR Updates already has version ' + version + ' or newer.';
    report('Downloading TPR Desktop ' + version + '…');
    const temporary = path.join(directory,'.github-update-' + randomUUID() + '.part');
    try {
      await downloadVerified(cached,temporary);
      try {
        await fs.promises.link(temporary,path.join(directory,asset.name));
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        return 'TPR Desktop ' + version + ' is already in the updates folder.';
      }
      return 'TPR Desktop ' + version + ' verified and ready for clients.';
    } finally {
      await fs.promises.rm(temporary,{force:true});
    }

    async function downloadVerified({asset,body}, destination) {
      const expected = /^sha256:([a-f0-9]{64})$/i.exec(asset.digest)?.[1]
        ?? /^SHA-256:\s*`?([a-f0-9]{64})`?\s*$/im.exec(body)?.[1];
      if (!expected || !Number.isSafeInteger(asset.size) || asset.size < 1 ||
          asset.size > maxInstallerBytes || !Number.isSafeInteger(asset.id) || asset.id < 1) {
        throw new Error('The release is missing a valid download size or SHA-256 checksum.');
      }
      let download = await github(api + '/releases/assets/' + asset.id,
        {headers:{...headers,Accept:'application/octet-stream'}});
      if (download.status === 302 || download.status === 307) {
        const location = download.headers.get('location');
        await download.body?.cancel();
        const redirect = location && new URL(location);
        if (!redirect || redirect.protocol !== 'https:' || redirect.username || redirect.password ||
            !['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(redirect.hostname)) {
          throw new Error('GitHub returned an unexpected download location.');
        }
        download = await github(redirect,{});
      }
      if (!download.ok || !download.body) {
        await download.body?.cancel();
        throw new Error('Installer download returned HTTP ' + download.status + '.');
      }
      let size = 0;
      const hash = createHash('sha256');
      const verify = new Transform({
        transform(chunk,encoding,done) {
          size += chunk.length;
          if (size > asset.size) return done(new Error('The download exceeded the expected installer size.'));
          hash.update(chunk);
          done(null,chunk);
        }
      });
      await pipeline(download.body,verify,fs.createWriteStream(destination,{flags:'wx'}),{signal});
      if (size !== asset.size || hash.digest('hex') !== expected.toLowerCase()) {
        throw new Error('The download failed SHA-256 verification.');
      }
      signal.throwIfAborted();
    }
  };
}

module.exports = {createReleasePuller, repository};
