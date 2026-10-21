// VGA-mode scenarios the plain runs do not reach [oracle]: the radar click and scroll in VGA (the
// radar holds the left button: 0x6735b, the radar scroll 0x6730a, [0xd6876]) and the credit line
// show_resource (0x1b212, shown when the debug byte [0x11d636] is set; its text call FUN_00044211
// runs the VGA register routine FUN_00081513 through [0xf436c]). Each runs from level 1's VGA start
// state with the oracle's pokes / mouse events; pictures and DAC after chosen passes and the memory
// at the end equal the oracle's. Fixtures local/captures/oracle/vga_long (meta.json "extras";
// tools/dev/mkvga_extra.mjs, docs/evidence/vga.md "Radar and debug text").
// Static findings for the rest of the radar code: FUN_0005b8eb ([0xf4310], the VGA radar blit) is
// called only from 0x5ed99 inside the code run 0x5ed4e..0x5ee76, which nothing calls (no relative
// CALL / JMP and no absolute reference to it: tools/xref.py 5ed4e, a scan of ZED.flat) [static].
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { vgaLevel, vgaSnapshot, runPasses } from './vgaroute.js';
import { classifyIngame, INGAME_CLASSES } from './levels.js';

const DIR = path.join(DATA_ROOT, 'local/captures/oracle/vga_long');
let meta;
function fixtureMeta() {
  if (!meta) {
    const p = path.join(DIR, 'meta.json');
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (tools/dev/mkvga_extra.mjs)`);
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
function diffSnapshot(a, b) {
  let px = 0;
  for (let i = 0; i < 64000; i++) if (a[i] !== b[i]) px++;
  let dac = 0;
  for (let i = 64000; i < 64768; i++) if (a[i] !== b[i]) dac++;
  return { px, dac };
}

async function run(name, { mutate } = {}) {
  const x = fixtureMeta().extras[name];
  const { h, g, s } = await vgaLevel(x.level);
  for (const [a, v] of x.pokes) g.setb(a, v);
  if (mutate) mutate(g, s);
  const bad = [];
  runPasses(s, x.passes, 0, (n) => {
    if (x.frames.includes(n)) {
      const d = diffSnapshot(vgaSnapshot(h, g), fixture(`x_${name}_${n}.vga.gz`));
      if (d.px || d.dac) bad.push(`pass ${n}: ${d.px} px, ${d.dac} DAC bytes`);
    }
    for (const e of x.events) if (e[0] === n + 1) s.mouse.push({ mouse: { ax: e[1], bx: e[2], cx: e[3], dx: e[4] } });
  });
  const r = classifyIngame(g.m.u8a, fixture(x.mem), NAMES);
  return { g, bad, rest: r.rest };
}

test('VGA radar: a click, a drag and the release scroll the view; frames and memory equal the oracle', async () => {
  const { g, bad, rest } = await run('radar');
  assert.deepEqual(bad, []);
  assert.deepEqual(rest.slice(0, 16).map((a) => a.toString(16)), [], `${rest.length} unclassified differing bytes`);
  assert.equal(g.w(0xf3f60), 128, 'the view was scrolled by the radar click');
});

test('VGA show_resource (debug byte [0x11d636]): the credit line text and the VGA registers equal the oracle', async () => {
  const { g, bad, rest } = await run('showres');
  assert.deepEqual(bad, []);
  assert.deepEqual(rest.slice(0, 16).map((a) => a.toString(16)), [], `${rest.length} unclassified differing bytes`);
  assert.equal(String.fromCharCode(...g.m.u8a.subarray(0x1a4208 + 0x1fe000, 0x1a4208 + 0x1fe000 + 8)), '00040000');
});

test('VGA extras negative controls: no radar click, no debug byte', async () => {
  // without the poke the credit line is not written
  const a = await run('showres', { mutate: (g) => g.setb(0x11d636, 0) });
  assert.ok(a.rest.length > 0, 'the string is missing from memory');
  // the mouse events removed: the view does not scroll
  const x = fixtureMeta().extras.radar;
  const saved = x.events;
  x.events = [];
  try {
    const b = await run('radar');
    assert.ok(b.bad.length > 0 || b.rest.length > 0);
    assert.equal(b.g.w(0xf3f60), 368);
  } finally {
    x.events = saved;
  }
});
