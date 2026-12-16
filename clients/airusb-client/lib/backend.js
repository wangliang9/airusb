"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { normalizeHost, parseDeviceList, parsePortList } = require("./parser");

const USBIP_PORT = 3240;

/** Active macOS usbip-macos attach child processes, keyed by session id. */
const macAttachments = new Map();
let notifier = null;

function setNotifier(fn) {
  notifier = typeof fn === "function" ? fn : null;
}

function emit(event, payload) {
  if (!notifier) return;
  try {
    notifier(event, payload);
  } catch {
    // renderer may have gone away
  }
}

function expandHome(p) {
  if (!p) return p;
  if (p === "~") return os.homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

function isFile(p) {
  try {
    return Boolean(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function findOnPath(names) {
  const list = Array.isArray(names) ? names : [names];
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of list) {
      const candidate = path.join(dir, name);
      if (isFile(candidate)) return candidate;
    }
  }
  return "";
}

function resolveMaybeAppBundle(p) {
  if (!p) return "";
  const expanded = expandHome(String(p).trim().replace(/^["']|["']$/g, ""));
  if (!expanded) return "";
  try {
    if (fs.statSync(expanded).isDirectory()) {
      if (expanded.endsWith(".app")) {
        const inner = path.join(expanded, "Contents", "MacOS", "usbip-macos");
        if (isFile(inner)) return inner;
      }
      if (fs.existsSync(path.join(expanded, "Contents", "MacOS", "usbip-macos"))) {
        return path.join(expanded, "Contents", "MacOS", "usbip-macos");
      }
      const nested = path.join(expanded, "usbip-macos");
      if (isFile(nested)) return nested;
    }
  } catch {
    // not existing
  }
  return expanded;
}

function pickFirstExisting(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const resolved = resolveMaybeAppBundle(candidate);
    if (isFile(resolved)) return resolved;
  }
  return "";
}

function getBackendInfo(settings = {}) {
  const platform = process.platform;

  if (platform === "win32") {
    const override = resolveMaybeAppBundle(settings.windowsUsbipPath || "");
    const pathHit = findOnPath(["usbip.exe", "usbip"]);
    const found = pickFirstExisting([
      override,
      "C:\\Program Files\\USBip\\usbip.exe",
      "C:\\Program Files (x86)\\USBip\\usbip.exe",
      pathHit,
    ]);
    return {
      platform,
      kind: "usbip-win2",
      label: "usbip-win2",
      found: Boolean(found),
      path: found,
      appBundle: false,
      downloadUrl: "https://github.com/vadimgrn/usbip-win2/releases/latest",
      hint: found
        ? ""
        : "未找到 usbip.exe。请安装 usbip-win2，或在设置中指定 usbip.exe 的完整路径。",
    };
  }

  if (platform === "darwin") {
    const override = resolveMaybeAppBundle(settings.macUsbipPath || "");
    const pathHit = findOnPath(["usbip-macos"]);
    const found = pickFirstExisting([
      override,
      "/Applications/usbip.app/Contents/MacOS/usbip-macos",
      path.join(os.homedir(), "Applications/usbip.app/Contents/MacOS/usbip-macos"),
      "/Applications/usbip-macos.app/Contents/MacOS/usbip-macos",
      path.join(os.homedir(), "Applications/usbip-macos.app/Contents/MacOS/usbip-macos"),
      "/opt/homebrew/bin/usbip-macos",
      "/usr/local/bin/usbip-macos",
      pathHit,
    ]);
    return {
      platform,
      kind: "usbip-macos",
      label: "usbip-macos",
      found: Boolean(found),
      path: found,
      appBundle: found.includes(".app/Contents/MacOS/"),
      downloadUrl: "https://github.com/karstx/usbip-macos/releases/latest",
      hint: found
        ? ""
        : "未找到 usbip-macos。macOS 需要先安装 usbip-macos（推荐下载其预签名 usbip.app 并拖入「应用程序」），或在设置中指定可执行文件路径。",
    };
  }

  const found = pickFirstExisting([
    resolveMaybeAppBundle(settings.linuxUsbipPath || ""),
    findOnPath(["usbip"]),
  ]);
  return {
    platform,
    kind: "usbip",
    label: "usbip",
    found: Boolean(found),
    path: found,
    appBundle: false,
    downloadUrl: "",
    hint: found ? "" : "未找到 usbip 命令。",
  };
}

function runCommand(exe, args, { timeout = 15000, env = {} } = {}) {
  return new Promise((resolve) => {
    let child;
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;

    const finish = (extra = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        code: null,
        stdout,
        stderr,
        timedOut,
        error: "",
        ...extra,
      });
    };

    try {
      child = spawn(exe, args, {
        windowsHide: true,
        env: { ...process.env, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      resolve({
        ok: false,
        code: null,
        stdout: "",
        stderr: "",
        timedOut: false,
        error: err.message,
      });
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish({ error: `命令超时（${timeout}ms）` });
    }, timeout);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      finish({ error: err.message });
    });
    child.on("close", (code) => {
      finish({ ok: code === 0 && !timedOut, code });
    });
  });
}

function cleanOutput(result) {
  const out = (result.stdout || "").trim();
  const err = (result.stderr || "").trim();
  return {
    stdout: out,
    stderr: err,
    message: err || out || result.error || (result.code !== null ? `退出码 ${result.code}` : "命令执行失败"),
  };
}

function addAdminHint(message, platform) {
  if (platform === "win32" && /elevat|admin|privilege|access is denied|拒绝访问|管理员|740/i.test(message)) {
    return `${message}\n提示：该操作可能需要管理员权限，请点击右上角「以管理员身份重启」。`;
  }
  if (platform === "darwin" && /root|permission|not permitted|operation not permitted|entitlement|controller/i.test(message)) {
    return `${message}\n提示：macOS 附加设备需要 usbip.app（带 USB Host Controller Interface entitlement 的预签名版本），或关闭 SIP 并以 root 运行。`;
  }
  return message;
}

async function listDevices({ host, settings = {} }) {
  const cleanHost = normalizeHost(host);
  if (!cleanHost) {
    return { ok: false, devices: [], error: "请输入 AirUSB 设备地址（主机名或 IP）。" };
  }
  const info = getBackendInfo(settings);
  if (!info.found) {
    return { ok: false, devices: [], error: info.hint, backend: info };
  }

  let args;
  if (info.kind === "usbip-macos") {
    args = ["-r", cleanHost, "-p", String(USBIP_PORT), "list"];
  } else {
    args = ["list", "-r", cleanHost];
  }

  const result = await runCommand(info.path, args, { timeout: 10000 });
  const { stdout, stderr, message } = cleanOutput(result);
  if (!result.ok) {
    return {
      ok: false,
      devices: [],
      raw: stdout,
      stderr,
      error: addAdminHint(message, info.platform),
      command: `${info.label} ${args.join(" ")}`,
      backend: info,
    };
  }

  const devices = parseDeviceList(stdout);
  return {
    ok: true,
    devices,
    raw: stdout,
    stderr,
    error: "",
    command: `${info.label} ${args.join(" ")}`,
    backend: info,
  };
}

function activeMacAttached() {
  const list = [];
  for (const [sessionId, entry] of macAttachments.entries()) {
    list.push({
      id: `mac-${sessionId}`,
      sessionId,
      platform: "darwin",
      port: null,
      host: entry.host,
      busid: entry.busid,
      description: entry.device
        ? entry.device.description || `${entry.device.vid}:${entry.device.pid}`
        : `${entry.busid}`,
      vendor: entry.device?.vendor || "",
      product: entry.device?.product || "",
      vid: entry.device?.vid || "",
      pid: entry.device?.pid || "",
      speed: "usbip-macos",
      startedAt: entry.startedAt,
      managed: true,
    });
  }
  return list;
}

async function listAttached({ settings = {} } = {}) {
  const info = getBackendInfo(settings);
  if (!info.found) {
    return { ok: false, attached: [], error: info.hint, backend: info };
  }

  if (info.kind === "usbip-macos") {
    return { ok: true, attached: activeMacAttached(), raw: "", stderr: "", error: "", backend: info };
  }

  const result = await runCommand(info.path, ["port"], { timeout: 10000 });
  const { stdout, stderr, message } = cleanOutput(result);
  if (!result.ok) {
    return {
      ok: false,
      attached: [],
      raw: stdout,
      stderr,
      error: addAdminHint(message, info.platform),
      backend: info,
    };
  }
  const attached = parsePortList(stdout).map((p) => ({
    ...p,
    id: `port-${p.port}`,
    platform: info.platform,
    managed: false,
  }));
  return { ok: true, attached, raw: stdout, stderr, error: "", backend: info };
}

async function attachDevice({ host, busid, settings = {}, device = null }) {
  const cleanHost = normalizeHost(host);
  if (!cleanHost) return { ok: false, error: "缺少主机地址。" };
  if (!busid) return { ok: false, error: "缺少设备 Bus ID。" };
  const info = getBackendInfo(settings);
  if (!info.found) return { ok: false, error: info.hint, backend: info };

  if (info.kind === "usbip-macos") {
    return attachMac({ info, host: cleanHost, busid, device });
  }

  const args = ["attach", "-r", cleanHost, "-b", String(busid)];
  if (info.kind === "usbip-win2") args.push("--once");
  const result = await runCommand(info.path, args, { timeout: 30000 });
  const { stdout, stderr, message } = cleanOutput(result);
  if (!result.ok) {
    return {
      ok: false,
      raw: stdout,
      stderr,
      error: addAdminHint(
        result.timedOut ? `连接超时：${message}` : message,
        info.platform,
      ),
      command: `${info.label} ${args.join(" ")}`,
    };
  }
  return {
    ok: true,
    message: stdout || "设备已附加",
    raw: stdout,
    stderr,
    command: `${info.label} ${args.join(" ")}`,
  };
}

function attachMac({ info, host, busid, device }) {
  return new Promise((resolve) => {
    const args = ["-r", host, "-p", String(USBIP_PORT), "attach", "--busid", String(busid)];
    const sessionId = crypto.randomUUID();
    let child;
    try {
      child = spawn(info.path, args, {
        env: { ...process.env, RUST_LOG: process.env.RUST_LOG || "info" },
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      resolve({ ok: false, error: err.message });
      return;
    }

    const entry = {
      child,
      host,
      busid,
      device,
      startedAt: Date.now(),
      output: "",
      detaching: false,
    };
    macAttachments.set(sessionId, entry);

    let settled = false;
    let startResolved = false;
    let outputSinceStart = "";

    const onOutput = (chunk) => {
      const text = chunk.toString("utf8");
      entry.output += text;
      if (entry.output.length > 20000) entry.output = entry.output.slice(-20000);
      if (!startResolved) outputSinceStart += text;
      emit("backend-output", { sessionId, text });
    };
    child.stdout.on("data", onOutput);
    child.stderr.on("data", onOutput);

    const startTimer = setTimeout(() => {
      if (settled) return;
      startResolved = true;
      settled = true;
      resolve({
        ok: true,
        sessionId,
        message: "usbip-macos 已启动并保持连接",
        raw: outputSinceStart.trim(),
      });
    }, 1800);

    child.on("error", (err) => {
      clearTimeout(startTimer);
      macAttachments.delete(sessionId);
      const payload = { ok: false, code: null, error: err.message, output: entry.output.trim() };
      if (!settled) {
        settled = true;
        startResolved = true;
        resolve(payload);
      }
      emit("attach-exit", { sessionId, ...payload });
    });

    child.on("close", (code, signal) => {
      clearTimeout(startTimer);
      macAttachments.delete(sessionId);
      const output = entry.output.trim();
      const ok = code === 0 && !entry.detaching;
      const payload = {
        ok,
        code,
        signal,
        detaching: entry.detaching,
        output,
        error: ok || entry.detaching ? "" : output || `usbip-macos 已退出（code=${code} signal=${signal || ""}）`,
      };
      if (!settled) {
        settled = true;
        startResolved = true;
        resolve({
          ok: false,
          error: addAdminHint(payload.error || "usbip-macos 启动失败", info.platform),
          raw: output,
          sessionId,
        });
      } else {
        emit("attach-exit", { sessionId, ...payload });
      }
    });
  });
}

async function detachDevice({ port, sessionId, settings = {} }) {
  const info = getBackendInfo(settings);
  if (!info.found) return { ok: false, error: info.hint, backend: info };

  if (info.kind === "usbip-macos") {
    const entry = sessionId ? macAttachments.get(sessionId) : null;
    if (!entry) return { ok: true, message: "连接已不存在" };
    entry.detaching = true;
    try {
      entry.child.kill("SIGTERM");
    } catch (err) {
      return { ok: false, error: err.message };
    }
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      entry.child.once("close", finish);
      setTimeout(() => {
        try {
          entry.child.kill("SIGKILL");
        } catch {
          // ignore
        }
        finish();
      }, 3500);
    });
    macAttachments.delete(sessionId);
    return { ok: true, message: "设备已断开" };
  }

  if (port === null || port === undefined || Number.isNaN(Number(port))) {
    return { ok: false, error: "缺少端口号。" };
  }
  const args = ["detach", "-p", String(port)];
  const result = await runCommand(info.path, args, { timeout: 15000 });
  const { stdout, stderr, message } = cleanOutput(result);
  if (!result.ok) {
    return { ok: false, raw: stdout, stderr, error: addAdminHint(message, info.platform) };
  }
  return { ok: true, message: stdout || "设备已断开", raw: stdout, stderr };
}

function dispose() {
  for (const entry of macAttachments.values()) {
    entry.detaching = true;
    try {
      entry.child.kill("SIGTERM");
    } catch {
      // ignore
    }
  }
  macAttachments.clear();
}

module.exports = {
  USBIP_PORT,
  setNotifier,
  getBackendInfo,
  listDevices,
  listAttached,
  attachDevice,
  detachDevice,
  dispose,
  activeMacAttached,
  _runCommand: runCommand,
};
