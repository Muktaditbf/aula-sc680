// node --test test/  — byte-exact checks against layouts read from Mouse.exe
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../js/protocol.js';

const hex = b => P.toHex(b);

test('polling 1000 Hz (confirmed on the real mouse)', () => {
  assert.equal(hex(P.encodePolling(1000)), '06 09 01 04 fb 00 00 00 00');
  assert.equal(hex(P.encodePolling(125)).slice(0, 14), '06 09 01 20 df');
  assert.throws(() => P.encodePolling(333));
});

test('DPI report for the factory profile', () => {
  const b = P.encodeDpi(P.defaultProfile());
  assert.equal(b.length, 52);
  assert.equal(hex(b.subarray(0, 8)), '04 38 01 00 00 3f 00 01');
  assert.equal(hex(b.subarray(8, 16)), '07 0f 1f 3f 7f 07 00 00');   // 400..26000 as DPI/50-1, low bytes
  assert.equal(hex(b.subarray(16, 24)), '00 00 00 00 00 02 00 00'); // 26000 -> 519 -> high byte 2
  assert.equal(b[24], 2);                                            // active stage 1 sent as 2
  assert.equal(hex(b.subarray(25, 31)), 'ff 00 00 00 ff 00');
  assert.equal(b[49], 1);
  let s = 0; for (let i = 3; i < 50; i++) s += b[i];
  assert.equal((b[50] << 8) | b[51], s & 0xffff);
});

test('lighting report for the factory profile', () => {
  const b = P.encodeLight(P.defaultProfile());
  assert.equal(hex(b), '05 0f 01 50 03 a8 00 00 ff 01 04 01 ff');
});

test('brightness only counts in Static and Static DPI', () => {
  const p = P.defaultProfile();
  p.light.brightness = 3; p.light.mode = 1;
  assert.equal(P.encodeLight(p)[5] & 0x0f, 3);
  p.light.mode = 2;
  assert.equal(P.encodeLight(p)[5] & 0x0f, 8);
});

test('sleep timer splits across two nibbles', () => {
  const p = P.defaultProfile();
  p.power.sleep = 20; p.light.speed = 8;
  const b = P.encodeLight(p);
  assert.equal(b[4], 0x10 | 1);
  assert.equal(b[5], 0x40 | 8);
});

test('button report for the factory layout', () => {
  const b = P.encodeButtons(P.defaultProfile());
  assert.equal(b.length, 59);
  assert.equal(hex(b.subarray(0, 3)), '08 3b 01');
  const slots = []; for (let i = 0; i < 18; i++) slots.push(hex(b.subarray(3 + i * 3, 6 + i * 3)));
  assert.deepEqual(slots, ['02 00 00', '03 00 00', '04 00 00', '0d 00 00', '01 00 00', '01 00 00',
    '06 00 00', '05 00 00', ...Array(8).fill('01 00 00'), '09 00 00', '0a 00 00']);
  let s = 0; for (let i = 3; i < 57; i++) s += b[i];
  assert.equal((b[57] << 8) | b[58], s);
});

test('key combo and macro button bytes', () => {
  assert.deepEqual(P.buttonBytes({ type: 16, mod: 5, key: 0x2b }, 2), [17, 5, 0x2b]);
  assert.deepEqual(P.buttonBytes({ type: 17 }, 6), [18, 0, 7]);
  assert.deepEqual(P.buttonBytes({ type: 43 }, 2), [17, 4, 43]); // Alt+Tab preset
});

test('every menu action has a table entry', () => {
  for (const g of P.ACTION_GROUPS) for (const [id] of g.items) assert.ok(P.TYPE_TABLE[id], `type ${id}`);
});

test('macro encoding: short and long delays', () => {
  const ev = [
    { code: 0x04, down: true, delay: 50 },
    { code: 0x04, down: false, delay: 1500 },
  ];
  const b = P.encodeMacro(4, { mode: 0, loops: 3 }, ev);
  assert.equal(b.length, 111);
  assert.equal(hex(b.subarray(0, 9)), '09 6f 05 00 00 00 00 03 03');
  assert.equal(hex(b.subarray(9, 15)), '05 04 8b 04 07 03'); // 50 ms down; 100 ms up + 7 x 200 ms
  let s = 0; for (let i = 3; i < 109; i++) s += b[i];
  assert.equal((b[109] << 8) | b[110], s);
});

test('macro limits', () => {
  assert.match(P.validateMacro([]), /empty/);
  const many = Array.from({ length: 51 }, () => ({ code: 4, down: true, delay: 10 }));
  assert.match(P.validateMacro(many), /Too long/);
  const longs = Array.from({ length: 11 }, () => ({ code: 4, down: true, delay: 2000 }));
  assert.match(P.validateMacro(longs), /1270/);
  assert.equal(P.validateMacro(many.slice(0, 50)), null);
});

test('macro is split into 64-byte pieces', () => {
  const b = P.encodeMacro(0, { mode: 1, loops: 1 }, [{ code: 0xf1, down: true, delay: 20 }]);
  const w = P.splitMacro(b, false);
  assert.equal(w.length, 3);
  assert.ok(w.every(p => p.length === 64));
  assert.equal(hex(w[0].subarray(0, 8)), '09 40 01 00 01 00 00 00');
  assert.equal(hex(w[2].subarray(0, 4)), '09 0c 01 02');
  assert.equal(w[1][4 + 46], b[109]); // checksum lands in piece 2 at payload offset 106
  const c = P.splitMacro(b, true);
  assert.equal(c.length, 2);
  assert.equal(c[1][1], 0x40);
});

test('status parsing', () => {
  assert.deepEqual(P.parseStatus([0x10, 0x50, 0, 6]), { kind: 'ack', ok: true, status: 0, reportId: 6 });
  assert.deepEqual(P.parseStatus([0x10, 0x40, 1, 100]), { kind: 'battery', charging: false, percent: 100 });
  assert.equal(P.parseStatus([0x10, 0x40, 3, 55]).charging, true);
  assert.deepEqual(P.parseStatus([0x10, 0x10, 3, 0]), { kind: 'dpiStage', stage: 2 });
  assert.deepEqual(P.parseStatus([0x10, 0x20, 0x08, 0]), { kind: 'polling', hz: 500 });
  assert.deepEqual(P.parseStatus([0x10, 0x70, 0x20, 0]), { kind: 'lightMode', mode: 2 });
});

test('reset report', () => assert.equal(hex(P.RESET_REPORT), '0c 0a 01 fe 01 fe'));
