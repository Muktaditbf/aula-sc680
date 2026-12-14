// Profiles and macros live in localStorage: the mouse can't report its settings back.
import { defaultProfile, BUTTON_SLOTS, POLL_CODES } from './protocol.js';

const KEY = 'sc680.v1';

const clone = o => JSON.parse(JSON.stringify(o));
const uid = () => Math.random().toString(36).slice(2, 10);

// Fill anything missing or malformed from the defaults, so old or imported data can't break the encoders.
export function normalizeProfile(p) {
  const d = defaultProfile(typeof p?.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 40) : 'Profile');
  if (!p || typeof p !== 'object') return d;
  const num = (v, lo, hi, def) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : def);
  const color = (v, def) => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : def);
  const stages = Array.isArray(p.dpi?.stages) ? p.dpi.stages : [];
  d.dpi.stages = d.dpi.stages.map((s, i) => {
    const x = stages[i] || {};
    const dpi = Number.isFinite(+x.dpi) && +x.dpi >= 50 ? Math.min(26000, Math.round(+x.dpi / 50) * 50) : s.dpi;
    return { dpi, on: typeof x.on === 'boolean' ? x.on : s.on, color: color(x.color, s.color) };
  });
  if (!d.dpi.stages.some(s => s.on)) d.dpi.stages[0].on = true;
  d.dpi.active = num(p.dpi?.active, 0, 7, d.dpi.active);
  if (!d.dpi.stages[d.dpi.active].on) d.dpi.active = d.dpi.stages.findIndex(s => s.on);
  d.pollHz = POLL_CODES[p.pollHz] !== undefined ? +p.pollHz : d.pollHz;
  const s = p.sensor || {};
  d.sensor = { lod: s.lod ? 1 : 0, ripple: !!s.ripple, angleSnap: !!s.angleSnap,
    motionSync: typeof s.motionSync === 'boolean' ? s.motionSync : d.sensor.motionSync };
  const l = p.light || {};
  d.light = { mode: num(l.mode, 0, 6, d.light.mode), brightness: num(l.brightness, 1, 8, d.light.brightness),
    speed: num(l.speed, 4, 8, d.light.speed), color: color(l.color, d.light.color) };
  const w = p.power || {};
  d.power = { sleep: num(w.sleep, 1, 20, d.power.sleep), debounce: num(w.debounce, 2, 25, d.power.debounce) };
  const btns = Array.isArray(p.buttons) ? p.buttons : [];
  d.buttons = d.buttons.map((b, i) => {
    const x = btns[i];
    if (!x || !Number.isInteger(x.type)) return b;
    const out = { type: x.type };
    if (x.type === 16) { out.mod = num(x.mod, 0, 15, 0); out.key = num(x.key, 0, 255, 0); }
    if (x.type === 17) {
      out.macroId = typeof x.macroId === 'string' ? x.macroId : null;
      out.mode = num(x.mode, 0, 2, 0); out.loops = num(x.loops, 1, 255, 1);
    }
    return out;
  }).slice(0, BUTTON_SLOTS);
  return d;
}

export function normalizeMacro(m) {
  const events = (Array.isArray(m?.events) ? m.events : [])
    .filter(e => Number.isInteger(e?.code) && e.code > 0 && e.code < 256)
    .map(e => ({ code: e.code, down: !!e.down, delay: Math.min(50000, Math.max(1, Math.round(+e.delay || 10))) }));
  return { id: typeof m?.id === 'string' ? m.id : uid(), name: String(m?.name || 'Macro').slice(0, 40), events };
}

export class Store {
  constructor() {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(KEY)); } catch { data = null; }
    this.profiles = (data?.profiles?.length ? data.profiles : [defaultProfile('Default')]).map(normalizeProfile);
    this.current = Math.min(Math.max(0, data?.current | 0), this.profiles.length - 1);
    this.macros = (data?.macros || []).map(normalizeMacro);
    this.applied = data?.applied || null; // snapshot of what was last confirmed by the mouse
  }

  get profile() { return this.profiles[this.current]; }
  set profile(p) { this.profiles[this.current] = p; }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        profiles: this.profiles, current: this.current, macros: this.macros, applied: this.applied,
      }));
    } catch (e) { console.error('Could not save settings', e); }
  }

  addProfile(name, from) {
    const p = normalizeProfile(from ? { ...clone(from), name } : defaultProfile(name));
    this.profiles.push(p);
    this.current = this.profiles.length - 1;
    this.save();
  }

  deleteProfile(i) {
    if (this.profiles.length <= 1) return false;
    this.profiles.splice(i, 1);
    this.current = Math.min(this.current, this.profiles.length - 1);
    this.save();
    return true;
  }

  macro(id) { return this.macros.find(m => m.id === id) || null; }

  addMacro(name) {
    const m = normalizeMacro({ name, events: [] });
    this.macros.push(m);
    this.save();
    return m;
  }

  deleteMacro(id) {
    this.macros = this.macros.filter(m => m.id !== id);
    const defaults = defaultProfile().buttons;
    for (const p of this.profiles) {
      p.buttons.forEach((b, i) => { if (b.type === 17 && b.macroId === id) p.buttons[i] = { ...defaults[i] }; });
    }
    this.save();
  }
}

export { clone, uid };
