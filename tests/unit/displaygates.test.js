// Display gates closed against the oracle [oracle] (docs/re/NOTES.md "Display gates", docs/STATUS.md "Remaining gaps"). Same method as videoscenarios.test.js: the port runs PASSES passes of a
// level, then a script of INT 33h events at the loop heads (L<k>: k = 1 the first head after the passes) while the displayed picture and DAC are hashed at every loop head; the oracle
// (tools/oracle/emu_m2.py --svga / --vga --framehash) runs the same script from the port's state. Fixtures local/captures/oracle/display_gates (meta.json "scenarios"; made with
// FIXTURE_DIR=local/captures/oracle/display_gates tools/dev/mkscenario_fixtures.mjs, recipes in docs/evidence/video-long.md "Display gates").
//
// rdrag_*: right-button drag scrolling (check_rbut 0x69740 / 0x695e8 / 0x6982d: press at (300, 200), the pointer is warped to the centre, moves relative to it scroll the view, release); the clamp
// scenario drags to the map's left edge (the view start clamps to 0). In both video modes (the warp target differs: driver units 640 x 400 in SVGA, 1280 x 800 in VGA).
//
// radar_*: the radar mode buttons (FUN_0004ce9f / 0x4cee1, SVGA hot spots at (548..572, 262..282) and (612..636, 262..282), VGA the same driver units) clicked in turn: the four renderers
// (f4, f6) = (1, 1) zones + units (FUN_00033c05), (0, 1) zone outlines over the terrain (FUN_00034681), (0, 0) the terrain image (FUN_00033bcd), (1, 0) the unit layer (FUN_00033669).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { scenarioStart, pictureHash, runScenario } from './scenarios.js';
import { runScript } from './ingame.js';
import { classifyIngame, INGAME_CLASSES } from './levels.js';

const DIR = path.join(DATA_ROOT, 'local/captures/oracle/display_gates');
let meta;
function fixtureMeta() {
  if (!meta) {
    const p = path.join(DIR, 'meta.json');
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (tools/dev/mkscenario_fixtures.mjs with FIXTURE_DIR, docs/evidence/video-long.md "Display gates")`);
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
const wanted = (w) => new Map(Buffer.from(fixture(w.hash)).toString('utf8').split('\n').filter(Boolean).map((l) => l.split(' ')).map(([n, h]) => [Number(n) + 1, h]));

// the port from the scenario's start state; `mutate(session)` may change its memory first (negative controls); returns the hashes by loop head and the (f4, f6) radar mode bytes by head
async function run(name, { script, mutate } = {}) {
  const w = fixtureMeta().scenarios[name];
  const { s, h } = await scenarioStart(w.kind, w.level, w.passes);
  if (mutate) mutate(s);
  const hashes = new Map(), modes = new Map();
  const note = (k) => { hashes.set(k, pictureHash(w.kind, s, h)); modes.set(k, `${s.g.b(0x12e9f4)}${s.g.b(0x12e9f6)}`); };
  note(1);
  runScript(s, script ?? w.script, w.until, { ticks: 4, maxFrames: 500, at: note });
  return { w, s, hashes, modes };
}
const differing = (w, hashes) => { const want = wanted(w), bad = []; for (const [k, h] of hashes) if (want.get(k) !== h) bad.push(k); return bad; };

for (const name of ['radar_svga_l2', 'radar_vga_l2', 'radar_svga_l5', 'radar_vga_l5']) {
  test(`scenario ${name}: the four radar renderers (mode buttons clicked in turn) equal the oracle at every loop head and in memory`, async () => {
    const w = fixtureMeta().scenarios[name];
    const { s, hashes, modes } = await runScenario(w.kind, w.level, w.passes, w.script, w.until);
    assert.equal(hashes.size, w.until, 'every loop head compared');
    assert.deepEqual(differing(w, hashes), [], 'pictures + DAC');
    const r = classifyIngame(s.g.m.u8a, fixture(w.mem), NAMES);
    assert.deepEqual(r.rest.map(hex), w.rest.map(hex), 'the differing bytes outside the classes are the listed ones');
    for (const a of r.rest) assert.ok(['11d730'].includes(hex(a)), `unlisted byte ${hex(a)}`);
    void modes;
  });
}

test('radar scenarios visit all four renderers; negative controls: no clicks, the clicks in another order, a changed zone outline byte, a changed terrain byte each differ from the oracle', async () => {
  const name = 'radar_svga_l2';
  const w = fixtureMeta().scenarios[name];
  const base = await run(name);
  assert.deepEqual(differing(w, base.hashes), []);
  assert.deepEqual(new Set(base.modes.values()), new Set(['11', '01', '00', '10']), 'every (f4, f6) combination was displayed');
  // the four modes draw four different pictures (one head of each)
  const heads = [1, 6, 14, 20].map((k) => base.hashes.get(k));
  assert.equal(new Set(heads).size, 4);
  // no clicks: the mode never changes, the frames from the first click on differ
  const none = await run(name, { script: '' });
  assert.ok(differing(w, none.hashes).length > 20, 'without the clicks the frames differ');
  // the same four clicks with the two buttons swapped: another order of renderers (3, ... ) differs at the first mode change
  const swapped = await run(name, { script: w.script.replaceAll('2240,1088', 'X').replaceAll('2496,1088', '2240,1088').replaceAll('X', '2496,1088') });
  assert.ok(differing(w, swapped.hashes).length > 0, 'another order of the modes differs');
  // the zone outline map [0x129f34] (mode 3) and the terrain image [0x129f2c] (modes 2 and 3) are what those renderers draw: a changed byte shows in their frames only
  const layerByte = (s, ptr, i) => { const a = s.g.d(ptr) + i; s.g.m.u8a[a] ^= 0x1f; };
  const outline = await run(name, { mutate: (s) => { for (let i = 0; i < 64; i++) layerByte(s, 0x129f34, 100 + 7 * i); } });
  const badO = differing(w, outline.hashes);
  assert.ok(badO.length > 0, 'a changed outline byte differs in mode 3');
  const terrain = await run(name, { mutate: (s) => { for (let i = 0; i < 64; i++) layerByte(s, 0x129f2c, 100 + 7 * i); } });
  assert.ok(differing(w, terrain.hashes).length > 0, 'a changed terrain byte differs in modes 2 / 3');
});

for (const name of ['rdrag_svga_l2', 'rdrag_vga_l2', 'rdrag_clamp_svga_l2']) {
  test(`scenario ${name}: right-button drag scrolling equals the oracle at every loop head and in memory`, async () => {
    const w = fixtureMeta().scenarios[name];
    const { s, hashes } = await runScenario(w.kind, w.level, w.passes, w.script, w.until);
    assert.equal(hashes.size, w.until, 'every loop head compared');
    assert.deepEqual(differing(w, hashes), [], 'pictures + DAC');
    const r = classifyIngame(s.g.m.u8a, fixture(w.mem), NAMES);
    assert.deepEqual(r.rest.map(hex), w.rest.map(hex), 'the differing bytes outside the classes are the listed ones');
    for (const a of r.rest) assert.ok(['11d730'].includes(hex(a)), `unlisted byte ${hex(a)}`);
  });
}

test('right-drag scenarios scroll the view (and clamp at the edge); negative controls: no right press, a press released at once, a shorter drag differ', async () => {
  const track = async (name, script) => {
    const w = fixtureMeta().scenarios[name];
    const { s, h } = await scenarioStart(w.kind, w.level, w.passes);
    const view = [], hashes = new Map();
    const note = (k) => { view.push(`${s.g.w(0xf3f60)},${s.g.w(0xf3f64)}`); hashes.set(k, pictureHash(w.kind, s, h)); };
    note(1);
    runScript(s, script ?? w.script, w.until, { ticks: 4, maxFrames: 500, at: note });
    return { w, view, hashes };
  };
  const base = await track('rdrag_svga_l2');
  assert.deepEqual(differing(base.w, base.hashes), []);
  assert.ok(new Set(base.view).size > 10, 'the view moved');
  const clamp = await track('rdrag_clamp_svga_l2');
  assert.deepEqual(differing(clamp.w, clamp.hashes), []);
  assert.ok(clamp.view.some((v) => v.startsWith('0,')), 'the view start clamped to the left edge');
  const vga = await track('rdrag_vga_l2');
  assert.ok(new Set(vga.view).size > 10, 'the view moved in VGA');
  // no right press: the moves are plain pointer moves, the view does not scroll
  const noPress = await track('rdrag_svga_l2', base.w.script.replace('L3:mouse:8,2,1200,800;', '').replaceAll('mouse:1,2,', 'mouse:1,0,'));
  assert.equal(new Set(noPress.view).size, 1);
  assert.ok(differing(base.w, noPress.hashes).length > 5);
  // pressed and released at once: no scrolling either
  const quick = await track('rdrag_svga_l2', base.w.script.replace('L17:mouse:16,0,640,400', 'L4:mouse:16,0,1200,800').replaceAll('mouse:1,2,', 'mouse:1,0,'));
  assert.equal(new Set(quick.view).size, 1);
  assert.ok(differing(base.w, quick.hashes).length > 5);
  // a drag that stops early ends at another view
  const shorter = await track('rdrag_svga_l2', base.w.script.replace('L11:mouse:1,2,400,520;L14:mouse:1,2,640,400;', ''));
  assert.notEqual(shorter.view.at(-1), base.view.at(-1));
  assert.ok(differing(base.w, shorter.hashes).length > 0);
});
