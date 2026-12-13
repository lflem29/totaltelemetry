'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {_electron: electron} = require('playwright');

async function until(check, message, limit = 7_000) {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error(message);
}

async function main() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'tt-window-repaint-'));
  const settings = {backgroundActivityMode:'off',welcomeV13Seen:true,telemetryReminderSeen:true,
    autoLoadTelemetry:false,shareTrackRecords:false,autoUploadFastestTelemetry:false,
    colourSchemePromptVersion:'1.5.0',autoUploadFastestTelemetryPromptSeen:true,
    communityServer:{host:'127.0.0.1',port:1,https:false},tprHttpsDefaultsApplied:true};
  await fs.writeFile(path.join(profile,'settings.json'),JSON.stringify(settings));
  let instance;
  try {
    instance = await electron.launch({executablePath:process.env.TT_RELEASE_EXE,
      args:['--user-data-dir=' + profile],timeout:35_000});
    const page = await instance.firstWindow();
    await page.waitForFunction(() => document.readyState === 'complete' && Boolean(window.lmu));
    await page.evaluate(() => { window.smokeRetainedState = true; });
    await instance.evaluate(({BrowserWindow}) => {
      const main = BrowserWindow.getAllWindows()[0];
      globalThis.repaintSmokeWindow = main;
      globalThis.repaintSmokeCount = 0;
      const original = main.webContents.invalidate.bind(main.webContents);
      main.webContents.invalidate = () => {
        globalThis.repaintSmokeCount++;
        original();
      };
      main.focus();
    });
    const state = () => instance.evaluate(() => {
      const win = globalThis.repaintSmokeWindow;
      return {visible:win.isVisible(),focused:win.isFocused(),minimized:win.isMinimized(),
        throttled:win.webContents.getBackgroundThrottling(),count:globalThis.repaintSmokeCount};
    });
    await until(async () => {
      const window = await state();
      return window.visible && window.focused && !window.minimized && !window.throttled;
    },'The foreground window did not become visible and focused.');
    await delay(250);
    const beforeForegroundIdle = (await state()).count;
    await until(async () => {
      const window = await state();
      assert.equal(window.focused,true,'The window lost focus during the foreground idle check.');
      return window.count > beforeForegroundIdle;
    },'No idle foreground repaint was requested.',18_000);
    const renderLog = path.join(profile,'render-diagnostics.log');
    const transitions = [
      ['resume','Windows resumed from sleep'],
      ['unlock-screen','Windows screen unlocked'],
      ['display-metrics-changed','Display metrics changed'],
      ['display-added','Display added'],
      ['display-removed','Display removed']
    ];
    for (const [event,message] of transitions) {
      const beforeTransition = (await state()).count;
      await instance.evaluate(({powerMonitor,screen},event) => {
        if (event.startsWith('display-')) {
          screen.emit(event,{},screen.getPrimaryDisplay(),['bounds']);
        } else powerMonitor.emit(event,{});
      },event);
      await until(async () => (await state()).count > beforeTransition,`No repaint was requested after ${event}.`,3_000);
      const log = await fs.readFile(renderLog,'utf8');
      const entry = log.split('\n').find(line => line.includes(message));
      assert.ok(entry,`No render diagnostic was written after ${event}.`);
      assert.ok(Number.isFinite(Date.parse(entry.split(' ')[0])),`No timestamp was written for ${event}.`);
    }
    await instance.evaluate(async ({BrowserWindow}) => {
      const other = new BrowserWindow({show:false,width:360,height:220,title:'Background repaint test'});
      await other.loadURL('data:text/html,<title>Background repaint test</title>');
      other.show();
      other.focus();
      globalThis.repaintSmokeWindow.blur();
      globalThis.repaintSmokeOther = other;
    });
    await until(async () => {
      const window = await state();
      return window.visible && !window.focused && !window.minimized && !window.throttled;
    },'The visible background window was throttled.');
    await delay(250);
    const initial = (await state()).count;
    await until(async () => (await state()).count > initial,'No idle background repaint was requested.',18_000);
    const beforeGpuExit = (await state()).count;
    await instance.evaluate(({app}) => {
      app.emit('child-process-gone',{}, {type:'GPU',reason:'crashed',exitCode:99});
    });
    await until(async () => (await state()).count > beforeGpuExit,'No repaint was requested after GPU exit.',5_000);
    await instance.evaluate(() => globalThis.repaintSmokeWindow.minimize());
    await until(async () => {
      const window = await state();
      return window.minimized && window.throttled;
    },'A minimized window did not resume throttling.');
    await instance.evaluate(() => {
      globalThis.repaintSmokeWindow.restore();
      globalThis.repaintSmokeOther.close();
    });
    await until(async () => {
      const window = await state();
      return window.visible && !window.minimized && !window.throttled;
    },'The restored window did not resume normal painting.');
    assert.equal(await page.evaluate(() => window.smokeRetainedState),true);
    console.log('Verified Windows foreground and background idle repaint, power and display diagnostics, GPU recovery, minimize/restore, and retained renderer state.');
  } finally {
    try { if (instance) await instance.close(); }
    finally { await fs.rm(profile,{recursive:true,force:true,maxRetries:3}).catch(() => {}); }
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
