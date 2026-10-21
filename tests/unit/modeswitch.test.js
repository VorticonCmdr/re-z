// Game Control's SVGA / VGA switch in a running level [oracle]: M, the Game Control button, "SVGA Off" (or "SVGA On"), Ok. The
// game runs FUN_00081c84 (to VGA: mode 13h / mode X, the VGA HUD, the tile cache, the palette file again and a fade from black) or
// FUN_00081dbe (back to SVGA: the VESA mode, the HUD in 640x400) from FUN_0008bcf4's Ok path (0x8cc02..0x8cc58), and the level goes on
// in the other mode. The port's session holds both video models and shows the active one; the displayed picture and DAC of every loop
// head after the switch (heads 3..14) equal the dual-model oracle's (tools/oracle/emu_m2.py --svga --vga [--vgainit]: the model of
// the active mode answers the window at 0xa0000; INT 10h AH=0 selects VGA, VBE 4F02 SVGA), in both directions, and the memory at the
// last head equals the oracle's outside the environment classes plus the listed bytes: [0xfe96f] / [0xfe975] (the graphics
// controller's mode register read back by FUN_0008153d: the oracle's VGA model clears it at INT 10h mode 13h where the VGA BIOS
// leaves 0x40, as the port's model does [reg: standard mode 13h]) and the Miles variables 0x1fe5b4 / 0x1fe5b8 (the oracle stubs Miles).
// The third case is the same dialog in VGA closed by a mouse click on Cancel: the mouse events of the port (F<n>) and the oracle
// (@ADDR#<n - 1>) line up exactly, so the loop heads after the dialog and the memory equal the oracle's too (keys do not: the oracle's
// scripted key latency is not the port's).
// Fixtures local/captures/oracle/vga_long (meta.json "switches"; tools/dev/mkswitch_fixtures.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { svgaStart, vgaStart, runSwitch, pictureDiff } from './modeswitch.js';
import { classifyIngame, INGAME_CLASSES } from './levels.js';

const DIR = path.join(DATA_ROOT, 'local/captures/oracle/vga_long');
let meta;
function fixtureMeta() {
  if (!meta) {
    const p = path.join(DIR, 'meta.json');
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (tools/dev/mkswitch_fixtures.mjs)`);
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

async function run(name, script) {
  const w = fixtureMeta().switches[name];
  const { s, vga, startSha } = await (w.kind === 'svga' ? svgaStart : vgaStart)(w.level);
  assert.equal(startSha, w.start, 'the start state the oracle ran from');
  const bad = [];
  runSwitch(s, vga, script || w.script, w.until, (k, pic) => {
    if (!w.frames.includes(k)) return;
    const d = pictureDiff(pic, fixture(`s_${name}_${k}.pic.gz`));
    if (d.mode || d.px || d.dac) bad.push(`loop head ${k}: ${JSON.stringify(d)}`);
  });
  return { w, s, bad };
}

const EXPECTED_REST = { svga_to_vga: ['fe96f', 'fe975'], vga_to_svga: ['1fe5b4', '1fe5b8'], vga_menu_cancel: [] };
for (const [name, title] of [['svga_to_vga', 'Game Control switches SVGA -> VGA in the level'], ['vga_to_svga', 'Game Control switches VGA -> SVGA in the level'],
  ['vga_menu_cancel', 'VGA: the in-game menu opened and closed by a click on Cancel (no switch)']]) {
  test(`${title}: pictures and DAC of every loop head equal the oracle, memory outside the listed bytes`, async () => {
    const { w, s, bad } = await run(name);
    assert.deepEqual(bad, []);
    assert.equal(s.g.b(0xff352) === 0, w.vgaAtEnd, 'the mode the level runs in');
    const r = classifyIngame(s.g.m.u8a, fixture(w.mem), NAMES);
    assert.deepEqual(r.rest, w.rest, 'the differing bytes outside the classes are the listed environment bytes');
    assert.deepEqual(w.rest.map((a) => (a >= 0x2ce000 ? a - 0x1fe000 : a - 0x20f000).toString(16)), EXPECTED_REST[name]);
  });
}

test('mode switch negative controls: Ok not pressed, "SVGA On" chosen instead of Off', async () => {
  const w = fixtureMeta().switches.svga_to_vga;
  // without the Ok clicks the dialog stays open: no switch, the pictures differ
  const noOk = await run('svga_to_vga', w.script.split(';F17:')[0]);
  assert.notEqual(noOk.s.g.b(0xff352), 0, 'still SVGA');
  assert.ok(noOk.s.inDialog, 'the Game Control dialog is still open');
  // the "SVGA Off" click on "SVGA On" (x - 24 pixels): the choice stays On, Ok changes nothing
  const on = await run('svga_to_vga', w.script.replaceAll('1312,736', '1216,736'));
  assert.notEqual(on.s.g.b(0xff352), 0, 'still SVGA');
  assert.ok(on.bad.length > 0, 'the VGA pictures of the oracle are not seen');
});
