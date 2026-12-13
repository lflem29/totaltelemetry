'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createCommunityServer,trophyEventTypes} = require('./server.cjs');
const {createCaddyHost} = require('./caddy-host.cjs');
const {discordWebhook, createTrophyPoster} = require('./trophy-discord.cjs');
const {version, productName} = require('./package.json');
const {startDesktopUpdateService} = require('./desktop-update-service.cjs');

function hostOptions(settings) {
  const {port,scope,directory,key,ownerPassword,minimumGameVersion,minimumEvoRecordDate,httpsHostname,updatesFolder} = settings;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Enter a port from 1 to 65535.');
  if (!['local','network'].includes(scope) || typeof directory !== 'string' || !path.isAbsolute(directory) ||
      (updatesFolder && (typeof updatesFolder !== 'string' || !path.isAbsolute(updatesFolder)))) {
    throw new Error('Choose a listening mode and absolute paths for the storage and updates folders.');
  }
  if (!ownerPassword) throw new Error('Choose an owner password.');
  const tpr = productName.endsWith(' TPR Edition');
  return {port,scope,directory,key,ownerPassword,minimumGameVersion:minimumGameVersion ?? '',
    minimumEvoRecordDate:minimumEvoRecordDate ?? '',httpsHostname,
    updatesDirectory:tpr ? updatesFolder : undefined,
    publicUpdatesDirectory:tpr ? undefined : updatesFolder,
    serverVersion:version};
}

async function runService(configFile, runtimeDirectory, stopFile) {
  const readyFile = path.join(runtimeDirectory,'ready');
  const startedAt = Date.now() - Math.ceil(process.uptime() * 1000);
  const caddy = createCaddyHost(path.join(__dirname,'..','caddy','caddy.exe'),path.join(runtimeDirectory,'Caddy'),output => {
    void stop(1,'Caddy stopped. ' + output);
  });
  process.once('exit',() => { void caddy.stop(); });
  let server, timer, stopping, stopDesktopUpdates;
  const sockets = new Set();

  function stop(exitCode, message) {
    stopping ??= (async () => {
      clearInterval(timer);
      stopDesktopUpdates?.();
      fs.rmSync(readyFile,{force:true});
      const hardStop = setTimeout(() => process.exit(exitCode || 1),20_000);
      hardStop.unref();
      if (message) console.error(message);
      const drained = server?.listening && new Promise(resolve => {
        server.close(resolve);
        const timeout = setTimeout(() => {
          for (const socket of sockets) socket.destroy();
        },10_000);
        timeout.unref();
      });
      await Promise.all([drained,caddy.stop()]);
      process.exitCode = exitCode;
    })();
    return stopping;
  }

  try {
    fs.rmSync(readyFile,{force:true});
    const settings = JSON.parse(fs.readFileSync(configFile,'utf8'));
    const options = hostOptions(settings);
    const events = settings.trophyDiscordEvents ?? [];
    if (!Array.isArray(events) || events.some(type => !Object.hasOwn(trophyEventTypes,type))) {
      throw new Error('Invalid trophy activity events.');
    }
    const url = events.length ? discordWebhook(settings.trophyDiscordWebhook) : undefined;
    const trophy = {events};
    if (url) options.onRecordsChanged = createTrophyPoster(() => trophy,() => url,console.log);
    const {port,scope,httpsHostname} = options;
    const host = httpsHostname || scope === 'local' ? '127.0.0.1' : '0.0.0.0';
    server = createCommunityServer(options);
    server.on('connection',socket => {
      sockets.add(socket);
      socket.once('close',() => sockets.delete(socket));
    });
    await new Promise((resolve,reject) => {
      server.once('error',reject);
      server.listen(port,host,resolve);
    });
    // A stop request from an earlier process must not stop an automatic restart.
    const oldStop = fs.statSync(stopFile,{throwIfNoEntry:false});
    if (oldStop && oldStop.mtimeMs < startedAt) fs.rmSync(stopFile,{force:true});
    timer = setInterval(() => {
      if (fs.existsSync(stopFile)) {
        fs.rmSync(stopFile,{force:true});
        void stop(0);
      }
    },250);
    process.once('SIGINT',() => void stop(0));
    process.once('SIGTERM',() => void stop(0));
    if (httpsHostname) await caddy.start(httpsHostname,port);
    if (!stopping) {
      fs.writeFileSync(readyFile,String(process.pid));
      console.log('Total Telemetry Community Server listening on ' + host + ':' + port);
      const directory = options.updatesDirectory || options.publicUpdatesDirectory;
      if (directory) stopDesktopUpdates = startDesktopUpdateService(configFile,directory,{
        publicEdition:Boolean(options.publicUpdatesDirectory),version
      });
    }
  } catch (error) {
    await stop(1,'Could not start Community Server. ' + error.message);
  }
}

if (require.main === module) {
  const [action, configFile, runtimeDirectory] = process.argv.slice(2);
  if (!['run','stop'].includes(action) || !path.isAbsolute(configFile ?? '') ||
      !path.isAbsolute(runtimeDirectory ?? '')) throw new Error('Invalid Windows service arguments.');
  const stopFile = path.join(runtimeDirectory,'stop');
  if (action === 'stop') fs.writeFileSync(stopFile,'');
  else void runService(configFile,runtimeDirectory,stopFile);
}
