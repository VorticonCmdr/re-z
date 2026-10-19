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
import { diffMasked, exclusionMask, showRuns, LEVEL_EXCLUSIONS } from './level-exclusions.js';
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

// exact counts of capture bytes hidden per exclusion class at the start-level call. heap: the
// Miles build buffer 0x402038..0x404038 (inside the heap block, reused after the UniVBE image)
// is now zero as in the capture: the DIG install clears it (FUN_000bd47e) and the mixes write
// it (src/game/miles.js); before the mixer PCM port it held 6323 stale bytes (20617 -> 14294).
// With the XMIDI sequence API ported (src/game/xmidi.js) the HSEQUENCE records 0x404040.. (heap
// block) and the TIMB copy 0x1fe3b0.. (ail class) are written as in the original: heap 14294 ->
// 14248, ail 178 -> 150; what remains there is the playback progress of the front-end sequence
// (timer driven). timer 49 -> 46: 0x1fe370 and two HSAMPLE positions now equal, while the 70 Hz
// counter 0xfe96a and the blink toggle 0x1d5a2c differ (the ported AIL_stop_sequence waits
// AIL_delay(3) when notes are queued, which depends on that progress).
const HIDDEN_LEVEL_CALL = { univbe: 0, crt: 10, stack: 669, heap: 14248, timer: 46, eob: 3, ail: 150, ailheap: 37 };

test('boot main entry -> start-level call (0x55e16): byte-exact outside the documented exclusions', async () => {
  const { c, g } = await toLevelCall();
  const d = levelCallDiff(c);
  assert.equal(d.count, 0, `differing bytes ${d.count}: ${showRuns(d.runs)}`);
  assert.deepEqual(hiddenByClass(c.mem, c.out, LO, BOOT_LEVEL_EXCLUSIONS), HIDDEN_LEVEL_CALL);
  // the input was consumed as scripted: three film/logo keys, two clicks of three events
  const log = g.env.input.state.log;
  assert.deepEqual(log.map((e) => e[0]), ['key', 'key', 'key', 'mouse', 'mouse', 'mouse', 'mouse', 'mouse', 'mouse']);
  assert.deepEqual(dosModel(g.env.dosState), DOS_AT_LEVEL_CALL);
});

// the DOS model at the start-level call is the one the level code is verified with: handles 0-6
// busy, SPRITES.RSC on 5; C: as in the level reference; D: is \z after the boot's last directory
// switch (the level code selects its directories itself; DOSBOX_REFERENCE's D:\ is not an
// observation)
const DOS_AT_LEVEL_CALL = { handles: DOSBOX_REFERENCE.busyHandles, sprites: 'SPRITES.RSC', C: DOSBOX_REFERENCE.cwd.C, D: '\\Z', drive: DOSBOX_REFERENCE.drive };
function dosModel(ds) {
  const f = ds.handles.get(DOSBOX_REFERENCE.spritesHandle);
  return { handles: [...ds.handles.keys()].sort((a, b) => a - b), sprites: f ? f.name.toUpperCase() : null,
    C: ds.cwd.C, D: ds.cwd.D.toUpperCase(), drive: ds.drive };
}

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
  // one more busy DOS handle at the hand-over: SPRITES.RSC lands on 6 (the DOS model check)
  const h = await toLevelCall({ dos: { ...BOOT_DOS(), busyHandles: [0, 1, 2, 3, 4, 5] } });
  assert.notDeepEqual(dosModel(h.g.env.dosState), DOS_AT_LEVEL_CALL, 'DOS handle model not detected');
  // an event whose condition never comes true (e.g. a film key after the film's end): the input
  // driver stops instead of waiting forever
  const stuck = scriptedInput([{ key: 1, when: () => false }], { idleLimit: 10 });
  assert.throws(() => { for (let i = 0; i < 11; i++) stuck.frame({ d: () => 0 }); }, /frames without delivering/);
});

// level_start exit: the start-level classes plus those of the level comparisons (chain); the
// counts are of the boot classes (the univbe, crt, stack and heap differences of the main entry
// are still there at the level's start). The ported sequence API (see above) lowered heap
// 13567 -> 12256, timer 52 -> 46 and ail 186 -> 142 (HSEQUENCE / TIMB copy written by the port;
// the level's HSEQUENCE record is checked field by field in tests/unit/level.test.js).
const HIDDEN_CHAIN = { univbe: 248, crt: 163, stack: 2170, heap: 12256, timer: 46, eob: 3, ail: 142, ailheap: 37 };

// bytes hidden only by the level comparisons' chain ranges (live start address -> count): the
// level_start capture comes from another DOSBox run with its own film key timing and clock
// 0x1e0f68 (static): 21 bytes of the JV player's state (how far the last film was read);
// 0x1fe14c (static): 2 bytes of the start-up time of day
const HIDDEN_CHAIN_LEVEL = { '3def68': 21, '3fc14c': 2 };

async function chain(over = {}) {
  const g = bootToLevel({ zedExe: await gameFile('hd:ZED.EXE'), fs: await nodeSyncFS(), console: { write() {} }, ...over });
  const s = await loadCall('level_start', 0);
  const lo = parseInt(s.meta.range[0], 16);
  const mask = exclusionMask(lo, s.out.length, 'chain', [stackExclusion(s.regs)]);
  const bm = bootMask(lo, s.out.length, null, BOOT_LEVEL_EXCLUSIONS);
  for (let i = 0; i < mask.length; i++) mask[i] |= bm[i];
  // bytes hidden only by the level comparisons' chain ranges (not by a boot class), per range
  const extra = {};
  const ranges = [...LEVEL_EXCLUSIONS.filter((x) => x.tests.includes('chain')).map((x) => [x.lo, x.hi]), stackExclusion(s.regs)];
  for (const [a, b] of ranges) {
    let n = 0;
    for (let x = Math.max(a, lo); x < Math.min(b, lo + s.out.length); x++) if (!bm[x - lo] && g.m.u8a[x] !== s.out[x - lo]) n++;
    if (n) extra[a.toString(16)] = (extra[a.toString(16)] || 0) + n;
  }
  return { g, s, lo, extra, d: diffMasked(g.m, s.out, mask, lo) };
}

test('chain: ZED.EXE -> bootToLevel compared with the level_start exit', async () => {
  const { g, s, lo, extra, d } = await chain();
  assert.equal(d.count, 0, `differing bytes ${d.count}: ${showRuns(d.runs)}`);
  assert.deepEqual(hiddenByClass(g.m, s.out, lo, BOOT_LEVEL_EXCLUSIONS), HIDDEN_CHAIN);
  assert.deepEqual(extra, HIDDEN_CHAIN_LEVEL);
  assert.equal(g.b(0xf3d63), 1);
});

test('chain negative control: the RNG seed reaches the level state', async () => {
  const { d } = await chain({ boot: { ...DOS4GW_REFERENCE, clockAtMain: DOS4GW_REFERENCE.clockAtMain + 1 } });
  assert.ok(d.count > 0, 'RNG seed not detected in the chain');
});
