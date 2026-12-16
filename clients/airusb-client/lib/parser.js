"use strict";

/**
 * Normalize a user-entered AirUSB host (hostname, IP, optional scheme/port/path).
 * Returns a bare hostname or IP suitable for the usbip CLI.
 */
function normalizeHost(input) {
  if (typeof input !== "string") return "";
  let value = input.trim().replace(/^["']|["']$/g, "");
  if (!value) return "";
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  value = value.split(/[/?#]/, 1)[0];
  // [IPv6]:port or [IPv6]
  const bracket = value.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracket) return bracket[1];
  // host:port (only a single colon, so plain IPv6 addresses are kept intact)
  if ((value.match(/:/g) || []).length === 1) {
    const idx = value.lastIndexOf(":");
    if (/^\d+$/.test(value.slice(idx + 1))) value = value.slice(0, idx);
  }
  return value.trim();
}

function splitVendorProduct(text) {
  const raw = (text || "").trim();
  const idx = raw.indexOf(" : ");
  if (idx >= 0) {
    return { vendor: raw.slice(0, idx).trim(), product: raw.slice(idx + 3).trim() };
  }
  return { vendor: "", product: raw };
}

/**
 * Parse `usbip list -r <host>` output.
 * Supports usbip-win2 / Linux usbip output and usbip-macos output.
 */
function parseDeviceList(raw) {
  const devices = [];
  if (!raw || typeof raw !== "string") return devices;
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let current = null;

  const stdRe = /^\s*([0-9]+-[0-9]+(?:\.[0-9]+)*)\s*:\s*(.*?)\s*\(([0-9a-fA-F]{4}):([0-9a-fA-F]{4})\)\s*$/;
  const macRe = /^\s*([0-9]+-[0-9]+(?:\.[0-9]+)*):\s*([0-9a-fA-F]{4}):([0-9a-fA-F]{4})\s*\((.*?)\)\s*(.*)$/;
  const localRe = /^\s*(?:busid\s+)?([0-9]+-[0-9]+(?:\.[0-9]+)*)\s*\(([0-9a-fA-F]{4}):([0-9a-fA-F]{4})\)\s*$/i;
  const macIfaceRe = /^\s+(\d+):\s+class\s+([0-9a-fA-F]{2})\s+subclass\s+([0-9a-fA-F]{2})\s+protocol\s+([0-9a-fA-F]{2})\s*$/i;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, "");
    if (!line.trim()) continue;

    if (/^\s*(Exportable USB devices|=+)\s*$/i.test(line)) continue;

    let m = line.match(stdRe);
    if (m) {
      const description = m[2].trim();
      const { vendor, product } = splitVendorProduct(description);
      current = {
        busid: m[1],
        description,
        vendor,
        product,
        vid: m[3].toLowerCase(),
        pid: m[4].toLowerCase(),
        path: "",
        speed: "",
        interfaces: [],
      };
      devices.push(current);
      continue;
    }

    m = line.match(macRe);
    if (m) {
      current = {
        busid: m[1],
        description: m[2] + ":" + m[3],
        vendor: "",
        product: "",
        vid: m[2].toLowerCase(),
        pid: m[3].toLowerCase(),
        path: (m[5] || "").trim(),
        speed: (m[4] || "").trim(),
        interfaces: [],
      };
      devices.push(current);
      continue;
    }

    m = line.match(localRe);
    if (m) {
      current = {
        busid: m[1],
        description: "",
        vendor: "",
        product: "",
        vid: m[2].toLowerCase(),
        pid: m[3].toLowerCase(),
        path: "",
        speed: "",
        interfaces: [],
      };
      devices.push(current);
      continue;
    }

    if (current) {
      const im = line.match(macIfaceRe);
      if (im) {
        current.interfaces.push(
          `接口 ${im[1]}: class ${im[2]} / subclass ${im[3]} / protocol ${im[4]}`,
        );
        continue;
      }

      const trimmed = line.trim();
      if (trimmed.startsWith(":")) {
        const text = trimmed.replace(/^:\s*/, "").trim();
        if (!text) continue;
        if (text === current.busid) {
          current.path = text;
        } else if (/^\d+\s+-\s+/.test(text)) {
          current.interfaces.push(text);
        } else if (/^\(.*\)\s*\([0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{2}\)$/i.test(text)) {
          // Descriptor summary line, e.g. "(Defined at Interface level) (00/00/00)"
          if (!current.descriptor) current.descriptor = text;
        } else if (!current.path) {
          current.path = text;
        }
      }
    }
  }

  return devices;
}

/**
 * Parse `usbip port` output (usbip-win2, and common Linux usbip output).
 */
function parsePortList(raw) {
  const result = [];
  if (!raw || typeof raw !== "string") return result;
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let current = null;

  const flush = () => {
    if (current) result.push(current);
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, "");
    if (!line.trim()) continue;
    if (/^(Imported USB devices|=+)\s*$/i.test(line)) continue;

    const head =
      line.match(/^Port\s+(\d+):\s*device in use at\s*(.+)$/i) ||
      line.match(/^Port\s+(\d+):\s*(?:<Port in Use>)?\s*at\s*(.+)$/i);
    if (head) {
      flush();
      current = {
        port: Number.parseInt(head[1], 10),
        speed: head[2].trim(),
        description: "",
        vendor: "",
        product: "",
        vid: "",
        pid: "",
        host: "",
        busid: "",
        remoteBusDev: "",
        serial: "",
        mode: "",
      };
      continue;
    }
    if (!current) continue;

    const trimmed = line.trim();
    if (!trimmed.startsWith("->") && !current.description) {
      const pm = trimmed.match(/^(.*?)\s*\(([0-9a-fA-F]{4}):([0-9a-fA-F]{4})\)\s*$/);
      if (pm) {
        const description = pm[1].trim();
        const { vendor, product } = splitVendorProduct(description);
        current.description = description;
        current.vendor = vendor;
        current.product = product;
        current.vid = pm[2].toLowerCase();
        current.pid = pm[3].toLowerCase();
      } else {
        current.description = trimmed;
      }
      continue;
    }

    let m = trimmed.match(/^->\s*usbip:\/\/(.+?)\/([^/\s]+)\s*$/i);
    if (m) {
      let hostPort = m[1];
      const hp = hostPort.match(/^\[([^\]]+)\]:\d+$/);
      if (hp) hostPort = hp[1];
      else if ((hostPort.match(/:/g) || []).length === 1) {
        const idx = hostPort.lastIndexOf(":");
        if (/^\d+$/.test(hostPort.slice(idx + 1))) hostPort = hostPort.slice(0, idx);
      }
      current.host = hostPort;
      current.busid = m[2];
      continue;
    }
    m = trimmed.match(/^->\s*remote bus\/dev:\s*(.+)$/i);
    if (m) {
      current.remoteBusDev = m[1].trim();
      continue;
    }
    m = trimmed.match(/^->\s*serial:\s*(.*)$/i);
    if (m) {
      current.serial = m[1].trim();
      continue;
    }
    m = trimmed.match(/^->\s*mode:\s*(.*)$/i);
    if (m) {
      current.mode = m[1].trim();
      continue;
    }
  }
  flush();
  return result;
}

module.exports = {
  normalizeHost,
  parseDeviceList,
  parsePortList,
};
