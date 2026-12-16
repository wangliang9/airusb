"use strict";

const $ = (id) => document.getElementById(id);

const ICONS = {
  usb: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v6M9 6h6M12 9v9"/><circle cx="12" cy="20" r="2"/><path d="M7 10l-2 2v2M17 10l2 2v2"/></svg>`,
  printer: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V4h12v5"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 17h10v3H7z"/><path d="M17 12h.01"/></svg>`,
  storage: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/></svg>`,
  audio: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13v-1a8 8 0 0 1 16 0v1"/><rect x="3" y="13" width="4" height="6" rx="1.5"/><rect x="17" y="13" width="4" height="6" rx="1.5"/></svg>`,
  hid: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="3" width="10" height="18" rx="5"/><path d="M12 7v4M10 9h4"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="9"/></svg>`,
  emptyBox: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg>`,
  alert: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4M12 17h.01"/><path d="M10.3 4.3L2.6 17.6A2 2 0 0 0 4.3 20.6h15.4a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>`,
  plug: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0V8zM12 17v5"/></svg>`,
};

const state = {
  info: null,
  settings: { lastHost: "", knownHosts: [] },
  host: "",
  online: null,
  loadingHost: false,
  discovering: false,
  devices: [],
  attached: [],
  listError: "",
  attachedError: "",
  discovered: [],
  busyAttach: new Set(),
  busyDetach: new Set(),
  requestSeq: 0,
};

function getBackend() {
  return state.info?.backend || null;
}

function backendFound() {
  return Boolean(getBackend()?.found);
}

function platformName(platform = state.info?.platform) {
  if (platform === "win32") return "Windows";
  if (platform === "darwin") return "macOS";
  if (platform === "linux") return "Linux";
  return platform || "未知平台";
}

function normalizeHostInput(input) {
  if (typeof input !== "string") return "";
  let value = input.trim().replace(/^["']|["']$/g, "");
  if (!value) return "";
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  value = value.split(/[/?#]/, 1)[0];
  const bracket = value.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracket) return bracket[1];
  if ((value.match(/:/g) || []).length === 1) {
    const idx = value.lastIndexOf(":");
    if (/^\d+$/.test(value.slice(idx + 1))) value = value.slice(0, idx);
  }
  return value.trim();
}

function makeEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = text;
  return el;
}

function log(message, level = "info") {
  const panel = $("logPanel");
  if (!panel) return;
  const text = String(message ?? "");
  const lines = text.split(/\r?\n/).filter((line, idx, arr) => line.trim() || arr.length === 1);
  const time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  for (const line of lines) {
    const row = makeEl("div", `log-line ${level}`);
    row.appendChild(makeEl("span", "log-time", time));
    row.appendChild(makeEl("span", "log-msg", line));
    panel.appendChild(row);
  }
  while (panel.children.length > 200) panel.removeChild(panel.firstChild);
  panel.scrollTop = panel.scrollHeight;
}

let toastTimer = null;
function toast(message, type = "info") {
  const el = $("toast");
  if (!el) return;
  el.textContent = message;
  el.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add("hidden");
  }, 3600);
}

function setServerStatus(kind, text) {
  const badge = $("serverStatus");
  badge.className = `status-badge ${kind}`;
  $("serverStatusText").textContent = text;
}

function renderKnownHosts() {
  const dl = $("knownHosts");
  dl.innerHTML = "";
  const hosts = [];
  if (state.host) hosts.push(state.host);
  for (const h of state.settings.knownHosts || []) {
    if (h && !hosts.includes(h)) hosts.push(h);
  }
  for (const h of hosts.slice(0, 12)) {
    const opt = document.createElement("option");
    opt.value = h;
    dl.appendChild(opt);
  }
}

function renderStatic() {
  const info = state.info;
  if (!info) return;
  const backend = getBackend();
  const parts = [platformName(info.platform), info.arch];
  if (backend?.label) parts.push(backend.label);
  if (info.platform === "win32" && info.isAdmin) parts.push("管理员");
  $("platformText").textContent = parts.join(" · ");
  $("platformPill").title = backend?.path ? `后端路径: ${backend.path}` : "未检测到 USB/IP 后端";

  const showAdmin = info.platform === "win32" && !info.isAdmin;
  $("btnAdmin").classList.toggle("hidden", !showAdmin);

  $("macNote").classList.toggle("hidden", info.platform !== "darwin");
}

function renderBackendWarning() {
  const wrap = $("backendWarning");
  const backend = getBackend();
  if (!backend || backend.found) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  $("backendWarningText").textContent = backend.hint || `未检测到 ${backend.label || "USB/IP 后端"}。`;

  const actions = $("backendWarningActions");
  actions.innerHTML = "";
  if (backend.downloadUrl) {
    const downloadBtn = makeEl("button", "btn primary", `下载 ${backend.label}`);
    downloadBtn.addEventListener("click", async () => {
      const res = await window.airusb.openExternal(backend.downloadUrl);
      if (!res?.ok) toast(res?.error || "无法打开下载页面", "error");
    });
    actions.appendChild(downloadBtn);
  }
  const settingsBtn = makeEl("button", "btn ghost", "打开设置");
  settingsBtn.addEventListener("click", openSettingsDialog);
  actions.appendChild(settingsBtn);

  const recheckBtn = makeEl("button", "btn ghost", "重新检测");
  recheckBtn.addEventListener("click", async () => {
    await refreshAppInfo();
    log("已重新检测 USB/IP 后端", "info");
  });
  actions.appendChild(recheckBtn);
}

function renderDiscovered() {
  const wrap = $("discoveredWrap");
  const list = $("discoveredList");
  list.innerHTML = "";
  if (!state.discovered.length) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  for (const svc of state.discovered) {
    const chip = makeEl("button", "chip");
    chip.title = `使用 ${svc.host} 连接`;
    chip.appendChild(makeEl("span", "", svc.name || svc.host));
    const addr = (svc.addresses && svc.addresses[0]) || svc.host;
    chip.appendChild(makeEl("small", "", addr));
    chip.addEventListener("click", () => {
      state.host = normalizeHostInput(svc.host);
      $("hostInput").value = state.host;
      log(`选择发现的设备: ${state.host}`, "info");
      connectFromInput();
    });
    list.appendChild(chip);
  }
}

function emptyState({ icon = "emptyBox", title, detail, error = false }) {
  const wrap = makeEl("div", `empty-state${error ? " error" : ""}`);
  const iconWrap = makeEl("div", "empty-icon");
  iconWrap.innerHTML = ICONS[icon] || ICONS.emptyBox;
  wrap.appendChild(iconWrap);
  wrap.appendChild(makeEl("strong", "", title));
  if (detail) wrap.appendChild(makeEl("p", "", detail));
  return wrap;
}

function pickDeviceIcon(device) {
  const text = `${device.description || ""} ${device.product || ""} ${(device.interfaces || []).join(" ")}`;
  if (/printer/i.test(text)) return "printer";
  if (/mass storage|scsi|disk|storage/i.test(text)) return "storage";
  if (/audio|sound|speaker|headset/i.test(text)) return "audio";
  if (/\bhid\b|keyboard|mouse/i.test(text)) return "hid";
  return "usb";
}

function addTags(container, tags) {
  for (const t of tags) {
    if (!t || !t.text) continue;
    const tag = makeEl("span", `tag ${t.cls || ""}`.trim(), t.text);
    if (t.title) tag.title = t.title;
    else tag.title = t.text;
    container.appendChild(tag);
  }
}

function renderDevices() {
  const list = $("deviceList");
  $("deviceCount").textContent = String(state.devices.length);
  list.innerHTML = "";

  if (state.loadingHost && !state.devices.length && backendFound()) {
    for (let i = 0; i < 3; i++) list.appendChild(makeEl("div", "skeleton"));
    return;
  }

  const backend = getBackend();
  if (!backend?.found) {
    list.appendChild(
      emptyState({
        icon: "alert",
        title: "尚未安装 USB/IP 后端",
        detail: backend?.hint || "请安装 usbip-win2（Windows）或 usbip-macos（macOS）。",
        error: true,
      }),
    );
    return;
  }

  if (!state.host) {
    list.appendChild(
      emptyState({
        icon: "usb",
        title: "等待连接 AirUSB 设备",
        detail: "在上方输入开发板的主机名或 IP，或点击「发现设备」自动搜索局域网中的 AirUSB。",
      }),
    );
    return;
  }

  if (state.listError) {
    list.appendChild(
      emptyState({
        icon: "alert",
        title: "无法读取设备列表",
        detail: state.listError,
        error: true,
      }),
    );
    return;
  }

  if (!state.devices.length) {
    list.appendChild(
      emptyState({
        icon: "emptyBox",
        title: "没有发现可导入的 USB 设备",
        detail: "请确认 AirUSB 已连上 Wi-Fi、USB 设备已插入开发板，然后点击刷新。",
      }),
    );
    return;
  }

  for (const dev of state.devices) {
    const item = makeEl("div", "item device-item");
    const icon = makeEl("div", "item-icon");
    icon.innerHTML = ICONS[pickDeviceIcon(dev)] || ICONS.usb;
    item.appendChild(icon);

    const main = makeEl("div", "item-main");
    let title = dev.product && dev.product !== "unknown product" ? dev.product : "";
    if (!title) title = dev.description && !/^[0-9a-f]{4}:[0-9a-f]{4}$/i.test(dev.description) ? dev.description : `USB 设备 ${dev.vid}:${dev.pid}`;
    main.appendChild(makeEl("div", "item-title", title));

    const subParts = [];
    if (dev.vendor && dev.vendor !== "unknown vendor") subParts.push(dev.vendor);
    if (dev.description && dev.description !== title && !subParts.includes(dev.description)) {
      subParts.push(dev.description);
    }
    if (dev.speed && !subParts.includes(dev.speed)) subParts.push(dev.speed);
    if (subParts.length) main.appendChild(makeEl("div", "item-sub", subParts.join(" · ")));

    const tagsWrap = makeEl("div", "item-tags");
    const tags = [
      { text: `${dev.vid}:${dev.pid}`, cls: "mono" },
      { text: `Bus ${dev.busid}`, cls: "accent" },
    ];
    if (dev.path && dev.path !== dev.busid) tags.push({ text: dev.path, cls: "mono" });
    for (const iface of (dev.interfaces || []).slice(0, 2)) {
      tags.push({ text: iface, cls: "" });
    }
    addTags(tagsWrap, tags);
    main.appendChild(tagsWrap);
    item.appendChild(main);

    const busy = state.busyAttach.has(dev.busid);
    const btn = makeEl("button", "btn small primary");
    if (busy) {
      btn.appendChild(makeEl("span", "spinner"));
      btn.appendChild(makeEl("span", "", "导入中…"));
      btn.disabled = true;
    } else {
      btn.appendChild(makeEl("span", "", "导入"));
      btn.addEventListener("click", () => attachDevice(dev));
    }
    item.appendChild(btn);
    list.appendChild(item);
  }
}

function renderAttached() {
  const list = $("attachedList");
  $("attachedCount").textContent = String(state.attached.length);
  list.innerHTML = "";

  const backend = getBackend();
  if (!backend?.found) {
    list.appendChild(
      emptyState({
        icon: "alert",
        title: "尚未安装 USB/IP 后端",
        detail: backend?.hint || "",
        error: true,
      }),
    );
    return;
  }

  if (state.loadingHost && !state.attached.length) {
    list.appendChild(makeEl("div", "skeleton"));
    list.appendChild(makeEl("div", "skeleton"));
    return;
  }

  if (state.attachedError) {
    list.appendChild(
      emptyState({
        icon: "alert",
        title: "无法读取已附加设备",
        detail: state.attachedError,
        error: true,
      }),
    );
    return;
  }

  if (!state.attached.length) {
    list.appendChild(
      emptyState({
        icon: "check",
        title: "尚未附加任何设备",
        detail:
          state.info?.platform === "darwin"
            ? "从左侧选择设备并点击「导入」，客户端会启动 usbip-macos 建立连接。"
            : "从左侧选择 AirUSB 上的 USB 设备并点击「导入」，Windows 会像插上本地设备一样识别它。",
      }),
    );
    return;
  }

  for (const entry of state.attached) {
    const item = makeEl("div", "item attached-item");
    const icon = makeEl("div", "item-icon green");
    icon.innerHTML = ICONS.plug;
    item.appendChild(icon);

    const main = makeEl("div", "item-main");
    const title = makeEl("div", "item-title");
    title.appendChild(document.createTextNode(entry.port !== null && entry.port !== undefined ? `端口 ${entry.port}` : "活动连接"));
    const statusTag = makeEl("span", "tag success", "已连接");
    title.appendChild(statusTag);
    if (entry.busid) title.appendChild(makeEl("span", "tag mono", `Bus ${entry.busid}`));
    main.appendChild(title);

    const subParts = [];
    if (entry.product && entry.product !== "unknown product") subParts.push(entry.product);
    if (entry.description && entry.description !== entry.product) subParts.push(entry.description);
    if (subParts.length) main.appendChild(makeEl("div", "item-sub", subParts.join(" · ")));

    const tagsWrap = makeEl("div", "item-tags");
    const tags = [];
    if (entry.vid && entry.pid) tags.push({ text: `${entry.vid}:${entry.pid}`, cls: "mono" });
    if (entry.host) tags.push({ text: entry.host, cls: "accent" });
    if (entry.speed) tags.push({ text: entry.speed, cls: "" });
    if (entry.serial) tags.push({ text: `SN ${entry.serial}`, cls: "mono" });
    if (entry.mode) tags.push({ text: entry.mode, cls: "" });
    addTags(tagsWrap, tags);
    main.appendChild(tagsWrap);
    item.appendChild(main);

    const key = entry.sessionId || String(entry.port);
    const busy = state.busyDetach.has(key);
    const btn = makeEl("button", "btn small danger");
    if (busy) {
      btn.appendChild(makeEl("span", "spinner"));
      btn.appendChild(makeEl("span", "", "断开中…"));
      btn.disabled = true;
    } else {
      btn.appendChild(makeEl("span", "", "断开"));
      btn.addEventListener("click", () => detachDevice(entry));
    }
    item.appendChild(btn);
    list.appendChild(item);
  }
}

function renderAll() {
  renderStatic();
  renderBackendWarning();
  renderDiscovered();
  renderDevices();
  renderAttached();
  $("btnStatusPage").disabled = !state.host;
}

async function refreshAppInfo() {
  try {
    state.info = await window.airusb.getAppInfo();
  } catch (err) {
    log(`读取应用信息失败: ${err.message}`, "error");
  }
  renderAll();
}

async function saveHostSettings(host) {
  const known = [host, ...(state.settings.knownHosts || [])].filter(Boolean);
  const knownHosts = Array.from(new Set(known)).slice(0, 12);
  try {
    const res = await window.airusb.saveSettings({ lastHost: host, knownHosts });
    if (res?.ok) state.settings = res.settings;
    else if (res?.settings) state.settings = res.settings;
  } catch {
    // setting persistence is best-effort
  }
  renderKnownHosts();
}

async function connectFromInput() {
  const host = normalizeHostInput($("hostInput").value);
  if (!host) {
    toast("请输入 AirUSB 地址，或点击「发现设备」", "error");
    $("hostInput").focus();
    return;
  }
  state.host = host;
  $("hostInput").value = host;
  await saveHostSettings(host);
  await refreshAll();
}

async function refreshAll({ silent = false } = {}) {
  if (!state.host) return;
  const seq = ++state.requestSeq;
  state.loadingHost = true;
  setServerStatus("checking", "检测中");
  $("statusText").textContent = `正在连接 ${state.host}…`;
  renderDevices();
  renderAttached();

  const found = backendFound();
  const probePromise = window.airusb.probeHost(state.host);
  const listPromise = found ? window.airusb.listDevices(state.host) : Promise.resolve(null);
  const attachedPromise = found ? window.airusb.listAttached() : Promise.resolve(null);

  let probe;
  let listRes;
  let attachedRes;
  try {
    [probe, listRes, attachedRes] = await Promise.all([probePromise, listPromise, attachedPromise]);
  } catch (err) {
    if (seq !== state.requestSeq) return;
    state.loadingHost = false;
    state.online = false;
    state.listError = err.message;
    setServerStatus("offline", "离线");
    $("statusText").textContent = err.message;
    renderAll();
    log(`刷新失败: ${err.message}`, "error");
    return;
  }
  if (seq !== state.requestSeq) return;

  state.loadingHost = false;
  const listOk = Boolean(listRes?.ok);
  state.online = Boolean(probe?.ok || listOk);

  if (state.online) {
    setServerStatus("online", probe?.ok ? `在线 · ${probe.latencyMs} ms` : "在线");
  } else {
    setServerStatus("offline", "离线");
  }

  if (!found) {
    const backend = getBackend();
    state.devices = [];
    state.attached = [];
    state.listError = backend?.hint || "未检测到 USB/IP 后端";
    state.attachedError = state.listError;
    $("statusText").textContent = state.online
      ? `${state.host} 可达，但缺少本地 USB/IP 后端`
      : `${state.host} 不可达，且缺少本地 USB/IP 后端`;
    if (!silent) log(state.listError, "error");
    renderAll();
    return;
  }

  if (listRes) {
    if (listRes.ok) {
      state.devices = listRes.devices || [];
      state.listError = "";
      if (!silent) {
        log(`$ ${listRes.command || `list -r ${state.host}`}`, "command");
        log(`发现 ${state.devices.length} 个可导入设备`, "info");
      }
    } else {
      state.devices = [];
      state.listError = listRes.error || "读取设备列表失败";
      log(`读取设备列表失败: ${state.listError}`, "error");
    }
  }

  if (attachedRes) {
    if (attachedRes.ok) {
      state.attached = attachedRes.attached || [];
      state.attachedError = "";
    } else {
      state.attached = [];
      state.attachedError = attachedRes.error || "读取已附加设备失败";
      log(`读取已附加设备失败: ${state.attachedError}`, "error");
    }
  }

  if (state.online) {
    const backend = getBackend();
    $("statusText").textContent = `${state.host} · ${backend?.label || "USB/IP"} 已响应${state.devices.length ? ` · ${state.devices.length} 个设备可导入` : ""}`;
  } else {
    const reason = probe?.error || listRes?.error || "无法连接";
    $("statusText").textContent = `无法连接 ${state.host}:3240（${reason}）`;
  }

  renderAll();
}

async function runDiscover({ auto = false } = {}) {
  if (state.discovering) return;
  state.discovering = true;
  const btn = $("btnDiscover");
  btn.disabled = true;
  const label = btn.querySelector("span");
  const originalLabel = label.textContent;
  label.textContent = "搜索中…";
  if (!auto) {
    log("正在通过 mDNS 搜索 _usbip._tcp 服务…", "info");
    $("statusText").textContent = "正在局域网中搜索 AirUSB 设备…";
  }
  let services = [];
  try {
    services = await window.airusb.discover();
    if (!Array.isArray(services)) services = [];
  } catch (err) {
    log(`mDNS 搜索失败: ${err.message}`, "warn");
  }
  state.discovering = false;
  btn.disabled = false;
  label.textContent = originalLabel;
  state.discovered = services;
  renderDiscovered();

  if (services.length) {
    log(`mDNS 发现 ${services.length} 个 AirUSB 设备`, "success");
    if (!state.host) {
      state.host = normalizeHostInput(services[0].host);
      $("hostInput").value = state.host;
      await saveHostSettings(state.host);
      await refreshAll();
    }
  } else if (!auto) {
    log("未发现 mDNS 设备（AirUSB 可能不在同一网段），可手动输入开发板 IP 或 airusb-xxxxxx.local", "warn");
    toast("未发现局域网中的 AirUSB 设备，可手动输入地址");
  }
}

async function refreshAttachedOnly() {
  if (!backendFound()) {
    renderAttached();
    return;
  }
  try {
    const res = await window.airusb.listAttached();
    if (res?.ok) {
      state.attached = res.attached || [];
      state.attachedError = "";
    } else if (res?.error) {
      state.attachedError = res.error;
    }
  } catch (err) {
    state.attachedError = err.message;
  }
  renderAttached();
}

async function attachDevice(device) {
  if (!state.host || !device || state.busyAttach.has(device.busid)) return;
  state.busyAttach.add(device.busid);
  renderDevices();
  log(`正在导入设备 ${device.busid} (${device.vid}:${device.pid})…`, "command");
  let res;
  try {
    res = await window.airusb.attachDevice({
      host: state.host,
      busid: device.busid,
      device,
    });
  } catch (err) {
    res = { ok: false, error: err.message };
  }
  state.busyAttach.delete(device.busid);
  if (res?.ok) {
    log(res.command ? `$ ${res.command}` : `usbip-macos attach --busid ${device.busid}`, "command");
    log(`导入成功: ${res.message || "设备已连接"}`, "success");
    toast("已导入 USB 设备", "success");
  } else {
    const msg = res?.error || "导入失败";
    log(`导入失败: ${msg}`, "error");
    toast(`导入失败: ${msg}`, "error");
  }
  await refreshAll({ silent: true });
}

async function detachDevice(entry) {
  const key = entry.sessionId || String(entry.port);
  if (state.busyDetach.has(key)) return;
  state.busyDetach.add(key);
  renderAttached();
  log(`正在断开端口 ${entry.port ?? entry.sessionId}…`, "command");
  let res;
  try {
    res = await window.airusb.detachDevice({
      port: entry.port,
      sessionId: entry.sessionId,
    });
  } catch (err) {
    res = { ok: false, error: err.message };
  }
  state.busyDetach.delete(key);
  if (res?.ok) {
    log(`断开成功: ${res.message || "设备已断开"}`, "success");
    toast("已断开设备", "success");
  } else {
    const msg = res?.error || "断开失败";
    log(`断开失败: ${msg}`, "error");
    toast(`断开失败: ${msg}`, "error");
  }
  await refreshAll({ silent: true });
}

function openSettingsDialog() {
  const info = state.info;
  const platform = info?.platform;
  $("winPath").value = state.settings.windowsUsbipPath || "";
  $("macPath").value = state.settings.macUsbipPath || "";
  $("fieldWin").classList.toggle("hidden", platform === "darwin");
  $("fieldMac").classList.toggle("hidden", platform !== "darwin");

  const backend = getBackend();
  const lines = [];
  if (backend) {
    lines.push(`当前后端：${backend.label} · ${backend.found ? "已检测到" : "未找到"}`);
    lines.push(`路径：${backend.path || "—"}`);
    if (backend.hint) lines.push(backend.hint);
  }
  $("backendDetail").textContent = lines.join("\n");
  $("settingsDialog").showModal();
}

async function saveSettingsFromDialog() {
  const partial = {
    windowsUsbipPath: $("winPath").value.trim(),
    macUsbipPath: $("macPath").value.trim(),
  };
  try {
    const res = await window.airusb.saveSettings(partial);
    if (res?.settings) state.settings = res.settings;
    if (!res?.ok) toast(res?.error || "保存失败", "error");
    else toast("设置已保存", "success");
  } catch (err) {
    toast(`保存失败: ${err.message}`, "error");
  }
  $("settingsDialog").close();
  await refreshAppInfo();
  const backend = getBackend();
  log(`后端检测: ${backend?.label} ${backend?.found ? "可用" : "未找到"}${backend?.path ? ` (${backend.path})` : ""}`, backend?.found ? "success" : "warn");
  if (state.host && backendFound()) {
    await refreshAll({ silent: true });
  }
}

function handleBackendEvent({ event, payload }) {
  if (event === "backend-output" && payload?.text) {
    for (const line of String(payload.text).split(/\r?\n/)) {
      const text = line.trim();
      if (text) log(`[usbip-macos] ${text}`, "info");
    }
  }
  if (event === "attach-exit") {
    if (payload?.detaching) {
      log("usbip-macos 已断开设备", "info");
    } else if (payload?.error) {
      log(`usbip-macos 连接中断: ${payload.error}`, "error");
      toast(`usbip-macos 连接中断: ${payload.error}`, "error");
    } else {
      log("usbip-macos 连接已结束", "info");
    }
    refreshAttachedOnly();
  }
}

function bindEvents() {
  $("btnConnect").addEventListener("click", connectFromInput);
  $("hostInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      connectFromInput();
    }
  });
  $("btnDiscover").addEventListener("click", () => runDiscover());
  $("btnRefreshDevices").addEventListener("click", () => {
    if (!state.host) {
      toast("请先输入 AirUSB 地址并连接", "error");
      $("hostInput").focus();
      return;
    }
    refreshAll();
  });
  $("btnRefreshAttached").addEventListener("click", async () => {
    await refreshAttachedOnly();
    if (state.host && backendFound()) await refreshAll({ silent: true });
  });
  $("btnStatusPage").addEventListener("click", async () => {
    if (!state.host) return;
    const res = await window.airusb.openStatusPage(state.host);
    if (!res?.ok) toast(res?.error || "无法打开状态页", "error");
    else log(`在浏览器打开 http://${state.host}/`, "info");
  });
  $("btnSettings").addEventListener("click", openSettingsDialog);
  $("btnSettingsCancel").addEventListener("click", (e) => {
    e.preventDefault();
    $("settingsDialog").close();
  });
  $("btnSettingsSave").addEventListener("click", async (e) => {
    e.preventDefault();
    await saveSettingsFromDialog();
  });
  $("settingsDialog").addEventListener("submit", (e) => e.preventDefault());

  $("btnAdmin").addEventListener("click", async () => {
    const res = await window.airusb.relaunchAdmin();
    if (!res?.ok) {
      toast(res?.error || "无法以管理员身份重启", "error");
      log(`提权失败: ${res?.error || "未知错误"}`, "error");
    }
  });

  $("btnClearLog").addEventListener("click", () => {
    $("logPanel").innerHTML = "";
  });

  window.airusb.onBackendEvent(handleBackendEvent);
}

async function init() {
  bindEvents();
  try {
    state.info = await window.airusb.getAppInfo();
  } catch (err) {
    log(`读取应用信息失败: ${err.message}`, "error");
  }
  try {
    state.settings = await window.airusb.getSettings();
  } catch {
    // use defaults
  }
  state.host = normalizeHostInput(state.settings.lastHost || "");
  $("hostInput").value = state.host;
  renderKnownHosts();
  renderAll();

  const info = state.info;
  const backend = getBackend();
  log(
    `AirUSB Client${info?.version ? ` v${info.version}` : ""} 已启动 · ${platformName(info?.platform)} ${info?.arch || ""}`,
    "info",
  );
  if (backend) {
    log(
      `后端 ${backend.label}: ${backend.found ? `已就绪 (${backend.path})` : "未找到"}`,
      backend.found ? "success" : "warn",
    );
  }

  if (state.host) {
    await refreshAll();
  } else {
    setTimeout(() => runDiscover({ auto: true }), 350);
  }
  window.__airusbReady = true;
}

init();
