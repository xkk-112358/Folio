'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('folioDesktop', Object.freeze({
  uninstall: () => ipcRenderer.invoke('folio:uninstall'),
}));
