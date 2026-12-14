import * as P from './protocol.js';
import { Mouse } from './device.js';
import { Store, clone, normalizeProfile, normalizeMacro } from './store.js';
import { hidFromCode, hidName, isModifier, comboLabel, MOUSE_TO_HID, MOUSE_CODES } from './keys.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const ICONS = {
  gauge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 14l4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/></svg>',
  mouse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 7v4"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>',
  layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="m18 15-6-6-6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
};
const icon = n => `<i data-icon="${n}">${ICONS[n]}</i>`;

const POLL_LABELS = { 125: 'Power saving', 250: 'Office', 500: 'Gaming', 1000: 'E-sports' };
const DEFAULT_DPI = [400, 800, 1600, 3200, 6400, 26000, 12000, 16000];
const COLOR_PRESETS = ['#ff0000', '#ff4000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ffffff'];

const store = new Store();
const mouse = new Mouse();
const ui = {
  tab: 'performance', slot: null, macroId: store.macros[0]?.id ?? null,
  battery: null, busy: false, log: [], connectedAt: 0, recording: null, fixedDelay: true, recDelay: 30,
};
const prof = () => store.profile;

/* ---------- change tracking: what differs from what the mouse last confirmed ---------- */
function sections(p) {
  return {
    dpi: JSON.stringify([p.dpi, p.sensor]),
    light: JSON.stringify([p.light, p.power]),
    poll: String(p.pollHz),
    buttons: JSON.stringify(p.buttons.map(b => (b.type === P.TYPE_MACRO ? { ...b, events: store.macro(b.macroId)?.events ?? null } : b))),
  };
}
const SECTION_NAMES = { dpi: 'DPI & sensor', light: 'lighting & power', poll: 'polling rate', buttons: 'buttons & macros' };
function changed() {
  const now = sections(prof());
  if (!store.applied) return Object.keys(now);
  return Object.keys(now).filter(k => store.applied[k] !== now[k]);
}
function commit() { store.save(); renderDock(); }

/* ---------- toasts & modal ---------- */
function toast(title, msg = '', kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<div><b>${esc(title)}</b>${msg ? `<p>${esc(msg)}</p>` : ''}</div>`;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'err' ? 9000 : 4500);
}

const modal = $('#modal');
let modalClose = null;
function openModal(title, body, foot = '', onClose = null) {
  $('#modalBody').innerHTML = `<div class="m-head"><h3>${esc(title)}</h3><button class="btn ghost icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="m-body">${body}</div>${foot ? `<div class="m-foot">${foot}</div>` : ''}`;
  modalClose = onClose;
  if (!modal.open) modal.showModal();
  $$('[data-close]', modal).forEach(b => b.addEventListener('click', closeModal));
  return modal;
}
function closeModal() { if (modal.open) modal.close(); }
modal.addEventListener('close', () => { const f = modalClose; modalClose = null; f?.(); });
modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });

function confirmBox(title, text, okLabel = 'Continue', danger = false) {
  return new Promise(resolve => {
    let ok = false;
    openModal(title, `<p>${esc(text)}</p>`,
      `<button class="btn ghost" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" id="cfOk">${esc(okLabel)}</button>`,
      () => resolve(ok));
    $('#cfOk').addEventListener('click', () => { ok = true; closeModal(); });
  });
}
function promptBox(title, label, value = '') {
  return new Promise(resolve => {
    let out = null;
    openModal(title, `<label class="field"><span>${esc(label)}</span><input class="text-in" id="pIn" maxlength="40" value="${esc(value)}"></label>`,
      `<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="pOk">Save</button>`,
      () => resolve(out));
    const inp = $('#pIn'); inp.focus(); inp.select();
    const done = () => { const v = inp.value.trim(); if (v) { out = v; closeModal(); } else inp.focus(); };
    $('#pOk').addEventListener('click', done);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') done(); });
  });
}

/* ---------- small helpers ---------- */
function setFill(r) {
  const pct = ((r.value - r.min) / (r.max - r.min)) * 100;
  r.style.setProperty('--p', `${pct}%`);
}
function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function pickFile() {
  return new Promise(resolve => {
    const inp = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
    inp.addEventListener('change', async () => {
      const f = inp.files[0];
      if (!f) return resolve(null);
      try { resolve(JSON.parse(await f.text())); } catch { toast('Could not read that file', 'It is not valid JSON.', 'err'); resolve(null); }
    });
    inp.click();
  });
}
function actionLabel(b) {
  if (b.type === P.TYPE_KEYCOMBO) return comboLabel(b.mod, b.key);
  if (b.type === P.TYPE_MACRO) {
    const m = store.macro(b.macroId);
    return m ? `Macro: ${m.name}` : 'Macro (missing)';
  }
  return P.ACTION_NAMES[b.type] ?? `Function ${b.type}`;
}

/* ---------- device status ---------- */
function addLog(line) {
  const t = new Date().toLocaleTimeString();
  ui.log.push(`${t}  ${line}`);
  if (ui.log.length > 400) ui.log.shift();
  const el = $('#logBox');
  if (el) { el.textContent = ui.log.join('\n'); el.scrollTop = el.scrollHeight; }
}
mouse.addEventListener('log', e => addLog(e.detail));

function renderStatus() {
  const dot = $('#statusDot'), txt = $('#statusText'), btn = $('#connectBtn');
  if (!mouse.connected) {
    dot.className = 'dot'; txt.textContent = 'Not connected';
    btn.textContent = 'Connect mouse'; btn.className = 'btn primary';
    $('#battery').hidden = true;
    return;
  }
  btn.textContent = 'Disconnect'; btn.className = 'btn ghost';
  const link = mouse.wired ? 'Cable' : '2.4 GHz';
  if (mouse.awake) { dot.className = 'dot on'; txt.textContent = link; }
  else if (Date.now() - ui.connectedAt < 6000) { dot.className = 'dot on'; txt.textContent = `${link} · waiting…`; }
  else { dot.className = 'dot sleep'; txt.textContent = `${link} · asleep, move the mouse`; }
  const b = ui.battery;
  const bat = $('#battery');
  bat.hidden = !b;
  if (b) {
    const pct = b.percent ?? 0;
    $('#batteryRing').style.strokeDashoffset = String(94.25 * (1 - pct / 100));
    bat.classList.toggle('low', pct <= 20 && !b.charging);
    bat.classList.toggle('charging', !!b.charging);
    $('#batteryText').textContent = b.charging ? (b.percent ? `${pct}% ⚡` : 'Charging') : `${pct}%`;
    bat.title = b.charging ? 'Charging' : b.full ? 'Fully charged' : `Battery ${pct}%`;
  }
}
setInterval(renderStatus, 1000);

mouse.addEventListener('connection', e => {
  ui.connectedAt = Date.now();
  if (!e.detail.connected) ui.battery = null;
  renderStatus(); renderDock();
});
mouse.addEventListener('needs-wake', e => { if (e.detail) toast('Wake the mouse', 'Move it a little so it can receive the settings.', 'warn'); });

// The mouse reports changes made with its own buttons; keep the page and the sync snapshot in step.
function syncFromMouse(mutate) {
  mutate(prof());
  const a = store.applied;
  if (a?.dpi && a?.light && a?.poll) {
    const [dpi, sensor] = JSON.parse(a.dpi), [light, power] = JSON.parse(a.light);
    const tmp = { dpi, sensor, light, power, pollHz: +a.poll };
    mutate(tmp);
    store.applied = { ...a, dpi: JSON.stringify([tmp.dpi, tmp.sensor]), light: JSON.stringify([tmp.light, tmp.power]), poll: String(tmp.pollHz) };
  }
  store.save(); renderPage(); renderDock();
}
mouse.addEventListener('status', e => {
  const st = e.detail;
  if (st.kind === 'battery') { ui.battery = st; renderStatus(); }
  else if (st.kind === 'dpiStage') {
    syncFromMouse(p => { p.dpi.active = st.stage; p.dpi.stages[st.stage].on = true; });
    addLog(`Mouse switched to DPI stage ${st.stage + 1}`);
  } else if (st.kind === 'polling' && P.POLL_RATES.includes(st.hz)) {
    syncFromMouse(p => { p.pollHz = st.hz; });
    addLog(`Mouse switched polling rate to ${st.hz} Hz`);
  } else if (st.kind === 'lightMode' && st.mode <= 6) {
    syncFromMouse(p => { p.light.mode = st.mode; });
    addLog(`Mouse switched lighting to ${P.LIGHT_MODES[st.mode].name}`);
  }
});

$('#connectBtn').addEventListener('click', async () => {
  if (!Mouse.supported()) return showUnsupported();
  try {
    if (mouse.connected) await mouse.disconnect();
    else if (await mouse.request()) toast('Mouse connected', mouse.wired ? 'Using the USB cable.' : 'Using the 2.4 GHz receiver.', 'ok');
  } catch (err) {
    if (err?.name === 'NotFoundError') return; // chooser closed
    toast('Could not connect', err.message, 'err');
  }
});

function showUnsupported() {
  const n = $('#unsupported');
  n.hidden = false;
  n.innerHTML = window.isSecureContext
    ? '<strong>This browser can\'t talk to USB devices.</strong> Open the page in a Chromium browser (Chrome, Brave, Edge, Chromium). In Brave, check that "HID devices" is not blocked in Settings → Privacy and security → Site settings.'
    : '<strong>Open this page from localhost.</strong> Browsers only allow USB device access on secure pages. Run <code>./serve.sh</code> and use the address it prints.';
}

/* ---------- apply ---------- */
function renderDock() {
  const ch = changed();
  const dock = $('#dock');
  dock.classList.toggle('dirty', ch.length > 0);
  const txt = $('#dockText');
  if (ui.busy) return;
  if (!store.applied) txt.textContent = 'The mouse\'s current settings are unknown. Apply to send this profile.';
  else if (!ch.length) txt.textContent = 'Everything matches the mouse';
  else txt.textContent = `Changed: ${ch.map(k => SECTION_NAMES[k]).join(', ')}`;
  $('#applyBtn').disabled = ui.busy;
  $('#revertBtn').hidden = !appliedComplete() || !ch.length;
}

function checkProfile(p) {
  for (const [i, b] of p.buttons.entries()) {
    if (b.type !== P.TYPE_MACRO) continue;
    const name = P.PHYSICAL_BUTTONS.find(x => x.slot === i)?.name ?? `Slot ${i + 1}`;
    const m = store.macro(b.macroId);
    if (!m) return `${name} is set to a macro that no longer exists.`;
    const err = P.validateMacro(m.events);
    if (err) return `Macro "${m.name}" (${name}): ${err}`;
  }
  if (!p.dpi.stages[p.dpi.active]?.on) return 'The active DPI stage is switched off.';
  return null;
}

async function apply({ all = false, reset = false } = {}) {
  if (ui.busy) return;
  if (!mouse.connected) { toast('Connect the mouse first', 'Use the Connect mouse button at the top.', 'warn'); return; }
  const p = clone(prof());
  const problem = checkProfile(p);
  if (problem) { toast('Can\'t apply yet', problem, 'err'); return; }
  const todo = all || reset ? Object.keys(sections(p)) : changed();
  if (!todo.length) { toast('Nothing to send', 'The mouse already has these settings.'); return; }

  const snap = sections(p);
  const steps = [];
  if (reset) {
    steps.push(['Factory reset', async () => {
      try { await mouse.send(P.RESET_REPORT, 'Factory reset'); }
      catch { addLog('Factory reset was not confirmed; sending the default settings anyway'); }
    }]);
  }
  if (todo.includes('dpi')) steps.push(['DPI & sensor', () => mouse.send(P.encodeDpi(p), 'DPI & sensor'), 'dpi']);
  if (todo.includes('light')) steps.push(['Lighting & power', () => mouse.send(P.encodeLight(p), 'Lighting & power'), 'light']);
  if (todo.includes('poll')) steps.push(['Polling rate', () => mouse.send(P.encodePolling(p.pollHz), 'Polling rate')]);
  if (todo.includes('buttons')) {
    steps.push(['Buttons', () => mouse.send(P.encodeButtons(p), 'Buttons')]);
    p.buttons.forEach((b, slot) => {
      if (b.type !== P.TYPE_MACRO) return;
      const m = store.macro(b.macroId);
      steps.push([`Macro "${m.name}"`, () => mouse.sendMacro(P.encodeMacro(slot, b, m.events), `Macro "${m.name}"`)]);
    });
  }
  const sectionOf = { 'DPI & sensor': 'dpi', 'Lighting & power': 'light', 'Polling rate': 'poll' };

  ui.busy = true;
  const bar = $('#progressBar'), prog = $('#progress');
  prog.hidden = false; bar.style.width = '0%';
  $('#applyBtn').disabled = true;
  $('#dock').classList.add('dirty');
  try {
    if (!mouse.wired && !mouse.awake) {
      $('#dockText').textContent = 'Waiting for the mouse to wake up… move it a little';
      if (!(await mouse.waitAwake(20000))) throw new Error('The mouse is asleep or out of range. Move it, then press Apply again.');
    }
    const applied = store.applied ? { ...store.applied } : {};
    for (const [i, [name, run]] of steps.entries()) {
      $('#dockText').textContent = `Sending ${name}… (${i + 1} of ${steps.length})`;
      await run();
      bar.style.width = `${((i + 1) / steps.length) * 100}%`;
      const sec = sectionOf[name];
      if (sec) { applied[sec] = snap[sec]; store.applied = { ...applied }; store.save(); }
    }
    store.applied = snap; // every step was confirmed
    store.save();
    toast('Settings applied', 'The mouse confirmed every change.', 'ok');
  } catch (err) {
    toast('Apply stopped', err.message, 'err');
    addLog(`Error: ${err.message}`);
  } finally {
    ui.busy = false;
    prog.hidden = true;
    renderDock();
  }
}
$('#applyBtn').addEventListener('click', () => apply());
const appliedComplete = () => !!store.applied && ['dpi', 'light', 'poll', 'buttons'].every(k => typeof store.applied[k] === 'string');
$('#revertBtn').addEventListener('click', () => {
  if (!appliedComplete()) return;
  const a = store.applied, p = prof();
  try {
    const [dpi, sensor] = JSON.parse(a.dpi), [light, power] = JSON.parse(a.light);
    const buttons = JSON.parse(a.buttons).map(({ events, ...b }) => b);
    store.profile = normalizeProfile({ ...p, dpi, sensor, light, power, pollHz: +a.poll, buttons });
    commit(); renderPage(); toast('Changes undone', 'The page matches the mouse again.');
  } catch { toast('Could not undo', 'Apply once to set a new baseline.', 'err'); }
});

/* ---------- tabs ---------- */
function setTab(tab) {
  ui.tab = tab;
  $$('.tab').forEach(b => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  $$('.page').forEach(s => { s.hidden = s.id !== `tab-${tab}`; });
  if (ui.recording) stopRecording();
  renderPage();
}
$$('.tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
function renderPage() {
  ({ performance: renderPerformance, buttons: renderButtons, lighting: renderLighting, macros: renderMacros,
    sensor: renderSensor, profiles: renderProfiles })[ui.tab]();
  $$('input[type=range]').forEach(setFill);
}

function renderProfileSelect() {
  const sel = $('#profileSelect');
  sel.innerHTML = store.profiles.map((p, i) => `<option value="${i}" ${i === store.current ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
}
$('#profileSelect').addEventListener('change', e => {
  store.current = +e.target.value; commit(); renderPage();
  toast(`Profile "${prof().name}" selected`, 'Press Apply to send it to the mouse.');
});

/* ---------- performance ---------- */
function renderPerformance() {
  const p = prof();
  const el = $('#tab-performance');
  el.innerHTML = `
    <div class="page-head"><div><h1>Performance</h1>
      <p>Up to eight DPI stages. The DPI button on the mouse cycles through the ones that are on.</p></div></div>
    <div class="card float">
      <h2>DPI stages</h2>
      <p class="sub">50 to 26,000 DPI in steps of 50. Pick the active stage; the colours light up in the DPI lighting modes.</p>
      <div class="stages">${p.dpi.stages.map((s, i) => `
        <div class="stage ${i === p.dpi.active ? 'active' : ''} ${s.on ? '' : 'off'}" style="--c:${s.color}">
          <div class="stage-top"><span>Stage ${i + 1}</span>
            <label class="switch" title="Use this stage"><input type="checkbox" data-on="${i}" ${s.on ? 'checked' : ''} aria-label="Stage ${i + 1} on"><span></span></label></div>
          <div class="stage-val"><input type="number" min="50" max="26000" step="50" data-dpi="${i}" value="${s.dpi >= 50 ? s.dpi : ''}" placeholder="—" aria-label="Stage ${i + 1} DPI"><span>DPI</span></div>
          <input type="range" min="1" max="520" step="1" data-range="${i}" value="${Math.max(1, s.dpi / 50)}" style="--fill:${s.color}" aria-label="Stage ${i + 1} DPI slider">
          <div class="stage-foot">
            <label class="active-pick"><input type="radio" name="activeStage" data-active="${i}" ${i === p.dpi.active ? 'checked' : ''}> Active</label>
            <label class="swatch" title="Stage colour"><span style="background:${s.color}"></span><input type="color" data-color="${i}" value="${s.color}" aria-label="Stage ${i + 1} colour"></label>
          </div>
        </div>`).join('')}
      </div>
    </div>
    <div class="card float">
      <h2>Polling rate</h2>
      <p class="sub">How often the mouse reports its position. Higher feels smoother but uses more battery.</p>
      <div class="seg" role="group" aria-label="Polling rate">${P.POLL_RATES.map(hz => `
        <button data-poll="${hz}" aria-pressed="${p.pollHz === hz}">${hz} Hz<small>${POLL_LABELS[hz]}</small></button>`).join('')}
      </div>
    </div>`;

  const stageEl = i => $$('.stage', el)[i];
  const ensureActiveOn = () => {
    if (!p.dpi.stages[p.dpi.active].on) p.dpi.active = p.dpi.stages.findIndex(s => s.on);
  };
  $$('[data-on]', el).forEach(c => c.addEventListener('change', () => {
    const i = +c.dataset.on;
    if (!c.checked && p.dpi.stages.filter(s => s.on).length === 1) {
      c.checked = true; toast('Keep at least one stage on'); return;
    }
    p.dpi.stages[i].on = c.checked;
    if (c.checked && p.dpi.stages[i].dpi < 50) p.dpi.stages[i].dpi = DEFAULT_DPI[i];
    ensureActiveOn(); commit(); renderPerformance();
  }));
  $$('[data-range]', el).forEach(r => r.addEventListener('input', () => {
    const i = +r.dataset.range;
    p.dpi.stages[i].dpi = +r.value * 50;
    $(`[data-dpi="${i}"]`, el).value = p.dpi.stages[i].dpi;
    setFill(r); commit();
  }));
  $$('[data-dpi]', el).forEach(inp => inp.addEventListener('change', () => {
    const i = +inp.dataset.dpi;
    let v = Math.round((+inp.value || 0) / 50) * 50;
    v = Math.min(26000, Math.max(50, v));
    p.dpi.stages[i].dpi = v; inp.value = v;
    const r = $(`[data-range="${i}"]`, el); r.value = v / 50; setFill(r);
    commit();
  }));
  $$('[data-active]', el).forEach(r => r.addEventListener('change', () => {
    const i = +r.dataset.active;
    p.dpi.active = i;
    if (!p.dpi.stages[i].on) { p.dpi.stages[i].on = true; if (p.dpi.stages[i].dpi < 50) p.dpi.stages[i].dpi = DEFAULT_DPI[i]; }
    commit(); renderPerformance();
  }));
  $$('[data-color]', el).forEach(c => c.addEventListener('input', () => {
    const i = +c.dataset.color;
    p.dpi.stages[i].color = c.value;
    const s = stageEl(i);
    s.style.setProperty('--c', c.value);
    $('.swatch span', s).style.background = c.value;
    $('[data-range]', s).style.setProperty('--fill', c.value);
    commit();
  }));
  $$('[data-poll]', el).forEach(b => b.addEventListener('click', () => {
    p.pollHz = +b.dataset.poll;
    $$('[data-poll]', el).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    commit();
  }));
}

/* ---------- buttons ---------- */
function mouseSvg(p) {
  const sel = s => (ui.slot === s ? 'sel' : '');
  const hot = (slot, shape) => {
    const name = P.PHYSICAL_BUTTONS.find(b => b.slot === slot).name;
    return shape.replace(/^<(\w+)/, `<$1 class="hot ${sel(slot)}" data-slot="${slot}" tabindex="0" role="button" aria-label="${esc(name)}: ${esc(actionLabel(p.buttons[slot]))}"`);
  };
  const led = p.light.mode === 0 ? '#333' : (p.light.mode === 5 || p.light.mode === 6) ? p.dpi.stages[p.dpi.active].color : p.light.color;
  return `<svg class="mouse-svg" viewBox="0 0 240 400" role="group" aria-label="Mouse buttons">
    <defs><linearGradient id="shell" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2d36"/><stop offset="1" stop-color="#15171c"/></linearGradient></defs>
    <path class="body" d="M120 20C186 20 210 72 212 150L214 262C214 342 176 386 120 386C64 386 26 342 26 262L28 150C30 72 54 20 120 20Z"/>
    ${hot(0, '<path d="M117 24C62 26 34 74 31 150L31 172L117 172Z"/>')}
    ${hot(1, '<path d="M123 24C178 26 206 74 209 150L209 172L123 172Z"/>')}
    ${hot(2, '<rect x="107" y="54" width="26" height="54" rx="13"/>')}
    ${hot(3, '<rect x="109" y="122" width="22" height="30" rx="8"/>')}
    ${hot(6, '<rect x="6" y="182" width="16" height="44" rx="7"/>')}
    ${hot(7, '<rect x="6" y="232" width="16" height="44" rx="7"/>')}
    <rect class="led" x="100" y="318" width="40" height="6" rx="3" style="fill:${led}; filter: drop-shadow(0 0 8px ${led})"/>
    <text x="74" y="200" text-anchor="middle">L</text><text x="166" y="200" text-anchor="middle">R</text>
  </svg>`;
}

function renderButtons() {
  const p = prof();
  const el = $('#tab-buttons');
  el.innerHTML = `
    <div class="page-head"><div><h1>Buttons</h1>
      <p>Click a button on the mouse or in the list to change what it does. You can give any button a key combination or a macro.</p></div></div>
    <div class="btn-layout">
      <div class="card float mouse-stage">${mouseSvg(p)}</div>
      <div class="card float">
        <h2>Assignments</h2><p class="sub">The left button can't be turned off completely, so you don't lock yourself out.</p>
        <div class="binds">${P.PHYSICAL_BUTTONS.map((b, i) => `
          <button class="bind ${ui.slot === b.slot ? 'sel' : ''}" data-slot="${b.slot}">
            <span class="num">${i + 1}</span>
            <span class="what"><small>${esc(b.name)}</small><strong>${esc(actionLabel(p.buttons[b.slot]))}</strong></span>
            <span class="chip ${p.buttons[b.slot].type === P.defaultProfile().buttons[b.slot].type ? '' : 'accent'}">Change</span>
          </button>`).join('')}
        </div>
        <p class="hint"><button class="btn sm ghost" id="resetButtons">Restore default buttons</button></p>
      </div>
    </div>`;
  $$('[data-slot]', el).forEach(t => {
    t.addEventListener('click', () => openActionPicker(+t.dataset.slot));
    t.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && t.tagName !== 'BUTTON') { e.preventDefault(); openActionPicker(+t.dataset.slot); } });
  });
  $('#resetButtons', el).addEventListener('click', () => {
    p.buttons = P.defaultProfile().buttons; commit(); renderButtons();
  });
}

function setButton(slot, b) {
  if (slot === 0 && b.type === 0) { toast('Not allowed', 'Disabling the left button would leave you without a click.', 'warn'); return false; }
  prof().buttons[slot] = b; commit(); renderPage();
  return true;
}

function openActionPicker(slot) {
  ui.slot = slot; renderPage();
  const cur = prof().buttons[slot];
  const name = P.PHYSICAL_BUTTONS.find(b => b.slot === slot).name;
  const body = P.ACTION_GROUPS.map(g => `
    <div class="agroup"><h4>${esc(g.group)}</h4><div class="achoices">${g.items.map(([id, label]) => `
      <button data-type="${id}" aria-pressed="${cur.type === id}" ${slot === 0 && id === 0 ? 'disabled' : ''}>${esc(label)}</button>`).join('')}</div></div>`).join('') +
    `<div class="agroup"><h4>Advanced</h4><div class="achoices">
      <button class="special" id="pickCombo" aria-pressed="${cur.type === P.TYPE_KEYCOMBO}">Key combination…</button>
      <button class="special" id="pickMacro" aria-pressed="${cur.type === P.TYPE_MACRO}">Macro…</button></div></div>`;
  openModal(`${name}: choose an action`, body, '', () => { ui.slot = null; renderPage(); });
  $$('[data-type]', modal).forEach(b => b.addEventListener('click', () => {
    if (setButton(slot, { type: +b.dataset.type })) closeModal();
  }));
  $('#pickCombo').addEventListener('click', () => openComboPicker(slot));
  $('#pickMacro').addEventListener('click', () => openMacroAssign(slot));
}

function openComboPicker(slot) {
  const cur = prof().buttons[slot];
  const st = { mod: cur.type === P.TYPE_KEYCOMBO ? cur.mod : 0, key: cur.type === P.TYPE_KEYCOMBO ? cur.key : 0 };
  const keyOptions = Array.from({ length: 0x65 - 3 }, (_, i) => i + 4);
  const name = P.PHYSICAL_BUTTONS.find(b => b.slot === slot).name;
  openModal(`${name}: key combination`, `
    <div class="combo-box rec" id="comboBox" tabindex="0">
      <p style="margin:0 0 10px;color:var(--muted)">Press the keys now, or pick them below.</p>
      <div id="comboShow" style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap"></div>
    </div>
    <div class="checks">${Object.entries({ Ctrl: 1, Shift: 2, Alt: 4, Super: 8 }).map(([n, bit]) =>
      `<label><input type="checkbox" data-mod="${bit}"> ${n}</label>`).join('')}</div>
    <label class="field" style="margin-top:14px"><span>Key</span>
      <select class="text-in" id="comboKey"><option value="0">(none, modifiers only)</option>${keyOptions.map(k => `<option value="${k}">${esc(hidName(k))}</option>`).join('')}</select></label>`,
  `<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="comboOk">Save</button>`,
  () => { ui.slot = null; renderPage(); });
  const show = () => {
    const parts = comboLabel(st.mod, st.key).split(' + ');
    $('#comboShow').innerHTML = (st.mod || st.key) ? parts.map(x => `<span class="keycap">${esc(x)}</span>`).join('<span style="align-self:center">+</span>') : '<span class="keycap">…</span>';
    $$('[data-mod]', modal).forEach(c => { c.checked = !!(st.mod & +c.dataset.mod); });
    $('#comboKey').value = String(st.key);
  };
  show();
  $('#comboBox').focus();
  $('#comboBox').addEventListener('keydown', e => {
    if (e.key === 'Escape') return;
    e.preventDefault();
    const h = hidFromCode(e.code);
    st.mod = (e.ctrlKey ? 1 : 0) | (e.shiftKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0);
    if (h && !isModifier(h)) st.key = h;
    show();
  });
  $$('[data-mod]', modal).forEach(c => c.addEventListener('change', () => { st.mod ^= +c.dataset.mod; show(); }));
  $('#comboKey').addEventListener('change', e => { st.key = +e.target.value; show(); });
  $('#comboOk').addEventListener('click', () => {
    if (!st.mod && !st.key) { toast('Choose at least one key'); return; }
    if (setButton(slot, { type: P.TYPE_KEYCOMBO, mod: st.mod, key: st.key })) closeModal();
  });
}

function openMacroAssign(slot) {
  const cur = prof().buttons[slot];
  const name = P.PHYSICAL_BUTTONS.find(b => b.slot === slot).name;
  if (!store.macros.length) {
    openModal(`${name}: macro`, '<p>You have no macros yet. Create one in the Macros tab first.</p>',
      '<button class="btn ghost" data-close>Close</button><button class="btn primary" id="goMacros">Open Macros</button>', () => { ui.slot = null; });
    $('#goMacros').addEventListener('click', () => { closeModal(); setTab('macros'); });
    return;
  }
  const st = { macroId: cur.type === P.TYPE_MACRO && store.macro(cur.macroId) ? cur.macroId : store.macros[0].id,
    mode: cur.type === P.TYPE_MACRO ? cur.mode : 0, loops: cur.type === P.TYPE_MACRO ? cur.loops : 1 };
  openModal(`${name}: macro`, `
    <label class="field"><span>Macro</span><select class="text-in" id="maSel">${store.macros.map(m =>
      `<option value="${esc(m.id)}" ${m.id === st.macroId ? 'selected' : ''}>${esc(m.name)} (${m.events.length} steps)</option>`).join('')}</select></label>
    <div class="field"><span>How it plays</span><div class="radio-list">${P.MACRO_MODES.map(m =>
      `<label><input type="radio" name="maMode" value="${m.id}" ${m.id === st.mode ? 'checked' : ''}> ${esc(m.name)}</label>`).join('')}</div></div>
    <label class="field" id="maLoopsWrap"><span>Number of times (1–255)</span><input class="text-in num-in" type="number" min="1" max="255" id="maLoops" value="${st.loops}"></label>`,
  `<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="maOk">Save</button>`,
  () => { ui.slot = null; renderPage(); });
  const sync = () => { $('#maLoopsWrap').hidden = st.mode !== 0; };
  sync();
  $('#maSel').addEventListener('change', e => { st.macroId = e.target.value; });
  $$('[name=maMode]', modal).forEach(r => r.addEventListener('change', () => { st.mode = +r.value; sync(); }));
  $('#maOk').addEventListener('click', () => {
    const loops = Math.round(+$('#maLoops').value);
    if (st.mode === 0 && !(loops >= 1 && loops <= 255)) { toast('Number of times must be 1 to 255'); return; }
    const err = P.validateMacro(store.macro(st.macroId).events);
    if (err) { toast('That macro can\'t be used yet', err, 'warn'); return; }
    if (setButton(slot, { type: P.TYPE_MACRO, macroId: st.macroId, mode: st.mode, loops: st.mode === 0 ? loops : 1 })) closeModal();
  });
}

/* ---------- lighting ---------- */
const PV = ['pv-off', 'pv-static', 'pv-breath', 'pv-neon', 'pv-cbreath', 'pv-sdpi', 'pv-bdpi'];
function renderLighting() {
  const p = prof(), L = p.light, mode = P.LIGHT_MODES[L.mode];
  const el = $('#tab-lighting');
  el.innerHTML = `
    <div class="page-head"><div><h1>Lighting</h1><p>Choose an effect for the logo light.</p></div></div>
    <div class="card float">
      <h2>Effect</h2><p class="sub">The mouse's own lighting button cycles through these too.</p>
      <div class="modes" role="group" aria-label="Lighting effect">${P.LIGHT_MODES.map(m => `
        <button class="mode" data-mode="${m.id}" aria-pressed="${m.id === L.mode}">
          <div class="pv ${PV[m.id]}" style="--lc:${L.color}"></div><span>${esc(m.name)}</span></button>`).join('')}
      </div>
    </div>
    <div class="card float">
      <h2>${esc(mode.name)} settings</h2>
      ${mode.id === 0 ? '<p class="sub">The light is off.</p>' : ''}
      ${mode.id === 5 || mode.id === 6 ? '<p class="sub">Uses the colour of the active DPI stage (set them in Performance).</p>' : ''}
      ${mode.color ? `<div class="row"><div class="label">Colour<small>Pick a preset or any colour</small></div>
        <div class="ctl color-row"><div class="presets">${COLOR_PRESETS.map(c => `<button data-preset="${c}" style="background:${c}" aria-label="Colour ${c}" aria-pressed="${c === L.color}"></button>`).join('')}</div>
        <label class="swatch" title="Custom colour"><span style="background:${L.color}"></span><input type="color" id="lightColor" value="${L.color}" aria-label="Custom colour"></label></div></div>` : ''}
      ${mode.brightness ? `<div class="slider-row"><span>Brightness</span><output id="brOut">${L.brightness} / 8</output>
        <input type="range" min="1" max="8" step="1" id="brIn" value="${L.brightness}" aria-label="Brightness"></div>` : ''}
      ${mode.speed ? `<div class="slider-row"><span>Speed</span><output id="spOut">${L.speed - 3} / 5</output>
        <input type="range" min="4" max="8" step="1" id="spIn" value="${L.speed}" aria-label="Speed"></div>` : ''}
    </div>`;
  $$('[data-mode]', el).forEach(b => b.addEventListener('click', () => { L.mode = +b.dataset.mode; commit(); renderLighting(); }));
  $$('[data-preset]', el).forEach(b => b.addEventListener('click', () => { L.color = b.dataset.preset; commit(); renderLighting(); }));
  $('#lightColor', el)?.addEventListener('input', e => {
    L.color = e.target.value;
    $('.swatch span', el).style.background = L.color;
    $$('.pv', el).forEach(x => x.style.setProperty('--lc', L.color));
    $$('[data-preset]', el).forEach(x => x.setAttribute('aria-pressed', String(x.dataset.preset === L.color)));
    commit();
  });
  $('#brIn', el)?.addEventListener('input', e => { L.brightness = +e.target.value; $('#brOut').textContent = `${L.brightness} / 8`; setFill(e.target); commit(); });
  $('#spIn', el)?.addEventListener('input', e => { L.speed = +e.target.value; $('#spOut').textContent = `${L.speed - 3} / 5`; setFill(e.target); commit(); });
}

/* ---------- sensor & power ---------- */
function renderSensor() {
  const p = prof(), S = p.sensor, W = p.power;
  const el = $('#tab-sensor');
  const toggle = (key, title, help) => `<div class="row"><div class="label">${title}<small>${help}</small></div>
    <label class="switch"><input type="checkbox" data-sensor="${key}" ${S[key] ? 'checked' : ''} aria-label="${title}"><span></span></label></div>`;
  el.innerHTML = `
    <div class="page-head"><div><h1>Sensor &amp; power</h1><p>Fine-tune tracking, click response and battery saving.</p></div></div>
    <div class="grid-2">
      <div class="card float">
        <h2>Sensor</h2><p class="sub">PixArt PAW3395 settings.</p>
        <div class="row"><div class="label">Lift-off distance<small>How high you can lift the mouse before it stops tracking.</small></div>
          <div class="seg" role="group" aria-label="Lift-off distance" style="min-width:170px">
            <button data-lod="0" aria-pressed="${S.lod === 0}">1 mm</button><button data-lod="1" aria-pressed="${S.lod === 1}">2 mm</button></div></div>
        ${toggle('motionSync', 'Motion sync', 'Times sensor readings to the polling rate for steadier tracking.')}
        ${toggle('ripple', 'Ripple control', 'Smooths sensor jitter at very high DPI. Adds a little delay.')}
        ${toggle('angleSnap', 'Angle snapping', 'Straightens slightly wobbly lines. Most people leave it off.')}
      </div>
      <div class="card float">
        <h2>Power &amp; response</h2><p class="sub">Wireless battery saving and click timing.</p>
        <div class="slider-row"><span>Sleep after<br><small style="color:var(--muted)">Idle time before the mouse sleeps (2.4 GHz).</small></span>
          <output id="slOut">${(W.sleep / 2).toFixed(1)} min</output>
          <input type="range" min="1" max="20" step="1" id="slIn" value="${W.sleep}" aria-label="Sleep timer"></div>
        <div class="slider-row"><span>Key response time<br><small style="color:var(--muted)">Lower reacts faster. Raise it if clicks double up.</small></span>
          <output id="dbOut">${W.debounce} ms</output>
          <input type="range" min="2" max="25" step="1" id="dbIn" value="${W.debounce}" aria-label="Key response time"></div>
      </div>
    </div>`;
  $$('[data-lod]', el).forEach(b => b.addEventListener('click', () => {
    S.lod = +b.dataset.lod; $$('[data-lod]', el).forEach(x => x.setAttribute('aria-pressed', String(x === b))); commit();
  }));
  $$('[data-sensor]', el).forEach(c => c.addEventListener('change', () => { S[c.dataset.sensor] = c.checked; commit(); }));
  $('#slIn', el).addEventListener('input', e => { W.sleep = +e.target.value; $('#slOut').textContent = `${(W.sleep / 2).toFixed(1)} min`; setFill(e.target); commit(); });
  $('#dbIn', el).addEventListener('input', e => { W.debounce = +e.target.value; $('#dbOut').textContent = `${W.debounce} ms`; setFill(e.target); commit(); });
}

/* ---------- macros ---------- */
function macroUsageHtml(m) {
  const u = P.macroUsage(m.events);
  const full = u.entries > P.MACRO_MAX_ENTRIES || u.long > P.MACRO_MAX_LONG_DELAYS;
  return `<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted)">
    <span>Memory: ${u.entries} of ${P.MACRO_MAX_ENTRIES} slots</span><span>Long delays (over 1.27 s): ${u.long} of ${P.MACRO_MAX_LONG_DELAYS}</span></div>
    <div class="meter ${full ? 'full' : ''}"><span style="width:${Math.min(100, (u.entries / P.MACRO_MAX_ENTRIES) * 100)}%"></span></div>`;
}

function renderMacros() {
  const el = $('#tab-macros');
  if (ui.macroId && !store.macro(ui.macroId)) ui.macroId = store.macros[0]?.id ?? null;
  const m = store.macro(ui.macroId);
  const usedBy = id => prof().buttons.map((b, i) => (b.type === P.TYPE_MACRO && b.macroId === id ? P.PHYSICAL_BUTTONS.find(x => x.slot === i)?.name : null)).filter(Boolean);
  el.innerHTML = `
    <div class="page-head"><div><h1>Macros</h1>
      <p>Record a sequence of key presses and clicks, then assign it to a button in the Buttons tab. A macro holds up to 50 steps.</p></div>
      <div style="display:flex;gap:8px"><button class="btn" id="mImport">Import</button><button class="btn primary" id="mNew">New macro</button></div></div>
    <div class="macro-layout">
      <div class="card float mlist">${store.macros.length ? store.macros.map(x => `
        <button class="item" data-mid="${esc(x.id)}" aria-current="${x.id === ui.macroId}"><span>${esc(x.name)}</span><small>${x.events.length}</small></button>`).join('')
        : '<div class="empty">No macros yet.</div>'}</div>
      <div class="card float">${m ? `
        <div class="editor-head">
          <input class="text-in" id="mName" value="${esc(m.name)}" maxlength="40" aria-label="Macro name" style="flex:1;min-width:160px;font-weight:600">
          <button class="btn sm" id="mExport">Export</button>
          <button class="btn sm danger" id="mDelete">Delete</button>
        </div>
        ${usedBy(m.id).length ? `<p class="hint" style="margin:-6px 0 12px">Used by: ${esc(usedBy(m.id).join(', '))}</p>` : ''}
        <div class="capture ${ui.recording ? 'rec' : ''}" id="capture">
          ${ui.recording ? '<span class="live"></span><b>Recording.</b> Type keys, or click inside this box (any mouse button). Press Stop when done.'
            : 'Press <b>Record</b>, then type keys or click inside this box. New steps are added to the end.'}
        </div>
        <div class="toolbar">
          <button class="btn ${ui.recording ? 'danger' : 'primary'}" id="mRec">${ui.recording ? 'Stop' : 'Record'}</button>
          <label class="active-pick" style="font-size:13px"><input type="checkbox" id="mFixed" ${ui.fixedDelay ? 'checked' : ''}> Fixed delay</label>
          <input class="text-in num-in" type="number" min="1" max="50000" id="mFixedMs" value="${ui.recDelay}" aria-label="Fixed delay in ms" ${ui.fixedDelay ? '' : 'disabled'}><span style="color:var(--muted)">ms</span>
          <span style="flex:1"></span>
          <select class="text-in" id="mClick" aria-label="Insert a mouse click"><option value="">Insert click…</option>${MOUSE_CODES.map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join('')}</select>
          <button class="btn sm ghost" id="mClear" ${m.events.length ? '' : 'disabled'}>Clear all</button>
        </div>
        ${macroUsageHtml(m)}
        <div class="events" id="mEvents" style="margin-top:12px">${m.events.map((e, i) => `
          <div class="event">
            <span class="idx">${i + 1}</span>
            <span class="dir ${e.down ? 'dn' : 'up'}" title="${e.down ? 'Press' : 'Release'}">${e.down ? '↓' : '↑'}</span>
            <span><span class="keycap">${esc(hidName(e.code))}</span> <small style="color:var(--muted)">${e.down ? 'press' : 'release'}</small></span>
            <span class="delay"><input class="text-in" type="number" min="1" max="50000" data-delay="${i}" value="${e.delay}" aria-label="Delay after step ${i + 1}"><small>ms</small></span>
            <span class="acts">
              <button class="btn ghost icon-btn" data-mv="${i}" data-dir="-1" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
              <button class="btn ghost icon-btn" data-mv="${i}" data-dir="1" aria-label="Move down" ${i === m.events.length - 1 ? 'disabled' : ''}>${icon('down')}</button>
              <button class="btn ghost icon-btn" data-del="${i}" aria-label="Delete step">${icon('x')}</button></span>
          </div>`).join('') || '<p class="hint">No steps yet.</p>'}
        </div>
        <p class="hint">The delay is the pause after each step. Pauses longer than 1.27 s use an extra memory slot.</p>`
        : '<p class="sub" style="margin:0">Create a macro to start.</p>'}
      </div>
    </div>`;

  $('#mNew', el).addEventListener('click', async () => {
    const name = await promptBox('New macro', 'Name', `Macro ${store.macros.length + 1}`);
    if (!name) return;
    ui.macroId = store.addMacro(name).id; renderMacros();
  });
  $('#mImport', el).addEventListener('click', async () => {
    const data = await pickFile();
    if (!data) return;
    const list = Array.isArray(data) ? data : Array.isArray(data.macros) ? data.macros : [data];
    let n = 0;
    for (const x of list) { const mm = normalizeMacro({ ...x, id: undefined }); if (mm.events.length) { store.macros.push(mm); n++; ui.macroId = mm.id; } }
    store.save(); renderMacros();
    toast(n ? `Imported ${n} macro${n > 1 ? 's' : ''}` : 'No macros found in that file', '', n ? 'ok' : 'warn');
  });
  $$('[data-mid]', el).forEach(b => b.addEventListener('click', () => { if (ui.recording) stopRecording(); ui.macroId = b.dataset.mid; renderMacros(); }));
  if (!m) return;

  const changedMacro = () => { store.save(); renderDock(); };
  $('#mName', el).addEventListener('change', e => { m.name = e.target.value.trim().slice(0, 40) || 'Macro'; changedMacro(); renderMacros(); });
  $('#mExport', el).addEventListener('click', () => download(`${m.name.replace(/[^\w-]+/g, '_')}.macro.json`, { macros: [{ name: m.name, events: m.events }] }));
  $('#mDelete', el).addEventListener('click', async () => {
    if (!(await confirmBox('Delete macro?', `"${m.name}" will be removed. Buttons using it go back to their default action.`, 'Delete', true))) return;
    store.deleteMacro(m.id); ui.macroId = store.macros[0]?.id ?? null; renderMacros(); renderDock();
  });
  $('#mRec', el).addEventListener('click', () => (ui.recording ? stopRecording() : startRecording(m)));
  $('#mFixed', el).addEventListener('change', e => { ui.fixedDelay = e.target.checked; renderMacros(); });
  $('#mFixedMs', el).addEventListener('change', e => { ui.recDelay = Math.min(50000, Math.max(1, Math.round(+e.target.value || 30))); e.target.value = ui.recDelay; });
  $('#mClick', el).addEventListener('change', e => {
    const code = +e.target.value;
    if (!code) return;
    m.events.push({ code, down: true, delay: ui.recDelay }, { code, down: false, delay: ui.recDelay });
    changedMacro(); renderMacros();
  });
  $('#mClear', el).addEventListener('click', async () => {
    if (await confirmBox('Clear all steps?', 'This removes every step in this macro.', 'Clear', true)) { m.events = []; changedMacro(); renderMacros(); }
  });
  $$('[data-delay]', el).forEach(inp => inp.addEventListener('change', () => {
    const v = Math.min(P.MACRO_MAX_DELAY, Math.max(1, Math.round(+inp.value || 1)));
    m.events[+inp.dataset.delay].delay = v; changedMacro(); renderMacros();
  }));
  $$('[data-mv]', el).forEach(b => b.addEventListener('click', () => {
    const i = +b.dataset.mv, j = i + +b.dataset.dir;
    [m.events[i], m.events[j]] = [m.events[j], m.events[i]]; changedMacro(); renderMacros();
  }));
  $$('[data-del]', el).forEach(b => b.addEventListener('click', () => { m.events.splice(+b.dataset.del, 1); changedMacro(); renderMacros(); }));

  const cap = $('#capture', el);
  cap.addEventListener('contextmenu', e => { if (ui.recording) e.preventDefault(); });
  cap.addEventListener('mousedown', e => { if (ui.recording) { e.preventDefault(); recordEvent(MOUSE_TO_HID[e.button], true); } });
  cap.addEventListener('mouseup', e => { if (ui.recording) { e.preventDefault(); recordEvent(MOUSE_TO_HID[e.button], false); } });
  cap.addEventListener('auxclick', e => { if (ui.recording) e.preventDefault(); });
}

function startRecording(m) {
  ui.recording = { macroId: m.id, last: 0, held: new Set() };
  window.addEventListener('keydown', onRecKey, true);
  window.addEventListener('keyup', onRecKey, true);
  renderMacros();
}
function stopRecording() {
  if (!ui.recording) return;
  const m = store.macro(ui.recording.macroId);
  // close any keys still held so the macro never leaves a key stuck down
  if (m) for (const code of ui.recording.held) m.events.push({ code, down: false, delay: ui.recDelay });
  ui.recording = null;
  window.removeEventListener('keydown', onRecKey, true);
  window.removeEventListener('keyup', onRecKey, true);
  store.save(); renderDock();
  if (ui.tab === 'macros') renderMacros();
}
function onRecKey(e) {
  if (!ui.recording || e.repeat) { if (ui.recording) e.preventDefault(); return; }
  if (modal.open) return;
  const h = hidFromCode(e.code);
  e.preventDefault(); e.stopPropagation();
  if (!h) { toast('That key can\'t be recorded', e.code); return; }
  recordEvent(h, e.type === 'keydown');
}
function recordEvent(code, down) {
  const r = ui.recording;
  const m = r && store.macro(r.macroId);
  if (!m || code === undefined) return;
  if (!down && !r.held.has(code)) return;
  const now = performance.now();
  if (m.events.length && r.last) {
    const prev = m.events[m.events.length - 1];
    prev.delay = ui.fixedDelay ? ui.recDelay : Math.min(P.MACRO_MAX_DELAY, Math.max(1, Math.round(now - r.last)));
  }
  r.last = now;
  m.events.push({ code, down, delay: ui.recDelay });
  down ? r.held.add(code) : r.held.delete(code);
  const u = P.macroUsage(m.events);
  if (u.entries >= P.MACRO_MAX_ENTRIES) { stopRecording(); toast('Macro is full', 'Recording stopped at 50 slots.', 'warn'); return; }
  renderMacros();
}

/* ---------- profiles ---------- */
function renderProfiles() {
  const el = $('#tab-profiles');
  el.innerHTML = `
    <div class="page-head"><div><h1>Profiles</h1>
      <p>Profiles are saved in this browser. The mouse can't report its settings back, so the app remembers what it last sent.</p></div>
      <div style="display:flex;gap:8px"><button class="btn" id="pImport">Import</button><button class="btn primary" id="pNew">New profile</button></div></div>
    <div class="grid-2">
      <div class="card float"><h2>Your profiles</h2><p class="sub">Select one, then press Apply to load it onto the mouse.</p>
        <div class="plist">${store.profiles.map((p, i) => `
          <div class="prow ${i === store.current ? 'cur' : ''}">
            <span class="name">${esc(p.name)}</span>
            ${i === store.current ? '<span class="chip accent">In use</span>' : `<button class="btn sm" data-use="${i}">Use</button>`}
            <button class="btn sm ghost" data-ren="${i}">Rename</button>
            <button class="btn sm ghost" data-dup="${i}">Duplicate</button>
            <button class="btn sm ghost" data-exp="${i}">Export</button>
            <button class="btn sm ghost danger" data-delp="${i}" ${store.profiles.length < 2 ? 'disabled' : ''}>Delete</button>
          </div>`).join('')}</div>
      </div>
      <div class="card float"><h2>Mouse</h2><p class="sub">Tools for when things get out of step.</p>
        <div class="row"><div class="label">Send everything again<small>Re-sends every setting in this profile, even unchanged ones.</small></div>
          <button class="btn" id="pResend">Send all</button></div>
        <div class="row"><div class="label">Restore factory settings<small>Resets the mouse and this profile to AULA's defaults.</small></div>
          <button class="btn danger" id="pFactory">Restore</button></div>
        <div class="row"><div class="label">Reset this profile<small>Puts this profile back to defaults without touching the mouse.</small></div>
          <button class="btn ghost" id="pDefaults">Reset profile</button></div>
      </div>
    </div>
    <div class="card float"><h2>Activity</h2><p class="sub">Every report sent and every confirmation received.</p>
      <div class="log" id="logBox" role="log">${esc(ui.log.join('\n')) || 'Nothing yet.'}</div></div>`;
  const lb = $('#logBox'); lb.scrollTop = lb.scrollHeight;

  $('#pNew', el).addEventListener('click', async () => {
    const name = await promptBox('New profile', 'Name', `Profile ${store.profiles.length + 1}`);
    if (name) { store.addProfile(name); renderProfileSelect(); renderProfiles(); renderDock(); }
  });
  $('#pImport', el).addEventListener('click', async () => {
    const data = await pickFile();
    if (!data) return;
    const p = normalizeProfile(data.profile ?? data);
    let macrosAdded = 0;
    if (Array.isArray(data.macros)) {
      const idMap = {};
      for (const x of data.macros) { const mm = normalizeMacro({ ...x, id: undefined }); idMap[x.id] = mm.id; store.macros.push(mm); macrosAdded++; }
      p.buttons.forEach(b => { if (b.type === P.TYPE_MACRO) b.macroId = idMap[b.macroId] ?? null; });
    }
    p.buttons.forEach((b, i) => { if (b.type === P.TYPE_MACRO && !store.macro(b.macroId)) p.buttons[i] = P.defaultProfile().buttons[i]; });
    store.addProfile(p.name, p); renderProfileSelect(); renderProfiles(); renderDock();
    toast(`Imported "${p.name}"`, macrosAdded ? `With ${macrosAdded} macro${macrosAdded > 1 ? 's' : ''}.` : '', 'ok');
  });
  $$('[data-use]', el).forEach(b => b.addEventListener('click', () => { store.current = +b.dataset.use; commit(); renderProfileSelect(); renderProfiles(); }));
  $$('[data-ren]', el).forEach(b => b.addEventListener('click', async () => {
    const p = store.profiles[+b.dataset.ren];
    const name = await promptBox('Rename profile', 'Name', p.name);
    if (name) { p.name = name; store.save(); renderProfileSelect(); renderProfiles(); }
  }));
  $$('[data-dup]', el).forEach(b => b.addEventListener('click', () => {
    const p = store.profiles[+b.dataset.dup];
    store.addProfile(`${p.name} copy`.slice(0, 40), p); renderProfileSelect(); renderProfiles(); renderDock();
  }));
  $$('[data-exp]', el).forEach(b => b.addEventListener('click', () => {
    const p = store.profiles[+b.dataset.exp];
    const ids = new Set(p.buttons.filter(x => x.type === P.TYPE_MACRO).map(x => x.macroId));
    download(`${p.name.replace(/[^\w-]+/g, '_')}.sc680.json`, { app: 'sc680-web', version: 1, profile: p, macros: store.macros.filter(m => ids.has(m.id)) });
  }));
  $$('[data-delp]', el).forEach(b => b.addEventListener('click', async () => {
    const i = +b.dataset.delp;
    if (!(await confirmBox('Delete profile?', `"${store.profiles[i].name}" will be removed from this browser.`, 'Delete', true))) return;
    store.deleteProfile(i); renderProfileSelect(); renderProfiles(); renderDock();
  }));
  $('#pResend', el).addEventListener('click', () => apply({ all: true }));
  $('#pFactory', el).addEventListener('click', async () => {
    if (!mouse.connected) { toast('Connect the mouse first', '', 'warn'); return; }
    if (!(await confirmBox('Restore factory settings?', 'The mouse goes back to AULA\'s defaults (DPI, buttons, lighting, polling) and so does this profile. Your other profiles and macros stay.', 'Restore', true))) return;
    store.profile = P.defaultProfile(prof().name); commit(); renderProfileSelect();
    await apply({ reset: true });
    renderPage();
  });
  $('#pDefaults', el).addEventListener('click', async () => {
    if (!(await confirmBox('Reset this profile?', 'Every setting in this profile goes back to the defaults. Nothing is sent until you press Apply.', 'Reset'))) return;
    store.profile = P.defaultProfile(prof().name); commit(); renderPage();
  });
}

/* ---------- start ---------- */
$$('[data-icon]').forEach(i => { if (!i.innerHTML) i.innerHTML = ICONS[i.dataset.icon]; });
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !ui.recording) { e.preventDefault(); apply(); }
});
renderProfileSelect();
setTab('performance');
renderStatus(); renderDock();
if (!Mouse.supported()) showUnsupported();
else mouse.reconnect().then(ok => { if (ok) toast('Mouse reconnected', mouse.wired ? 'Using the USB cable.' : 'Using the 2.4 GHz receiver.', 'ok'); });
