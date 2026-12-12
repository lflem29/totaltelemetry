'use strict';

const $ = id => document.getElementById(id);
let state, githubUpdate, busy = false, actionLabel = '', checkingConnection = false;
let lmuGameVersions = [], displayedServiceCutoffs;

const confirmHostClose = $('confirm-host-close');
window.communityHost.onConfirmClose(() => {
  if (!confirmHostClose.open) {
    confirmHostClose.returnValue = '';
    confirmHostClose.showModal();
  }
});
confirmHostClose.addEventListener('close',() => {
  void window.communityHost.answerClose(confirmHostClose.returnValue === 'close')
    .catch(error => showMessage(error.message,true));
});

function showMessage(text, error = false) {
  $('message').textContent = text;
  $('message').classList.toggle('error', error);
}

function render() {
  const serviceStatus = state?.windowsServiceStatus;
  const managed = Boolean(state?.windowsServiceInstalled);
  const running = Boolean(state?.running || serviceStatus === 'running');
  const moving = serviceStatus === 'starting' || serviceStatus === 'stopping';
  const serviceUnavailable = serviceStatus === 'unavailable';
  $('host-mode-help').textContent = managed
    ? 'Windows service · Use Check Connection to test the local server endpoint.'
    : serviceUnavailable && !running
      ? 'Windows service status is unavailable. Checking again automatically.'
      : 'Desktop hosting · Keep this app open while hosting.';
  $('server-version').textContent = state?.version ? 'v' + state.version : '';
  $('server-state-label').textContent = busy ? actionLabel : running ? 'Running' :
    !state || serviceStatus === 'unavailable' ? 'Unavailable' :
    moving ? (serviceStatus === 'starting' ? 'Starting…' : 'Stopping…') :
    serviceStatus === 'paused' ? 'Paused' : 'Stopped';
  $('server-state').dataset.state = busy || moving ? 'busy' : running ? 'running' : 'stopped';
  $('install-windows-service').hidden = !state?.windowsServiceAvailable || managed || serviceUnavailable;
  $('install-windows-service').disabled = busy || moving;
  $('reinstall-windows-service').hidden = !state?.windowsServiceAvailable || !managed;
  $('reinstall-windows-service').disabled = busy || moving;
  $('uninstall-windows-service').hidden = $('reinstall-windows-service').hidden;
  $('uninstall-windows-service').disabled = busy || moving || checkingConnection;
  $('check-service-connection').hidden = $('reinstall-windows-service').hidden || !running;
  $('check-service-connection').disabled = busy || moving || checkingConnection;
  $('server-settings').disabled = busy || !state || managed || running || serviceUnavailable;
  const serviceCutoffs = state?.serviceRecordCutoffs;
  const editableServiceCutoffs = managed && serviceStatus === 'stopped' && serviceCutoffs && !busy;
  for (const id of ['minimum-game-version','minimum-evo-record-date']) {
    $(id).disabled = managed ? !editableServiceCutoffs : $('server-settings').disabled;
  }
  const cutoffsKey = serviceCutoffs && JSON.stringify(serviceCutoffs);
  if (cutoffsKey && cutoffsKey !== displayedServiceCutoffs) loadRecordCutoffs(serviceCutoffs);
  displayedServiceCutoffs = cutoffsKey;
  $('save-service-cutoffs').hidden = !managed;
  $('save-service-cutoffs').disabled = !editableServiceCutoffs;
  $('save-service-cutoffs').title = managed && serviceStatus !== 'stopped' ? 'Stop the server before saving record cutoffs.' : '';
  const publicUpdates = Boolean(state?.publicUpdatesDirectory);
  document.documentElement.toggleAttribute('data-public-edition',publicUpdates);
  if (state?.displayName) {
    $('server-edition-title').textContent = state.displayName;
    document.title = state.displayName;
  }
  $('tpr-updates').hidden = !state?.updatesDirectory && !publicUpdates;
  $('desktop-updates-heading').textContent = publicUpdates ? 'Desktop Updates' : 'TPR Updates';
  $('choose-tpr-updates').hidden = publicUpdates || !state?.windowsServiceAvailable;
  $('choose-tpr-updates').disabled = busy || managed || running || serviceUnavailable;
  $('open-tpr-updates').title = state?.updatesDirectory || state?.publicUpdatesDirectory || '';
  $('open-tpr-updates').textContent = publicUpdates ? 'Open Desktop Updates Folder' : 'Open TPR Updates Folder';
  $('public-updates-help').hidden = !publicUpdates;
  $('use-bundled-key').hidden = publicUpdates;
  $('github-token-help').textContent = publicUpdates
    ? 'A read-only token is optional and increases the GitHub rate limit.'
    : 'Use a TPR repository token with read-only Contents access.';
  $('github-auto-pull-label').textContent = publicUpdates
    ? 'Automatically Download Total Telemetry Desktop Releases'
    : 'Automatically Download TPR Desktop Releases';
  for (const id of ['github-update-status', 'server-release-status']) {
    $(id).parentElement.hidden = $('tpr-updates').hidden;
  }
  renderServerRelease();
  $('start').disabled = busy || !state || running || serviceUnavailable || managed && serviceStatus !== 'stopped';
  $('stop').disabled = busy || !running && serviceStatus !== 'paused';
  $('open-trophy-discord').disabled = managed || busy;
  for (const id of ['address','address-text','copy-address','copy-key','copy-owner']) $(id).disabled = !running || managed && !state.migratedService;
  const address = $('address');
  const addressText = $('address-text');
  const current = address.value;
  const https = state?.httpsEnabled && state?.caddyAvailable;
  const port = https ? 443 : state?.port;
  const hosts = !state ? [] : https ? [state.httpsHostname] : state.scope === 'network'
    ? [...new Set([state.advertisedAddress, ...state.addresses].filter(Boolean))] : ['127.0.0.1'];
  address.replaceChildren(...hosts.map(host => new Option(host + ':' + port, host)));
  if (hosts.includes(current)) address.value = current;
  const hasChoices = hosts.length > 1;
  address.hidden = !hasChoices;
  addressText.hidden = hasChoices;
  addressText.value = address.selectedOptions[0]?.text ?? '';
  $('address-label').htmlFor = hasChoices ? address.id : addressText.id;
}

function lmuMinimumVersion(raw) {
  if (!raw) return '';
  const packed = /^(\d+)\.(\d)(\d{2,3})$/.exec(raw);
  const parts = packed ? [packed[1],packed[2],...packed[3].replace(/0+$/, '')] : raw.split('.');
  while (parts.length < 4) parts.push('0');
  return parts.join('.');
}

function lmuMinimumVersionValue(version) {
  return version.replace(/^(\d+)\.(\d)\.(\d)\.(\d)$/,'$1.$2$3$4');
}

function renderLmuVersionOptions(versions, selected) {
  const select = $('minimum-game-version');
  const minimum = lmuMinimumVersion(selected);
  const values = [...new Set([...versions.map(lmuMinimumVersion),minimum].filter(Boolean))];
  select.replaceChildren(new Option('No minimum',''),
    ...values.map(version => new Option(version,lmuMinimumVersionValue(version))));
  select.value = lmuMinimumVersionValue(minimum);
}

function loadRecordCutoffs({minimumGameVersion,minimumEvoRecordDate}) {
  renderLmuVersionOptions(lmuGameVersions,minimumGameVersion ?? '');
  $('minimum-evo-record-date').value = minimumEvoRecordDate ?? '';
}

function loadSettings() {
  $('port').value = state.port;
  $('https-settings').hidden = !state.caddyAvailable;
  $('enable-https').checked = state.httpsEnabled && state.caddyAvailable;
  $('https-hostname').value = state.httpsHostname ?? '';
  renderConnectionMode();
  loadRecordCutoffs(state.serviceRecordCutoffs || state);
  $('scope').value = state.scope;
  $('directory').value = state.directory;
  $('key').value = state.key;
  $('owner-password').value = state.ownerPassword;
}

async function changeServer(action, success, label) {
  if (busy) return;
  busy = true;
  actionLabel = label;
  const wasManaged = state?.windowsServiceInstalled;
  showMessage('');
  render();
  try {
    const next = await action();
    if (!next) return;
    state = next;
    if (wasManaged && !state.windowsServiceInstalled) loadSettings();
    showMessage(typeof success === 'function' ? success(next) : success);
    void refreshRecordSummary();
  } catch (error) {
    showMessage(error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''), true);
    try {
      state = await communityHost.state();
      if (wasManaged && !state.windowsServiceInstalled) loadSettings();
    } catch {}
  } finally {
    busy = false;
    render();
  }
}

function renderConnectionMode() {
  const enabled = $('enable-https').checked;
  $('https-hostname').disabled = !enabled;
  $('scope').disabled = enabled;
  $('listen-on').hidden = enabled;
  $('caddy-connections').hidden = !enabled;
  const port = $('port');
  $('caddy-ports').textContent = 'Clients connect over HTTPS on port 443. ' +
    (port.checkValidity() && port.value ? 'Port ' + port.valueAsNumber + ' is used locally.' : 'The server port is used locally.');
}
$('enable-https').onchange = renderConnectionMode;
$('port').oninput = renderConnectionMode;
communityHost.onProxyExit?.(async message => {
  state = await communityHost.state();
  render();
  showMessage('Caddy stopped. ' + message,true);
});
function serverFormSettings() {
  return {port:$('port').valueAsNumber,scope:$('scope').value,directory:$('directory').value,key:$('key').value,
    ownerPassword:$('owner-password').value,minimumGameVersion:$('minimum-game-version').value,
    minimumEvoRecordDate:$('minimum-evo-record-date').value,httpsEnabled:$('enable-https').checked,
    httpsHostname:$('https-hostname').value};
}

$('server-form').onsubmit = event => {
  event.preventDefault();
  const options = serverFormSettings();
  void changeServer(() => communityHost.start(options),'Community connections are ready.','Starting…');
};
$('save-service-cutoffs').onclick = () => {
  const minimumGameVersion = $('minimum-game-version').value;
  const minimumEvoRecordDate = $('minimum-evo-record-date').value;
  void changeServer(() => communityHost.saveServiceCutoffs({minimumGameVersion,minimumEvoRecordDate}),
    'Record cutoffs saved. They apply when the service starts.','Saving…');
};
$('install-windows-service').onclick = () => {
  if (!$('server-form').reportValidity()) return;
  const options = serverFormSettings();
  void changeServer(() => communityHost.installWindowsService(options),'Windows service installed and running.','Service Setup…');
};
$('reinstall-windows-service').onclick = () => {
  void changeServer(() => communityHost.reinstallWindowsService(),'Windows service reinstalled and running.','Reinstalling…');
};
$('uninstall-windows-service').onclick = () => {
  void changeServer(() => communityHost.uninstallWindowsService(),state => state.running
    ? 'Windows service removed. Desktop hosting is running.'
    : 'Windows service removed. Use Start Server to host from the dashboard.','Uninstalling…');
};
$('check-service-connection').onclick = async () => {
  if (busy || checkingConnection) return;
  checkingConnection = true;
  render();
  try {
    const result = await communityHost.checkServiceConnection();
    if (result) showMessage(result);
  } catch (error) {
    showMessage(error.message.replace(/^Error invoking remote method '[^']+': Error: /,''),true);
  } finally {
    checkingConnection = false;
    render();
  }
};
$('choose-tpr-updates').onclick = async () => {
  try {
    state = await communityHost.chooseUpdates();
    render();
  } catch (error) {
    showMessage(error.message,true);
  }
};
$('open-tpr-updates').onclick = async () => {
  try {
    await communityHost.openUpdates();
  } catch (error) {
    showMessage(error.message,true);
  }
};
function renderServerRelease() {
  const version = githubUpdate?.serverRelease;
  const disabled = !version || githubUpdate.busy;
  const serviceInstalled = Boolean(state?.windowsServiceAvailable && state?.windowsServiceInstalled);
  $('open-server-download').hidden = $('install-server-update').hidden = serviceInstalled;
  $('update-windows-service').hidden = !serviceInstalled;
  $('open-server-download').disabled = $('install-server-update').disabled = disabled;
  $('update-windows-service').disabled = disabled || busy;
  const available = version && (serviceInstalled
    ? 'Server ' + version + ' is available for the app and Windows service.'
    : 'Server ' + version + ' is available as a ZIP download.');
  $('server-release-status').textContent = githubUpdate?.serverDownloadStatus || available || 'No server update available.';
}

function renderGithubUpdates(update, refreshSettings = false) {
  githubUpdate = update;
  renderServerRelease();
  if (refreshSettings) $('github-auto-pull').checked = update.enabled;
  $('github-token').placeholder = update.configured ? 'Token Saved' : '';
  $('check-github-updates').disabled = !update.canCheck || update.busy;
  $('remove-github-token').disabled = !update.configured;
  $('github-update-status').textContent = update.status ||
    (update.enabled ? 'Checking every five minutes while the server app is open.' : 'Automatic downloads are off.');
}

async function saveGithubUpdates(remove = false) {
  const input = $('github-token');
  $('save-github-updates').disabled = true;
  $('remove-github-token').disabled = true;
  try {
    const update = await communityHost.saveGithubUpdates({
      enabled:(!remove || Boolean(state?.publicUpdatesDirectory)) && $('github-auto-pull').checked, token:remove ? '' : input.value.trim(), remove
    });
    input.value = '';
    renderGithubUpdates(update,true);
  } catch (error) {
    $('github-update-status').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /,'');
    $('remove-github-token').disabled = !(await communityHost.githubState()).configured;
  } finally {
    $('save-github-updates').disabled = false;
  }
}

communityHost.onGithubStatus(update => renderGithubUpdates(update));
$('github-updates-form').onsubmit = event => {
  event.preventDefault();
  void saveGithubUpdates();
};
$('remove-github-token').onclick = () => saveGithubUpdates(true);
$('check-github-updates').onclick = () => communityHost.checkGithubUpdates();
for (const [id,action] of [['open-server-download','downloadServer'],['install-server-update','installServer'],['update-windows-service','updateWindowsService']]) {
  $(id).onclick = async () => {
    try {
      await communityHost[action]();
    } catch (error) {
      showMessage(error.message,true);
    }
  };
}
$('stop').onclick = () => changeServer(() => communityHost.stop(),'Server stopped.','Stopping…');
$('choose').onclick = async () => {
  try {
    const directory = await communityHost.chooseDirectory($('directory').value);
    if (directory && !$('server-settings').disabled) $('directory').value = directory;
  } catch (error) {
    showMessage(error.message, true);
  }
};
for (const [field, show, generate] of [['key','reveal','generate'],['owner-password','reveal-owner','generate-owner']]) {
  $(show).onclick = () => {
    const reveal = $(field).type === 'password';
    $(field).type = reveal ? 'text' : 'password';
    $(show).textContent = reveal ? 'Hide' : 'Show';
    $(show).setAttribute('aria-pressed', String(reveal));
  };
  $(generate).onclick = async () => {
    const key = await communityHost.generateKey();
    if (!$('server-settings').disabled) $(field).value = key;
  };
}
$('use-bundled-key').onclick = async () => {
  const key = await communityHost.bundledKey();
  if (!$('server-settings').disabled) $('key').value = key;
};
$('copy-address').onclick = async () => {
  await communityHost.copy($('address').value);
  showMessage(state.httpsEnabled ? 'Host copied. Use HTTPS on port 443.' : 'Host copied. Use port ' + state.port + '.');
};
$('copy-key').onclick = async () => {
  await communityHost.copy(state.key);
  showMessage('Shared access key copied.');
};
$('copy-owner').onclick = async () => {
  await communityHost.copy(state.ownerPassword);
  showMessage('Owner password copied.');
};
let lastSummary;
let summaryRequest = 0;
$('activity-game').onchange = () => {
  const evo = $('activity-game').value === 'evo';
  lastSummary = undefined;
  $('minimum-lmu-label').hidden = evo;
  $('minimum-evo-label').hidden = !evo;
  for (const id of ['shared-record-count','shared-telemetry-count','shared-setup-count']) $(id).textContent = '—';
  $('shared-drivers').replaceChildren();
  void refreshRecordSummary();
};
async function refreshRecordSummary() {
  const game = $('activity-game').value;
  const request = ++summaryRequest;
  try {
    const {records,telemetry,setups,drivers,gameVersions = []} = await communityHost.recordSummary(game);
    if (request !== summaryRequest) return;
    const current = JSON.stringify([game,records,telemetry,setups,drivers,gameVersions]);
    if (lastSummary === current) return;
    lastSummary = current;
    if (game === 'lmu') {
      lmuGameVersions = gameVersions;
      renderLmuVersionOptions(lmuGameVersions,$('minimum-game-version').value);
    }
    $('shared-record-count').textContent = records.toLocaleString();
    $('shared-telemetry-count').textContent = telemetry.toLocaleString();
    $('shared-setup-count').textContent = setups.toLocaleString();
    $('shared-drivers').replaceChildren(...(drivers.length ? drivers : [{name:'No shares yet'}]).map(({name,records,telemetry,setups}) => {
      const item = document.createElement('li');
      const driver = document.createElement('span');
      driver.textContent = name;
      driver.title = name;
      item.append(driver);
      for (const [count,label] of [[telemetry,'telemetry files'],[records,'records'],[setups,'setups']]) {
        if (!Number.isFinite(count)) continue;
        const total = document.createElement('strong');
        total.textContent = count.toLocaleString();
        total.setAttribute('aria-label',count + ' ' + label);
        item.append(total);
      }
      return item;
    }));
  } catch {
    if (request !== summaryRequest) return;
    lastSummary = undefined;
    $('shared-record-count').textContent = '—';
    $('shared-telemetry-count').textContent = '—';
    $('shared-setup-count').textContent = '—';
    const item = document.createElement('li');
    item.textContent = 'Could not read shared activity';
    $('shared-drivers').replaceChildren(item);
  }
}

const initialRender = (async () => {
  try {
    state = await communityHost.state();
    loadSettings();
    if (state.updatesDirectory || state.publicUpdatesDirectory) renderGithubUpdates(await communityHost.githubState(),true);
  } catch (error) {
    showMessage(error.message, true);
  }
  render();
  void refreshRecordSummary();
  setInterval(refreshRecordSummary,30_000);
  if (state?.windowsServiceAvailable || state?.windowsServiceStatus === 'unavailable') {
    let checking = false;
    setInterval(async () => {
      if (busy || checking || checkingConnection) return;
      checking = true;
      try {
        const next = await communityHost.state();
        if (!busy && next.windowsServiceStatus !== state.windowsServiceStatus) {
          state = next;
          render();
        }
      } catch {
        // The next automatic check can recover from a transient Windows error.
      } finally {
        checking = false;
      }
    },2500);
  }
})();

void initialRender.then(() => {
  const main = document.querySelector('main');
  let previousHeight = Math.ceil(main.getBoundingClientRect().height);
  new ResizeObserver(() => {
    const height = Math.ceil(main.getBoundingClientRect().height);
    if (height > previousHeight && height > innerHeight) {
      void communityHost.fitContent(height).catch(error => console.error('Could not fit the Community Server window:',error));
    }
    previousHeight = height;
  }).observe(main,{box:'border-box'});
});

const trophyDiscordDialog = $('trophy-discord');
const trophyDiscordOptions = $('trophy-discord-options');
const trophyDiscordWebhook = $('trophy-discord-webhook');
const trophyDiscordStatus = $('trophy-discord-status');

function renderTrophyDiscord({configured,bundled,events,eventTypes,status}) {
  trophyDiscordWebhook.value = '';
  trophyDiscordWebhook.placeholder = bundled ? 'TPR preset webhook in use' : configured ? 'Webhook saved' : 'No webhook saved';
  $('remove-trophy-discord').disabled = !configured;
  for (const label of trophyDiscordOptions.querySelectorAll('label')) label.remove();
  for (const [type,title] of Object.entries(eventTypes)) {
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    label.className = 'https-option';
    checkbox.type = 'checkbox';
    checkbox.value = type;
    checkbox.checked = events.includes(type);
    label.append(checkbox,title);
    trophyDiscordOptions.append(label);
  }
  trophyDiscordStatus.textContent = status || (events.length ? 'Trophy activity posting is enabled.' : 'Trophy activity posting is off.');
}

$('open-trophy-discord').onclick = async () => {
  try {
    renderTrophyDiscord(await communityHost.trophyDiscordState());
    trophyDiscordDialog.showModal();
  } catch (error) {
    showMessage(error.message,true);
  }
};
trophyDiscordDialog.addEventListener('close', () => { trophyDiscordWebhook.value = ''; });
async function saveTrophyDiscord(remove = false) {
  const save = $('save-trophy-discord');
  const removeButton = $('remove-trophy-discord');
  const wasConfigured = !removeButton.disabled;
  save.disabled = removeButton.disabled = true;
  try {
    const events = [...trophyDiscordOptions.querySelectorAll('input:checked')].map(input => input.value);
    renderTrophyDiscord(await communityHost.saveTrophyDiscord({events,webhook:trophyDiscordWebhook.value.trim(),remove}));
  } catch (error) {
    removeButton.disabled = !wasConfigured;
    trophyDiscordStatus.textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /,'');
  } finally {
    save.disabled = false;
  }
}
$('trophy-discord-form').onsubmit = event => {
  event.preventDefault();
  void saveTrophyDiscord();
};
$('remove-trophy-discord').onclick = () => saveTrophyDiscord(true);
