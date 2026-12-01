'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('folioDesktop', Object.freeze({
  uninstall: () => ipcRenderer.invoke('folio:uninstall'),
  checkUpdates: () => ipcRenderer.invoke('folio:check-updates'),
  openRelease: () => ipcRenderer.invoke('folio:open-release'),
  onUpdateResult: callback => { const listener=(_event,value)=>callback(value);ipcRenderer.on('folio:update-result',listener);return ()=>ipcRenderer.removeListener('folio:update-result',listener); },
  parserStatus: () => ipcRenderer.invoke('folio:parser-status'),
  installParser: python => ipcRenderer.invoke('folio:parser-install',python),
  pickPython: () => ipcRenderer.invoke('folio:parser-pick-python'),
  onParserProgress: callback => { const listener=(_event,value)=>callback(value);ipcRenderer.on('folio:parser-progress',listener);return ()=>ipcRenderer.removeListener('folio:parser-progress',listener); },
}));
