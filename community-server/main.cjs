'use strict';

const {app, BrowserWindow, screen, Menu, clipboard, dialog, shell, ipcMain, safeStorage} = require('electron');
const {randomBytes, randomUUID} = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const {createCommunityServer, sharedLapSummary, trophyEventTypes} = require('./server.cjs');
const {createReleasePuller} = require('./github-updates.cjs');
const {createCaddyHost} = require('./caddy-host.cjs');
const {copyCertificates} = require('./certificate-copy.cjs');
const {discordWebhook, createTrophyPoster} = require('./trophy-discord.cjs');
const {windowsService} = require('./windows-service.cjs');
const {installServerUpdate} = require('./install-server-update.cjs');
const {defaultTprUpdatesFolder,isLegacyTprUpdatesFolder,migrateTprUpdatesFolder} = require('./tpr-updates-folder.cjs');
const {communityDefaults,defaultTrophyDiscordWebhook} = require('./package.json');

let window, server, pending = false;
let settings, caddy, serviceController, serviceStatus = 'absent', serviceRecordCutoffs, migratedService = false;
let serviceRecordsDirectory, serviceDesktopUpdates;
let githubConfig = {}, githubPuller, githubCheck, tprUpdatesFolder, customTprUpdatesFolder = false;
let githubStatus = '', appQuitting = false, serverRelease, serverDownloadStatus = '';
let closeApproved = false, closePromptOpen = false;
let trophyDiscord = {}, trophyDiscordStatus = '';
const trophyDiscordPath = () => path.join(app.getPath('userData'),'trophy-discord.json');

function bundledTrophyWebhook() {
  if (!app.isPackaged || app.getName() !== 'Total Telemetry Community Server TPR Edition' || !defaultTrophyDiscordWebhook) return;
  try {
    return discordWebhook(defaultTrophyDiscordWebhook);
  } catch {
    return undefined;
  }
}

function loadTrophyDiscord() {
  try {
    const saved = JSON.parse(fs.readFileSync(trophyDiscordPath(),'utf8'));
    if (!Array.isArray(saved?.events)) return {};
    const protectedWebhook = typeof saved.protectedWebhook === 'string' && saved.protectedWebhook || undefined;
    return {protectedWebhook,useBundledWebhook:!protectedWebhook && saved.useBundledWebhook === true && Boolean(bundledTrophyWebhook()),
      events:saved.events.filter(type => Object.hasOwn(trophyEventTypes,type))};
  } catch (error) {
    if (error.code === 'ENOENT' && bundledTrophyWebhook()) {
      return {useBundledWebhook:true,events:['earned','platinumAward']};
    }
    return {};
  }
}

function trophyDiscordState() {
  const bundled = trophyDiscord.useBundledWebhook === true;
  return {configured:Boolean(trophyDiscord.protectedWebhook || bundled),bundled,events:trophyDiscord.events ?? [],
    eventTypes:trophyEventTypes,status:trophyDiscordStatus};
}

const queueTrophyPosts = createTrophyPoster(() => trophyDiscord,
  config => config.useBundledWebhook ? bundledTrophyWebhook() :
    config.protectedWebhook && discordWebhook(safeStorage.decryptString(Buffer.from(config.protectedWebhook,'base64'))),
  status => { trophyDiscordStatus = status; });

const githubConfigPath = () => path.join(app.getPath('userData'),'github-updates.json');
const tprHostname = 'TorrensPlaceRacing.asuscomm.com';
const caddyPath = () => path.join(process.resourcesPath,'caddy','caddy.exe');
const hasCaddy = () => app.isPackaged && process.platform === 'win32' && fs.existsSync(caddyPath());

async function refreshServiceStatus() {
  if (!serviceController) return;
  const previous = serviceStatus;
  serviceStatus = await serviceController.status();
  if (serviceStatus === 'absent' || serviceStatus === 'unavailable') {
    serviceRecordCutoffs = undefined;
    serviceRecordsDirectory = undefined;
    serviceDesktopUpdates = undefined;
  } else if (serviceStatus !== previous) await refreshServiceRecordCutoffs();
}

async function refreshServiceRecordCutoffs() {
  if (!serviceController.underProgramFiles) return;
  try { await readRegisteredService(); }
  catch (error) {
    serviceRecordCutoffs = undefined;
    serviceRecordsDirectory = undefined;
    serviceDesktopUpdates = undefined;
    console.error('Could not read the Windows service settings.',error.message);
  }
}

const tprUpdatesPath = () => path.join(app.getPath('userData'),'tpr-updates-folder.json');

async function loadTprUpdatesFolder() {
  const fixedFolder = defaultTprUpdatesFolder();
  let previous = path.join(path.dirname(process.execPath),'TPR Updates');
  let savedFolder;
  try {
    const saved = JSON.parse(fs.readFileSync(tprUpdatesPath(),'utf8'));
    const folder = typeof saved === 'string' ? saved : saved?.folder;
    if (typeof folder === 'string' && path.isAbsolute(folder)) {
      savedFolder = folder;
      previous = folder;
      customTprUpdatesFolder = saved?.custom === true || (typeof saved === 'string' &&
        folder.toLowerCase() !== fixedFolder.toLowerCase() && !isLegacyTprUpdatesFolder(folder));
    }
  } catch {}
  if (serviceStatus !== 'absent') {
    if (serviceStatus !== 'unavailable') {
      try {
        if (await serviceController.isAdministrator()) {
          const registered = (await readRegisteredService()).settings;
          if (rememberServiceUpdatesFolder(registered)) return registered.updatesFolder;
        }
      } catch (error) {
        console.error('Could not read the service updates folder.',error.message);
      }
    }
    return savedFolder || fixedFolder;
  }
  if (customTprUpdatesFolder || previous.toLowerCase() === fixedFolder.toLowerCase()) return previous;
  try {
    await migrateTprUpdatesFolder(previous,fixedFolder);
    saveTprUpdatesFolder(fixedFolder);
    return fixedFolder;
  } catch (error) {
    console.error('Could not migrate the TPR updates folder.',error.message);
    return savedFolder || fixedFolder;
  }
}

function saveTprUpdatesFolder(folder, custom = false) {
  writeDashboardJson(tprUpdatesPath(),{folder,custom});
}

function rememberServiceUpdatesFolder(configuration) {
  if (!configuration?.updatesFolder || !path.isAbsolute(configuration.updatesFolder)) return false;
  const {updatesFolder,updatesFolderMode} = configuration;
  customTprUpdatesFolder = updatesFolderMode === 'custom' ||
    (updatesFolder.toLowerCase() !== defaultTprUpdatesFolder().toLowerCase() && !isLegacyTprUpdatesFolder(updatesFolder));
  saveTprUpdatesFolder(updatesFolder,customTprUpdatesFolder);
  return true;
}

async function refreshServiceUpdatesFolder() {
  if (!tprUpdatesFolder) return;
  const configuration = (await readRegisteredService()).settings;
  if (rememberServiceUpdatesFolder(configuration) && tprUpdatesFolder !== configuration.updatesFolder) {
    tprUpdatesFolder = configuration.updatesFolder;
    githubPuller = createReleasePuller(tprUpdatesFolder,undefined,undefined,app.getVersion(),false);
  }
}

function updatesDirectory() {
  return tprUpdatesFolder;
}

function serverDisplayName() {
  return app.getName() === 'Total Telemetry Community Server TPR Edition'
    ? 'Total Telemetry Community Server TPR Edition' : 'Total Telemetry Community Server';
}

function publicUpdatesDirectory() {
  return app.getName() === 'Total Telemetry Community Server'
    ? settings?.desktopUpdatesFolder || path.join(app.getPath('userData'),'Public Updates') : undefined;
}

function addresses() {
  return [...new Set(Object.values(os.networkInterfaces()).flat()
    .filter(link => link.family === 'IPv4' && !link.internal).map(link => link.address))];
}

function snapshot() {
  return {...settings, serviceRecordCutoffs, windowsServiceAvailable:serviceController?.available, windowsServiceStatus:serviceStatus,
    windowsServiceInstalled:serviceStatus !== 'absent' && serviceStatus !== 'unavailable', migratedService, displayName:serverDisplayName(), version:app.getVersion(), caddyAvailable:hasCaddy(), updatesDirectory:updatesDirectory(), publicUpdatesDirectory:publicUpdatesDirectory(), running:Boolean(server?.listening), addresses:addresses(), advertisedAddress:communityDefaults.host};
}

function protectKey(key) {
  if (!safeStorage.isEncryptionAvailable() ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) return undefined;
  return safeStorage.encryptString(key).toString('base64');
}

function canCheckGithubUpdates() {
  return Boolean(githubPuller && (publicUpdatesDirectory() || githubConfig.protectedToken));
}

function canRequestServiceDesktopUpdate() {
  return serviceStatus === 'running' && serviceDesktopUpdates?.enabled === true;
}

function githubUpdateState() {
  return {enabled:serviceDesktopUpdates?.configured ? serviceDesktopUpdates.enabled : Boolean(githubConfig.enabled),
    configured:Boolean(githubConfig.protectedToken || serviceDesktopUpdates?.hasToken),
    canCheck:canCheckGithubUpdates() || canRequestServiceDesktopUpdate(), busy:Boolean(githubCheck), status:githubStatus, serverRelease, serverDownloadStatus};
}

function reportGithubUpdate(status) {
  githubStatus = status;
  if (window && !window.isDestroyed()) window.webContents.send('community-host-github-status',githubUpdateState());
}

async function checkGithubUpdates(serverDownload,{manual = false} = {}) {
  const requestService = manual && canRequestServiceDesktopUpdate();
  const checkDashboard = canCheckGithubUpdates();
  if ((!checkDashboard && !requestService) || githubCheck || pending && !serverDownload?.updateService) return;
  const check = new AbortController();
  githubCheck = check;
  const report = serverDownload ? status => {
    serverDownloadStatus = status;
    reportGithubUpdate(githubStatus);
  } : reportGithubUpdate;
  report((serverDownload?.extractRoot || serverDownload?.install) ? 'Preparing server installation…' :
    serverDownload ? 'Preparing server download…' : 'Checking GitHub for ' + (publicUpdatesDirectory() ? 'Total Telemetry' : 'TPR') + ' releases…');
  let status;
  const requested = 'Requested a desktop update check from the Windows service.';
  let serviceRequested = false;
  try {
    if (requestService) {
      await serviceController.change('CheckDesktopUpdates');
      serviceRequested = true;
      status = requested;
    }
    if (!checkDashboard) return;
    let token;
    try {
      if (githubConfig.protectedToken) token = safeStorage.decryptString(Buffer.from(githubConfig.protectedToken,'base64'));
    } catch {
      throw new Error('Saved GitHub access could not be read. Enter a new token.');
    }
    status = await githubPuller(token,check.signal,report,{
      autoDownload:!serverDownload && githubConfig.enabled && !serviceDesktopUpdates?.configured,
      serverDownload,
      onServerRelease:version => {
        serverRelease = version && version.localeCompare(app.getVersion(),'en',{numeric:true}) > 0 ? version : undefined;
        reportGithubUpdate(githubStatus);
      }
    });
    if (serviceRequested) status = requested;
    else if (!serverDownload && serviceDesktopUpdates?.enabled) status = 'The Windows service checks for desktop updates automatically.';
  } catch (error) {
    status = serviceRequested ? requested + ' The dashboard GitHub check failed. ' + error.message : error.message;
  } finally {
    githubCheck = undefined;
    report(check.signal.aborted ? (serverDownload ? '' : githubStatus) : status);
    if (check.signal.aborted && canCheckGithubUpdates() && !appQuitting) void checkGithubUpdates();
  }
}

function writeDashboardJson(destination,value) {
  const temporary = destination + '.' + randomUUID();
  try {
    fs.writeFileSync(temporary,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});
    fs.renameSync(temporary,destination);
  } finally {
    fs.rmSync(temporary,{force:true});
  }
}

function saveSettings(value) {
  const destination = path.join(app.getPath('userData'),'server-settings.json');
  const {key,ownerPassword,...preferences} = value;
  writeDashboardJson(destination,{...preferences,protectedKey:protectKey(key),protectedOwnerPassword:protectKey(ownerPassword)});
}

function loadSettings() {
  const publicEdition = Boolean(publicUpdatesDirectory());
  const defaults = {port:publicEdition ? 8788 : communityDefaults.port, scope:publicEdition ? 'local' : 'network',
    httpsEnabled:!publicEdition && hasCaddy(), httpsHostname:publicEdition ? '' : tprHostname,
    minimumGameVersion:'', minimumEvoRecordDate:'', directory:path.join(app.getPath('userData'), 'laps'),
    key:publicEdition ? randomBytes(24).toString('hex') : communityDefaults.key, ownerPassword:randomBytes(24).toString('hex')};
  try {
    const {protectedKey, protectedOwnerPassword, port, scope, directory, minimumGameVersion, minimumEvoRecordDate, httpsEnabled, httpsHostname, desktopCaddyStore, desktopUpdatesFolder} = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'server-settings.json'), 'utf8'));
    const decrypt = (encrypted, fallback) => {
      try { return safeStorage.decryptString(Buffer.from(encrypted, 'base64')); } catch { return fallback; }
    };
    return {port, scope, directory,
      desktopCaddyStore:typeof desktopCaddyStore === 'string' && /^Caddy Service [a-f0-9-]{36}$/.test(desktopCaddyStore) ? desktopCaddyStore : undefined,
      desktopUpdatesFolder:typeof desktopUpdatesFolder === 'string' && path.isAbsolute(desktopUpdatesFolder) ? desktopUpdatesFolder : undefined,
      httpsEnabled:httpsEnabled ?? defaults.httpsEnabled,
      httpsHostname:httpsHostname ?? defaults.httpsHostname, minimumGameVersion:minimumGameVersion ?? '', minimumEvoRecordDate:minimumEvoRecordDate ?? '', key:decrypt(protectedKey, defaults.key),
      ownerPassword:decrypt(protectedOwnerPassword, defaults.ownerPassword)};
  } catch {
    return defaults;
  }
}

function listen(listener, port, host) {
  return new Promise((resolve, reject) => {
    const failed = error => reject(error);
    listener.once('error', failed);
    listener.listen(port, host, () => {
      listener.removeListener('error', failed);
      resolve();
    });
  });
}

function hostingSettings({port,scope,directory,key,ownerPassword,minimumGameVersion,minimumEvoRecordDate,httpsEnabled,httpsHostname}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Enter a port from 1 to 65535.');
  if (!['network','local'].includes(scope) || typeof directory !== 'string' || !path.isAbsolute(directory)) {
    throw new Error('Choose a binding and an absolute lap storage folder.');
  }
  if (!ownerPassword) throw new Error('Choose an owner password.');
  const useHttps = httpsEnabled === true;
  const hostname = String(httpsHostname ?? '').trim();
  if (useHttps && (!hasCaddy() || port === 80 || port === 443)) {
    throw new Error('HTTPS requires bundled Caddy and a backend port other than 80 or 443.');
  }
  if (useHttps && (hostname.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(hostname))) {
    throw new Error('Enter an HTTPS hostname without a protocol or port.');
  }
  return {port, scope, directory, key, ownerPassword, httpsEnabled:useHttps, httpsHostname:hostname,
    desktopCaddyStore:settings.desktopCaddyStore,desktopUpdatesFolder:settings.desktopUpdatesFolder,
    minimumGameVersion:String(minimumGameVersion ?? '').trim(),
    minimumEvoRecordDate:String(minimumEvoRecordDate ?? '').trim()};
}

function desktopCaddyDirectory(next) {
  return path.join(app.getPath('userData'),next.desktopCaddyStore || 'Caddy');
}

async function startDesktopHost(next) {
  const {port,scope,httpsEnabled,httpsHostname} = next;
  let listener;
  try {
    listener = createCommunityServer({...next, serverVersion:app.getVersion(),
      updatesDirectory:updatesDirectory(), publicUpdatesDirectory:publicUpdatesDirectory(), onRecordsChanged:queueTrophyPosts, onError:message => console.error(message)});
    await listen(listener,port,httpsEnabled || scope === 'local' ? '127.0.0.1' : '0.0.0.0');
    if (httpsEnabled) {
      caddy = createCaddyHost(caddyPath(),desktopCaddyDirectory(next),output => {
        server?.close();
        server = undefined;
        if (window && !window.isDestroyed()) window.webContents.send('community-host-proxy-exit',output);
      });
      await caddy.start(httpsHostname,port);
    }
    saveSettings(next);
    settings = next;
    server = listener;
  } catch (error) {
    await caddy?.stop();
    if (listener?.listening) listener.close();
    if (error.code === 'EADDRINUSE') throw new Error('Port ' + port + ' is already in use. Choose another port.');
    throw error;
  }
}

async function stopDesktopHost() {
  if (!server) return;
  const listener = server;
  await caddy?.stop();
  await new Promise((resolve,reject) => listener.close(error => error ? reject(error) : resolve()));
  server = undefined;
}

function serviceSettings(next) {
  const config = trophyDiscord;
  const webhook = config.useBundledWebhook ? bundledTrophyWebhook() :
    config.protectedWebhook && discordWebhook(safeStorage.decryptString(Buffer.from(config.protectedWebhook,'base64')));
  if (config.events?.length && !webhook) throw new Error('The saved Trophy Discord webhook is unavailable.');
  // Store the configured URL. The service adds the Discord response option when it loads the URL.
  webhook?.searchParams.delete('wait');
  return {...next, httpsHostname:next.httpsEnabled ? next.httpsHostname : '',
    updatesFolder:updatesDirectory() || publicUpdatesDirectory(),
    ...(customTprUpdatesFolder && {updatesFolderMode:'custom'}),
    certificates:next.httpsEnabled ? path.join(desktopCaddyDirectory(next),'certificates') : undefined,
    trophyDiscordWebhook:webhook?.href,trophyDiscordEvents:config.events};
}

async function readRegisteredService() {
  const response = await serviceController.change('DesktopSettings');
  const registered = JSON.parse(Buffer.from(response,'base64').toString('utf8'));
  const configuration = registered.settings;
  serviceDesktopUpdates = registered.desktopUpdates ?? undefined;
  serviceRecordsDirectory = typeof configuration?.directory === 'string' && path.isAbsolute(configuration.directory)
    ? configuration.directory : undefined;
  serviceRecordCutoffs = configuration && {
    minimumGameVersion:configuration.minimumGameVersion ?? '',
    minimumEvoRecordDate:configuration.minimumEvoRecordDate ?? ''
  };
  return registered;
}

async function saveServiceDesktopUpdates(preferences,removeToken = false) {
  const {wrapper,desktopUpdates} = await readRegisteredService();
  if (!desktopUpdates) throw new Error('Update the Windows service before changing its automatic desktop downloads.');
  const token = preferences.protectedToken
    ? safeStorage.decryptString(Buffer.from(preferences.protectedToken,'base64')) : undefined;
  await serviceController.change('SaveDesktopUpdates',{expectedWrapper:wrapper,enabled:preferences.enabled,token,removeToken});
  serviceDesktopUpdates = {configured:true,enabled:preferences.enabled,
    hasToken:Boolean(token || (!removeToken && desktopUpdates.hasToken))};
}

async function migrateServiceDesktopUpdates() {
  if (!serviceDesktopUpdates || serviceDesktopUpdates.configured || !githubConfig.enabled || !canCheckGithubUpdates()) return;
  try { await saveServiceDesktopUpdates(githubConfig); }
  catch (error) { reportGithubUpdate('Could not enable desktop downloads for the service. ' + error.message); }
}

function restoreDesktopSettings(saved) {
  if (!saved.settings) return settings;
  const configuration = saved.settings;
  const next = hostingSettings({...configuration,httpsEnabled:Boolean(configuration.httpsHostname)});
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Encrypted credential storage is unavailable.');
  const events = (configuration.trophyDiscordEvents ?? []).filter(type => Object.hasOwn(trophyEventTypes,type));
  const webhook = configuration.trophyDiscordWebhook;
  if (webhook) discordWebhook(webhook);
  const restoredTrophy = {protectedWebhook:webhook && protectKey(webhook),events};
  if (next.httpsEnabled && fs.existsSync(saved.certificates)) {
    next.desktopCaddyStore = 'Caddy Service ' + randomUUID();
    const directory = desktopCaddyDirectory(next);
    fs.mkdirSync(directory,{recursive:true});
    try { copyCertificates(saved.certificates,path.join(directory,'certificates')); }
    catch (error) {
      fs.rmdirSync(directory);
      throw error;
    }
  }
  const updates = configuration.updatesFolder;
  if (updates && path.isAbsolute(updates)) {
    if (publicUpdatesDirectory()) next.desktopUpdatesFolder = updates;
    else {
      rememberServiceUpdatesFolder(configuration);
      tprUpdatesFolder = updates;
    }
  }
  saveSettings(next);
  writeDashboardJson(trophyDiscordPath(),restoredTrophy);
  trophyDiscord = restoredTrophy;
  settings = next;
  const folder = updatesDirectory() || publicUpdatesDirectory();
  githubPuller = createReleasePuller(folder,undefined,undefined,app.getVersion(),Boolean(publicUpdatesDirectory()));
  return next;
}

async function probeServiceConnection(configuration) {
  const {port,key,httpsHostname} = configuration;
  const headers = {Authorization:'Bearer ' + key};
  const route = '/v1/track-records';
  try {
    const response = await fetch('http://127.0.0.1:' + port + route,{
      headers,redirect:'error',signal:AbortSignal.timeout(2500)
    });
    await response.body?.cancel();
    if (response.status === 401) return 'The local server responded, but rejected the saved access key.';
    if (!response.ok) return 'The local server returned HTTP ' + response.status + '.';
  } catch {
    return 'Windows reports the service running, but the local server did not respond on port ' + port + '.';
  }
  if (!httpsHostname) return 'The local server responded on port ' + port + '. Check that the desktop app uses the server’s LAN address and port.';
  const secure = await new Promise(resolve => {
    const request = https.get({hostname:'127.0.0.1',port:443,servername:httpsHostname,path:route,
      headers:{...headers,Host:httpsHostname},signal:AbortSignal.timeout(3000)},response => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.once('error',() => resolve(false));
  });
  return secure
    ? 'The local HTTPS endpoint is responding. If a remote desktop still cannot connect, check DNS and port forwarding for ' + httpsHostname + '.'
    : 'The local server is responding, but the HTTPS endpoint for ' + httpsHostname + ' is unavailable on port 443.';
}

function serverWindowLimits({workArea,scaleFactor}) {
  return {
    maxWidth:Math.min(workArea.width,Math.floor(1920 / scaleFactor)),
    maxHeight:Math.min(workArea.height,Math.floor(1080 / scaleFactor))
  };
}

// A dashboard launched by an older package can inherit that package's working folder.
if (app.isPackaged && process.platform === 'win32') process.chdir(path.dirname(process.execPath));

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(async () => {
    if (app.isPackaged && process.platform === 'win32') {
      const name = serverDisplayName().endsWith(' TPR Edition') ? 'TotalTelemetryCommunityTPR' : 'TotalTelemetryCommunity';
      serviceController = windowsService(path.dirname(process.execPath),name);
      if (serviceController.underProgramFiles) {
        try {
          const elevationFlag = '--tt-elevated-dashboard=';
          const elevatedLaunch = process.argv.find(argument => argument.startsWith(elevationFlag));
          if (!await serviceController.isAdministrator(elevatedLaunch?.slice(elevationFlag.length))) {
            if (elevatedLaunch) {
              throw new Error('Open Community Server with administrator access using the same Windows account.');
            }
            app.releaseSingleInstanceLock();
            await serviceController.launchElevatedDashboard(process.execPath);
            app.quit();
            return;
          }
        } catch (error) {
          dialog.showErrorBox(serverDisplayName(),error.message);
          app.quit();
          return;
        }
      }
      migratedService = fs.existsSync(path.join(app.getPath('userData'),'windows-service-installed'));
    }
    settings = loadSettings();
    if (serviceController) {
      try { await refreshServiceStatus(); }
      catch { serviceStatus = 'unavailable'; }
      if (serverDisplayName().endsWith(' TPR Edition')) tprUpdatesFolder = await loadTprUpdatesFolder();
    }
    trophyDiscord = loadTrophyDiscord();
    const updateFolder = updatesDirectory() || publicUpdatesDirectory();
    if (updateFolder) {
      githubPuller = createReleasePuller(updateFolder,undefined,undefined,app.getVersion(),Boolean(publicUpdatesDirectory()));
      try {
        const saved = JSON.parse(fs.readFileSync(githubConfigPath(),'utf8'));
        if (publicUpdatesDirectory() || typeof saved.protectedToken === 'string') {
          githubConfig = {protectedToken:saved.protectedToken,enabled:saved.enabled === true};
        }
      } catch {}
      await migrateServiceDesktopUpdates();
      setInterval(checkGithubUpdates,5 * 60_000).unref();
      void checkGithubUpdates();
    }
    Menu.setApplicationMenu(null);
    const {maxWidth,maxHeight} = serverWindowLimits(screen.getPrimaryDisplay());
    window = new BrowserWindow({
      width:Math.min(1680,maxWidth),height:Math.min(1000,maxHeight),
      minWidth:Math.min(640,maxWidth),minHeight:Math.min(420,maxHeight),maxWidth,maxHeight,
      maximizable:false,fullscreenable:false,show:false,backgroundColor:publicUpdatesDirectory() ? '#191213' : '#101513',
      title:serverDisplayName(), webPreferences:{preload:path.join(__dirname, 'preload.cjs'),
        sandbox:true, contextIsolation:true, nodeIntegration:false}});
    function fitDisplay() {
      const bounds = window.getBounds();
      const {maxWidth,maxHeight} = serverWindowLimits(screen.getDisplayMatching(bounds));
      const [previousWidth,previousHeight] = window.getMaximumSize();
      if (previousWidth === maxWidth && previousHeight === maxHeight) return;
      window.setMinimumSize(Math.min(640,maxWidth),Math.min(420,maxHeight));
      window.setMaximumSize(maxWidth,maxHeight);
      if (bounds.width > maxWidth || bounds.height > maxHeight) {
        window.setSize(Math.min(bounds.width,maxWidth),Math.min(bounds.height,maxHeight));
      }
    }
    window.on(process.platform === 'linux' ? 'move' : 'moved',fitDisplay);
    screen.on('display-metrics-changed',fitDisplay);
    screen.on('display-removed',fitDisplay);
    window.on('closed', () => {
      screen.removeListener('display-metrics-changed',fitDisplay);
      screen.removeListener('display-removed',fitDisplay);
    });
    window.on('close', event => {
      if (closeApproved || (!server && !pending)) return;
      event.preventDefault();
      if (pending) return;
      if (closePromptOpen) return;
      closePromptOpen = true;
      window.webContents.send('community-host-confirm-close');
    });
    window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    window.webContents.on('will-navigate', event => event.preventDefault());

    function handle(channel, action) {
      ipcMain.handle(channel, (event, ...args) => {
        if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
          throw new Error('Unrecognised server window.');
        }
        return action(...args);
      });
    }
    function fitContentHeight(height, growOnly = false) {
      if (!Number.isSafeInteger(height) || height <= 0) return;
      const [width,contentHeight] = window.getContentSize();
      const bounds = window.getBounds();
      const display = screen.getDisplayMatching(bounds);
      const {maxHeight} = serverWindowLimits(display);
      const frameHeight = bounds.height - contentHeight;
      const fitted = Math.min(height,maxHeight - frameHeight);
      if (growOnly && fitted <= contentHeight) return;
      const {y,height:workHeight} = display.workArea;
      const top = Math.max(y,Math.min(bounds.y,y + workHeight - fitted - frameHeight));
      if (top !== bounds.y) window.setPosition(bounds.x,top);
      if (fitted !== contentHeight) window.setContentSize(width,fitted);
    }
    handle('community-host-fit-content', height => fitContentHeight(height,true));
    handle('community-host-answer-close', confirmed => {
      if (!closePromptOpen) return;
      closePromptOpen = false;
      if (confirmed === true && !window.isDestroyed()) {
        closeApproved = true;
        window.close();
      }
    });
    window.webContents.on('did-finish-load',() => { closePromptOpen = false; });
    handle('community-host-trophy-discord-state', trophyDiscordState);
    handle('community-host-trophy-discord-save', ({webhook,events,remove}) => {
      if (pending || serviceStatus !== 'absent') throw new Error('Trophy activity settings are managed by the Windows service.');
      if (typeof webhook !== 'string' || webhook.length > 512 || !Array.isArray(events) ||
          events.some(type => !Object.hasOwn(trophyEventTypes,type))) throw new Error('Invalid Discord settings.');
      let protectedWebhook = remove ? undefined : trophyDiscord.protectedWebhook;
      let useBundledWebhook = !remove && trophyDiscord.useBundledWebhook === true;
      if (webhook && !remove) {
        discordWebhook(webhook);
        protectedWebhook = protectKey(webhook);
        if (!protectedWebhook) throw new Error('Encrypted credential storage is unavailable.');
        useBundledWebhook = false;
      }
      if (!protectedWebhook && !useBundledWebhook && events.length && !remove) throw new Error('Enter a Discord webhook URL before enabling events.');
      const next = {protectedWebhook,useBundledWebhook,events:remove ? [] : [...new Set(events)]};
      writeDashboardJson(trophyDiscordPath(),next);
      trophyDiscord = next;
      trophyDiscordStatus = next.events.length ? 'Trophy activity posting is enabled.' : 'Trophy activity posting is off.';
      return trophyDiscordState();
    });
    handle('community-host-state', async () => {
      try {
        await refreshServiceStatus();
      } catch (error) {
        console.error('Could not check Windows service registration.',error.message);
        if (!server) serviceStatus = 'unavailable';
      }
      return snapshot();
    });
    handle('community-host-github-state', githubUpdateState);
    handle('community-host-github-check', () => checkGithubUpdates(undefined,{manual:true}));
    handle('community-host-download-server', () => {
      if (serverRelease) return checkGithubUpdates({version:serverRelease,directory:app.getPath('downloads')});
    });
    handle('community-host-install-server', () => {
      if (!serverRelease) return;
      const downloads = app.getPath('downloads');
      const target = process.platform === 'win32' ? {
        install: (archive,digest,version) => installServerUpdate(archive,digest,serverDisplayName() + ' V' + version)
      } : {extractRoot:downloads};
      return checkGithubUpdates({version:serverRelease,directory:downloads,...target});
    });
    handle('community-host-update-service', async () => {
      if (pending || githubCheck) throw new Error('Wait for the current server operation to finish.');
      if (!serviceController || !serverRelease || !canCheckGithubUpdates()) {
        throw new Error('Check for an available server update first.');
      }
      serviceController.ensureAvailable();
      pending = true;
      let nextDashboard;
      try {
        if (!await canSetUpWindowsService()) return;
        await refreshServiceStatus();
        if (!['running','stopped'].includes(serviceStatus)) {
          throw new Error('Use Reinstall Windows Service to recover the current service before updating.');
        }
        const version = serverRelease;
        const confirm = await dialog.showMessageBox(window,{
          type:'question',title:'Update Server App and Service',message:'Update the server app and Windows service to ' + version + '?',
          detail:'Hosting continues during the download. Windows briefly restarts the service to verify the update, then the server app reopens from the new version.',
          buttons:['Update','Cancel'],defaultId:1,cancelId:1
        });
        if (confirm.response !== 0) return;
        const edition = serverDisplayName();
        await checkGithubUpdates({
          version,directory:app.getPath('downloads'),updateService:true,downloadIfMissing:true,
          install: async (archive,digest,releaseVersion) => {
            const target = await installServerUpdate(archive,digest,edition + ' V' + releaseVersion,{stageForService:true});
            serverDownloadStatus = 'Verifying Windows service ' + releaseVersion + '…';
            reportGithubUpdate(githubStatus);
            const name = edition.endsWith(' TPR Edition') ? 'TotalTelemetryCommunityTPR' : 'TotalTelemetryCommunity';
            const executable = path.join(target,edition + '.exe');
            if (!fs.existsSync(executable)) throw new Error('The new server package is incomplete.');
            await windowsService(target,name).change('Update');
            nextDashboard = executable;
            return 'Updated the server app and Windows service to ' + releaseVersion + '. Reopening the dashboard…';
          }
        });
      } finally {
        pending = false;
      }
      if (nextDashboard) {
        // Electron's relauncher inherits the working directory on Windows.
        process.chdir(path.dirname(nextDashboard));
        app.relaunch({execPath:nextDashboard,args:process.argv.slice(1)});
        setImmediate(() => app.quit());
      }
    });
    handle('community-host-github-save', async ({enabled, token, remove}) => {
      if (!githubPuller) throw new Error('GitHub updates are unavailable in this server build.');
      if (pending) throw new Error('Wait for the server to finish changing state.');
      if (typeof token !== 'string' || token.length > 512 || /\s/.test(token)) throw new Error('Enter a valid GitHub access token.');
      let protectedToken = remove ? undefined : githubConfig.protectedToken;
      if (token && !remove) {
        protectedToken = protectKey(token);
        if (!protectedToken) throw new Error('Encrypted credential storage is unavailable.');
      }
      if (enabled && !protectedToken && !publicUpdatesDirectory() && (remove || !serviceDesktopUpdates?.hasToken)) {
        throw new Error('Enter a GitHub token before enabling automatic updates.');
      }
      const next = {enabled:enabled === true,protectedToken};
      if (serviceDesktopUpdates) {
        pending = true;
        try { await saveServiceDesktopUpdates(next,remove === true); }
        finally { pending = false; }
      }
      const destination = githubConfigPath();
      const temporary = destination + '.' + randomUUID();
      try {
        fs.writeFileSync(temporary,JSON.stringify(next),{flag:'wx',mode:0o600});
        fs.renameSync(temporary,destination);
      } finally {
        fs.rmSync(temporary,{force:true});
      }
      githubConfig = next;
      serverDownloadStatus = '';
      serverRelease = undefined;
      githubCheck?.abort();
      reportGithubUpdate(next.enabled ? 'Automatic downloads are enabled.' : 'Automatic downloads are off.');
      if (canCheckGithubUpdates() && !githubCheck) void checkGithubUpdates();
      return githubUpdateState();
    });
    handle('community-host-record-summary', game => sharedLapSummary(serviceRecordsDirectory ?? settings.directory,console.error,game));
    handle('community-host-choose-directory', async initial => {
      const result = await dialog.showOpenDialog(window, {
        defaultPath:typeof initial === 'string' ? initial : settings.directory,
        properties:['openDirectory', 'createDirectory']
      });
      return result.canceled ? null : result.filePaths[0];
    });
    handle('community-host-choose-updates', async () => {
      if (!tprUpdatesFolder || pending || server || serviceStatus !== 'absent') {
        throw new Error('Stop desktop hosting before changing the updates folder.');
      }
      const result = await dialog.showOpenDialog(window,{
        title:'Choose Existing TPR Updates Folder',defaultPath:tprUpdatesFolder,properties:['openDirectory']
      });
      if (result.canceled) return snapshot();
      if (pending || server || serviceStatus !== 'absent') throw new Error('The server state changed. Try again when desktop hosting is stopped.');
      const folder = result.filePaths[0];
      saveTprUpdatesFolder(folder,true);
      customTprUpdatesFolder = true;
      tprUpdatesFolder = folder;
      githubPuller = createReleasePuller(folder,undefined,undefined,app.getVersion(),false);
      if (githubCheck) githubCheck.abort();
      else if (canCheckGithubUpdates()) void checkGithubUpdates();
      return snapshot();
    });
    handle('community-host-open-updates', async () => {
      const folder = updatesDirectory() || publicUpdatesDirectory();
      if (!folder) throw new Error('The desktop updates folder is unavailable.');
      await fs.promises.mkdir(folder,{recursive:true});
      const error = await shell.openPath(folder);
      if (error) throw new Error(error);
    });
    handle('community-host-copy', text => {
      if (typeof text === 'string' && text.length <= 256) clipboard.writeText(text);
    });
    handle('community-host-bundled-key', () => publicUpdatesDirectory() ? undefined : communityDefaults.key);
    handle('community-host-generate-key', () => randomBytes(24).toString('hex'));
    async function canSetUpWindowsService() {
      if (await serviceController.isAdministrator()) return true;
      await dialog.showMessageBox(window,{
        type:'warning',title:'Administrator Required',message:'Open Community Server as administrator.',
        detail:'Close this window, right-click the Community Server EXE, and choose Run as administrator. Then try again.',
        buttons:['OK']
      });
      return false;
    }
    handle('community-host-install-service', async values => {
      if (pending) throw new Error('The server is changing state.');
      if (!serviceController) throw new Error('Windows service hosting is unavailable.');
      serviceController.ensureAvailable();
      pending = true;
      const previous = server ? settings : undefined;
      let stoppedDesktop = false;
      try {
        if (!await canSetUpWindowsService()) return null;
        await refreshServiceStatus();
        if (serviceStatus === 'unavailable') throw new Error('Could not verify the Windows service status. Try again.');
        if (serviceStatus !== 'absent') throw new Error('This edition is already managed by Windows.');
        const next = previous || hostingSettings(values);
        const payload = serviceSettings(next);
        const confirm = await dialog.showMessageBox(window,{
          type:'question',title:'Install as Windows Service',message:'Switch to Windows service hosting?',
          detail:'The service will start now and start automatically with Windows. Your settings and shared files will be kept.',
          buttons:['Install Service','Cancel'],defaultId:1,cancelId:1
        });
        if (confirm.response !== 0) return null;
        await refreshServiceStatus();
        if (serviceStatus !== 'absent') throw new Error('The Windows service status changed. Check the dashboard and try again.');
        // Keep the desktop profile intact and current even if Windows restarts the machine during setup.
        if (!previous) {
          saveSettings(next);
          settings = next;
        }
        await stopDesktopHost();
        stoppedDesktop = Boolean(previous);
        await serviceController.change('Install',payload);
        stoppedDesktop = false;
        serviceStatus = 'running';
        serviceRecordCutoffs = {minimumGameVersion:next.minimumGameVersion,minimumEvoRecordDate:next.minimumEvoRecordDate};
        serviceRecordsDirectory = next.directory;
        migratedService = true;
        try {
          await refreshServiceRecordCutoffs();
          await refreshServiceUpdatesFolder();
          await migrateServiceDesktopUpdates();
          fs.writeFileSync(path.join(app.getPath('userData'),'windows-service-installed'),'');
        } catch (error) {
          console.error('Could not record the service migration in the dashboard profile.',error.message);
        }
        return snapshot();
      } catch (error) {
        if (stoppedDesktop) {
          try {
            await refreshServiceStatus();
            if (serviceStatus === 'absent') await startDesktopHost(previous);
            else throw new Error('A Windows service is still registered.');
          } catch {
            throw new Error(error.message + ' The desktop server could not be restarted.');
          }
          throw new Error(error.message + ' Desktop hosting has resumed.');
        }
        throw error;
      } finally {
        pending = false;
      }
    });
    handle('community-host-save-service-cutoffs', async cutoffs => {
      if (pending || server) throw new Error('The server is changing state.');
      if (!serviceController) throw new Error('Windows service hosting is unavailable.');
      const {minimumGameVersion,minimumEvoRecordDate} = cutoffs ?? {};
      if (typeof minimumGameVersion !== 'string' || !/^(?:\d{1,9}(?:\.\d{1,9}){1,5})?$/.test(minimumGameVersion) ||
          typeof minimumEvoRecordDate !== 'string' || !/^(?:\d{4}-\d{2}-\d{2})?$/.test(minimumEvoRecordDate)) {
        throw new Error('Choose valid record cutoffs.');
      }
      pending = true;
      try {
        if (!await canSetUpWindowsService()) return null;
        await refreshServiceStatus();
        if (serviceStatus !== 'stopped') throw new Error('Stop the Windows service before saving record cutoffs.');
        const {wrapper} = await readRegisteredService();
        await serviceController.change('SaveRecordCutoffs',{expectedWrapper:wrapper,minimumGameVersion,minimumEvoRecordDate});
        serviceRecordCutoffs = {minimumGameVersion,minimumEvoRecordDate};
        return snapshot();
      } finally {
        pending = false;
      }
    });
    handle('community-host-reinstall-service', async () => {
      if (pending || server) throw new Error('The server is changing state.');
      if (!serviceController) throw new Error('Windows service hosting is unavailable.');
      serviceController.ensureAvailable();
      pending = true;
      try {
        if (!await canSetUpWindowsService()) return null;
        await refreshServiceStatus();
        if (serviceStatus === 'absent') throw new Error('The service is no longer registered. Use Install as Windows Service.');
        const confirm = await dialog.showMessageBox(window,{
          type:'question',title:'Reinstall Windows Service',message:'Reinstall Windows Service?',
          detail:'Hosting may briefly pause. Saved settings and shared files will be kept.',
          buttons:['Reinstall','Cancel'],defaultId:1,cancelId:1
        });
        if (confirm.response !== 0) return null;
        let fallback;
        try { fallback = serviceSettings(settings); } catch {}
        await serviceController.change('Reinstall',fallback);
        serviceStatus = 'running';
        await refreshServiceRecordCutoffs();
        try {
          await refreshServiceUpdatesFolder();
          await migrateServiceDesktopUpdates();
        }
        catch (error) {
          console.error('Could not refresh the dashboard updates folder.',error.message);
        }
        return snapshot();
      } finally {
        pending = false;
      }
    });
    handle('community-host-uninstall-service', async () => {
      if (pending || githubCheck || server) throw new Error('Wait for the current server operation to finish.');
      if (!serviceController) throw new Error('Windows service hosting is unavailable.');
      serviceController.ensureAvailable();
      pending = true;
      try {
        if (!await canSetUpWindowsService()) return null;
        const confirm = await dialog.showMessageBox(window,{
          type:'question',title:'Uninstall Windows Service',message:'Return to desktop hosting?',
          detail:'This stops and unregisters the service. Your settings and shared files will be kept.',
          buttons:['Uninstall and Start Server','Uninstall Only','Cancel'],defaultId:2,cancelId:2
        });
        if (confirm.response === 2) return null;
        const saved = await readRegisteredService();
        const desktop = restoreDesktopSettings(saved);
        await serviceController.change('Uninstall',{expectedWrapper:saved.wrapper,startDesktop:confirm.response === 0});
        await refreshServiceStatus();
        if (serviceStatus !== 'absent') throw new Error('Windows is still removing the service. Wait before starting desktop hosting.');
        migratedService = false;
        fs.rmSync(path.join(app.getPath('userData'),'windows-service-installed'),{force:true});
        if (confirm.response === 0) {
          try { await startDesktopHost(desktop); }
          catch (error) { throw new Error('The service was removed. Desktop hosting could not start. ' + error.message); }
        }
        return snapshot();
      } finally {
        pending = false;
      }
    });
    handle('community-host-check-service-connection', async () => {
      if (pending || !serviceController) throw new Error('Wait for the current server operation to finish.');
      if (!await canSetUpWindowsService()) return null;
      const saved = await readRegisteredService();
      if (!saved.settings) throw new Error('No connection settings were saved for this service.');
      return probeServiceConnection(saved.settings);
    });
    handle('community-host-start', async values => {
      if (pending || server) throw new Error('The server is already running or changing state.');
      pending = true;
      try {
        await refreshServiceStatus();
        if (serviceStatus === 'stopped') {
          await serviceController.change('Start');
          await refreshServiceStatus();
        } else if (serviceStatus === 'absent') {
          await startDesktopHost(hostingSettings(values));
        } else {
          throw new Error('The Windows service is already active or its status is unavailable.');
        }
        return snapshot();
      } finally {
        pending = false;
      }
    });
    handle('community-host-stop', async () => {
      if (pending) throw new Error('The server is changing state.');
      pending = true;
      try {
        if (server) await stopDesktopHost();
        else {
          await refreshServiceStatus();
          if (['running','paused'].includes(serviceStatus)) {
            await serviceController.change('Stop');
            await refreshServiceStatus();
          }
        }
        return snapshot();
      } finally {
        pending = false;
      }
    });
    window.once('ready-to-show', async () => {
      try {
        const height = await window.webContents.executeJavaScript(
          'initialRender.then(() => Math.ceil(document.querySelector("main").getBoundingClientRect().height))'
        );
        if (window.isDestroyed()) return;
        fitContentHeight(height);
      } catch (error) {
        console.error('Could not fit the Community Server window:', error.message);
      }
      if (!window.isDestroyed()) window.show();
    });
    void window.loadFile(path.join(__dirname, 'index.html'));
  });
}

app.on('before-quit',event => {
  if (window && !window.isDestroyed() && !closeApproved && (server || pending)) {
    event.preventDefault();
    window.close();
    return;
  }
  appQuitting = true;
  githubCheck?.abort();
  void caddy?.stop();
});
app.on('window-all-closed', () => app.quit());
