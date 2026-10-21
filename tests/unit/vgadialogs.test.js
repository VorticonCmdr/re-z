// The in-game dialogs in VGA mode (SVGA Off) [oracle]: the in-game menu (M, its fade-in, Esc pressing Cancel), the pause sign
// (P, both animation frames) and the quit confirmation (Ctrl+Q). The dialog code draws through the VGA draw entries into the
// VGA model (pointer save-under FUN_00081056, the VGA swap wait FUN_00081712 with the dialog's AL, FUN_0008162e); the pictures and
// the DAC of every dialog frame equal the oracle's VGA model at its frame waits (emu_m2.py --vga --vgaswap, level 1's VGA
// start state; a port frame n shows what the oracle shows at the (n + 1)-th execution of the wait's call site, the quit box's
// first wait one earlier). Both runs get the keys at the frame the script names; the port's key latency is not the
// oracle's (the oracle's script lines differ from the port's, see meta.json "dialogs"), so only the dialog frames are compared,
// not the tick counters after the dialog. Fixtures: local/captures/oracle/vga_long (tools/dev/mkvga_dialogs.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { vgaLevel, vgaSnapshot } from './vgaroute.js';
import { runScript } from './ingame.js';

const DIR = path.join(DATA_ROOT, 'local/captures/oracle/vga_long');
let meta;
function fixtureMeta() {
  if (!meta) {
    const p = path.join(DIR, 'meta.json');
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (tools/dev/mkvga_dialogs.mjs)`);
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
function diff(a, b) {
  let px = 0, dac = 0;
  for (let i = 0; i < 64000; i++) if (a[i] !== b[i]) px++;
  for (let i = 64000; i < 64768; i++) if (a[i] !== b[i]) dac++;
  return { px, dac };
}

async function run(name, { mutate, script } = {}) {
  const d = fixtureMeta().dialogs[name];
  const { h, g, s } = await vgaLevel(d.level);
  if (mutate) mutate(g);
  const want = new Map(d.frames);
  const last = Math.max(...want.keys());
  const bad = [];
  let seen = 0;
  runScript(s, script || d.script, 12, {
    ticks: 4,
    maxFrames: last,
    frame: (n) => {
      if (!want.has(n)) return;
      seen++;
      const r = diff(vgaSnapshot(h, g), fixture(`d_${name}_${want.get(n)}.vga.gz`));
      if (r.px || r.dac) bad.push(`frame ${n}: ${r.px} px, ${r.dac} DAC bytes`);
    },
  });
  return { bad, seen, want, g };
}

for (const name of ['menu', 'pause', 'quit']) {
  test(`VGA dialog ${name}: every dialog frame equals the oracle's picture and DAC`, async () => {
    const { bad, seen, want } = await run(name);
    assert.equal(seen, want.size, 'all compared frames were reached');
    assert.deepEqual(bad.slice(0, 6), []);
  });
}

test('VGA dialogs negative controls: a key two frames earlier, the pause control, another level', async () => {
  // the menu's Cancel press two frames earlier than the oracle's (the pressed button shows up in another frame)
  const early = await run('menu', { script: 'L2:make:0x32;F2:brk:0xb2;F25:make:0x1;F26:brk:0x81' });
  assert.ok(early.bad.length > 0, 'a key two frames earlier is seen');
  // the pause without its second key (the animation frames repeat): the first frames still equal, the run is not equal at 13 frames
  const nokey = await run('pause', { script: 'L2:make:0x19' });
  assert.equal(nokey.bad.length, 0, 'the sign\'s frames do not depend on the release (control: they equal)');
  // a dialog at another level start (level 2): the picture differs from level 1's oracle frames
  const d = fixtureMeta().dialogs.pause;
  const { h, g, s } = await vgaLevel(2);
  let n13 = null;
  runScript(s, d.script, 12, { ticks: 4, maxFrames: 5, frame: (n) => { if (n === 5) n13 = vgaSnapshot(h, g); } });
  assert.ok(diff(n13, fixture(`d_pause_${d.frames.find(([n]) => n === 5)[1]}.vga.gz`)).px > 1000, 'another level shows another picture');
});
