// Music output (host side): the SBPRO2.MDI driver translation (src/host/sbpro2.js) and the OPL3
// synthesis (src/host/opl3.js). No capture of the original's OPL3 register stream exists
// (capture wanted: a DOSBox OPL register recording of level 1, see docs/re/NOTES.md), so the
// driver checks are derivations from the driver code and the timbre bank: the register values
// a note produces are worked out by hand from the disassembly and SAMPLE.AD's bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameFile } from './fixtures.js';
import { Sbpro2Driver } from '../../src/host/sbpro2.js';
import { Opl3, OPL_RATE } from '../../src/host/opl3.js';

const mdi = await gameFile('hd:SBPRO2.MDI');
const gtl = await gameFile('hd:SAMPLE.AD');

// a driver after the Miles install (the library's channel resets, src/game/ail.js) with the
// TIMB list `timbres` (patch, bank) installed; returns the driver and its register writes
function driver(timbres, { volume = 0x7f, bendRange = 2 } = {}) {
  const writes = [];
  const d = new Sbpro2Driver(mdi, gtl, { write: (r, v) => writes.push([r, v]) });
  for (let ch = 0; ch < 16; ch++) {
    for (const [st, d1, d2] of [[0xb0, 0x72, 0], [0xc0, 0, 0], [0xe0, 0, 0x40], [0xb0, 0x70, 0], [0xb0, 1, 0],
      [0xb0, 7, volume], [0xb0, 0x0a, 0x40], [0xb0, 0x0b, 0x7f], [0xb0, 0x40, 0], [0xb0, 0x5b, 0x28], [0xb0, 0x5d, 0],
      [0xb0, 0x64, 0], [0xb0, 0x65, 0], [0xb0, 0x26, 0], [0xb0, 6, bendRange]]) d.message(st | ch, d1, d2);
  }
  const list = new Uint8Array(0x200);
  list.set([0x54, 0x49, 0x4d, 0x42, 0, 0, 0, 2 + timbres.length * 2, timbres.length, 0]);
  timbres.forEach(([p, b], i) => { list[10 + i * 2] = p; list[11 + i * 2] = b; });
  const r = d.installTimbreList(list);
  writes.length = 0;
  return { d, writes, r };
}
const hex = (w) => w.map(([r, v]) => `${r.toString(16)}=${v.toString(16)}`).join(' ');

test('SBPRO2.MDI: chip reset writes OPL3 mode and the register tables', () => {
  const writes = [];
  new Sbpro2Driver(mdi, gtl, { write: (r, v) => writes.push([r, v]) }); // eslint-disable-line no-new
  assert.deepEqual(writes.slice(0, 2), [[0x105, 1], [0x104, 0]]);
  assert.equal(writes.length, 2 + 0xf5 + 0xf5);
  const m = new Map(writes);
  assert.equal(m.get(0x01), 0x20); // waveform select enable
  assert.equal(m.get(0x40), 0x3f); // operators silent
  assert.equal(m.get(0x80), 0x0f);
});

test('SBPRO2.MDI: timbre install from SAMPLE.AD (function 0x503)', () => {
  const { d, r } = driver([[0, 0], [75, 127]]);
  assert.deepEqual(r.status, 1);
  assert.equal(d.findTimbre(0x0000), 0);
  assert.equal(d.findTimbre(0x7f4b), 1);
  assert.equal(d.findTimbre(0x0001), 0xffff, 'only the listed timbres');
  // a timbre the bank does not have: status 0 (the library then formats its error text)
  const missing = driver([[0, 5]]);
  assert.equal(missing.r.status, 0);
  assert.equal(missing.r.timbre, 0x0500);
});

// SAMPLE.AD bank 0 patch 0: 0e 00 | 00 | 33 5a b2 50 00 | 00 | 31 00 b1 f5 01 (transposition,
// modulator 20/40/60/80/e0, feedback/connection, carrier 20/40/60/80/e0)
test('SBPRO2.MDI: note on writes the timbre into OPL3 channel 0 (A4: F-number 0x244, block 4)', () => {
  const { d, writes } = driver([[0, 0]]);
  d.message(0xc0, 0, 0);
  d.message(0x90, 69, 0x7f);
  assert.equal(hex(writes), hex([
    [0x20, 0x33], [0x23, 0x31], // AM/VIB/EG/KSR/MULT
    [0x40, 0x5a], [0x43, 0x00], // levels: FM connection, only the carrier follows the volume (full)
    [0x60, 0xb2], [0x63, 0xb1], [0x80, 0x50], [0x83, 0xf5], // envelopes
    [0xe3, 0x01], [0xe0, 0x00], // waveforms (carrier first)
    [0xc0, 0x30], // both outputs (pan 0x40), feedback 0, FM
    [0xa0, 0x44], [0xb0, 0x32], // 440 Hz: 0x244 * 49716 / 2^16 at block 4, key on
  ]));
  writes.length = 0;
  d.message(0x80, 69, 0);
  assert.equal(hex(writes), hex([[0xb0, 0x12]]), 'note off: key bit cleared');
});

test('SBPRO2.MDI: volume, velocity, pitch bend and pan', () => {
  // volume 64 (velocity 127): (64 * 127 * 2 >> 8) + 1 = 64, again 64: carrier level 63 * 64 / 127 = 31
  const v = driver([[0, 0]], { volume: 64 });
  v.d.message(0xc0, 0, 0);
  v.d.message(0x90, 69, 0x7f);
  assert.deepEqual(v.writes.find(([r]) => r === 0x43), [0x43, (~31) & 0x3f]);
  // velocity 1: table 0xc27[0] = 82: (127 * 127 * 2 >> 8) + 1 = 127; (127 * 82 * 2 >> 8) + 1 = 82
  const s = driver([[0, 0]]);
  s.d.message(0xc0, 0, 0);
  s.d.message(0x90, 69, 1);
  assert.deepEqual(s.writes.find(([r]) => r === 0x43), [0x43, (~Math.floor((63 * 82) / 127)) & 0x3f]);
  // pitch bend +2 semitones (range 2, bend 0x3fff - 0x2000 = 0x1fff >> 5 = 255, x 2 = 510 =
  // 1.99 semitones): A4 + 510/256 semitones -> 1/16 steps (69-12)*16 + (510 + 8 >> 4) = 944: B
  // fraction 15 of the table
  s.writes.length = 0;
  s.d.message(0xe0, 0x7f, 0x7f);
  const a0 = s.writes.find(([r]) => r === 0xa0)[1];
  const b0 = s.writes.find(([r]) => r === 0xb0)[1];
  const f = ((b0 & 3) << 8) | a0;
  const hz = (f * OPL_RATE) / 2 ** (20 - ((b0 >> 2) & 7));
  assert.ok(Math.abs(hz - 440 * 2 ** (510 / 256 / 12)) < 3, `${hz} Hz`);
  // pan 0 / 0x7f: output A / B disabled (C0 bit 4 / bit 5)
  s.writes.length = 0;
  s.d.message(0xb0, 0x0a, 0);
  assert.deepEqual(s.writes, [[0xc0, 0x20]]);
  s.writes.length = 0;
  s.d.message(0xb0, 0x0a, 0x7f);
  assert.deepEqual(s.writes, [[0xc0, 0x10]]);
});

test('SBPRO2.MDI: percussion channel 10 plays the bank-127 timbre at its fixed note; voices round robin', () => {
  const { d, writes } = driver([[75, 127], [0, 0]]);
  d.message(0x99, 75, 0x7f); // claves: timbre byte 2 = 69 (the note), transposition 0
  assert.deepEqual(writes.filter(([r]) => r === 0xa0 || r === 0xb0), [[0xa0, 0x44], [0xb0, 0x32]]);
  writes.length = 0;
  d.message(0xc1, 0, 0);
  d.message(0x91, 60, 0x7f); // the next free voice: OPL3 channel 1
  assert.ok(writes.some(([r]) => r === 0xb1) && !writes.some(([r]) => r === 0xb0));
  // negative control: another key, another F-number
  writes.length = 0;
  d.message(0x91, 72, 0x7f);
  assert.notDeepEqual(writes.find(([r]) => r === 0xa2), [0xa2, 0x44]);
});

test('SBPRO2.MDI: sustain holds the note until controller 64 is released', () => {
  const { d, writes } = driver([[0, 0]]);
  d.message(0xc0, 0, 0);
  d.message(0xb0, 0x40, 0x7f);
  d.message(0x90, 69, 0x7f);
  writes.length = 0;
  d.message(0x80, 69, 0);
  assert.deepEqual(writes, [], 'sustained');
  d.message(0xb0, 0x40, 0);
  assert.deepEqual(writes, [[0xb0, 0x12]]);
});

// the OPL3: a sine carrier (A4) at the chip rate, frequency from zero crossings, release
function sine(block) {
  const c = new Opl3();
  c.write(0x105, 1);
  c.write(0x01, 0x20);
  c.write(0x20, 0x01); c.write(0x23, 0x01); // multiple 1
  c.write(0x40, 0x3f); c.write(0x43, 0x00); // modulator silent, carrier full
  c.write(0x60, 0xf0); c.write(0x63, 0xf0); // fastest attack
  c.write(0x80, 0x0f); c.write(0x83, 0x05); // sustain level 0, release 5
  c.write(0xc0, 0x31); // A+B, additive (modulator silent)
  c.write(0xa0, 0x44);
  c.write(0xb0, 0x22 | (block << 2));
  return c;
}
function zeroCrossingHz(c, seconds) {
  const out = new Int32Array(2);
  let prev = 0;
  let n = 0;
  const len = Math.round(OPL_RATE * seconds);
  let peak = 0;
  for (let i = 0; i < len; i++) {
    c.generate(out);
    if (prev < 0 && out[0] >= 0) n++;
    prev = out[0];
    peak = Math.max(peak, Math.abs(out[0]));
  }
  return { hz: n / seconds, peak };
}

test('OPL3: an A4 sine at F-number 0x244 block 4 is 440 Hz; block 5 an octave up; key off releases', () => {
  const a = zeroCrossingHz(sine(4), 1);
  assert.ok(Math.abs(a.hz - 440) <= 1, `${a.hz} Hz`);
  assert.ok(a.peak > 4000 && a.peak <= 4096, `peak ${a.peak}`);
  const b = zeroCrossingHz(sine(5), 1);
  assert.ok(Math.abs(b.hz - 880) <= 1, `${b.hz} Hz`);
  const c = sine(4);
  zeroCrossingHz(c, 0.1);
  c.write(0xb0, 0x02 | (4 << 2)); // key off
  zeroCrossingHz(c, 2);
  assert.ok(zeroCrossingHz(c, 0.1).peak < 2, 'decayed');
});
