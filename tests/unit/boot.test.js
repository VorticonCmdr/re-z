// Boot path against the DOSBox boot capture (local/captures/calls/boot, tools/dosbox/capture_boot.py):
//   main entry: buildMemory(ZED.EXE) + DOS/4GW environment -> bootToMain -> capture call0.in
// Remaining differing bytes outside tests/unit/boot-exclusions.js are asserted exactly, as are
// the bytes each exclusion class hides (docs/evidence/boot.md).
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { nodeSyncFS } from './nodefs.js';
import { diffMasked, showRuns } from './level-exclusions.js';
import { bootMask, hiddenByClass } from './boot-exclusions.js';
import { buildMemory } from '../../src/game/image.js';
import { Game } from '../../src/game/core.js';
import { bootToMain } from '../../src/game/boot.js';
import { DOS4GW_REFERENCE, writeFreeMemory } from '../../src/game/dos4gw.js';

const LO = 0x2ce000;

function bootCapture() {
  const dir = path.join(DATA_ROOT, 'local/captures/calls/boot');
  const metaPath = path.join(dir, 'call0.json');
  if (!fs.existsSync(metaPath)) {
    throw new Error(`SETUP FAILURE: missing boot capture ${metaPath}\nRecreate: tools/dosbox/capture_boot.py`);
  }
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const inp = fs.readFileSync(path.join(dir, 'call0.in.bin'));
  const h = crypto.createHash('sha256').update(inp).digest('hex');
  if (h !== meta.in_sha256) throw new Error('SETUP FAILURE: boot call0.in.bin checksum mismatch');
  return { meta, inp: new Uint8Array(inp) };
}

async function bootMain(env = {}, perturbMem) {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  writeFreeMemory(mem, env.boot || DOS4GW_REFERENCE);
  if (perturbMem) perturbMem(mem);
  const out = [];
  const g = new Game(mem, { strict: true, env: { fs: await nodeSyncFS(), console: { write: (s) => out.push(s) }, ...env } });
  bootToMain(g);
  return { g, mem, stdout: out.join('') };
}

// exact counts of capture bytes hidden per exclusion class (main entry)
const HIDDEN_MAIN = { univbe: 248, crt: 159, stack: 638, heap: 10306 };

test('boot to main entry (0x137b8): byte-exact outside the documented exclusions', async () => {
  const { inp } = bootCapture();
  const { mem, stdout } = await bootMain();
  const d = diffMasked(mem, inp, bootMask(LO, inp.length), LO);
  assert.equal(d.count, 0, `differing bytes ${d.count}: ${showRuns(d.runs)}`);
  assert.deepEqual(hiddenByClass(mem, inp, LO), HIDDEN_MAIN);
  assert.equal(stdout, 'UVBELib successfully installed the driver\n');
});

test('boot negative controls: environment inputs are visible in the comparison', async () => {
  const { inp } = bootCapture();
  const mask = bootMask(LO, inp.length);
  // startup time of day (clock() base)
  const a = await bootMain({ boot: { ...DOS4GW_REFERENCE, startTime: DOS4GW_REFERENCE.startTime + 1 } });
  assert.ok(diffMasked(a.mem, inp, mask, LO).count > 0, 'startup time not detected');
  // without /yesuv the UniVBE install is skipped and the option flags differ
  const b = await bootMain({ boot: { ...DOS4GW_REFERENCE, cmdTail: '  /CD:D' } });
  assert.ok(diffMasked(b.mem, inp, mask, LO).count > 0, 'command line not detected');
  // DOS/4GW free-memory markers missing
  const c = await bootMain({}, (mem) => mem.w32(0x40bff0, 0));
  assert.equal(diffMasked(c.mem, inp, mask, LO).count, 4, 'free-memory marker not detected');
  // VBE controller info
  const vbe = [...DOS4GW_REFERENCE.vbeInfo]; vbe[4] = 1;
  const e = await bootMain({ boot: { ...DOS4GW_REFERENCE, vbeInfo: vbe } });
  assert.ok(diffMasked(e.mem, inp, mask, LO).count > 0, 'VBE info not detected');
});
