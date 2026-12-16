"use strict";

const { app, BrowserWindow, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");

const backend = require("./lib/backend");
const { discoverAirUsb } = require("./lib/discover");
const { normalizeHost } = require("./lib/parser");

const APP_NAME = "AirUSB Client";
app.setName(APP_NAME);
if (process.platform === "win32") {
  app.setAppUserModelId("app.airusb.client");
}

const DEFAULT_SETTINGS = {
  lastHost: "",
  knownHosts: [],
  windowsUsbipPath: "",
  macUsbipPath: "",
  linuxUsbipPath: "",
};

let mainWindow = null;
let adminCheck = null;

function settingsFile() {
  return path.join(app.getPath("userData"), "settings.json");
}

function sanitizeSettings(raw) {
  const input = raw && typeof raw === "object" ? raw : {};
  const knownHosts = Array.isArray(input.knownHosts)
    ? input.knownHosts
        .filter((x) => typeof x === "string")
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 12)
    : [];
  return {
    lastHost: typeof input.lastHost === "string" ? input.lastHost.trim() : "",
    knownHosts: Array.from(new Set(knownHosts)),
    windowsUsbipPath: typeof input.windowsUsbipPath === "string" ? input.windowsUsbipPath.trim() : "",
    macUsbipPath: typeof input.macUsbipPath === "string" ? input.macUsbipPath.trim() : "",
    linuxUsbipPath: typeof input.linuxUsbipPath === "string" ? input.linuxUsbipPath.trim() : "",
  };
}

function loadSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
    return sanitizeSettings({ ...DEFAULT_SETTINGS, ...parsed });
  } catch {
    return { ...DEFAULT_SETTINGS, knownHosts: [] };
  }
}

function saveSettings(partial) {
  const next = sanitizeSettings({ ...loadSettings(), ...(partial || {}) });
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2), "utf8");
  } catch (err) {
    return { ok: false, error: err.message, settings: next };
  }
  return { ok: true, settings: next };
}

function checkWindowsAdmin() {
  if (process.platform !== "win32") return Promise.resolve(false);
  if (adminCheck) return adminCheck;
  adminCheck = new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child;
    try {
      child = spawn("net.exe", ["session"], { windowsHide: true, stdio: "ignore" });
    } catch {
      finish(false);
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish(false);
    }, 3000);
    child.on("error", () => finish(false));
    child.on("exit", (code) => finish(code === 0));
  });
  return adminCheck;
}

async function getAppInfo() {
  const settings = loadSettings();
  const backendInfo = backend.getBackendInfo(settings);
  return {
    appName: APP_NAME,
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
    isAdmin: await checkWindowsAdmin(),
    backend: backendInfo,
  };
}

function probeHost(host) {
  return new Promise((resolve) => {
    const cleanHost = normalizeHost(host);
    if (!cleanHost) {
      resolve({ ok: false, host: "", error: "地址为空", latencyMs: 0 });
      return;
    }
    const startedAt = Date.now();
    let settled = false;
    const socket = new net.Socket();
    const finish = (ok, error = "") => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, host: cleanHost, error, latencyMs: Date.now() - startedAt });
    };
    socket.setTimeout(2800);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false, "连接超时"));
    socket.once("error", (err) => finish(false, err.code || err.message));
    try {
      socket.connect(backend.USBIP_PORT, cleanHost);
    } catch (err) {
      finish(false, err.message);
    }
  });
}

function sendBackendEvent(event, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("backend:event", { event, payload });
}

function registerIpc() {
  ipcMain.handle("app:info", () => getAppInfo());
  ipcMain.handle("settings:get", () => loadSettings());
  ipcMain.handle("settings:set", (_event, partial) => saveSettings(partial));

  ipcMain.handle("discover:services", () => discoverAirUsb());

  ipcMain.handle("host:probe", (_event, host) => probeHost(host));

  ipcMain.handle("devices:list", (_event, host) =>
    backend.listDevices({ host, settings: loadSettings() }),
  );

  ipcMain.handle("devices:attached", () =>
    backend.listAttached({ settings: loadSettings() }),
  );

  ipcMain.handle("device:attach", (_event, payload) =>
    backend.attachDevice({
      host: payload?.host,
      busid: payload?.busid,
      device: payload?.device || null,
      settings: loadSettings(),
    }),
  );

  ipcMain.handle("device:detach", (_event, payload) =>
    backend.detachDevice({
      port: payload?.port,
      sessionId: payload?.sessionId,
      settings: loadSettings(),
    }),
  );

  ipcMain.handle("settings:backend-info", (_event, settings) =>
    backend.getBackendInfo(sanitizeSettings({ ...loadSettings(), ...(settings || {}) })),
  );

  ipcMain.handle("host:open-status", async (_event, host) => {
    const cleanHost = normalizeHost(host);
    if (!cleanHost) return { ok: false, error: "地址无效" };
    const urlHost = cleanHost.includes(":") ? `[${cleanHost}]` : cleanHost;
    try {
      await shell.openExternal(`http://${urlHost}/`);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle("app:open-url", async (_event, url) => {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
      return { ok: false, error: "只允许打开 http/https 链接" };
    }
    try {
      await shell.openExternal(url);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle("app:relaunch-admin", async () => {
    if (process.platform !== "win32") return { ok: false, error: "仅 Windows 支持" };
    if (!app.isPackaged) {
      return { ok: false, error: "开发模式下请以管理员身份启动终端后再运行 npm start" };
    }
    try {
      const exe = process.execPath.replace(/'/g, "''");
      const child = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `Start-Process -FilePath '${exe}' -Verb RunAs`,
        ],
        { windowsHide: true, detached: true, stdio: "ignore" },
      );
      child.unref();
      setTimeout(() => app.quit(), 250);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1140,
    height: 780,
    minWidth: 900,
    minHeight: 620,
    show: false,
    backgroundColor: "#0b1220",
    title: APP_NAME,
    autoHideMenuBar: true,
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("file://")) event.preventDefault();
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  return mainWindow;
}

function setupSmokeTest(win) {
  const idx = process.argv.indexOf("--smoke-out");
  const outPath =
    idx >= 0 && process.argv[idx + 1]
      ? process.argv[idx + 1]
      : path.join(app.getPath("temp"), "airusb-client-smoke.png");
  win.webContents.once("did-finish-load", () => {
    setTimeout(async () => {
      try {
        const image = await win.webContents.capturePage();
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, image.toPNG());
        const summary = await win.webContents.executeJavaScript(
          `({ title: document.title, ready: Boolean(window.__airusbReady), cards: document.querySelectorAll('.card').length, bodyText: document.body.innerText.slice(0, 800) })`,
        );
        console.log("SMOKE_RESULT " + JSON.stringify({ outPath, ...summary }));
      } catch (err) {
        console.error("SMOKE_ERROR " + err.message);
      } finally {
        app.quit();
      }
    }, 1200);
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    backend.setNotifier(sendBackendEvent);
    registerIpc();
    const win = createWindow();
    if (process.argv.includes("--smoke-test")) setupSmokeTest(win);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("before-quit", () => {
    backend.dispose();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
