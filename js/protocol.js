// AULA SC680 wire protocol, rebuilt from AULA's Windows driver (Mouse.exe + hiddriver_1/2.dll).
// Pure functions only: every encoder returns the full report, report ID first.
// Byte layouts and checksum ranges match the disassembly; see README.md for the map.

export const VID = 0x1d57;
export const PIDS = { wireless: 0xfa60, wired: 0xfa81 };

// Total bytes per report, report ID included, from the mouse's HID descriptor.
export const REPORT_SIZE = { 0x04: 52, 0x05: 13, 0x06: 9, 0x08: 59, 0x09: 64, 0x0c: 6 };

export const BUTTON_SLOTS = 18;
export const MACRO_MAX_ENTRIES = 50;   // bytes 9..108 of the macro report, 2 bytes each
export const MACRO_MAX_LONG_DELAYS = 10;
export const MACRO_MAX_DELAY = 50000;  // ms; the long-delay counter is one byte of 200 ms steps

export const POLL_CODES = { 125: 0x20, 250: 0x10, 500: 0x08, 1000: 0x04, 2000: 0x02, 4000: 0x01, 8000: 0x40 };
export const POLL_RATES = [125, 250, 500, 1000]; // what the 1K receiver and the cable accept

export const LIGHT_MODES = [
  { id: 0, name: 'Off' },
  { id: 1, name: 'Static', color: true, brightness: true },
  { id: 2, name: 'Breathing', color: true, speed: true },
  { id: 3, name: 'Neon', speed: true },
  { id: 4, name: 'Color breathing', speed: true },
  { id: 5, name: 'Static DPI', brightness: true },
  { id: 6, name: 'Breathing DPI', speed: true },
];

// Button type (the Windows app's own id) -> [function, modifier, key] sent to the mouse.
// Copied entry for entry from the table at 0x41e4a8 in Mouse.exe.
export const TYPE_TABLE = {
  0: [1, 0, 0], 1: [2, 0, 0], 2: [3, 0, 0], 3: [4, 0, 0], 4: [6, 0, 0], 5: [5, 0, 0],
  9: [7, 0, 0], 10: [8, 0, 0], 11: [9, 0, 0], 12: [10, 0, 0], 13: [11, 0, 0], 14: [12, 0, 0],
  6: [13, 0, 0], 7: [14, 0, 0], 8: [15, 0, 0], 16: [17, 0, 0], 17: [18, 0, 0], 19: [19, 0, 0],
  115: [20, 0, 0], 21: [43, 0, 0], 22: [16, 0, 3], 23: [41, 0, 3], 54: [52, 0, 0], 55: [53, 0, 0],
  56: [54, 0, 0], 52: [60, 0, 0], 24: [40, 0, 0],
  64: [21, 0, 0], 67: [22, 0, 0], 68: [23, 0, 0], 65: [24, 0, 0], 66: [25, 0, 0], 71: [26, 0, 0],
  69: [27, 0, 0], 70: [28, 0, 0], 88: [29, 0, 0], 87: [30, 0, 0], 81: [17, 3, 18], 82: [32, 0, 0],
  83: [33, 0, 0], 84: [34, 0, 0], 89: [35, 0, 0], 85: [36, 0, 0], 80: [37, 0, 0], 86: [38, 0, 0],
  32: [17, 1, 27], 33: [17, 1, 6], 34: [17, 1, 25], 35: [17, 1, 18], 47: [17, 1, 17], 36: [17, 1, 22],
  41: [17, 1, 19], 37: [17, 1, 9], 38: [17, 1, 28], 39: [17, 1, 29], 48: [17, 1, 46], 49: [17, 1, 45],
  40: [17, 1, 4], 43: [17, 4, 43], 44: [17, 8, 7], 42: [17, 4, 61], 45: [17, 8, 21], 46: [17, 8, 15],
  50: [17, 10, 22],
};
export const TYPE_KEYCOMBO = 16;
export const TYPE_MACRO = 17;

// The menu the Windows app offers, same ids and order.
export const ACTION_GROUPS = [
  { group: 'Mouse', items: [
    [1, 'Left click'], [2, 'Right click'], [3, 'Middle click'], [5, 'Back'], [4, 'Forward'],
    [9, 'Double click'], [10, 'Fire button'], [22, 'Easy aim'], [23, 'Lighting mode cycle'],
    [11, 'Scroll up'], [12, 'Scroll down'], [13, 'Tilt left'], [14, 'Tilt right'], [0, 'Disabled'],
  ] },
  { group: 'DPI', items: [[6, 'DPI cycle'], [7, 'DPI +'], [8, 'DPI −']] },
  { group: 'Media', items: [
    [64, 'Media player'], [65, 'Play / pause'], [66, 'Stop'], [67, 'Previous track'],
    [68, 'Next track'], [69, 'Volume up'], [70, 'Volume down'], [71, 'Mute'],
  ] },
  { group: 'Browser & apps', items: [
    [80, 'Browser home'], [81, 'Favorites'], [82, 'Browser forward'], [83, 'Browser back'],
    [84, 'Browser stop'], [85, 'Refresh'], [86, 'Search'], [87, 'Email'], [88, 'Calculator'],
    [89, 'My computer'],
  ] },
  { group: 'Shortcuts', items: [
    [32, 'Cut'], [33, 'Copy'], [34, 'Paste'], [35, 'Open'], [36, 'Save'], [37, 'Find'],
    [38, 'Redo'], [40, 'Select all'], [41, 'Print'], [42, 'Close window'], [43, 'Switch windows'],
    [44, 'Show desktop'], [45, 'Run command'], [46, 'Lock PC'], [50, 'Screen capture'],
  ] },
];
export const ACTION_NAMES = Object.fromEntries(ACTION_GROUPS.flatMap(g => g.items));
ACTION_NAMES[TYPE_KEYCOMBO] = 'Key combination';
ACTION_NAMES[TYPE_MACRO] = 'Macro';

// Physical buttons -> slot in the 18-slot table (from the default layout in Mouse.exe).
export const PHYSICAL_BUTTONS = [
  { slot: 0, name: 'Left button' },
  { slot: 1, name: 'Right button' },
  { slot: 2, name: 'Wheel click' },
  { slot: 3, name: 'DPI button' },
  { slot: 6, name: 'Side button (front)' },
  { slot: 7, name: 'Side button (back)' },
];
const DEFAULT_TYPES = [1, 2, 3, 6, 0, 0, 4, 5, 0, 0, 0, 0, 0, 0, 0, 0, 11, 12];

export const MACRO_MODES = [
  { id: 0, name: 'Play a set number of times' },
  { id: 1, name: 'Repeat until any key is pressed' },
  { id: 2, name: 'Repeat while held, stop on release' },
];

export const MODIFIERS = { ctrl: 1, shift: 2, alt: 4, win: 8 };

export function defaultProfile(name = 'Default') {
  const dpis = [400, 800, 1600, 3200, 6400, 26000, 0, 0];
  const colors = ['#ff0000', '#00ff00', '#0000ff', '#ff00ff', '#00ffff', '#ffff00', '#ff4000', '#ffffff'];
  return {
    name,
    dpi: {
      stages: dpis.map((dpi, i) => ({ dpi, on: i < 6, color: colors[i] })),
      active: 1,
    },
    pollHz: 1000,
    sensor: { lod: 0, ripple: false, angleSnap: false, motionSync: true },
    light: { mode: 5, brightness: 8, speed: 6, color: '#0000ff' },
    power: { sleep: 10, debounce: 4 },
    buttons: DEFAULT_TYPES.map(type => ({ type })),
  };
}

export const hexToRgb = h => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
  const n = m ? parseInt(m[1], 16) : 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const sum16 = (b, from, to) => { let s = 0; for (let i = from; i < to; i++) s = (s + b[i]) & 0xffff; return s; };
const putSum = (b, from, to, at) => { const s = sum16(b, from, to); b[at] = s >> 8; b[at + 1] = s & 0xff; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));

// Report 04: DPI stages, sensor options and DPI colours.
export function encodeDpi(p) {
  const b = new Uint8Array(REPORT_SIZE[4]);
  b[0] = 0x04; b[1] = 0x38; b[2] = 0x01;
  b[3] = p.sensor.lod ? 1 : 0;
  b[4] = p.sensor.ripple ? 1 : 0;
  b[5] = p.dpi.stages.reduce((m, s, i) => (s.on ? m | (1 << i) : m), 0);
  b[6] = p.sensor.angleSnap ? 1 : 0;
  b[7] = p.sensor.motionSync ? 1 : 0;
  p.dpi.stages.forEach((s, i) => {
    const step = s.dpi >= 50 ? clamp(s.dpi / 50, 1, 520) - 1 : 0; // the app stores DPI/50 and sends it minus one
    b[8 + i] = step & 0xff;
    b[16 + i] = step >> 8;
    const [r, g, bl] = hexToRgb(s.color);
    b[25 + i * 3] = r; b[26 + i * 3] = g; b[27 + i * 3] = bl;
  });
  b[24] = clamp(p.dpi.active, 0, 7) + 1;
  b[49] = 0x01;
  putSum(b, 3, 50, 50);
  return b;
}

// Report 05: lighting, sleep timer and key response time.
export function encodeLight(p) {
  const b = new Uint8Array(REPORT_SIZE[5]);
  const mode = clamp(p.light.mode, 0, 11);
  const sleep = clamp(p.power.sleep, 1, 20);           // half-minute steps
  const speed = clamp(p.light.speed, 4, 8);
  const bright = (mode === 1 || mode === 5) ? clamp(p.light.brightness, 1, 8) : 8;
  const [r, g, bl] = hexToRgb(p.light.color);
  b[0] = 0x05; b[1] = 0x0f; b[2] = 0x01;
  b[3] = (mode << 4) & 0xff;
  b[4] = (sleep & 0xf0) | (9 - speed);
  b[5] = ((sleep << 4) & 0xff) | bright;
  b[6] = r; b[7] = g; b[8] = bl;
  b[9] = 0x01;                                          // move to wake: always on in the Windows app
  b[10] = clamp(p.power.debounce, 2, 25);
  putSum(b, 3, 11, 11);
  return b;
}

// Report 06: polling rate (code and its bitwise inverse, no checksum).
export function encodePolling(hz) {
  const code = POLL_CODES[hz];
  if (code === undefined) throw new Error(`Unsupported polling rate ${hz}`);
  const b = new Uint8Array(REPORT_SIZE[6]);
  b.set([0x06, 0x09, 0x01, code, ~code & 0xff]);
  return b;
}

export function buttonBytes(btn, slot) {
  const [f, m, k] = TYPE_TABLE[btn.type] || [0, 0, 0];
  if (btn.type === TYPE_KEYCOMBO) return [f, (btn.mod || 0) & 0x0f, (btn.key || 0) & 0xff];
  if (btn.type === TYPE_MACRO) return [f, 0, slot + 1];
  return [f, m, k];
}

// Report 08: all 18 button slots, 3 bytes each.
export function encodeButtons(p) {
  const b = new Uint8Array(REPORT_SIZE[8]);
  b[0] = 0x08; b[1] = 0x3b; b[2] = 0x01;
  for (let i = 0; i < BUTTON_SLOTS; i++) b.set(buttonBytes(p.buttons[i] || { type: 0 }, i), 3 + i * 3);
  putSum(b, 3, 57, 57);
  return b;
}

const delayByte = (ms, down) => (Math.trunc(Math.fround(Math.max(ms, 1) / 10) + 0.5) | (down ? 0x01 : 0x81)) & 0xff;

// How many 2-byte entries a macro needs (delays over 1270 ms take an extra entry).
export function macroUsage(events) {
  let entries = 0, long = 0;
  for (const e of events) { entries++; if (e.delay > 1270) { entries++; long++; } }
  return { entries, long };
}

export function validateMacro(events) {
  if (!events.length) return 'The macro is empty.';
  const bad = events.find(e => !(e.code > 0 && e.code < 256) || !(e.delay >= 1 && e.delay <= MACRO_MAX_DELAY));
  if (bad) return `Every step needs a key and a delay between 1 and ${MACRO_MAX_DELAY} ms.`;
  const u = macroUsage(events);
  if (u.long > MACRO_MAX_LONG_DELAYS) return `At most ${MACRO_MAX_LONG_DELAYS} delays can be longer than 1270 ms.`;
  if (u.entries > MACRO_MAX_ENTRIES) return `Too long: ${u.entries} of ${MACRO_MAX_ENTRIES} slots used (long delays count twice).`;
  return null;
}

// Report 09 (logical, 111 bytes): one macro, bound to a button slot.
export function encodeMacro(slot, assign, events) {
  const err = validateMacro(events);
  if (err) throw new Error(err);
  const b = new Uint8Array(0x6f);
  b[0] = 0x09; b[1] = 0x6f; b[2] = slot + 1;
  b[3] = clamp(assign.mode, 0, 2);
  b[7] = clamp(assign.loops, 1, 255);
  let at = 9, extra = 0;
  for (const e of events) {
    const d = clamp(e.delay, 1, MACRO_MAX_DELAY);
    if (d > 1270) {
      const q = Math.floor(d / 200);
      b[at] = delayByte(d - q * 200, e.down); b[at + 1] = e.code; at += 2;
      b[at] = q; b[at + 1] = 0x03; at += 2; extra++;
    } else {
      b[at] = delayByte(d, e.down); b[at + 1] = e.code; at += 2;
    }
  }
  b[8] = (events.length + extra) & 0xff;
  putSum(b, 3, 0x6d, 0x6d);
  return b;
}

// The macro report is bigger than a feature report, so the app sends it in 64-byte pieces:
// three over the receiver (last one tagged 0x0c), two over the cable.
export function splitMacro(logical, wired) {
  const payload = new Uint8Array(180); // everything past the macro is zero, as in the app's cleared buffer
  payload.set(logical.subarray(3));
  const count = wired ? 2 : 3;
  const out = [];
  for (let k = 0; k < count; k++) {
    const p = new Uint8Array(REPORT_SIZE[9]);
    p[0] = 0x09; p[1] = (!wired && k === 2) ? 0x0c : 0x40; p[2] = logical[2]; p[3] = k;
    p.set(payload.subarray(k * 60, k * 60 + 60), 4);
    out.push(p);
  }
  return out;
}

export const RESET_REPORT = Uint8Array.from([0x0c, 0x0a, 0x01, 0xfe, 0x01, 0xfe]);

// Input report 03: [0x10, code, a, b] -> status event.
export function parseStatus(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0x10) return null;
  const [, code, a, b] = bytes;
  switch (code) {
    case 0x10: return a >= 1 && a <= 8 ? { kind: 'dpiStage', stage: a - 1 } : null;
    case 0x20: {
      const hz = Object.keys(POLL_CODES).find(k => POLL_CODES[k] === a);
      return hz ? { kind: 'polling', hz: Number(hz) } : null;
    }
    case 0x40: {
      if (a === 3) return { kind: 'battery', charging: true, percent: b >= 1 && b <= 100 ? b : null };
      if (a === 2) return { kind: 'battery', charging: false, full: true, percent: 100 };
      return { kind: 'battery', charging: false, percent: b >= 1 && b <= 100 ? b : null };
    }
    case 0x50: return { kind: 'ack', ok: a === 0, status: a, reportId: b };
    case 0x70: return { kind: 'lightMode', mode: (a >> 4) & 0x0f };
    default: return { kind: 'other', code, a, b };
  }
}

export const toHex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join(' ');
