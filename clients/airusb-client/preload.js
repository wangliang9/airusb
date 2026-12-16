"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("airusb", {
  getAppInfo: () => ipcRenderer.invoke("app:info"),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (partial) => ipcRenderer.invoke("settings:set", partial),
  getBackendInfo: (settings) => ipcRenderer.invoke("settings:backend-info", settings),
  discover: () => ipcRenderer.invoke("discover:services"),
  probeHost: (host) => ipcRenderer.invoke("host:probe", host),
  listDevices: (host) => ipcRenderer.invoke("devices:list", host),
  listAttached: () => ipcRenderer.invoke("devices:attached"),
  attachDevice: (payload) => ipcRenderer.invoke("device:attach", payload),
  detachDevice: (payload) => ipcRenderer.invoke("device:detach", payload),
  openStatusPage: (host) => ipcRenderer.invoke("host:open-status", host),
  openExternal: (url) => ipcRenderer.invoke("app:open-url", url),
  relaunchAdmin: () => ipcRenderer.invoke("app:relaunch-admin"),
  onBackendEvent: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("backend:event", listener);
    return () => ipcRenderer.removeListener("backend:event", listener);
  },
});
