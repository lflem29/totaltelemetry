'use strict';

const $ = id => document.getElementById(id);
let state, githubUpdate, busy = false;

function showMessage(text, error = false) {
  $('message').textContent = text;
  $('message').classList.toggle('error', error);
}

function render() {
  const running = Boolean(state?.running);
  $('server-version').textContent = state?.version ? 'v' + state.version : '';
  $('server-state').textContent = !state ? 'Unavailable' : running ? 'Running' : 'Stopped';
  $('server-state').classList.toggle('running', running);
  $('server-settings').disabled = busy || !state || running;
  $('tpr-updates').hidden = !state?.updatesDirectory;
  renderServerRelease();
  $('start').disabled = busy || !state || running;
  $('stop').disabled = busy || !running;
  for (const id of ['address','copy-address','copy-key','copy-owner']) $(id).disabled = !running;
  const address = $('address');
  const current = address.value;
  const https = state?.httpsEnabled && state?.caddyAvailable;
  const port = https ? 443 : state?.port;
  const hosts = https ? [state.httpsHostname] : state?.scope === 'network'
    ? [...new Set([state.advertisedAddress, ...state.addresses])] : ['127.0.0.1'];
  address.replaceChildren(...hosts.map(host => new Option(host + ':' + port, host)));
  if (hosts.includes(current)) address.value = current;
}

function loadSettings() {
  $('port').value = state.port;
  $('https-settings').hidden = !state.caddyAvailable;
  $('enable-https').checked = state.httpsEnabled && state.caddyAvailable;
  $('https-hostname').value = state.httpsHostname ?? '';
  renderConnectionMode();
  $('minimum-game-version').value = state.minimumGameVersion ?? '';
  $('scope').value = state.scope;
  $('directory').value = state.directory;
  $('key').value = state.key;
  $('owner-password').value = state.ownerPassword;
}

async function changeServer(action, success) {
  if (busy) return;
  busy = true;
  showMessage('');
  render();
  try {
    state = await action();
    showMessage(success);
    void refreshRecordSummary();
  } catch (error) {
    showMessage(error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''), true);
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
$('server-form').onsubmit = event => {
  event.preventDefault();
  const options = {port:$('port').valueAsNumber, scope:$('scope').value, directory:$('directory').value, key:$('key').value, ownerPassword:$('owner-password').value, minimumGameVersion:$('minimum-game-version').value,
    httpsEnabled:$('enable-https').checked, httpsHostname:$('https-hostname').value};
  void changeServer(() => communityHost.start(options), 'Ready to share laps.');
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
  $('open-server-download').disabled = !version;
  $('server-release-status').textContent = version ? 'Server ' + version + ' is available as a ZIP download.' :
    'No server update available.';
}

function renderGithubUpdates(update, refreshSettings = false) {
  githubUpdate = update;
  renderServerRelease();
  if (refreshSettings) $('github-auto-pull').checked = update.enabled;
  $('github-token').placeholder = update.configured ? 'Token Saved' : '';
  $('check-github-updates').disabled = !update.configured || update.busy;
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
      enabled:!remove && $('github-auto-pull').checked, token:remove ? '' : input.value.trim(), remove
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
$('open-server-download').onclick = async () => {
  try {
    await communityHost.openServerDownload();
  } catch (error) {
    showMessage(error.message,true);
  }
};
$('stop').onclick = () => changeServer(() => communityHost.stop(), 'Server stopped.');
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
  showMessage(state.httpsEnabled ? 'Address copied. Use HTTPS on port 443.' : 'Address copied. Use port ' + state.port + '.');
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
async function refreshRecordSummary() {
  try {
    const {records,telemetry,drivers} = await communityHost.recordSummary();
    const current = JSON.stringify([records,telemetry,drivers]);
    if (lastSummary === current) return;
    lastSummary = current;
    $('shared-record-count').textContent = records.toLocaleString();
    $('shared-telemetry-count').textContent = telemetry.toLocaleString();
    $('shared-drivers').replaceChildren(...(drivers.length ? drivers : [{name:'No drivers yet'}]).map(({name,records,telemetry}) => {
      const item = document.createElement('li');
      const driver = document.createElement('span');
      driver.textContent = name;
      driver.title = name;
      item.append(driver);
      for (const [count,label] of [[telemetry,'telemetry files'],[records,'records']]) {
        if (!Number.isFinite(count)) continue;
        const total = document.createElement('strong');
        total.textContent = count.toLocaleString();
        total.setAttribute('aria-label',count + ' ' + label);
        item.append(total);
      }
      return item;
    }));
  } catch {
    lastSummary = undefined;
    $('shared-record-count').textContent = '—';
    $('shared-telemetry-count').textContent = '—';
    const item = document.createElement('li');
    item.textContent = 'Could not read shared records';
    $('shared-drivers').replaceChildren(item);
  }
}

const initialRender = (async () => {
  try {
    state = await communityHost.state();
    loadSettings();
    if (state.updatesDirectory) renderGithubUpdates(await communityHost.githubState(),true);
  } catch (error) {
    showMessage(error.message, true);
  }
  render();
  void refreshRecordSummary();
  setInterval(refreshRecordSummary,30_000);
})();

const trophyDiscordDialog = $('trophy-discord');
const trophyDiscordOptions = $('trophy-discord-options');
const trophyDiscordWebhook = $('trophy-discord-webhook');
const trophyDiscordStatus = $('trophy-discord-status');

function renderTrophyDiscord({configured,events,eventTypes,status}) {
  trophyDiscordWebhook.value = '';
  trophyDiscordWebhook.placeholder = configured ? 'Webhook saved' : 'No webhook saved';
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
