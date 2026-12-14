// WebHID transport. Mirrors how AULA's app talks to the mouse:
// - receiver: resend every 500 ms (up to 10 times) until the mouse acknowledges, then pause 1 s
// - cable: send once and wait for the acknowledgement
// - macros go out in 64-byte pieces (3 over the receiver, 2 over the cable)
import { VID, PIDS, REPORT_SIZE, parseStatus, splitMacro, toHex } from './protocol.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const AWAKE_WINDOW = 6000; // the app treats the mouse as asleep after 6 s without a status report

export class Mouse extends EventTarget {
  constructor() {
    super();
    this.dev = null;
    this.lastStatusAt = 0;
    this.ackWaiters = new Set();
    this.queue = Promise.resolve();
    this.onReport = this.onReport.bind(this);
    if ('hid' in navigator) {
      navigator.hid.addEventListener('disconnect', e => { if (e.device === this.dev) this.drop('Mouse unplugged'); });
      navigator.hid.addEventListener('connect', () => { if (!this.dev) this.reconnect(); });
    }
  }

  static supported() { return 'hid' in navigator && window.isSecureContext; }

  get connected() { return !!this.dev; }
  get wired() { return this.dev?.productId === PIDS.wired; }
  get awake() { return this.wired || Date.now() - this.lastStatusAt < AWAKE_WINDOW; }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  log(msg) { this.emit('log', msg); }

  // The settings interface is the one with feature report 4.
  static pick(devices) {
    return devices.find(d => d.vendorId === VID && Object.values(PIDS).includes(d.productId) &&
      d.collections.some(c => c.featureReports?.some(r => r.reportId === 4)));
  }

  async request() {
    const filters = Object.values(PIDS).map(productId => ({ vendorId: VID, productId }));
    const chosen = await navigator.hid.requestDevice({ filters });
    if (!chosen.length) return false;
    const all = await navigator.hid.getDevices();
    const dev = Mouse.pick([...chosen, ...all]);
    if (!dev) throw new Error('That entry is not the mouse\'s settings interface. Try the other "Wireless Device" entry.');
    await this.open(dev);
    return true;
  }

  async reconnect() {
    if (!('hid' in navigator)) return false;
    const dev = Mouse.pick(await navigator.hid.getDevices());
    if (!dev) return false;
    try { await this.open(dev); return true; } catch (e) { this.log(`Reconnect failed: ${e.message}`); return false; }
  }

  async open(dev) {
    if (!dev.opened) await dev.open();
    if (this.dev && this.dev !== dev) this.dev.removeEventListener('inputreport', this.onReport);
    this.dev = dev;
    dev.addEventListener('inputreport', this.onReport);
    this.lastStatusAt = 0;
    this.log(`Connected over the ${this.wired ? 'cable' : '2.4 GHz receiver'}`);
    this.emit('connection', { connected: true, wired: this.wired });
  }

  async disconnect() {
    const d = this.dev;
    this.drop('Disconnected');
    if (d) { try { await d.close(); } catch { /* already closed */ } }
  }

  drop(reason) {
    if (!this.dev) return;
    this.dev.removeEventListener('inputreport', this.onReport);
    this.dev = null;
    for (const w of this.ackWaiters) w.reject(new Error(reason));
    this.ackWaiters.clear();
    this.log(reason);
    this.emit('connection', { connected: false });
  }

  onReport(e) {
    if (e.reportId !== 3) return;
    const bytes = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    const st = parseStatus(bytes);
    if (!st) return;
    this.lastStatusAt = Date.now();
    if (st.kind === 'ack') {
      for (const w of [...this.ackWaiters]) w.onAck(st);
    }
    this.emit('status', st);
  }

  sizeOf(reportId) {
    for (const c of this.dev.collections) {
      const r = c.featureReports?.find(x => x.reportId === reportId);
      if (r) return 1 + r.items.reduce((n, it) => n + (it.reportSize * it.reportCount) / 8, 0);
    }
    return REPORT_SIZE[reportId];
  }

  async rawSend(buf) {
    if (!this.dev) throw new Error('Mouse not connected');
    const size = this.sizeOf(buf[0]) || buf.length;
    const data = new Uint8Array(size - 1);
    data.set(buf.subarray(1, size));
    this.log(`→ ${toHex(buf.subarray(0, size))}`);
    await this.dev.sendFeatureReport(buf[0], data);
  }

  // Acks name the report they answer and arrive 1-2 s late, so only count the matching one.
  ackWaiter(reportId) {
    let resolveFn, rejectFn;
    const w = { acked: false };
    w.promise = new Promise((res, rej) => { resolveFn = res; rejectFn = rej; });
    w.onAck = st => { if (st.ok && st.reportId === reportId && !w.acked) { w.acked = true; resolveFn(true); } };
    w.reject = err => rejectFn(err);
    w.wait = ms => Promise.race([w.promise, sleep(ms).then(() => w.acked)]);
    w.done = () => this.ackWaiters.delete(w);
    this.ackWaiters.add(w);
    w.promise.catch(() => {});
    return w;
  }

  // Run sends one at a time, in order.
  serial(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async waitAwake(ms = 20000) {
    if (this.awake) return true;
    const start = Date.now();
    let warned = false;
    while (Date.now() - start < ms && this.dev) {
      if (this.awake) return true;
      if (!warned && Date.now() - start > 4500) { warned = true; this.emit('needs-wake', true); } // a status report is due every ~4 s
      await sleep(200);
    }
    return this.awake;
  }

  // One report, resent every 500 ms until the mouse confirms that report.
  send(buf, label) {
    return this.serial(async () => {
      const w = this.ackWaiter(buf[0]);
      try {
        const tries = this.wired ? 3 : 10;
        for (let i = 0; i < tries && !w.acked; i++) {
          try { await this.rawSend(buf); } catch (e) { this.log(`Send failed: ${e.message}`); }
          await w.wait(this.wired ? 1000 : 500);
        }
        if (!w.acked) await w.wait(2500); // late confirmations are normal over the receiver
        if (!w.acked) throw new Error(`${label}: the mouse did not confirm it. Move the mouse to wake it, then try again.`);
        this.log(`✓ ${label} confirmed`);
        await sleep(250);
        return true;
      } finally { w.done(); }
    });
  }

  // A macro, in 64-byte pieces; the whole set is resent until the mouse confirms report 9.
  sendMacro(logical, label) {
    return this.serial(async () => {
      const pieces = splitMacro(logical, this.wired);
      const w = this.ackWaiter(0x09);
      try {
        const rounds = this.wired ? 3 : 6;
        for (let r = 0; r < rounds && !w.acked; r++) {
          for (const p of pieces) {
            try { await this.rawSend(p); } catch (e) { this.log(`Send failed: ${e.message}`); }
            await sleep(this.wired ? 200 : 1000);
          }
          await w.wait(this.wired ? 1000 : 2500);
        }
        if (!w.acked) throw new Error(`${label}: the mouse did not confirm it. Move the mouse to wake it, then try again.`);
        this.log(`✓ ${label} confirmed`);
        await sleep(250);
        return true;
      } finally { w.done(); }
    });
  }
}
