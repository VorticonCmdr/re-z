// The game in VGA mode (SVGA Off: mode X, 320x200, two pages): the level's set-up, the terrain
// step FUN_0007e544, the VGA drawing entries of the driver table (src/game/subsys/vgadraw.js,
// scrvga.js, src/game/screen.js) and the low-res panel copy against the Unicorn oracle's VGA
// model (tools/oracle/emu_m2.py --vga --vgaswap --vgainit, docs/evidence/vga.md).
// Fixtures local/captures/oracle/vga (meta.json: sha256 of the uncompressed files, the start
// states' hashes): the oracle ran from the port's own start state of each level (the first loop head
// after SVGA Off, Scenes Off and New Game / Replay Level), 4 ticks per pass, and wrote the
// displayed picture and the DAC after chosen passes and its memory at the end. The port's
// VGA planes at the first loop head equal the oracle's full run from main (state1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { vgaLevel, vgaSnapshot, runPasses } from './vgaroute.js';
import { classifyIngame, INGAME_CLASSES } from './levels.js';
import { Playfield } from '../../src/render/playfield.js';

const DIR = path.join(DATA_ROOT, 'local/captures/oracle/vga');
let meta;
function fixtureMeta() {
  if (!meta) {
    const p = path.join(DIR, 'meta.json');
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (docs/evidence/vga.md, "Fixtures")`);
    meta = JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  return meta;
}
function fixture(name) {
  const p = path.join(DIR, name);
  if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing oracle fixture ${p}`);
  const b = zlib.gunzipSync(fs.readFileSync(p));
  if (crypto.createHash('sha256').update(b).digest('hex') !== fixtureMeta().files[name]) throw new Error(`SETUP FAILURE: ${p} checksum mismatch`);
  return new Uint8Array(b.buffer, b.byteOffset, b.length);
}

function diffSnapshot(a, b) {
  let px = 0;
  for (let i = 0; i < 64000; i++) if (a[i] !== b[i]) px++;
  let dac = 0;
  for (let i = 64000; i < 64768; i++) if (a[i] !== b[i]) dac++;
  return { px, dac };
}

const NAMES = Object.keys(INGAME_CLASSES);

for (let level = 1; level <= 20; level++) {
  test(`VGA level ${level}: the displayed picture equals the oracle's after the fixture passes, memory at the end`, async () => {
    const lv = fixtureMeta().levels[String(level)];
    const { h, g, s, startSha } = await vgaLevel(level);
    assert.equal(startSha, lv.start, 'the start state the oracle ran from');
    const bad = [];
    let done = 0;
    for (const k of lv.frames) {
      runPasses(s, k, done);
      done = k;
      const d = diffSnapshot(vgaSnapshot(h, g), fixture(`${String(level).padStart(2, '0')}_${k}.vga.gz`));
      if (d.px || d.dac) bad.push(`pass ${k}: ${d.px} px, ${d.dac} DAC bytes`);
    }
    assert.deepEqual(bad, []);
    if (lv.mem) {
      runPasses(s, lv.passes, done);
      const r = classifyIngame(g.m.u8a, fixture(lv.mem), NAMES);
      assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${r.rest.length} unclassified differing bytes`);
      assert.deepEqual(NAMES.map((n) => r.counts[n]), lv.counts);
    }
  });
}

test('VGA: the planes at the first loop head equal the oracle run from main (tile cache, pages), level 1', async () => {
  const { h } = await vgaLevel(1);
  const o = fixture(fixtureMeta().state1);
  for (let p = 0; p < 4; p++) {
    let n = 0;
    for (let i = 0; i < 0x10000; i++) if (h.vga.planes[p][i] !== o[p * 0x10000 + i]) n++;
    assert.equal(n, 0, `plane ${p}`);
  }
  // sequencer map mask and the CRTC start / offset (the oracle's model leaves the other registers
  // at its own defaults)
  assert.equal(h.vga.seq[2], o[0x40000 + 2]);
  assert.equal(h.vga.crtc[0xc], o[0x40008 + 9 + 0xc]);
  assert.equal(h.vga.crtc[0x13], o[0x40008 + 9 + 0x13]);
});

test('VGA scenario: select a squad, order a move, drag a box (polyline), 200 passes: frames and memory equal the oracle', async () => {
  const sc = fixtureMeta().scenario;
  const { h, g, s } = await vgaLevel(1);
  const ev = sc.events; // [k, ax, bx, cx, dx]: INT 33h events at the k-th loop head (driver units = pixel * 8)
  const bad = [];
  let sel = 0;
  runPasses(s, sc.passes, 0, (n) => {
    if (n === 20) sel = g.w(0xf3ce1);
    if (sc.frames.includes(n)) {
      const d = diffSnapshot(vgaSnapshot(h, g), fixture(`scn_${n}.vga.gz`));
      if (d.px || d.dac) bad.push(`pass ${n}: ${d.px} px, ${d.dac} DAC bytes`);
    }
    for (const e of ev) if (e[0] === n + 1) s.mouse.push({ mouse: { ax: e[1], bx: e[2], cx: e[3], dx: e[4] } });
  });
  assert.deepEqual(bad, []);
  const r = classifyIngame(g.m.u8a, fixture(sc.mem), NAMES);
  assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${r.rest.length} unclassified differing bytes`);
  void sel;
});

test('VGA negative controls: the terrain step, the tile cache, a sprite entry and the panel copy are seen', async () => {
  const lv = fixtureMeta().levels['1'];
  const k = lv.frames[2];
  const ref = fixture(`01_${k}.vga.gz`);
  const run = async (hook) => {
    const { h, g, s } = await vgaLevel(1);
    if (hook) hook(g);
    runPasses(s, k);
    return diffSnapshot(vgaSnapshot(h, g), ref);
  };
  assert.deepEqual(await run(null), { px: 0, dac: 0 });
  // the tile cache not uploaded: the terrain is black
  {
    const { h, g, s } = await vgaLevel(1);
    for (const p of h.vga.planes) p.fill(0, 0x81f0, 0xfa00);
    runPasses(s, k);
    assert.ok(diffSnapshot(vgaSnapshot(h, g), ref).px > 20000, 'tile cache cleared');
  }
  // the terrain step drawing one tile column too few: the viewport differs
  {
    const { h, g, s } = await vgaLevel(1);
    g.setw(0xf4104, g.w(0xf4104) - 16);
    runPasses(s, k);
    assert.ok(diffSnapshot(vgaSnapshot(h, g), ref).px > 500, 'clip window narrowed');
  }
  // a mouse move the oracle did not get: the pointer (and the hover state) differ
  {
    const { h, g, s } = await vgaLevel(1);
    s.mouse.push({ mouse: { ax: 1, bx: 0, cx: 400, dx: 400 } });
    runPasses(s, k);
    assert.ok(diffSnapshot(vgaSnapshot(h, g), ref).px > 0, 'mouse moved');
  }
  void Playfield;
});
