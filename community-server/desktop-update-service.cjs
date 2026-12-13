'use strict';

const {execFile} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {promisify} = require('node:util');
const {createReleasePuller} = require('./github-updates.cjs');

const runFile = promisify(execFile);
const releaseCheckInterval = 5 * 60_000;

async function decryptToken(encrypted) {
  const powershell = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const {stdout} = await runFile(powershell,['-NoProfile','-NonInteractive','-Command',String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$bytes = [Convert]::FromBase64String($env:TT_DESKTOP_UPDATE_TOKEN)
$clear = [Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine)
[Console]::Write([Text.Encoding]::UTF8.GetString($clear))
`],{windowsHide:true,timeout:10_000,env:{...process.env,TT_DESKTOP_UPDATE_TOKEN:encrypted}});
  return stdout;
}

function startDesktopUpdateService(configFile, directory, {publicEdition,version,
  pull = createReleasePuller(directory,undefined,undefined,version,publicEdition), readToken = decryptToken,
  report = console.log, reportError = console.error} = {}) {
  let configuration, cachedToken, current, stopped = false;
  async function check() {
    if (stopped) return;
    let saved;
    try {
      saved = JSON.parse(fs.readFileSync(configFile,'utf8')).desktopUpdates;
    } catch {
      reportError('Could not read the Windows service desktop update settings.');
      return;
    }
    const next = saved?.enabled === true && (publicEdition || saved.protectedToken) ? {
      protectedToken:saved.protectedToken
    } : undefined;
    if (Boolean(configuration) !== Boolean(next) || configuration?.protectedToken !== next?.protectedToken) {
      configuration = next;
      cachedToken = undefined;
      current?.abort();
    }
    if (!configuration || current) return;
    const operation = new AbortController();
    current = operation;
    try {
      const token = cachedToken ?? (configuration.protectedToken ? await readToken(configuration.protectedToken) : '');
      operation.signal.throwIfAborted();
      cachedToken = token;
      report(await pull(token || undefined,operation.signal,report,{autoDownload:true}));
    } catch (error) {
      if (!operation.signal.aborted) reportError('Desktop update check failed. ' + error.message);
    } finally {
      current = undefined;
      if (operation.signal.aborted && !stopped) void check();
    }
  }

  // An atomic settings replacement can enable or disable mirroring without restarting hosting.
  fs.watchFile(configFile,{interval:2000,persistent:false},check);
  const timer = setInterval(check,releaseCheckInterval).unref();
  void check();
  return () => {
    stopped = true;
    clearInterval(timer);
    fs.unwatchFile(configFile,check);
    current?.abort();
  };
}

module.exports = {startDesktopUpdateService};
