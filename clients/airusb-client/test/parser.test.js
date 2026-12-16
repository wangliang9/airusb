"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeHost, parseDeviceList, parsePortList } = require("../lib/parser");

test("normalizeHost accepts hostnames, IPs, URLs and ports", () => {
  assert.equal(normalizeHost("airusb-37fa90.local"), "airusb-37fa90.local");
  assert.equal(normalizeHost("  http://192.168.1.20:3240/  "), "192.168.1.20");
  assert.equal(normalizeHost("https://airusb.local/status?x=1"), "airusb.local");
  assert.equal(normalizeHost("[fe80::1]:3240"), "fe80::1");
  assert.equal(normalizeHost("fe80::1"), "fe80::1");
  assert.equal(normalizeHost(""), "");
});

test("parseDeviceList parses usbip-win2 list output", () => {
  const raw = `Exportable USB devices
======================
    1-1    : Seiko Epson Corp. : unknown product (04b8:1145)
           : 1-1
           : (Defined at Interface level) (00/00/00)
           :  0 - Printer/Printer/Bidirectional (07/01/02)

`;
  const devices = parseDeviceList(raw);
  assert.equal(devices.length, 1);
  assert.equal(devices[0].busid, "1-1");
  assert.equal(devices[0].vid, "04b8");
  assert.equal(devices[0].pid, "1145");
  assert.equal(devices[0].vendor, "Seiko Epson Corp.");
  assert.equal(devices[0].product, "unknown product");
  assert.equal(devices[0].path, "1-1");
  assert.equal(devices[0].interfaces.length, 1);
  assert.match(devices[0].interfaces[0], /Printer\/Printer\/Bidirectional/);
});

test("parseDeviceList parses multiple Linux usbip devices", () => {
  const raw = `Exportable USB devices
======================
 - 192.168.1.50
      1-1: unknown vendor : unknown product (303a:1001)
           : /sys/devices/platform/usbip/1-1
           : (Defined at Interface level) (00/00/00)
           :  0 - Vendor Specific Class / unknown subclass / unknown protocol (ff/00/00)
      1-2.3: SanDisk Corp. : Cruzer Blade (0781:5567)
           : /sys/devices/platform/usbip/1-2.3
           : (Defined at Interface level) (00/00/00)
           :  0 - Mass Storage / SCSI / Bulk-Only (08/06/50)
`;
  const devices = parseDeviceList(raw);
  assert.equal(devices.length, 2);
  assert.equal(devices[1].busid, "1-2.3");
  assert.equal(devices[1].vendor, "SanDisk Corp.");
  assert.equal(devices[1].product, "Cruzer Blade");
  assert.equal(devices[1].interfaces.length, 1);
});

test("parseDeviceList parses usbip-macos list output", () => {
  const raw = `1-1: 04b8:1145 (bus 1 dev 2, Full speed) 1-1
    0: class 07 subclass 01 protocol 02
`;
  const devices = parseDeviceList(raw);
  assert.equal(devices.length, 1);
  assert.equal(devices[0].busid, "1-1");
  assert.equal(devices[0].vid, "04b8");
  assert.equal(devices[0].pid, "1145");
  assert.equal(devices[0].speed, "bus 1 dev 2, Full speed");
  assert.equal(devices[0].path, "1-1");
  assert.equal(devices[0].interfaces.length, 1);
});

test("parseDeviceList returns empty for empty or error-only output", () => {
  assert.deepEqual(parseDeviceList(""), []);
  assert.deepEqual(parseDeviceList("error: connection refused"), []);
});

test("parsePortList parses usbip-win2 port output", () => {
  const raw = `Imported USB devices
====================
Port 01: device in use at High Speed
         Seiko Epson Corp. : unknown product (04b8:1145)
           -> usbip://192.168.1.50:3240/1-1
           -> remote bus/dev: 001/002
           -> serial: X123456
           -> mode: zero-copy
`;
  const ports = parsePortList(raw);
  assert.equal(ports.length, 1);
  assert.equal(ports[0].port, 1);
  assert.equal(ports[0].speed, "High Speed");
  assert.equal(ports[0].vid, "04b8");
  assert.equal(ports[0].pid, "1145");
  assert.equal(ports[0].host, "192.168.1.50");
  assert.equal(ports[0].busid, "1-1");
  assert.equal(ports[0].remoteBusDev, "001/002");
  assert.equal(ports[0].serial, "X123456");
  assert.equal(ports[0].mode, "zero-copy");
});

test("parsePortList parses multiple ports and empty output", () => {
  const raw = `Imported USB devices
====================
Port 01: device in use at High Speed
         Vendor A : Product A (1111:2222)
           -> usbip://host-a:3240/1-1
           -> remote bus/dev: 001/002
           -> serial: 
           -> mode: zero-copy
Port 02: device in use at Full Speed
         Vendor B : Product B (3333:4444)
           -> usbip://host-b:3240/1-2
           -> remote bus/dev: 001/003
           -> serial: ABC
           -> mode: low-latency
`;
  const ports = parsePortList(raw);
  assert.equal(ports.length, 2);
  assert.equal(ports[0].port, 1);
  assert.equal(ports[1].port, 2);
  assert.equal(ports[1].host, "host-b");
  assert.equal(ports[1].serial, "ABC");
  assert.deepEqual(parsePortList(""), []);
});
