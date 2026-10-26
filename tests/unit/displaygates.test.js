// Display gates closed against the oracle [oracle] (docs/re/NOTES.md "Display gates", docs/STATUS.md "Remaining gaps"). Same method as videoscenarios.test.js: the port runs PASSES passes of a
// level, then a script of INT 33h events at the loop heads (L<k>: k = 1 the first head after the passes) while the displayed picture and DAC are hashed at every loop head; the oracle
// (tools/oracle/emu_m2.py --svga / --vga --framehash) runs the same script from the port's state. Fixtures local/captures/oracle/display_gates (meta.json "scenarios"; made with
// FIXTURE_DIR=local/captures/oracle/display_gates tools/dev/mkscenario_fixtures.mjs, recipes in docs/evidence/video-long.md "Display gates").
//
// rdrag_*: right-button drag scrolling (check_rbut 0x69740 / 0x695e8 / 0x6982d: press at (300, 200), the pointer is warped to the centre, moves relative to it scroll the view, release); the clamp
// scenario drags to the map's left edge (the view start clamps to 0). In both video modes (the warp target differs: driver units 640 x 400 in SVGA, 1280 x 800 in VGA).
//
// factory_destroyed_* / sprite_list_full_*: the drawing cases the loop-head renderer (src/render/playfield.js) gates and the simulation (src/game/subsys/draw.js) draws, forced by pokes
// (tests/unit/displaypokes.js; the oracle starts from the poked memory): a factory in view without hit points (the destroyed branch 0x41343), and more burning objects in view than the
// sprite list holds (0x49bba sets the overflow flag [0x1c4c6c], 0x49bb1 skips the later producers; in SVGA the list simply overruns its end word, as the original does).
// sprite_list_full_vga: the same in the VGA mode, where the swap wait's code check finds the end word overwritten and the original dies (fatal error code 0x15, typed crash).
//
// building_damaged_*: the building panel (F3 twice: the player's damaged factory) in the VGA mode: its portrait (the VGA sprite stays in planes: [0xf4370] is a RET there) and the damage bar
// (the planar box fill FUN_0007fb23 behind the clipping wrapper FUN_0007faa0; the factory moved by two pixels makes the box start inside a byte column: the left partial column); SVGA as the
// control that the bar was already right there.
//
// object_names_special_*: the small font's special characters (FUN_0005c439, font 0x1252: accents and symbols drawn as sprites of their own): the names of three object types made of all 43 of
// them (the label over a hovered object, FUN_00019256), in SVGA and VGA. The generated table (tools/gen_fontspecial.py) keeps the FIRST block of a character: the chain has 15 later duplicates
// that the original never reaches (0x85 would be [1, 5, 0x12e1] instead of [1, 4, 0x12ed]).
//
// middle_*: the middle mouse button (check_middle_button 0x18ebd -> FUN_00018de1, the routine behind Space): selecting all (A), Space (deselect), then the middle button selects the last
// selected unit again; and the middle button with a selection deselects it (the speech request's EBX is the tail's value in every scenario checked).
//
// ingame_space_held: Space while a produced gun waits to be placed (FUN_00018de1 0x18df1: the view target goes to the held object's building and back by (0x40, 0x20)); from the r260 dump 100 with
// the factory poked as in gunplace.test.js [oracle: memory at loop head 30, outside the classes].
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
import { runScript, sessionAtDump, dumpPath } from './ingame.js';
import { classifyIngame, INGAME_CLASSES } from './levels.js';
import { DISPLAY_POKES } from './displaypokes.js';
import { coverage, coverageReset } from '../../src/game/cover.js';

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
// the sample channel bytes the oracle's stubbed Miles never updates (the speechStub class of tests/unit/poke.test.js, as videoscenarios.test.js lists 11d730)
const STUB_BYTES = ['11d730', '11d738'];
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
    for (const a of r.rest) assert.ok(STUB_BYTES.includes(hex(a)), `unlisted byte ${hex(a)}`);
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
    for (const a of r.rest) assert.ok(STUB_BYTES.includes(hex(a)), `unlisted byte ${hex(a)}`);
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

// ---- poked drawing cases ------------------------------------------------------------------------
for (const [name, keys] of [['factory_destroyed_svga_l2', ['draw:factoryInView', 'draw:factoryDestroyed']], ['sprite_list_full_svga_l2', ['draw:listFull', 'draw:listOverflowFlag']]]) {
  test(`scenario ${name}: the poked drawing case equals the oracle at every loop head and in memory, and reaches ${keys.join(', ')}`, async () => {
    const w = fixtureMeta().scenarios[name];
    coverageReset();
    const { s, hashes } = await runScenario(w.kind, w.level, w.passes, w.script, w.until, new Set(), DISPLAY_POKES[w.poke]);
    for (const k of keys) assert.ok((coverage.get(k) || 0) > 0, `never reached ${k} (${JSON.stringify([...coverage])})`);
    assert.equal(hashes.size, w.until, 'every loop head compared');
    assert.deepEqual(differing(w, hashes), [], 'pictures + DAC');
    const r = classifyIngame(s.g.m.u8a, fixture(w.mem), NAMES);
    assert.deepEqual(r.rest.map(hex), w.rest.map(hex), 'the differing bytes outside the classes are the listed ones');
    for (const a of r.rest) assert.ok(STUB_BYTES.includes(hex(a)), `unlisted byte ${hex(a)}`);
  });
}

test('poked drawing cases: negative controls (without the poke the frames differ and the marks are not reached; a smaller object count does not fill the list)', async () => {
  for (const [name, mark] of [['factory_destroyed_svga_l2', 'draw:factoryDestroyed'], ['sprite_list_full_svga_l2', 'draw:listFull']]) {
    const w = fixtureMeta().scenarios[name];
    coverageReset();
    const { hashes } = await runScenario(w.kind, w.level, w.passes, w.script, 12);
    assert.ok(!coverage.get(mark), `${mark} without the poke`);
    assert.ok(differing(w, hashes).length > 0, `${name}: the unpoked game differs from the oracle's poked run`);
  }
  // fewer burning objects than the list holds: no overflow
  const w = fixtureMeta().scenarios.sprite_list_full_svga_l2;
  coverageReset();
  const few = (s) => DISPLAY_POKES.sprite_list_full(s).filter((_, i) => i < 1 + 8 * 20);
  await runScenario(w.kind, w.level, w.passes, w.script, 8, new Set(), few);
  assert.ok(!coverage.get('draw:listFull'), 'twenty burning objects do not fill the list');
});

// ---- the original's crash: the sprite list overruns its end word in the VGA mode ----------------
test('sprite_list_full_vga: the original dies at the swap wait\'s code check (fatal error 0x15); the port\'s typed crash equals the oracle\'s screen, registers and memory', async () => {
  const c = fixtureMeta().crashes.sprite_list_full_vga;
  const o = JSON.parse(Buffer.from(fixture(c.json)).toString('utf8'));
  const faultMem = fixture(c.fault);
  const { s } = await scenarioStart(c.kind, c.level, c.passes, DISPLAY_POKES[c.poke]);
  let atFault = null;
  s.g.onCrashFault = () => { atFault = s.g.m.u8a.slice(); };
  let r = 'continue', pass = 0;
  for (; pass < 5 && r !== 'crash'; pass++) { s.addTicks(4); r = s.pass(); }
  assert.equal(r, 'crash');
  assert.equal(pass, 1, 'the first pass: the list overruns before its end');
  const cr = s.crash;
  assert.equal(cr.kind, 'fatal');
  assert.equal(cr.code, o.code, 'the error code byte [0xff330]');
  assert.equal(cr.code, 0x15);
  const hx = (v) => parseInt(v, 16) >>> 0;
  for (const rg of ['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp', 'esp']) if (cr.faultRegs[rg] !== null) assert.equal(cr.faultRegs[rg] >>> 0, hx(o.fault_regs[rg]), `register ${rg} at the fault`);
  assert.equal(hx(o.eip_word), s.g.d(0x6592c) >>> 0, 'the EIP word [0x6592c]');
  // memory at the fault: outside the environment classes equal (the video memory and the pointer's save-under are not in this range)
  const LO = 0x21f000, cls = new Int8Array(faultMem.length).fill(-1);
  NAMES.forEach((k, i) => { for (const [a, b] of INGAME_CLASSES[k]) cls.fill(i, Math.max(a, LO) - LO, Math.max(Math.min(b, LO + faultMem.length) - LO, 0)); });
  const bad = [];
  for (let i = 0; i < faultMem.length; i++) if (atFault[LO + i] !== faultMem[i] && cls[i] < 0) bad.push(LO + i);
  assert.deepEqual(bad.slice(0, 16).map(hex), [], `${bad.length} unclassified bytes differ at the fault`);
  // the text screen, cell by cell, except the digits of the registers the port does not track
  const skip = new Set();
  ['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp', 'esp'].forEach((rg, i) => {
    if (cr.regs[rg] !== null) return;
    const row = 21 + (i >> 2), col = 14 + 13 * (i & 3) + 4;
    for (let k = 0; k < 8; k++) skip.add(row * 80 + col + k);
  });
  const text = Buffer.from(o.text, 'hex');
  const diff = [];
  for (let i = 0; i < 4000; i++) {
    if (skip.has(i)) continue;
    const w = text[2 * i] | (text[2 * i + 1] << 8);
    if (cr.cells[i] !== w) diff.push(`cell ${i}: port 0x${cr.cells[i].toString(16)} oracle 0x${w.toString(16)}`);
  }
  assert.deepEqual(diff.slice(0, 8), [], `${diff.length} screen cells differ`);
  // negative control: twenty burning objects do not overrun the list: no crash in these passes
  const { s: s2 } = await scenarioStart(c.kind, c.level, c.passes, (ss) => DISPLAY_POKES[c.poke](ss).filter((_, i) => i < 1 + 8 * 20 || i >= DISPLAY_POKES[c.poke](ss).length - 4));
  let r2 = 'continue';
  for (let p = 0; p < 6 && r2 !== 'crash'; p++) { s2.addTicks(4); r2 = s2.pass(); }
  assert.notEqual(r2, 'crash', 'a list that does not fill up does not crash');
});

// ---- the building panel in the VGA mode ---------------------------------------------------------
for (const [name, marks] of [['building_damaged_vga_l2', ['building:damageBarVga', 'vga:boxFillMiddle', 'vga:boxFillRight']], ['building_damaged_shifted_vga_l2', ['building:damageBarVga', 'vga:boxFillLeft', 'vga:boxFillMiddle', 'vga:boxFillRight']], ['building_damaged_svga_l2', ['building:damageBar']]]) {
  test(`scenario ${name}: the building panel with the damaged building's bar equals the oracle at every loop head and in memory, and reaches ${marks.join(', ')}`, async () => {
    const w = fixtureMeta().scenarios[name];
    coverageReset();
    const { s, hashes } = await runScenario(w.kind, w.level, w.passes, w.script, w.until, new Set(), DISPLAY_POKES[w.poke]);
    for (const k of marks) assert.ok((coverage.get(k) || 0) > 0, `never reached ${k} (${JSON.stringify([...coverage])})`);
    assert.equal(hashes.size, w.until, 'every loop head compared');
    assert.deepEqual(differing(w, hashes), [], 'pictures + DAC');
    const r = classifyIngame(s.g.m.u8a, fixture(w.mem), NAMES);
    assert.deepEqual(r.rest.map(hex), w.rest.map(hex), 'the differing bytes outside the classes are the listed ones');
    for (const a of r.rest) assert.ok(STUB_BYTES.includes(hex(a)), `unlisted byte ${hex(a)}`);
  });
}

test('building panel in VGA: negative controls (undamaged building: no bar and another picture; the unshifted factory never takes the left partial column)', async () => {
  const w = fixtureMeta().scenarios.building_damaged_vga_l2;
  coverageReset();
  const { hashes } = await runScenario(w.kind, w.level, w.passes, w.script, 14, new Set(), () => []);
  assert.ok(!coverage.get('building:damageBarVga'), 'no damage: no bar');
  assert.ok(differing(w, hashes).length > 0, 'the undamaged panel differs from the oracle\'s damaged one');
  coverageReset();
  await runScenario(w.kind, w.level, w.passes, w.script, 14, new Set(), DISPLAY_POKES[w.poke]);
  assert.ok(!coverage.get('vga:boxFillLeft'), 'the aligned box has no left partial column');
  // another damage percentage: another bar height, another picture
  const { hashes: h2 } = await runScenario(w.kind, w.level, w.passes, w.script, 14, new Set(), DISPLAY_POKES.building_damaged_low);
  assert.ok(differing(w, h2).length > 0, 'a 7 % bar differs from the 60 % bar');
});

// ---- the small font's special characters --------------------------------------------------------
for (const name of ['object_names_special_svga_l2', 'object_names_special_vga_l2']) {
  test(`scenario ${name}: the labels made of the 43 special characters equal the oracle at every loop head and in memory`, async () => {
    const w = fixtureMeta().scenarios[name];
    coverageReset();
    const { s, hashes } = await runScenario(w.kind, w.level, w.passes, w.script, w.until, new Set(), DISPLAY_POKES[w.poke]);
    assert.ok((coverage.get('hud:specialChar') || 0) >= 3 * 43, `special characters drawn: ${coverage.get('hud:specialChar')}`);
    assert.equal(hashes.size, w.until, 'every loop head compared');
    assert.deepEqual(differing(w, hashes), [], 'pictures + DAC');
    const r = classifyIngame(s.g.m.u8a, fixture(w.mem), NAMES);
    assert.deepEqual(r.rest.map(hex), w.rest.map(hex), 'the differing bytes outside the classes are the listed ones');
    for (const a of r.rest) assert.ok(STUB_BYTES.includes(hex(a)), `unlisted byte ${hex(a)}`);
  });
}

test('special characters: negative controls (plain names: no special sprite and other labels; one character changed: another picture; the table keeps the first block)', async () => {
  const w = fixtureMeta().scenarios.object_names_special_svga_l2;
  coverageReset();
  const plain = (s) => DISPLAY_POKES.object_names_special(s).filter((_, i) => i >= 3); // the objects moved, the names kept
  const { hashes } = await runScenario(w.kind, w.level, w.passes, w.script, 22, new Set(), plain);
  assert.ok(!coverage.get('hud:specialChar'), 'no special character in the plain names');
  assert.ok(differing(w, hashes).length > 0, 'plain names differ from the oracle\'s labels');
  // 0x85 replaced by 0x83 in the first name: another sprite, another picture at the first label
  const swapped = (s) => DISPLAY_POKES.object_names_special(s).map(([a, h]) => [a, h.replace('85', '83')]);
  const { hashes: h2 } = await runScenario(w.kind, w.level, w.passes, w.script, 8, new Set(), swapped);
  assert.ok(differing(w, h2).length > 0, 'another character, another label');
  const { FONT_1252_SPECIAL, FONT_12EA_SPECIAL } = await import('../../src/game/subsys/fontspecial.js');
  assert.deepEqual(FONT_1252_SPECIAL.get(0x85), [1, 4, 0x12ed], 'the first block of 0x85 (a later one, [1, 5, 0x12e1], is never reached)');
  assert.equal(FONT_1252_SPECIAL.size, 43);
  assert.equal(FONT_12EA_SPECIAL.size, 31);
});

// ---- Space with a held gun ---------------------------------------------------------------------
async function ingame(name, mutateScript) {
  const w = fixtureMeta().ingame[name];
  const s = await sessionAtDump(dumpPath(w.run, w.dump), { poke: w.poke.split(',').map((p) => p.split('=').map((x) => parseInt(x, 16))) });
  coverageReset();
  const r = runScript(s, mutateScript ? mutateScript(w.script) : w.script, w.until, { ticks: 4, maxFrames: 500 });
  return { w, s, r };
}
test('ingame space_held: Space with a held gun recentres the view target as the original does (memory equal to the oracle at loop head 30)', async () => {
  const { w, s } = await ingame('space_held');
  assert.ok((coverage.get('space:held') || 0) > 0, 'the held-object branch was reached');
  const r = classifyIngame(s.g.m.u8a, fixture(w.mem), NAMES);
  assert.deepEqual(r.rest.map(hex), [], 'memory outside the classes');
  // negative control: without the Space press the view target mirror 0xf3ce7 differs from the oracle's
  const { s: s2 } = await ingame('space_held', (sc) => sc.replace(';L26:make:0x39;L27:brk:0xb9', ''));
  assert.ok(!coverage.get('space:held'));
  const r2 = classifyIngame(s2.g.m.u8a, fixture(w.mem), NAMES);
  assert.ok(r2.rest.length > 0 && r2.rest.map(hex).includes('f3ce7'), `without Space: ${r2.rest.map(hex)}`);
});

// ---- the middle mouse button --------------------------------------------------------------------
for (const [name, marks] of [['middle_select_svga_l2', ['middle:reselect']], ['middle_select_vga_l2', ['middle:reselect']], ['middle_deselect_svga_l2', ['middle:deselect']], ['middle_deselect_svga_l5', ['middle:deselect']], ['middle_deselect_vga_l2', ['middle:deselect']]]) {
  test(`scenario ${name}: the middle button equals the oracle at every loop head and in memory, and reaches ${marks.join(', ')}`, async () => {
    const w = fixtureMeta().scenarios[name];
    coverageReset();
    const { s, hashes } = await runScenario(w.kind, w.level, w.passes, w.script, w.until);
    for (const k of marks) assert.ok((coverage.get(k) || 0) > 0, `never reached ${k} (${JSON.stringify([...coverage])})`);
    assert.equal(hashes.size, w.until, 'every loop head compared');
    assert.deepEqual(differing(w, hashes), [], 'pictures + DAC');
    const r = classifyIngame(s.g.m.u8a, fixture(w.mem), NAMES);
    assert.deepEqual(r.rest.map(hex), w.rest.map(hex), 'the differing bytes outside the classes are the listed ones');
    for (const a of r.rest) assert.ok(STUB_BYTES.includes(hex(a)), `unlisted byte ${hex(a)}`);
  });
}

test('middle button: negative controls (no middle press: the unit stays deselected / selected and the pictures differ)', async () => {
  for (const name of ['middle_select_svga_l2', 'middle_deselect_svga_l2']) {
    const w = fixtureMeta().scenarios[name];
    const script = w.script.replace(/;L\d+:mouse:(32|64),\d,1200,800/g, '');
    coverageReset();
    const { hashes } = await runScenario(w.kind, w.level, w.passes, script, w.until);
    assert.ok(!coverage.get('middle:reselect') && !coverage.get('middle:deselect'));
    assert.ok(differing(w, hashes).length > 0, `${name}: without the press the frames differ`);
  }
});

// ---- random player input, differential (tools/dev/fuzz_video.mjs: the script of a seed, run in the oracle and the port) -------------
// fuzz_svga9_s18: SVGA level 9, 300 loop heads: found the ground attack click on a class 0x2b box record (FUN_0002a233 leaves the box's centre in AX / BX: the order target; the port kept the
// click point) and reaches the group order check of a vehicle or gun at a position (0x7b60b)
for (const [name, marks] of [['fuzz_svga9_s18', ['attackclick:boxMarker', 'ordercheck:groupPosition']]]) {
  test(`scenario ${name}: random input equals the oracle at every loop head and in memory, and reaches ${marks.join(', ')}`, async () => {
    const w = fixtureMeta().scenarios[name];
    coverageReset();
    const { s, hashes } = await runScenario(w.kind, w.level, w.passes, w.script, w.until);
    for (const k of marks) assert.ok((coverage.get(k) || 0) > 0, `never reached ${k} (${JSON.stringify([...coverage])})`);
    assert.equal(hashes.size, w.until, 'every loop head compared');
    assert.deepEqual(differing(w, hashes), [], 'pictures + DAC');
    const r = classifyIngame(s.g.m.u8a, fixture(w.mem), NAMES);
    assert.deepEqual(r.rest.map(hex), w.rest.map(hex), 'the differing bytes outside the classes are the listed ones');
    for (const a of r.rest) assert.ok(STUB_BYTES.includes(hex(a)), `unlisted byte ${hex(a)}`);
  });
}

test('fuzz_svga9_s18: negative control (without the click of loop head 227 the pictures and memory leave the oracle\'s)', async () => {
  const w = fixtureMeta().scenarios.fuzz_svga9_s18;
  coverageReset();
  const { hashes } = await runScenario(w.kind, w.level, w.passes, w.script.replace(/L227:mouse:2,1,\d+,\d+;/, ''), 240);
  assert.ok(differing(w, hashes).length > 0, 'a missing click differs');
});
