// Input scenarios in the middle of a level, in both video modes [oracle]: after PASSES passes of the level the player selects every
// unit in the view (A), orders a move, drags a selection box (the dotted rectangle) over part of the view and presses and drags on the
// radar (scrolling the view): the displayed picture and DAC hashed at every loop head (sha1 as emu_m2.py --framehash) equal the oracle's
// run from the port's state at that point (tools/dev/scenario_start.mjs: memory and video memory / VGA state; the same script), and the
// memory at the end equals the oracle's outside the classes plus the listed bytes (the sample channel byte 0x11d730 beside the
// mixer class: the oracle stubs Miles). Found by this comparison: the SVGA drag box and order path polyline dots had no colour in the
// SVGA model (hud.js callbacks dropped the polyline's colour argument); the dotted rectangle was missing from the displayed frames.
// svga_l2_fort: with every unit selected the pointer moves over the own fort area (FUN_00029090's inside branch: the "no" pointer or the
// move pointer by the plane-1 cell class and the unit's terrain table; translated for this).
// Fixtures local/captures/oracle/vga_long (meta.json "scenarios"; tools/dev/mkscenario_fixtures.mjs). Right-button drag scrolling
// (check_rbut 0x69740, tail.js) is translated and oracle-equal in memory (input scenario rdrag); it is not in these scripts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { runScenario } from './scenarios.js';
import { classifyIngame, INGAME_CLASSES } from './levels.js';

const DIR = path.join(DATA_ROOT, 'local/captures/oracle/vga_long');
let meta;
function fixtureMeta() {
  if (!meta) {
    const p = path.join(DIR, 'meta.json');
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (tools/dev/mkscenario_fixtures.mjs)`);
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
const NAMES = Object.keys(INGAME_CLASSES);
const hex = (a) => (a >= 0x2ce000 ? a - 0x1fe000 : a - 0x20f000).toString(16);

async function run(name, script) {
  const w = fixtureMeta().scenarios[name];
  const { s, hashes } = await runScenario(w.kind, w.level, w.passes, script || w.script, w.until);
  const want = new Map(Buffer.from(fixture(w.hash)).toString('utf8').split('\n').filter(Boolean).map((l) => l.split(' ')).map(([n, h]) => [Number(n) + 1, h]));
  const bad = [];
  for (const [k, h] of hashes) if (want.get(k) !== h) bad.push(k);
  return { w, s, bad, heads: hashes.size };
}

for (const name of ['svga_l2', 'vga_l2', 'vga_l5', 'svga_l5', 'svga_l2_fort']) {
  test(`scenario ${name}: input with a selection (move order, drag box, radar scroll / the pointer over the own fort area) equals the oracle at every loop head and in memory`, async () => {
    const { w, s, bad, heads } = await run(name);
    assert.equal(heads, w.until, 'every loop head compared');
    assert.deepEqual(bad, [], `${bad.length} loop heads differ`);
    const r = classifyIngame(s.g.m.u8a, fixture(w.mem), NAMES);
    assert.deepEqual(r.rest.map(hex), w.rest.map(hex), 'the differing bytes outside the classes are the listed ones');
    for (const a of r.rest) assert.ok(['11d730'].includes(hex(a)), `unlisted byte ${hex(a)}`);
  });
}

test('scenario negative controls: without the drag box and without the move order the hashes differ', async () => {
  const w = fixtureMeta().scenarios.vga_l2;
  const noBox = await run('vga_l2', w.script.replace(/L7[0-9]:[^;]*;?/g, '').replace(/L8[0-9]:[^;]*;?/g, ''));
  assert.ok(noBox.bad.length > 0, 'a scenario without the drag box differs');
  const noOrder = await run('vga_l2', w.script.replace(/L[678]:mouse[^;]*;?/g, ''));
  assert.ok(noOrder.bad.length > 0, 'a scenario without the move order differs');
});

// svga_l5: the move order of the click at screen (200, 150) (docs/STATUS.md listed it as open: unit 4's walk words +0x4c / +0x4e / +0x50 and
// the group byte 0x185860 were 0x20 off at loop head 9; the memory and every picture equal the oracle's now): without the order the
// hashes differ, and moving the click by one pixel's driver step (4 units) changes the order target.
test('scenario negative controls (SVGA level 5): without the move order, and with the click 8 pixels to the right, the pictures differ', async () => {
  const w = fixtureMeta().scenarios.svga_l5;
  const noOrder = await run('svga_l5', w.script.replace(/L[678]:mouse[^;]*;?/g, ''));
  assert.ok(noOrder.bad.length > 0, 'a scenario without the move order differs');
  const moved = await run('svga_l5', w.script.replace(/L([678]):mouse:(\d),(\d),800,600/g, 'L$1:mouse:$2,$3,832,600'));
  assert.ok(moved.bad.length > 0, 'a click 8 pixels to the right differs');
});

test('scenario negative control (SVGA): without the drag box (its dotted rectangle was missing from the SVGA frames before this comparison) the frames differ from its press on', async () => {
  const w = fixtureMeta().scenarios.svga_l2;
  const noBox = await run('svga_l2', w.script.replace(/L7[0-9]:[^;]*;?/g, '').replace(/L8[0-9]:[^;]*;?/g, ''));
  assert.ok(noBox.bad.length > 0);
  assert.ok(Math.min(...noBox.bad) >= 71, 'the first differing loop head is the drag box press');
});
