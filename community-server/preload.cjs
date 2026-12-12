'use strict';

const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('communityHost', {
  recordSummary: game => ipcRenderer.invoke('community-host-record-summary',game),
  trophyDiscordState: () => ipcRenderer.invoke('community-host-trophy-discord-state'),
  saveTrophyDiscord: options => ipcRenderer.invoke('community-host-trophy-discord-save',options),
  onConfirmClose: callback => ipcRenderer.on('community-host-confirm-close',() => callback()),
  answerClose: confirmed => ipcRenderer.invoke('community-host-answer-close',confirmed),
  state: () => ipcRenderer.invoke('community-host-state'),
  fitContent: height => ipcRenderer.invoke('community-host-fit-content',height),
  onProxyExit: callback => ipcRenderer.on('community-host-proxy-exit',(_,message) => callback(message)),
  uninstallWindowsService: () => ipcRenderer.invoke('community-host-uninstall-service'),
  checkServiceConnection: () => ipcRenderer.invoke('community-host-check-service-connection'),
  reinstallWindowsService: () => ipcRenderer.invoke('community-host-reinstall-service'),
  saveServiceCutoffs: options => ipcRenderer.invoke('community-host-save-service-cutoffs',options),
  installWindowsService: options => ipcRenderer.invoke('community-host-install-service',options),
  start: options => ipcRenderer.invoke('community-host-start', options),
  stop: () => ipcRenderer.invoke('community-host-stop'),
  chooseDirectory: initial => ipcRenderer.invoke('community-host-choose-directory', initial),
  chooseUpdates: () => ipcRenderer.invoke('community-host-choose-updates'),
  openUpdates: () => ipcRenderer.invoke('community-host-open-updates'),
  githubState: () => ipcRenderer.invoke('community-host-github-state'),
  saveGithubUpdates: options => ipcRenderer.invoke('community-host-github-save',options),
  downloadServer: () => ipcRenderer.invoke('community-host-download-server'),
  updateWindowsService: () => ipcRenderer.invoke('community-host-update-service'),
  installServer: () => ipcRenderer.invoke('community-host-install-server'),
  checkGithubUpdates: () => ipcRenderer.invoke('community-host-github-check'),
  onGithubStatus: callback => ipcRenderer.on('community-host-github-status',(_,state) => callback(state)),
  bundledKey: () => ipcRenderer.invoke('community-host-bundled-key'),
  generateKey: () => ipcRenderer.invoke('community-host-generate-key'),
  copy: value => ipcRenderer.invoke('community-host-copy', value)
});
