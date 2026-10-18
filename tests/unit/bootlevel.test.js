// Boot path from game main to the level (docs/evidence/boot.md):
//   start-level call: captured main entry (boot call0.in) -> mainInit, new-game loop head,
//     intro films, menus with the capture's input -> CALL 0x5637a, compared with boot call0.out
//   chain: ZED.EXE -> bootToLevel (DOS/4GW start-up .. menus, level_load, level_start),
//     compared with the level_start exit capture
// Remaining differing bytes outside tests/unit/boot-exclusions.js are asserted exactly, as are
// the bytes each exclusion class hides.
import '../../src/game/level.js'; // module order: see src/game/bootlevel.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameFile } from './fixtures.js';
import { nodeSyncFS } from './nodefs.js';
import { loadCall, stackExclusion } from './calls.js';
import { diffMasked, exclusionMask, showRuns } from './level-exclusions.js';
import { bootMask, hiddenByClass, BOOT_LEVEL_EXCLUSIONS } from './boot-exclusions.js';
import { bootEnvironment, mainToLevelCall, bootToLevel } from '../../src/game/bootlevel.js';
import { BOOT_DOS } from '../../src/game/boot.js';
import { DOS4GW_REFERENCE } from '../../src/game/dos4gw.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { captureScript, scriptedInput } from '../../src/game/boot-input.js';

const LO = 0x2ce000;

// captured main entry -> start-level call
async function toLevelCall(over = {}) {
  const c = await loadCall('boot', 0);
  const out = [];
  Object.assign(c.g.env, bootEnvironment({ fs: await nodeSyncFS(), dos: BOOT_DOS(), console: { write: (s) => out.push(s) }, ...over }));
  mainToLevelCall(c.g); // strict: any untranslated original path throws
  return { c, g: c.g, stdout: out.join('') };
}
const levelCallDiff = (c) => diffMasked(c.mem, c.out, bootMask(LO, c.out.length, null, BOOT_LEVEL_EXCLUSIONS), LO);

// exact counts of capture bytes hidden per exclusion class at the start-level call
const HIDDEN_LEVEL_CALL = { univbe: 0, crt: 11, stack: 669, heap: 20617, timer: 29, eob: 5, ail: 278, ailheap: 1654 };

test('boot main entry -> start-level call (0x55e16): byte-exact outside the documented exclusions', async () => {
  const { c, g } = await toLevelCall();
  const d = levelCallDiff(c);
  assert.equal(d.count, 0, `differing bytes ${d.count}: ${showRuns(d.runs)}`);
  assert.deepEqual(hiddenByClass(c.mem, c.out, LO, BOOT_LEVEL_EXCLUSIONS), HIDDEN_LEVEL_CALL);
  // the input was consumed as scripted: three film/logo keys, two clicks of three events
  const log = g.env.input.state.log;
  assert.deepEqual(log.map((e) => e[0]), ['key', 'key', 'key', 'mouse', 'mouse', 'mouse', 'mouse', 'mouse', 'mouse']);
  // the DOS model at the start-level call is the one the level code is verified with
  const ds = g.env.dosState;
  assert.deepEqual([...ds.handles.keys()].sort((a, b) => a - b), DOSBOX_REFERENCE.busyHandles);
  assert.equal(ds.handles.get(DOSBOX_REFERENCE.spritesHandle).name.toUpperCase(), 'SPRITES.RSC');
  // C: as in the level reference; D: is \z after the boot's last directory switch (the level
  // code selects its directories itself; DOSBOX_REFERENCE's D:\ is not an observation)
  assert.equal(ds.cwd.C, DOSBOX_REFERENCE.cwd.C);
  assert.equal(ds.cwd.D.toUpperCase(), '\\Z');
  assert.equal(ds.drive, DOSBOX_REFERENCE.drive);
});

test('boot negative controls: RNG seed, click position and film key timing are checked', async () => {
  // the RNG seed clock() at main (environment)
  const a = await toLevelCall({ boot: { ...DOS4GW_REFERENCE, clockAtMain: DOS4GW_REFERENCE.clockAtMain + 1 } });
  assert.ok(levelCallDiff(a.c).count > 0, 'RNG seed not detected');
  // New Game clicked one menu pixel to the right (still on the button)
  const b = await toLevelCall({ input: scriptedInput(captureScript({ newGame: [69, 62] })) });
  assert.ok(levelCallDiff(b.c).count > 0, 'click position not detected');
  // the E_intro key one frame earlier (film state and the JV buffers in the sound region)
  const e = await toLevelCall({ input: scriptedInput(captureScript({ introKey: 83 })) });
  assert.ok(levelCallDiff(e.c).count > 0, 'film key timing not detected');
});

// level_start exit: the start-level classes plus those of the level comparisons (chain); the
// counts are of the boot classes (the univbe, crt, stack and heap differences of the main entry
// are still there at the level's start)
const HIDDEN_CHAIN = { univbe: 248, crt: 164, stack: 2170, heap: 13567, timer: 33, eob: 5, ail: 288, ailheap: 1654 };

async function chain(over = {}) {
  const g = bootToLevel({ zedExe: await gameFile('hd:ZED.EXE'), fs: await nodeSyncFS(), console: { write() {} }, ...over });
  const s = await loadCall('level_start', 0);
  const lo = parseInt(s.meta.range[0], 16);
  const mask = exclusionMask(lo, s.out.length, 'chain', [stackExclusion(s.regs)]);
  const bm = bootMask(lo, s.out.length, null, BOOT_LEVEL_EXCLUSIONS);
  for (let i = 0; i < mask.length; i++) mask[i] |= bm[i];
  return { g, s, lo, d: diffMasked(g.m, s.out, mask, lo) };
}

test('chain: ZED.EXE -> bootToLevel compared with the level_start exit', async () => {
  const { g, s, lo, d } = await chain();
  assert.equal(d.count, 0, `differing bytes ${d.count}: ${showRuns(d.runs)}`);
  assert.deepEqual(hiddenByClass(g.m, s.out, lo, BOOT_LEVEL_EXCLUSIONS), HIDDEN_CHAIN);
  assert.equal(g.b(0xf3d63), 1);
});

test('chain negative control: the RNG seed reaches the level state', async () => {
  const { d } = await chain({ boot: { ...DOS4GW_REFERENCE, clockAtMain: DOS4GW_REFERENCE.clockAtMain + 1 } });
  assert.ok(d.count > 0, 'RNG seed not detected in the chain');
});
