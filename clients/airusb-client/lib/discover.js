"use strict";

const { Bonjour } = require("bonjour-service");

/**
 * Browse mDNS for `_usbip._tcp` services advertised by AirUSB boards.
 * Resolves after `timeoutMs` with a deduplicated list of services.
 */
function discoverAirUsb(timeoutMs = 2600) {
  return new Promise((resolve) => {
    const found = new Map();
    let bonjour;
    let browser;
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      try {
        if (browser) browser.stop();
      } catch {
        // ignore
      }
      try {
        if (bonjour) bonjour.destroy();
      } catch {
        // ignore
      }
      resolve(Array.from(found.values()));
    };

    try {
      bonjour = new Bonjour();
      browser = bonjour.find({ type: "usbip", protocol: "tcp" });

      browser.on("up", (service) => {
        const addresses = (service.addresses || []).filter(
          (a) => typeof a === "string" && !a.includes(":"),
        );
        const host = service.host || addresses[0] || service.name;
        const id = `${host}:${service.port || 3240}`;
        if (found.has(id)) return;
        const txt = {};
        if (service.txt && typeof service.txt === "object") {
          for (const [k, v] of Object.entries(service.txt)) {
            try {
              txt[k] = Buffer.isBuffer(v) ? v.toString("utf8") : String(v);
            } catch {
              // ignore malformed txt entries
            }
          }
        }
        found.set(id, {
          id,
          name: service.name || host,
          host,
          addresses,
          port: service.port || 3240,
          txt,
        });
      });

      browser.on("error", () => {
        // Discovery failures are non-fatal; manual host entry still works.
      });

      setTimeout(finish, timeoutMs);
    } catch {
      setTimeout(finish, 0);
    }
  });
}

module.exports = { discoverAirUsb };
