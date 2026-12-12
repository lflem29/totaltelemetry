'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright');
const { setTimeout: delay } = require('node:timers/promises');

async function unusedPort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}

async function main() {
  const exe = process.env.TT_RELEASE_EXE;
  const server = process.env.APP_KIND === 'server';
  const version = server ? '1.5.010' : '1.5.0';
  const tpr = process.env.EDITION === 'tpr';
  const packageFile = path.join(path.dirname(exe), 'resources', 'app', 'package.json');
  const manifest = JSON.parse(await fs.readFile(packageFile, 'utf8'));
  assert.equal(manifest.version, version);
  assert.equal(manifest.productName, path.basename(exe, '.exe'));
  assert.equal(Boolean(manifest.communityDefaults?.key), tpr);
  if (server) assert.equal(Boolean(manifest.defaultTrophyDiscordWebhook), tpr);

  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'tt-release-140-'));
  const port = await unusedPort();
  let app;
  try {
    if (server) {
      await fs.writeFile(path.join(profile, 'server-settings.json'), JSON.stringify({
        port, scope: 'local', directory: path.join(profile, 'storage'), httpsEnabled: false,
        minimumGameVersion: '1.400',
      }));
    } else {
      const telemetry = path.join(profile, 'Telemetry');
      const results = path.join(profile, 'Results');
      await Promise.all([fs.mkdir(telemetry), fs.mkdir(results)]);
      await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({
        telemetry, results, sessionRowAction: 'results', telemetryReminderSeen: true, welcomeV13Seen: true,
        colourSchemePromptVersion: '1.5.0', autoUploadFastestTelemetryPromptSeen: true,
        shareTrackRecords: false, autoLoadTelemetry: false, autoUploadFastestTelemetry: false,
        communityServer: {host: '127.0.0.1', port: 1, https: false}, tprHttpsDefaultsApplied: true,
      }));
    }
    app = await electron.launch({
      executablePath: exe, args: ['--disable-gpu', '--user-data-dir=' + profile],
      timeout: 45_000,
    });
    assert.deepEqual(await app.evaluate(({app})=>[app.isPackaged, app.getVersion()]), [true, version]);
    const page = await app.firstWindow();
    page.setDefaultTimeout(20_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (server) {
      await page.locator('#start:enabled').waitFor();
      assert.equal(await page.locator('#server-version').textContent(), 'v' + version);
      const minimum = page.locator('#minimum-game-version');
      assert.equal(await minimum.inputValue(),'1.400');
      assert.equal(await minimum.locator('option:checked').textContent(),'1.4.0.0');
      const key = 'isolated-windows-smoke-access-key';
      await page.locator('#key').fill(key);
      await page.locator('#owner-password').fill('isolated-windows-smoke-owner-password');
      await page.locator('#start').click();
      await page.locator('#server-state[data-state="running"]').waitFor();
      const catalog = await fetch('http://127.0.0.1:' + port + '/v1/setups', {
        headers: {Authorization: 'Bearer ' + key}, signal: AbortSignal.timeout(10_000),
      });
      assert.equal(catalog.status, 200);
      assert.equal((await catalog.json()).total, 0);
      const evoCatalog = await fetch('http://127.0.0.1:' + port + '/v1/evo/setups', {
        headers: {Authorization: 'Bearer ' + key}, signal: AbortSignal.timeout(10_000),
      });
      assert.equal(evoCatalog.status, 200);
      assert.equal((await evoCatalog.json()).total, 0);
      const evoLaps = await fetch('http://127.0.0.1:' + port + '/v1/evo/laps?page=1', {
        headers: {Authorization: 'Bearer ' + key}, signal: AbortSignal.timeout(10_000),
      });
      assert.equal(evoLaps.status, 200);
      assert.equal((await evoLaps.json()).total, 0);
      const trackRecords = await fetch('http://127.0.0.1:' + port + '/v1/track-records', {
        headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(10_000),
      });
      assert.equal(trackRecords.status,200);
      const capabilities = await trackRecords.json();
      assert.equal(capabilities.recordSessionMode,true);
      assert.equal(capabilities.communityLapSessionMode,true);
      const policy = await fetch('http://127.0.0.1:' + port + '/v1/track-records', {
        method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
        body:JSON.stringify({client:null,records:[]}),signal:AbortSignal.timeout(10_000),
      });
      assert.equal(policy.status,200);
      assert.equal((await policy.json()).minimumGameVersion,'1.400');
      const lapModes = await fetch('http://127.0.0.1:' + port + '/v1/laps/session-modes', {
        method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
        body:JSON.stringify({ids:[]}),signal:AbortSignal.timeout(10_000),
      });
      assert.equal(lapModes.status,200);
      assert.deepEqual(await lapModes.json(),{modes:[]});
      const evoRecords = await fetch('http://127.0.0.1:' + port + '/v1/evo/track-records', {
        method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
        body:JSON.stringify({client:null,records:[]}),signal:AbortSignal.timeout(10_000),
      });
      assert.equal(evoRecords.status,200);
      assert.deepEqual((await evoRecords.json()).records,[]);
      assert.equal(await page.title(),'Total Telemetry Community Server');
      assert.ok((await page.locator('h1').innerText()).startsWith('Total Telemetry Community Server'+' '));
      const updates = await fetch('http://127.0.0.1:' + port + '/v1/public-updates', {
        headers:{Authorization:'Bearer ' + key}, signal:AbortSignal.timeout(10_000)
      });
      assert.deepEqual(await updates.json(),{update:null,serverVersion:version});
      await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
      const close = page.getByRole('dialog',{name:'Stop Hosting and Close?'});
      await close.waitFor();
      await close.getByRole('button',{name:'Keep Running'}).click();
      await close.waitFor({state:'hidden'});
      await page.locator('#server-state[data-state="running"]').waitFor();
      await page.locator('#stop').click();
      await page.locator('#start:enabled').waitFor();
      await assert.rejects(fetch('http://127.0.0.1:' + port + '/v1/setups'));
    } else {
      await page.waitForFunction(expected => document.title === expected,'Total Telemetry · v1.5.0');
      assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getTitle()),'Total Telemetry · v1.5.0');
      assert.equal(await page.locator('#app-version').isVisible(),false);
      const updateSettings = await page.evaluate(() => lmu.settings());
      assert.equal(updateSettings.appVersion,version);
      assert.equal(Boolean(updateSettings.evoBetaBuild),!tpr);
      assert.deepEqual(updateSettings.enabledGames,tpr ? ['lmu'] : ['lmu','evo']);
      assert.equal(updateSettings.desktopUpdateSource,'community');
      await assert.rejects(page.evaluate(() => lmu.save({enabledGames:[]})), /Choose at least one/);
      await page.locator('#setups-tab').waitFor();
      await page.locator('#viewer-tab').waitFor();
      await page.emulateMedia({reducedMotion:'no-preference'});
      const pauseStyles = await page.evaluate(() => {
        const badge = $('server-connection');
        const main = document.querySelector('main');
        const filter = () => getComputedStyle(main).filter;
        const savedFocus = windowFocus;
        const savedBackground = settings.allowBackgroundActivity;
        const savedFade = settings.greyscaleWhenPaused;
        try {
          windowFocus = 'background';
          settings.allowBackgroundActivity = false;
          renderServerStatus();
          const defaultState = [badge.dataset.state,filter(),$('greyscale-when-paused').checked];
          settings.greyscaleWhenPaused = true;
          applyPausedAppearance();
          filter();
          const fade = main.getAnimations().find(animation => animation.transitionProperty === 'filter');
          const duration = fade.effect.getTiming().duration;
          fade.pause();
          fade.currentTime = 1000;
          const midpoint = filter();
          fade.finish();
          const paused = [filter(),getComputedStyle(badge).filter,getComputedStyle(badge.querySelector('.server-sync-icon')).color];
          windowFocus = 'main';
          renderServerStatus();
          return {defaultState,duration,midpoint,paused,resumed:filter()};
        } finally {
          windowFocus = savedFocus;
          settings.allowBackgroundActivity = savedBackground;
          settings.greyscaleWhenPaused = savedFade;
          applyPausedAppearance();
          renderServerStatus();
        }
      });
      assert.deepEqual(pauseStyles,{defaultState:['paused','none',false],duration:2000,midpoint:'grayscale(0.5)',
        paused:['grayscale(1)','none','rgb(255, 206, 64)'],resumed:'none'});
      assert.equal(await page.locator('#library .loaded-sessions > div').count(),3);
      assert.equal(await page.locator('#fastest-shared-lap dt').textContent(),'Suggested Reference Lap');
      assert.equal(await page.locator('#event-show-race-chat').textContent(),'Race Chat');
      assert.equal(await page.locator('#compare-sessions').textContent(),'Compare Sessions');
      await page.locator('#settings-button').click();
      assert.equal(await page.locator('#show-all-tooltips').isChecked(),false);
      await page.getByRole('tab',{name:'General',exact:true}).click();
      await page.locator('#session-row-action').waitFor();
      assert.equal(await page.locator('#session-row-action option').count(),3);
      assert.equal(await page.locator('#session-row-action').inputValue(),'load');
      await page.locator('#auto-load-telemetry').waitFor();
      await page.locator('#settings-tabs').evaluate(el=>el.closest('dialog').close());
      await page.evaluate(() => {
        selected={path:'smoke-fixture',laps:[]};
        settings.telemetryBookmarks=[{scope:'session',path:'smoke-fixture',note:'Test note'}];
        $('library').hidden=true;
        $('viewer').hidden=false;
        showTelemetrySidebar('bookmarks');
      });
      const remove = page.getByRole('button',{name:'Delete note · Whole Session'});
      const confirm = page.getByRole('dialog',{name:'Delete Telemetry Note?'});
      await remove.click();
      await confirm.waitFor();
      await page.keyboard.press('Escape');
      await confirm.waitFor({state:'hidden'});
      await remove.click();
      await confirm.getByRole('button',{name:'Delete Note'}).click();
      await remove.waitFor({state:'hidden'});
      await page.locator('#show-track-view').click();
      await page.locator('#track-camera-mode').focus();
      await page.keyboard.press('Home');
      assert.equal(await page.locator('#track-camera-mode').inputValue(),'follow');
      await page.locator('#show-telemetry-channels').click();
      const presets = await page.evaluate(() => {
        const preset=$('preset');
        const values=Object.keys(builtIn).slice(0,2).map(key=>'builtin:'+key);
        preset.replaceChildren(...values.map(value=>new Option(value,value)));
        preset.disabled=false;
        return values;
      });
      await page.locator('#preset').focus();
      await page.keyboard.press('End');
      assert.equal(await page.locator('#preset').inputValue(),presets[1]);
      const fixture = path.join(profile,'EVO smoke recording.csv');
      await fs.writeFile(fixture,'Venue,Road Atlanta\nVehicle,BMW M4 GT3 Evo\nTime,Speed,Throttle\ns,km/h,%\n0,100,30\n1,140,70\n2,170,100\n');
      await app.evaluate(({dialog},filePath) => {
        dialog.showOpenDialog = async () => ({canceled:false,filePaths:[filePath]});
      },fixture);
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-system').click();
      assert.equal(await page.getByRole('checkbox',{name:'Enable Assetto Corsa EVO (Beta)'}).isChecked(),true);
      await page.locator('#enable-evo').uncheck();
      await page.waitForFunction(() => !gameEnabled('evo'));
      assert.equal(await page.locator('#enable-lmu').isDisabled(),true);
      assert.equal(await page.locator('#launch-game').inputValue(),'lmu');
      await page.locator('#enable-evo').check();
      await page.waitForFunction(() => gameEnabled('evo'));
      await page.locator('#folders').evaluate(dialog => dialog.close());
      await page.locator('#game-selector summary').click();
      await page.locator('#switch-evo').click();
      await page.locator('[data-evo-tab=telemetry]').click();
      const emptyTelemetry = page.locator('#viewer-empty');
      await emptyTelemetry.waitFor();
      assert.match(await emptyTelemetry.innerText(),/No Session Loaded/);
      assert.equal(await emptyTelemetry.getByRole('button').count(),1);
      await emptyTelemetry.getByRole('button',{name:'Open a Recent Session'}).click();
      await page.locator('#evo-sessions-title[aria-selected=true]').waitFor();
      await page.locator('#evo-imported-title').click();
      await page.locator('#import-evo-lap').click();
      const imported = page.locator('#evo-imported-rows tr').first();
      await imported.waitFor();
      assert.deepEqual(await page.locator('#evo-imported-table th').allTextContents(),
        (await page.locator('#imported-laps-table th').allTextContents()).filter(label => label !== 'Game Version'));
      assert.equal(await imported.getByRole('button',{name:/Delete This Lap from My Database/}).count(),1);
      await page.locator('#evo-sessions-title').click();
      await page.locator('#evo-session-rows tr').waitFor();
      await page.locator('#evo-session-filters select[name=track]').selectOption('Road Atlanta');
      assert.equal(await page.locator('#evo-session-rows tr').count(),1);
      await page.locator('#evo-session-rows').getByRole('button',{name:/Session Data for/}).click();
      const sessionData = page.getByRole('dialog',{name:'Session Data'});
      await sessionData.waitFor();
      assert.match(await sessionData.innerText(),/MoTeC recording/);
      await sessionData.getByRole('button',{name:'Close'}).click();
      await sessionData.waitFor({state:'hidden'});
      assert.equal(await page.locator('#session-wrap thead th').nth(5).textContent(),'Laps');
      await page.locator('#evo-session-rows').getByRole('button',{name:'Open Telemetry'}).click();
      await page.waitForFunction(() => ready && selected?.evoId && primary?.channels['Ground Speed'] && primary?.channels['Throttle Pos']);
      assert.equal(await page.locator('#viewer').isVisible(),true);
      await page.waitForFunction(() => evoSummaryRead?.data?.Speed?.laps['0']);
      assert.equal(await page.locator('#session-charts .summary-chart').filter({hasText:'Top Speed'})
        .locator('.summary-chart-empty').count(),0);
      await page.locator('[data-evo-tab=sessions]').click();
      assert.match(await page.locator('#evo-loaded-session').innerText(),/Road Atlanta/);
      const resultsFixture = path.join(profile,'261203-1400_Practice.sessionresults.json');
      await fs.writeFile(resultsFixture,JSON.stringify({track:'Road Atlanta',layout:'GP',session:'Practice',drivers:[
        {position:0,driver_name:'Example',driver_surname:'Driver',car_name:'BMW M4 GT3 Evo',laps:3,best_lap:'1:20.097',splits:['19.900','32.000','28.197']}
      ]}));
      await app.evaluate(({dialog},filePath) => {
        dialog.showOpenDialog = async () => ({canceled:false,filePaths:[filePath]});
      },resultsFixture);
      await page.locator('[data-evo-tab=results]').click();
      await page.locator('#event-results-empty').waitFor();
      await page.locator('#results-open-recent').click();
      await page.locator('#evo-imported-title').click();
      await page.locator('#import-evo-lap').click();
      await page.locator('#evo-results-rows tr').waitFor();
      assert.match(await page.locator('#evo-results-title').innerText(),/Road Atlanta/);
      assert.match(await page.locator('#evo-results-rows').innerText(),/Example Driver/);
      assert.equal(await page.locator('#evo-results-telemetry').isVisible(),false);
      await page.locator('#evo-clear-results').click();
      assert.equal(await page.locator('#evo-results-table').isVisible(),false);
      await page.locator('#game-selector summary').click();
      await page.locator('#switch-lmu').click();
      await page.locator('#library-tab').waitFor();
      await app.evaluate(() => {
        const original = globalThis.fetch;
        globalThis.fetch = (url,options) => String(url) === 'https://api.github.com/repos/lflem29/totaltelemetry/releases/latest'
          ? Promise.resolve(Response.json({tag_name:'v1.5.1',assets:[
            {name:'Total-Telemetry-1.5.1-Setup.exe',state:'uploaded',size:42,digest:'sha256:'+'a'.repeat(64)}
          ]})) : original(url,options);
      });
      await page.evaluate(async () => {
        const saved = await lmu.save({desktopUpdateSource:'github'});
        settings.desktopUpdateSource = saved.desktopUpdateSource;
        await checkTprUpdate(true);
      });
      assert.match(await page.locator('#tpr-update-status').innerText(),/Total Telemetry 1.5.1 is ready to download/);
      await delay(400);
    }
    assert.deepEqual(errors, []);
    console.log(manifest.productName + ' ' + version + ' passed its packaged Windows smoke test.');
  } finally {
    if (app) await app.close();
    await fs.rm(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
