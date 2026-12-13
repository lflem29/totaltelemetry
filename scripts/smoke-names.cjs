'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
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
  const version = '1.5.115';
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
      }));
    } else {
      const telemetry = path.join(profile, 'Telemetry');
      const results = path.join(profile, 'Results');
      await Promise.all([fs.mkdir(telemetry), fs.mkdir(results)]);
      await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({
        telemetry, results, sessionRowAction: 'results', telemetryReminderSeen: true, welcomeV13Seen: true,
        autoUploadFastestTelemetryPromptSeen: true, liveMonitoringIntroSeen: true,
        greyscaleWhenPaused:true, activeColourProfile:'builtin:TRD IMSA', interfaceColourMode:'custom',
        interfaceColour:'#9c1c20', interfaceBackgroundColour:'#13171d', graphBackgroundColour:'#0b0b0b',
        shareTrackRecords: false, autoLoadTelemetry: false, autoUploadFastestTelemetry: false,
        trainingEnabled: true, analyseTrainingInBackground: true,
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
    if (!server) {
      await page.waitForFunction(() => typeof gameVersionLabel === 'function');
      const versions = await page.evaluate(() => [
        gameVersionLabel('1.4000'), gameVersionLabel('1.5010'),
        recordMeetsMinimum({gameVersion:'1.3990'},'1.400'),
        recordMeetsMinimum({gameVersion:'1.4000'},'1.400')
      ]);
      assert.deepEqual(versions,['1.4.0.0','1.5.0.1',false,true]);
      const windowMinimum = await app.evaluate(({BrowserWindow,screen}) => {
        const win = BrowserWindow.getAllWindows()[0];
        const {workArea} = screen.getDisplayMatching(win.getBounds());
        return {actual:win.getMinimumSize(), expected:[
          Math.min(workArea.width,1920),Math.min(workArea.height,1080)
        ]};
      });
      assert.deepEqual(windowMinimum.actual,windowMinimum.expected);
      const iconPath = path.join(path.dirname(exe),'total-telemetry-icon.ico');
      const iconDifference = await app.evaluate(async ({app,nativeImage},{exe,iconPath}) => {
        const actual = await app.getFileIcon(exe,{size:'normal'});
        const expected = nativeImage.createFromPath(iconPath);
        if (actual.isEmpty() || expected.isEmpty()) return null;
        const pixels = image => image.resize({width:32,height:32}).toBitmap();
        const actualPixels = pixels(actual);
        const expectedPixels = pixels(expected);
        return actualPixels.reduce((sum,value,index) => sum + Math.abs(value - expectedPixels[index]),0) / actualPixels.length;
      },{exe,iconPath});
      assert.ok(iconDifference !== null && iconDifference < 24,
        'The Windows executable icon should match the Total Telemetry shortcut icon. Mean pixel difference: ' + iconDifference);
      const recordingReminder = page.getByRole('dialog',{name:'Enable Telemetry Recording'});
      await recordingReminder.waitFor();
      await recordingReminder.getByRole('heading',{name:'Assetto Corsa EVO',exact:true}).waitFor();
      assert.match(await recordingReminder.textContent(),/For each session, manually set Telemetry Laps above zero/);
      await page.waitForFunction(() => document.querySelector('#recording-guide-evo img').naturalWidth > 0);
      await recordingReminder.getByRole('button',{name:'Got It',exact:true}).click();
      await page.waitForFunction(async () => (await lmu.settings()).evoTelemetryReminderSeen === true);
      const intro = page.getByRole('dialog',{name:'Meet Your Live Engineer'});
      await intro.waitFor();
      await intro.getByRole('button',{name:'Open Live Information',exact:true}).click();
      await page.waitForFunction(async () => (await lmu.settings()).liveEngineerIntroSeen === true);
      await page.waitForFunction(() => document.activeElement?.id === 'live-monitoring-enabled');
      await page.locator('#folders').getByRole('button',{name:'Close',exact:true}).click();
      assert.equal(await page.locator('#colour-scheme-prompt').count(),0);
      await app.evaluate(({shell}) => {
        globalThis.testSteamLaunches = [];
        shell.openExternal = async url => { globalThis.testSteamLaunches.push(url); };
      });
      async function verifySteamLaunch(name,url,number) {
        const button = page.getByRole('button',{name,exact:true});
        const image = button.locator('img[src="ignition-button.webp"]');
        await image.waitFor();
        assert.equal(await image.evaluate(async image => { await image.decode(); return image.naturalWidth; }),176);
        assert.equal(await button.getAttribute('data-tooltip'),null);
        await button.click();
        await page.locator('#launch-sim:enabled').waitFor();
        assert.deepEqual(await app.evaluate(()=>globalThis.testSteamLaunches.slice(-1)),[url]);
        assert.equal(await app.evaluate(()=>globalThis.testSteamLaunches.length),number);
      }
      async function changeVrMode(game,enabled) {
        const evo = game === 'evo';
        const key = game + 'LaunchInVr';
        await page.locator('#settings-button').click();
        await page.locator(evo ? '#settings-tab-evo' : '#settings-tab-folders').click();
        await page.locator('#' + game + '-launch-in-vr').setChecked(enabled);
        await page.waitForFunction(async ({key,enabled}) => (await lmu.settings())[key] === enabled,{key,enabled});
        await page.locator('#folders').getByRole('button',{name:'Close',exact:true}).click();
      }
      await verifySteamLaunch('Launch LMU','steam://launch/2399420',1);
      await changeVrMode('lmu',true);
      await verifySteamLaunch('Launch LMU in VR (OpenXR)','steam://launch/2399420/openxr',2);
      await page.locator('#game-selector summary').click();
      await page.locator('#switch-evo').click();
      await verifySteamLaunch('Launch AC EVO','steam://launch/3058630',3);
      await changeVrMode('evo',true);
      await verifySteamLaunch('Launch AC EVO in VR (OpenXR)','steam://launch/3058630/openxr',4);
      await page.locator('#game-selector summary').click();
      await page.locator('#switch-lmu').click();
      await changeVrMode('lmu',false);
      await verifySteamLaunch('Launch LMU','steam://launch/2399420',5);
      assert.equal(await page.evaluate(async () => (await lmu.settings()).evoLaunchInVr),true);
      const icBadge = await page.evaluate(() => {
        const camaro = {model:'Chevrolet Camaro ZL1',carClass:'IC'};
        const badge = recordClassBadge(camaro);
        document.body.append(badge);
        try {
          return [badge.textContent,badge.dataset.tooltip,getComputedStyle(badge).backgroundColor,carProfileRow(camaro)];
        } finally {
          badge.remove();
        }
      });
      assert.deepEqual(icBadge,['IC','Innovative','rgb(89, 89, 89)',34]);
      const camaroSetup = await page.evaluate(() => {
        const model = 'Chevrolet_Camaro_ZL1';
        return ['IC','Innovative'].map(vehicleClass => {
          const setup = {model,vehicleClass,fields:{[setupMotorMapKey]:{label:'Index 1',index:1}}};
          return [setupVehicle(setup).carClass,setupDisplayValue(setup,setupMotorMapKey)];
        });
      });
      assert.deepEqual(camaroSetup,[['IC','Race'],['IC','Race']]);
      const autoLoadLaps = await page.evaluate(() => {
        const laps = [
          {id:6,kind:'out-lap'},
          {id:7,kind:'complete',time:74.447,validity:'unconfirmed'},
          {id:14,kind:'complete',time:null},
          {id:15,kind:'complete',time:68.442,validity:'unconfirmed'},
          {id:17,kind:'partial'}
        ];
        return [
          automaticTelemetryLap({laps:[laps[4]]})?.id ?? null,
          automaticTelemetryLap({laps})?.id,
          automaticTelemetryLap({laps:[...laps,{id:19,kind:'complete',time:70,validity:'official'}]})?.id
        ];
      });
      assert.deepEqual(autoLoadLaps,[null,15,19]);
      const compatibleSessions = await page.evaluate(() => {
        const previous = selected;
        const timedLap = {id:1,kind:'complete',time:68.442,validity:'unconfirmed'};
        selected = {path:'current.duckdb',track:'Watkins Glen',trackLayout:'Short',carClass:'IC',laps:[timedLap]};
        try {
          return [
            selected,
            {...selected,path:'untimed.duckdb',laps:[{...timedLap,time:null}]},
            {...selected,path:'different-layout.duckdb',trackLayout:'Boot'},
            {...selected,path:'reference.duckdb'}
          ].map(isCompatibleReferenceRecording);
        } finally {
          selected = previous;
        }
      });
      assert.deepEqual(compatibleSessions,[false,false,false,true]);
      const personalBestSpeech = await page.evaluate(() => {
        const previous = settings;
        settings = {...settings,liveEngineerOwnBest:true,liveEngineerNearOwn:true};
        try {
          return [
            liveEngineerPersonalCallout(100000,Infinity)?.text,
            liveEngineerPersonalCallout(100000,100000)?.text,
            liveEngineerPersonalCallout(99700,100000)?.text
          ];
        } finally {
          settings = previous;
        }
      });
      assert.deepEqual(personalBestSpeech,[
        'New personal best.', 'You matched your personal best.', 'New personal best by three tenths.'
      ]);
    }
    if (server) {
      await page.locator('#start:enabled').waitFor();
      assert.equal(await page.locator('#server-version').textContent(), 'v' + version);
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
      const evoRecords = await fetch('http://127.0.0.1:' + port + '/v1/evo/track-records', {
        method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
        body:JSON.stringify({client:null,records:[]}),signal:AbortSignal.timeout(10_000),
      });
      assert.equal(evoRecords.status,200);
      assert.deepEqual((await evoRecords.json()).records,[]);
      const serverName = tpr ? 'Total Telemetry Community Server TPR Edition' : 'Total Telemetry Community Server';
      assert.equal(await page.title(),serverName);
      assert.ok((await page.locator('h1').innerText()).startsWith(serverName+' '));
      const updates = await fetch('http://127.0.0.1:' + port + (tpr ? '/v1/tpr-updates' : '/v1/public-updates'), {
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
      await page.waitForFunction(expected => document.title === expected,manifest.productName + ' · v' + version);
      assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getTitle()),manifest.productName + ' · v' + version);
      assert.equal(await page.locator('#app-version').isVisible(),false);
      const fontFaces = await page.evaluate(async () => (await document.fonts.load('600 14px Manrope')).map(font => font.status));
      assert.deepEqual(fontFaces,['loaded']);
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-display').click();
      await page.getByText('Advanced Appearance',{exact:true}).click();
      const radius = page.getByRole('slider',{name:'Interface Corner Radius',exact:true});
      const buttonRadius = page.getByRole('slider',{name:'Button Corner Radius',exact:true});
      assert.equal(await radius.inputValue(),'14');
      assert.equal(await buttonRadius.inputValue(),'14');
      await radius.fill('24');
      await buttonRadius.fill('18');
      await page.waitForFunction(() => {
        const style = document.documentElement.style;
        return style.getPropertyValue('--interface-radius') === '24px' &&
          style.getPropertyValue('--button-radius') === '18px';
      });
      const theme = page.locator('#colour-preset');
      assert.equal(await theme.locator('option[value="builtin:Dusk & Rose"]').count(),0);
      assert.equal(await theme.inputValue(),'builtin:TuRD');
      assert.deepEqual(await theme.locator('option[value="builtin:TuRD"]').allTextContents(),['TuRD']);
      const themeNames = await theme.locator('option').allTextContents();
      const specialPlayer = themeNames.indexOf('Special Player');
      assert.deepEqual(themeNames.slice(specialPlayer-2,specialPlayer+1),['555','TuRD','Special Player']);
      assert.equal(await theme.locator('option[value="builtin:TRD IMSA"]').count(),0);
      await page.waitForFunction(async () => (await lmu.settings()).activeColourProfile === 'builtin:TuRD');
      assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--bg')),'#13171d');
      for (const [name,background] of [
        ['Midnight & Electric Blue','#080b16'], ['The Wolf','#0c1112'],
        ['Special Player','#070808'], ['Blue Cow','#080f23'],
      ]) {
        await theme.selectOption({label:name});
        await page.waitForFunction(expected => document.documentElement.style.getPropertyValue('--bg') === expected,background);
        assert.equal(await radius.inputValue(),'24');
        assert.equal(await buttonRadius.inputValue(),'18');
      }
      async function saveColourPreset(name) {
        await page.locator('#save-colour-preset').click();
        const editor = page.getByRole('dialog',{name:'Save Colour Preset'});
        const field = editor.getByRole('textbox',{name:'Preset name'});
        await editor.waitFor();
        assert.equal(await field.evaluate(input => input === input.ownerDocument.activeElement),true);
        await field.fill(name);
        await page.keyboard.press('Enter');
        await editor.waitFor({state:'hidden'});
        assert.equal(await theme.inputValue(),'saved:' + name);
      }
      await saveColourPreset('My Blue');
      await theme.selectOption({label:'The Wolf'});
      await saveColourPreset('My Mint');
      await theme.selectOption({label:'Blue Cow'});
      await radius.fill('14');
      await buttonRadius.fill('14');
      assert.ok(await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return style.getPropertyValue('--rule').trim() === style.getPropertyValue('--raised').trim();
      }));
      const openingPalette = app.waitForEvent('window');
      await page.getByRole('button',{name:'Custom Colours',exact:true}).click();
      const palette = await openingPalette;
      await palette.getByRole('region',{name:'Custom Colours'}).waitFor();
      assert.ok(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()
        .some(window => window.getTitle().endsWith(' · Custom Colours') && window.isAlwaysOnTop())));
      await page.locator('#folders').evaluate(dialog=>dialog.close());
      assert.equal(palette.isClosed(),false);
      await palette.getByLabel('Interface background colour',{exact:true}).evaluate(input => {
        input.value = '#111b25';
        input.dispatchEvent(new Event('input',{bubbles:true}));
      });
      await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--bg') === '#111b25');
      await palette.getByLabel('Interface background colour',{exact:true}).evaluate(input => {
        input.value = '#080f23';
        input.dispatchEvent(new Event('change',{bubbles:true}));
      });
      const closingPalette = palette.waitForEvent('close');
      await palette.getByRole('button',{name:'Close',exact:true}).click();
      await closingPalette;

      await page.waitForFunction(() => $('schedule-tab').querySelector('img')?.naturalWidth === 96);
      assert.equal(await page.locator('#trainer-tab,[data-evo-tab="trainer"],#trainer,#training-enabled,#analyse-training-in-background').count(),0);
      await page.waitForFunction(() => {
        const logo = document.querySelector('#active-game-logo');
        return logo.naturalHeight > 0 && logo.offsetWidth / logo.offsetHeight > 4.2 &&
          getComputedStyle(logo).objectFit === 'cover';
      });
      const updateSettings = await page.evaluate(() => lmu.settings());
      assert.equal(updateSettings.appVersion,version);
      assert.equal(Boolean(updateSettings.evoBetaBuild),true);
      assert.deepEqual(updateSettings.enabledGames,['lmu','evo']);
      assert.equal(updateSettings.desktopUpdateSource,'community');
      await assert.rejects(page.evaluate(() => lmu.save({enabledGames:[]})), /Choose at least one/);
      await page.locator('#setups-tab').waitFor();
      await page.locator('#viewer-tab').waitFor();
      const savedSettings = JSON.parse(await fs.readFile(path.join(profile,'settings.json'),'utf8'));
      assert.equal(Object.hasOwn(savedSettings,'greyscaleWhenPaused'),false);
      const pauseStyles = await page.evaluate(() => {
        const savedFocus = windowFocus;
        const savedBackground = settings.backgroundActivityMode;
        try {
          windowFocus = 'background';
          settings.backgroundActivityMode = 'off';
          renderServerStatus();
          return [$('server-connection').dataset.state,getComputedStyle(document.querySelector('main')).filter];
        } finally {
          windowFocus = savedFocus;
          settings.backgroundActivityMode = savedBackground;
          renderServerStatus();
        }
      });
      assert.deepEqual(pauseStyles,['paused','none']);
      assert.equal(await page.locator('#library .loaded-sessions > div').count(),3);
      assert.equal(await page.locator('#fastest-shared-lap dt').textContent(),'Suggested Reference Lap');
      assert.equal(await page.locator('#event-show-race-chat').textContent(),'Race Chat');
      assert.equal(await page.locator('#compare-sessions').textContent(),'Compare');
      await page.locator('#settings-button').click();
      assert.equal(await page.locator('#show-all-tooltips').isChecked(),false);
      await page.getByRole('tab',{name:'General',exact:true}).click();
      await page.locator('#session-row-action').waitFor();
      assert.equal(await page.locator('#session-row-action option').count(),3);
      assert.equal(await page.locator('#session-row-action').inputValue(),'load');
      await page.locator('#new-telemetry-action').waitFor();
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
      await page.keyboard.press('Space');
      await page.waitForFunction(() => $('preset').matches(':open'));
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Enter');
      await page.waitForFunction(first => !$('preset').matches(':open') && $('preset').value === first,presets[0]);
      const panelButtons = [
        ['#show-track-view','#pop-out-track'],
        ['#show-telemetry-channels','#pop-out-channels'],
        ['#show-telemetry-bookmarks','#pop-out-bookmarks'],
        ['#show-telemetry-segments','#pop-out-segments'],
      ];
      for (const [tab,button] of panelButtons) {
        await page.locator(tab).click();
        const bounds = await page.locator(button).boundingBox();
        assert.deepEqual([bounds.width,bounds.height],[28,28]);
      }
      const openingSegments = app.waitForEvent('window');
      await page.getByRole('button',{name:'Pop Out Segments',exact:true}).click();
      const segments = await openingSegments;
      await segments.locator('#telemetry-segments').waitFor();
      const closingSegments = segments.waitForEvent('close');
      await segments.getByRole('button',{name:'Dock Segments',exact:true}).click();
      await closingSegments;
      await page.locator('#telemetry-panels #telemetry-segments').waitFor({state:'attached'});
      await page.locator('#show-telemetry-segments').waitFor();
      const fixture = path.join(profile,'EVO smoke recording.csv');
      await fs.writeFile(fixture,'Venue,Road Atlanta\nVehicle,BMW M4 GT3 Evo\nTime,Speed,Throttle\ns,km/h,%\n0,100,30\n1,140,70\n2,170,100\n');
      await app.evaluate(({dialog},filePath) => {
        dialog.showOpenDialog = async () => ({canceled:false,filePaths:[filePath]});
      },fixture);
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-system').click();
      assert.equal(await page.getByRole('checkbox',{name:'Fade to Greyscale When Paused',exact:true}).count(),0);
      await page.locator('#settings-tab-general').click();
      const showGameStartButton = page.getByRole('checkbox',{name:'Show Game Start Button',exact:true});
      assert.ok(await showGameStartButton.isChecked());
      await page.locator('#launch-sim').waitFor();
      await showGameStartButton.uncheck();
      await page.waitForFunction(async () => (await lmu.settings()).showGameStartButton === false);
      await page.locator('#launch-sim').waitFor({state:'hidden'});
      await showGameStartButton.check();
      await page.waitForFunction(async () => (await lmu.settings()).showGameStartButton === true);
      await page.locator('#launch-sim').waitFor();
      const startWithWindows = page.getByRole('checkbox',{name:'Start Minimised with Windows',exact:true});
      await startWithWindows.waitFor();
      assert.equal(await startWithWindows.isChecked(),false);
      try {
        await startWithWindows.check();
        await page.waitForFunction(async () => await lmu.windowsStartup() === true);
        const startupCommand = execFileSync('reg.exe',[
          'query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','/v',manifest.productName
        ],{encoding:'utf8'});
        assert.ok(startupCommand.includes('"' + exe + '" --start-minimized'));
      } finally {
        await startWithWindows.uncheck();
      }
      await page.waitForFunction(async () => await lmu.windowsStartup() === false);
      await page.locator('#settings-tab-system').click();
      assert.equal(await page.getByRole('checkbox',{name:'Receive Beta Updates',exact:true}).isChecked(),false);
      const backgroundUpdates = page.getByRole('checkbox',{name:'Download Updates Automatically',exact:true});
      assert.equal(await backgroundUpdates.isChecked(),true);
      await page.waitForFunction(async () => (await lmu.settings()).downloadDesktopUpdatesInBackground === true);
      await backgroundUpdates.uncheck();
      await page.waitForFunction(async () => (await lmu.settings()).downloadDesktopUpdatesInBackground === false);
      assert.equal(await page.locator('#settings-panel-system #settings-sounds').count(),0);
      await page.locator('#settings-tab-audio').click();
      const audioPanel = page.getByRole('tabpanel',{name:'Audio',exact:true});
      const sounds = audioPanel.getByRole('region',{name:'Sounds',exact:true});
      assert.equal(await sounds.getByRole('checkbox',{name:'Notification Sound',exact:true}).isChecked(),true);
      await page.evaluate(() => {
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function() {
          const playback = play.call(this);
          if (this.src.endsWith('/notification-chime.wav')) {
            HTMLMediaElement.prototype.play = play;
            void playback.then(() => { window.testChimeDuration = this.duration; },
              error => { window.testChimeError = error.message; });
          }
          return playback;
        };
      });
      await sounds.getByRole('button',{name:'Test Chime',exact:true}).click();
      await page.waitForFunction(() => window.testChimeDuration || window.testChimeError);
      assert.equal(await page.evaluate(() => window.testChimeError),undefined);
      assert.ok(await page.evaluate(() => Math.abs(window.testChimeDuration - 0.328) < 0.01));
      await page.locator('#settings-tab-live').click();
      const simStatus = page.locator('#announcements-monitoring-status');
      const backgroundActivity = page.locator('#live-monitoring-enabled');
      assert.equal(await backgroundActivity.isChecked(),false);
      const live = page.getByRole('tabpanel',{name:'Live Information',exact:true});
      assert.equal(await live.getByLabel('Voice',{exact:true}).count(),0);
      await page.locator('#settings-tab-audio').click();
      const voicePicker = audioPanel.getByLabel('Voice',{exact:true});
      assert.equal(await voicePicker.isVisible(),true);
      assert.equal(await voicePicker.isDisabled(),true);
      await page.locator('#settings-tab-live').click();
      const communityOptions = live.getByRole('button',{name:'Announcement Options',exact:true});
      await communityOptions.click();
      const communityDialog = page.getByRole('dialog',{name:'Live Community Record Announcement Options',exact:true});
      await communityDialog.waitFor();
      await communityDialog.getByRole('button',{name:'Close',exact:true}).click();
      await communityDialog.waitFor({state:'hidden'});
      assert.equal(await live.getByRole('checkbox',{name:'New Telemetry Announcements',exact:true}).isEnabled(),true);
      await page.locator('#settings-tab-folders').click();
      await page.locator('#settings-tab-lmu-folders').click();
      const folderChange = page.getByRole('button',{name:'Change Telemetry Folder',exact:true});
      const folderMenu = page.locator('#lmu-telemetry-folder-menu');
      assert.equal(await folderMenu.isVisible(),false);
      await folderChange.click();
      await folderMenu.getByRole('button',{name:'Detect Telemetry Folder',exact:true}).waitFor();
      await page.keyboard.press('Escape');
      await folderMenu.waitFor({state:'hidden'});
      assert.equal(await page.locator('#folders').isVisible(),true);
      await page.locator('#settings-tab-general').click();
      const newTelemetry = page.locator('#new-telemetry-action');
      const focusWindow = page.getByRole('checkbox',{name:'Take Focus (Not Recommended)',exact:true});
      assert.equal(await newTelemetry.inputValue(),'off');
      assert.equal(await newTelemetry.locator('[value="window"]').isDisabled(),true);
      await newTelemetry.selectOption('viewer');
      await page.waitForFunction(async () => (await lmu.settings()).autoLoadTelemetry === true);
      await newTelemetry.selectOption('off');
      assert.equal(await focusWindow.isVisible(),false);
      await page.getByRole('button',{name:'Go to Live Monitoring',exact:true}).click();
      assert(await backgroundActivity.evaluate(select => select === document.activeElement));
      await page.locator('#settings-tab-display').click();
      const closeToTray = page.locator('#settings-panel-display #sim-telemetry-close-to-tray');
      assert.equal(await closeToTray.isChecked(),false);
      assert.equal(await closeToTray.isDisabled(),true);
      assert.match(await page.locator('#sim-telemetry-tray-help').textContent(),/Live Monitoring/);
      await page.locator('#settings-tab-live').click();
      await backgroundActivity.check();
      const announcement = page.locator('#sim-telemetry-announcement');
      assert.equal(await announcement.isChecked(),true);
      await page.locator('#settings-tab-general').click();
      await newTelemetry.selectOption('window');
      assert.equal(await focusWindow.isChecked(),false);
      await focusWindow.check();
      await page.waitForFunction(async () => {
        const live = await lmu.settings();
        return live.autoLoadTelemetry === true && live.simTelemetryOpenWindow === true && live.simTelemetryFocusWindow === true;
      });
      await focusWindow.uncheck();
      await newTelemetry.selectOption('off');
      assert.equal(await focusWindow.isVisible(),false);
      await page.locator('#settings-tab-live').click();
      await announcement.check();
      await page.locator('#settings-tab-audio').click();
      const volume = page.locator('#sim-telemetry-volume');
      assert.equal(await volume.inputValue(),'100');
      assert.equal(await page.locator('#sim-telemetry-output').inputValue(),'');
      await volume.fill('35');
      await page.waitForFunction(async () => (await lmu.settings()).simTelemetryVolume === 35);
      assert.equal(await voicePicker.inputValue(),'english');
      for (const voice of ['scottish','english','american','northern','jenny']) {
        await voicePicker.selectOption(voice);
        await page.waitForFunction(async voice => (await lmu.settings()).announcementVoice === voice,voice);
        await page.waitForFunction(() => $('announcement-voice-status').textContent === 'Voice ready for offline playback.',
          null,{timeout:195_000});
        await audioPanel.getByRole('button',{name:'Test Voice',exact:true}).click();
        await page.waitForFunction(() => simTelemetryVoice?.src.startsWith('blob:') &&
          !simTelemetryVoice.paused && simTelemetryVoice.volume === .35);
        await page.evaluate(() => simTelemetryVoice.pause());
        console.log('Verified named announcement playback with the ' + voice + ' voice.');
      }
      await voicePicker.selectOption('scottish');
      await page.locator('#settings-tab-live').click();
      await announcement.uncheck();
      await page.locator('#settings-tab-display').click();
      assert.equal(await closeToTray.isDisabled(),false);
      await closeToTray.check();
      await page.waitForFunction(() => document.getElementById('announcements-monitoring-status').textContent.startsWith('Waiting for '));
      await page.locator('#settings-tab-live').click();
      await page.getByRole('heading',{name:'Game status',exact:true}).waitFor();

      const resources = path.dirname(packageFile);
      const runtime = path.join(resources,'runtime');
      const python = path.join(runtime,'python.exe');
      execFileSync(python,['-c',
        'import runpy, sys; probe = runpy.run_path(sys.argv[1]); assert probe["windows_foreground_game"]()() in (None, "lmu", "evo")',
        path.join(resources,'sim-telemetry-probe.py')],{timeout:30_000});
      const lmuSimExe = path.join(runtime,'Le Mans Ultimate.exe');
      const evoSimExe = path.join(runtime,'AssettoCorsaEVO.exe');
      await Promise.all([fs.copyFile(python,lmuSimExe),fs.copyFile(python,evoSimExe)]);
      const probeFixture = path.join(profile,'sim-fixture.py');
      await fs.writeFile(probeFixture,[
        'import mmap, struct, time',
        "with mmap.mmap(-1, 324820, tagname='LMU_Data') as mapping:",
        '    mapping[96] = 2', // Stale options location while scoring is realtime.
        "    struct.pack_into('<i', mapping, 1632 + 104, 1)",
        '    mapping[1632 + 108] = 5',
        '    mapping[1632 + 115] = 1',
        "    struct.pack_into('<i', mapping, 1632 + 560, 7)",
        '    mapping[128464] = 1',
        '    mapping[128464 + 2] = 1',
        "    struct.pack_into('<i', mapping, 128464 + 4, 7)",
        '    time.sleep(60)'
      ].join('\n'));
      const mockSim = spawn(lmuSimExe,[probeFixture],{windowsHide:true,stdio:'ignore'});
      try {
        await once(mockSim,'spawn');
        await page.waitForFunction(() => simTelemetryDriving);
        assert.match(await simStatus.textContent(),/^Driving\./);
        await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
        assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false);
        const relaunch = spawn(exe,['--user-data-dir=' + profile],{windowsHide:true,stdio:'ignore'});
        const [relaunchCode] = await once(relaunch,'exit');
        assert.equal(relaunchCode,0);
        await page.waitForFunction(() => document.visibilityState === 'visible',null,{polling:100});
        assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),true);
      } finally {
        mockSim.kill();
      }
      await page.waitForFunction(() => $('sim-telemetry-lmu-row').dataset.state === 'closed');
      await fs.writeFile(probeFixture,[
        'import mmap, struct, time',
        "with mmap.mmap(-1, 4900, tagname=r'Local\\acevo_pmf_graphics') as mapping:",
        "    struct.pack_into('<i', mapping, 4, 2)",
        "    struct.pack_into('<i', mapping, 1388, 4)",
        '    mapping[2585] = 1',
        '    time.sleep(60)'
      ].join('\n'));
      const mockEvo = spawn(evoSimExe,[probeFixture],{windowsHide:true,stdio:'ignore'});
      try {
        await once(mockEvo,'spawn');
        await page.waitForFunction(() => simTelemetryDriving);
        assert.match(await simStatus.textContent(),/^Driving\./);
      } finally {
        mockEvo.kill();
      }
      await page.waitForFunction(() => $('sim-telemetry-evo-row').dataset.state === 'closed');
      await backgroundActivity.uncheck();
      await page.waitForFunction(async () => (await lmu.settings()).backgroundActivityMode === 'off');
      for (const filename of ['sim-telemetry-monitor.js','sim-telemetry-probe.py','telemetry-ready.mp3',
          'telemetry-tray.png','telemetry-tray-driving.png','telemetry-driving-overlay.png']) {
        await fs.access(path.join(resources,filename));
      }
      assert.deepEqual(await fs.readFile(path.join(resources,'telemetry-ready.mp3')),
        await fs.readFile(path.join(__dirname,'..','telemetry-ready.mp3')));

      await page.locator('#settings-tab-system').click();
      assert.equal(await page.getByRole('checkbox',{name:'Enable Assetto Corsa EVO'}).isChecked(),true);
      await page.locator('#enable-evo').uncheck();
      await page.waitForFunction(() => !gameEnabled('evo'));
      assert.equal(await page.locator('#enable-lmu').isDisabled(),true);
      assert.equal(await page.locator('#launch-game').inputValue(),'lmu:sessions');
      await page.locator('#enable-evo').check();
      await page.waitForFunction(() => gameEnabled('evo'));
      await page.locator('#folders').evaluate(dialog => dialog.close());
      await page.locator('#game-selector summary').click();
      await page.locator('#switch-evo').click();
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-display').click();
      await theme.selectOption({label:'My Blue'});
      await saveColourPreset('My Blue Copy');
      const savedColourNames = () => theme.locator('option[value^="saved:"]').allTextContents();
      assert.deepEqual(await savedColourNames(),['My Blue','My Mint','My Blue Copy']);
      await page.locator('#remove-colour-preset').click();
      await page.getByRole('dialog',{name:'Remove Preset?'}).getByRole('button',{name:'Remove Preset'}).click();
      await theme.locator('option[value="saved:My Blue Copy"]').waitFor({state:'detached'});
      assert.deepEqual(await savedColourNames(),['My Blue','My Mint']);
      await page.waitForFunction(async () => !(await lmu.settings()).colourPresets?.['My Blue Copy']);
      const savedColours = JSON.parse(await fs.readFile(path.join(profile,'settings.json'),'utf8')).colourPresets;
      assert.deepEqual(Object.keys(savedColours),['My Blue','My Mint']);
      assert.equal(savedColours['My Blue'].interfaceBackgroundColour,'#080f23');
      assert.equal(savedColours['My Mint'].interfaceBackgroundColour,'#0c1112');
      await page.locator('#folders').evaluate(dialog => dialog.close());
      const evoSchedule = page.getByRole('button',{name:'acevo.gg',exact:true});
      await evoSchedule.waitFor();
      assert.equal(await evoSchedule.evaluate(button => getComputedStyle(button).textTransform),'none');
      await page.waitForFunction(() => document.querySelector('[data-evo-tab="schedule"] img')?.naturalWidth === 96);
      assert.ok(await evoSchedule.evaluate(button => button.querySelector('img').getBoundingClientRect().width >
        parseFloat(getComputedStyle(button).fontSize) * 1.45));
      const mapFolder = path.join(path.dirname(exe),'resources','track-maps');
      await fs.access(path.join(mapFolder,'README.txt'));
      const cornerFile = path.join(mapFolder,'track-corners.json');
      const catalogue = JSON.parse(await fs.readFile(cornerFile,'utf8'));
      assert.equal(catalogue.license,'ODbL-1.0');
      assert.ok(catalogue.places.some(place => place.corners.some(corner => corner.name === 'Variante del Rettifilo')));
      const cornerMaps = await page.evaluate(async () => ({
        catalogue:await lmu.trackCornerCatalogue(),
        roadAtlanta:await lmu.evoTrackMap('Road Atlanta','GP'),
      }));
      assert.equal(cornerMaps.catalogue.circuits.length,catalogue.circuits.length);
      assert.ok(cornerMaps.roadAtlanta.namedCorners.some(corner => corner.name === 'The Esses'));
      assert.deepEqual(cornerMaps.roadAtlanta.sectorTiming.splitMetres,[1580,3062.7]);
      const indy = cornerMaps.catalogue.circuits.find(circuit => circuit.venue === 'indianapolis');
      assert.equal(indy.layout,'Road Course');
      assert.equal(indy.corners.filter(({name}) => /^Turn \d+$/.test(name)).length,14);
      assert.ok(indy.corners.some(({name}) => name === 'Hulman Straight'));
      assert.ok(catalogue.maps['watkins-glen-gp-inner-loop.json'].some(corner => corner.name === 'The Toe'));
      assert.ok(catalogue.maps['watkins-glen-short-inner-loop.json'].some(corner => corner.name === 'Inner Loop'));
      await fs.access(path.join(path.dirname(exe),'resources','app','evo-aero-outline.svg'));
      const {layouts} = JSON.parse(await fs.readFile(path.join(mapFolder,'evo-layouts.json'),'utf8'));
      assert.equal(layouts.length,36);
      assert.equal(layouts.find(entry => entry.track === 'Road Atlanta' && entry.layout === 'GP')?.mapStatus,'timing-line-mapped');
      const installedMaps = await page.evaluate(async entries => Promise.all(entries.map(({track,layout}) =>
        lmu.evoTrackMap(track,layout))),layouts);
      for (const [{track,layout,mapStatus},map] of layouts.map((item,index) => [item,installedMaps[index]])) {
        assert.equal(map.track,track);
        assert.equal(map.layout,layout);
        assert.equal(map.license,'ODbL-1.0');
        const bridgeToGantry = track === 'Nurburgring' && layout === 'Touristenfahrten';
        assert.equal(Boolean(map.source.timingLine?.finish),bridgeToGantry);
        if (bridgeToGantry) assert.notDeepEqual(map.points[0],map.points.at(-1));
        else assert.deepEqual(map.points[0],map.points.at(-1));
        assert.equal(Boolean(map.source.startFinishNode || map.source.timingLine),mapStatus==='timing-line-mapped');
      }
      for (const entry of layouts.filter(({track,layout}) =>
        (track === 'Suzuka' && layout === 'West') || layout === 'Touristenfahrten')) {
        assert.equal(entry.mapStatus,'timing-line-mapped');
        const progress = await page.evaluate(async ({track,layout}) => {
          const geometry = await lmu.evoTrackMap(track,layout);
          const map = createCentrelineMap(geometry,{useDistance:true,lap:{kind:'complete'},
            extent:[0,geometry.lengthMeters],distanceAt:fraction => fraction * geometry.lengthMeters});
          return [map.positionAt(0),map.positionAt(.5),map.positionAt(1),map.corners.length];
        },entry);
        assert.deepEqual(progress[0],[0,0]);
        assert.notDeepEqual(progress[0],progress[1]);
        if (entry.layout === 'West') assert.ok(Math.hypot(...progress[2]) < 1e-6);
        else assert.notDeepEqual(progress[0],progress[2]);
        assert.ok(progress[3] > 0);
      }
      await page.locator('#settings-button').click();
      await page.getByRole('tab',{name:'About',exact:true}).click();
      const about = page.getByRole('tabpanel',{name:'About',exact:true});
      assert.match(await about.innerText(),/Open Database License/);
      await page.locator('#folders').evaluate(dialog => dialog.close());
      await page.locator('[data-evo-tab=telemetry]').click();
      const emptyTelemetry = page.locator('#viewer-empty');
      await emptyTelemetry.waitFor();
      assert.match(await emptyTelemetry.innerText(),/No Session Loaded/);
      assert.equal(await emptyTelemetry.getByRole('button').count(),1);
      await emptyTelemetry.getByRole('button',{name:'Open a Recent Session'}).click();
      await page.locator('#evo-sessions-title[aria-selected=true]').waitFor();
      for (const tab of ['#evo-imported-title','#browse-evo-community-laps']) {
        await page.locator(tab).click();
        await page.locator(tab + '[aria-selected=true]').waitFor();
        await page.locator('[data-evo-tab=sessions]').click();
        await page.locator('#evo-sessions-title[aria-selected=true]').waitFor();
      }
      await page.locator('#evo-imported-title').click();
      await page.locator('#import-evo-lap').click();
      const imported = page.locator('#evo-imported-rows tr').first();
      await imported.waitFor();
      assert.deepEqual(await page.locator('#evo-imported-table th').allTextContents(),
        ['Driver','Track','Car','Best Lap','Actions']);
      for (const table of ['#imported-laps-table','#community-laps-table']) {
        assert.deepEqual(await page.locator(table + ' th').allTextContents(),
          ['Driver','Track','Car','Best Lap','Session Type','Game Version','Actions']);
      }
      assert.equal(await imported.locator('.track-layout-cell > strong').textContent(),'Road Atlanta');
      assert.equal(await imported.getByRole('button',{name:/Delete This Lap from My Database/}).count(),1);
      await imported.locator('td').first().click();
      await page.waitForFunction(() => ready && selected?.evoId && evoLoadedRecording);
      assert.equal(await page.locator('#evo-imported-title').getAttribute('aria-selected'),'true');
      assert.equal(await page.locator('#viewer').isVisible(),false);
      await page.locator('#evo-open-loaded').click();
      await page.locator('#viewer').waitFor();
      await page.locator('[data-evo-tab=sessions]').click();
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-general').click();
      await page.locator('#session-row-action').selectOption('telemetry');
      await page.locator('#folders').evaluate(dialog => dialog.close());
      await page.locator('#evo-imported-title').click();
      await imported.locator('td').first().click();
      await page.locator('[data-evo-tab=telemetry][aria-pressed=true]').waitFor();
      await page.locator('[data-evo-tab=sessions]').click();
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-general').click();
      await page.locator('#session-row-action').selectOption('load');
      await page.locator('#folders').evaluate(dialog => dialog.close());
      await page.locator('#evo-sessions-title').click();
      assert.equal(await page.locator('#evo-session-rows tr').count(),0);
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-general').click();
      const hideUntimed = page.locator('#ignore-zero-lap-sessions');
      assert.equal(await hideUntimed.isChecked(),true);
      await hideUntimed.uncheck();
      await page.waitForFunction(async () => (await lmu.settings()).ignoreZeroLapSessions === false);
      await page.locator('#folders').evaluate(dialog => dialog.close());
      await page.locator('#evo-session-rows tr').waitFor();
      await page.locator('#evo-session-filters select[name=track]').selectOption('Road Atlanta');
      assert.equal(await page.locator('#evo-session-rows tr').count(),1);
      await page.locator('#evo-session-rows').getByRole('button',{name:/Session Data for/}).click();
      const sessionData = page.getByRole('dialog',{name:'Session Data'});
      await sessionData.waitFor();
      assert.match(await sessionData.innerText(),/MoTeC recording/);
      await sessionData.getByRole('button',{name:'Close'}).click();
      await sessionData.waitFor({state:'hidden'});
      assert.deepEqual(await page.locator('#session-wrap thead th').allTextContents(),
        ['Date and Time','Track','Car','Session Type','Session Result','Best Lap','Laps','Reference','Actions']);
      await page.locator('#evo-session-rows').getByRole('button',{name:'Open Telemetry'}).click();
      await page.waitForFunction(() => ready && selected?.evoId && primary?.channels['Ground Speed'] && primary?.channels['Throttle Pos']);
      assert.equal(await page.locator('#viewer').isVisible(),true);
      await page.locator('#show-telemetry-bookmarks').click();
      await page.locator('#add-telemetry-bookmark').click();
      const noteEditor = page.getByRole('dialog',{name:'Add Telemetry Note'});
      const noteField = noteEditor.getByRole('textbox',{name:'Note',exact:true});
      await noteField.fill('First line');
      await noteField.press('End');
      await noteField.press('Shift+Enter');
      await noteField.press('a');
      assert.equal(await noteField.inputValue(),'First line\na');
      await noteField.press('Enter');
      await noteEditor.waitFor({state:'hidden'});
      await page.waitForFunction(async () => (await lmu.settings()).telemetryBookmarks?.some(entry => entry.note === 'First line\na'));
      await page.waitForFunction(() => evoSummaryRead?.data?.Speed?.laps['0']);
      // The CSV has no lap beacons. It loads as an opening recording segment,
      // which the lap-aligned summary must exclude.
      assert.equal(await page.evaluate(() => selected.laps.some(lap => lap.kind === 'complete')),false);
      await page.locator('#session-charts .summary-chart').filter({hasText:'Top Speed'})
        .locator('.summary-chart-empty').waitFor();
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
      await page.locator('#evo-results-rows tr').waitFor({timeout:15000}).catch(async error => {
        console.error('EVO import state:', await page.locator('#evo-import-status').textContent(), errors);
        throw error;
      });
      assert.match(await page.locator('#evo-results-title').innerText(),/Road Atlanta/);
      assert.match(await page.locator('#evo-results-rows').innerText(),/Example Driver/);
      assert.equal(await page.locator('#evo-results-telemetry').isVisible(),false);
      assert.equal(await page.locator('#evo-clear-results,#clear-results-session').count(),0);
      await page.locator('[data-evo-tab=sessions]').click();
      await page.locator('#evo-clear-loaded').click();
      await page.locator('[data-evo-tab=results]').click();
      assert.equal(await page.locator('#evo-results-table').isVisible(),false);
      await page.locator('#game-selector summary').click();
      await page.locator('#switch-lmu').click();
      await page.locator('#library-tab').click();
      for (const tab of ['#comparison-laps-title','#browse-community-laps']) {
        await page.locator(tab).click();
        await page.locator(tab + '[aria-selected=true]').waitFor();
        await page.locator('#library-tab').click();
        await page.locator('#recent-sessions-title[aria-selected=true]').waitFor();
      }
      assert.equal(await page.evaluate(async () => (await lmu.save({desktopUpdateSource:'github'})).desktopUpdateSource),'github');
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-general').click();
      const raceControlPage = page.locator('#racecontrol-startup-page');
      await raceControlPage.waitFor({state:'hidden'});
      await page.locator('#launch-game').selectOption('lmu:schedule');
      await raceControlPage.waitFor({state:'visible'});
      assert.equal(await raceControlPage.inputValue(),'schedule');
      assert.deepEqual(await raceControlPage.locator('option').allTextContents(),['Schedule','Daily Races']);
      await raceControlPage.selectOption('daily-races');
      await page.waitForFunction(() => settings.raceControlStartupPage === 'daily-races');
      const startupPreferences = JSON.parse(await fs.readFile(path.join(profile,'settings.json'),'utf8'));
      assert.equal(startupPreferences.raceControlStartupPage,'daily-races');
      await page.locator('#launch-game').selectOption('last-used:sessions');
      await raceControlPage.waitFor({state:'hidden'});
      await page.waitForFunction(() => settings.launchGame === 'last-used');
      await page.locator('#folders').evaluate(dialog => dialog.close());
      await page.locator('#game-selector summary').click();
      await page.locator('#switch-evo').click();
      await page.locator('[data-evo-tab=results]').click();
      await page.reload();
      await page.locator('#evo-my-sessions').waitFor();
      assert.equal(await page.locator('#evo-sessions-title').getAttribute('aria-selected'),'true');
      await page.locator('#game-selector summary').click();
      await page.locator('#switch-lmu').click();
      await page.reload();
      await page.locator('#recent-sessions-panel').waitFor();
      assert.equal(await page.locator('#recent-sessions-title').getAttribute('aria-selected'),'true');
      await delay(400);
      await app.close();
      app = await electron.launch({
        executablePath:exe,args:['--disable-gpu','--user-data-dir=' + profile,'--start-minimized'],timeout:45_000,
      });
      const startupPage = await app.firstWindow();
      assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMinimized()),true);
      const relaunch = spawn(exe,['--user-data-dir=' + profile],{windowsHide:true,stdio:'ignore'});
      const [relaunchCode] = await once(relaunch,'exit');
      assert.equal(relaunchCode,0);
      await startupPage.waitForFunction(() => document.visibilityState === 'visible',null,{polling:100});
      assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMinimized()),false);
    }
    assert.deepEqual(errors, []);
    console.log(manifest.productName + ' ' + version + ' passed its packaged Windows smoke test.');
  } finally {
    if (app) await app.close();
    await fs.rm(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
