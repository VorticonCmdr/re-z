import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gameFile, cd, GAME } from './fixtures.js';
import { Jmp2 } from '../../src/formats/jmp2.js';
import { decodeLbm, inspectXmi, xmiEvents, jvInfo, waveFile, soundList } from '../../src/viewer/formats.js';

test('viewer: all 130 archived LBM images decode within their palettes', async () => {
  let count = 0;
  for (const name of ['cd:Z/MAIN.PAC', 'cd:Z/WARDATA.PAC', 'hd:DOOR.PAC']) {
    const pac = new Jmp2(await gameFile(name));
    for (const e of pac.entries.filter(e => e.name.endsWith('.LBM'))) {
      const b = pac.get(e.name), image = decodeLbm(b);
      assert.ok(image.width > 0 && image.height > 0, e.name);
      assert.equal(image.pixels.length, image.width * image.height);
      assert.ok(image.pixels.every(p => p * 3 + 2 < image.palette.length), e.name);
      assert.throws(() => decodeLbm(b.subarray(0, b.length - 8)), /Truncated/, e.name);
      count++;
    }
  }
  assert.equal(count, 130);
});

test('viewer: ByteRun1 no-op and repeat runs decode, overruns fail', () => {
  // A 4x1 indexed PBM, hand-encoded: no-op, literal 1/2, repeat 3 twice.
  const h = new Uint8Array(20); const v = new DataView(h.buffer); v.setUint16(0, 4); v.setUint16(2, 1); h[8] = 8; h[10] = 1;
  const chunk = (id, data) => { const b = new Uint8Array(8 + data.length + (data.length & 1)); b.set(new TextEncoder().encode(id)); new DataView(b.buffer).setUint32(4, data.length); b.set(data, 8); return b; };
  const make = body => { const parts = [new TextEncoder().encode('PBM '), chunk('BMHD', h), chunk('CMAP', new Uint8Array(12)), chunk('BODY', body)]; const b = new Uint8Array(8 + parts.reduce((n, p) => n + p.length, 0)); b.set(new TextEncoder().encode('FORM')); new DataView(b.buffer).setUint32(4, b.length - 8); let o = 8; for (const p of parts) { b.set(p, o); o += p.length; } return b; };
  assert.deepEqual([...decodeLbm(make(Uint8Array.of(128, 1, 1, 2, 255, 3))).pixels], [1, 2, 3, 3]);
  assert.throws(() => decodeLbm(make(Uint8Array.of(252, 3))), /boundary/);
});

test('viewer: all 80 installed audio sequences have valid, ordered audition events', async () => {
  let count = 0;
  for (const name of fs.readdirSync(path.join(GAME, 'Z/AUDIO')).filter(n => n.endsWith('.XMI'))) {
    for (const sequence of inspectXmi(await gameFile('hd:AUDIO/' + name))) {
      const track = xmiEvents(sequence);
      assert.ok(track.events.length > 0, name);
      assert.ok(Number.isFinite(track.seconds) && track.seconds > 0, name);
      assert.ok(track.events.every((e, i, a) => i === 0 || a[i - 1].tick <= e.tick), name);
      count++;
    }
  }
  assert.equal(count, 80);
  assert.throws(() => inspectXmi(new Uint8Array()), /No XMIDI/);
});

test('viewer: all 63 JV headers identify 320x200 frames and valid timings', async () => {
  const iso = await cd(); let count = 0;
  for (const p of iso.list().filter(p => p.endsWith('.JV'))) {
    const info = jvInfo(await iso.readPrefix(p, 104));
    assert.equal(info.width, 320, p); assert.equal(info.height, 200, p);
    assert.ok(info.frames > 0 && info.frameMs > 0, p); count++;
  }
  assert.equal(count, 63);
  assert.throws(() => jvInfo(new Uint8Array(4)), /Invalid JV/);
});

test('viewer: sound-list rates come from active records, not comments', async () => {
  const entries = soundList(await gameFile('hd:AUDIO/DFX.LST'));
  assert.deepEqual(entries.filter(e => e.name === 'TRUCKROL.RAW').map(e => e.rate), [11025, 9050, 12000, 10075, 13000]);
  assert.ok(entries.some(e => e.name === 'ROBFACT5.RAW' && e.rate === 8000));
  assert.equal(entries.some(e => e.name === 'GRENLOB2.RAW'), false);
});

test('viewer: WAV export preserves sample bytes and channel/rate metadata', () => {
  const b = waveFile(Uint8Array.of(0, 128, 255), 13000), v = new DataView(b.buffer);
  assert.equal(v.getUint32(24, true), 13000); assert.equal(v.getUint16(22, true), 1);
  assert.equal(v.getUint32(40, true), 3); assert.deepEqual([...b.slice(44)], [0, 128, 255]);
  const stereo = waveFile(Int16Array.of(-32768, 32767), 22050, 2, 16), sv = new DataView(stereo.buffer);
  assert.equal(sv.getUint16(32, true), 4); assert.equal(sv.getUint32(28, true), 88200);
  assert.equal(sv.getInt16(44, true), -32768); assert.equal(sv.getInt16(46, true), 32767);
});
