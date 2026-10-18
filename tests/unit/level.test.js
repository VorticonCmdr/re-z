// Level initialisation against DOSBox captures (routine/segment level):
//   level_load : FUN_0005637a entry .. 0x56018
//   level_start: 0x56018 .. main-loop head 0x14741
//   chain      : level_load entry -> loadLevel -> startLevel -> level_start exit
// Remaining differing bytes outside tests/unit/level-exclusions.js are asserted exactly, so
// regressions and improvements both show up.
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from './fixtures.js';
import assert from 'node:assert/strict';
import { loadCall, stackExclusion } from './calls.js';
import { exclusionMask, diffMasked, showRuns } from './level-exclusions.js';
import { nodeSyncFS } from './nodefs.js';
import { loadLevel, startLevel } from '../../src/game/level.js';
import { DOSBOX_VIDEO } from '../../src/game/screen-vesa.js';
import { referenceAudio } from '../../src/game/ail.js';

// Environment inputs of the presentation code (docs/evidence/level-init.md, Environment):
// the VBE ModeInfoBlock DOSBox returned (the SVGA library keeps a copy at static 0x1e6773; read
// from the level_start exit capture, never stored in the repository) and the retrace
// calibration word FUN_000824a7 measured in DOSBox.
// [obs] [0xf3d8d]: 0x1c after the level_load measurement, 0x10 after the level_start one
const RETRACE = { load: 0x1c, start: 0x10 };
let vbe;
function videoEnvironment(phase) {
  if (!vbe) {
    const out = fs.readFileSync(path.join(DATA_ROOT, 'local/captures/calls/level_start/call0.out.bin'));
    vbe = new Uint8Array(out.subarray(0x1e6773 + 0x1fe000 - 0x2ce000).subarray(0, 256));
  }
  return { ...DOSBOX_VIDEO, vbeModeInfo: vbe, retraceCalibration: RETRACE[phase] };
}

const EXPECTED = { load: 0, start: 0, chain: 0 };

async function run(name, test, fn, perturb) {
  const c = await loadCall(name, 0);
  c.g.env.fs = await nodeSyncFS();
  c.g.env.audio = referenceAudio();
  c.g.env.video = videoEnvironment(test);
  if (perturb) perturb(c.g);
  fn(c.g); // strict: any untranslated original path throws
  const lo = parseInt(c.meta.range[0], 16);
  const mask = exclusionMask(lo, c.out.length, test, [stackExclusion(c.regs)]);
  return { c, d: diffMasked(c.mem, c.out, mask, lo) };
}

test('level_load (FUN_0005637a): differing bytes outside the documented exclusions', async () => {
  const { d } = await run('level_load', 'load', loadLevel);
  assert.equal(d.count, EXPECTED.load, `differing bytes ${d.count}: ${showRuns(d.runs)}`);
});

test('level_start (0x56018..0x14741): differing bytes outside the documented exclusions', async () => {
  const { d } = await run('level_start', 'start', startLevel);
  assert.equal(d.count, EXPECTED.start, `differing bytes ${d.count}: ${showRuns(d.runs)}`);
});

test('negative controls: a perturbed input is detected in both comparisons', async () => {
  // level_load: one byte of the level's LEVELS.DAT record (+0x7c, used by FUN_0004e104)
  const a = await run('level_load', 'load', loadLevel, (g) => g.setb(0xd2410 + 0xf0 * g.b(0xf3d63), g.b(0xd2410 + 0xf0 * g.b(0xf3d63)) ^ 0x40));
  assert.ok(a.d.count > 0, 'level_load perturbation not detected');
  // level_start: the RNG state word
  const b = await run('level_start', 'start', startLevel, (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 1));
  assert.ok(b.d.count > 0, 'level_start perturbation not detected');
});

test('chain: level_load entry -> loadLevel -> startLevel compared with the level_start exit', async () => {
  const c = await loadCall('level_load', 0);
  c.g.env.fs = await nodeSyncFS();
  c.g.env.audio = referenceAudio();
  c.g.env.video = videoEnvironment('load');
  loadLevel(c.g);
  c.g.env.video.retraceCalibration = RETRACE.start;
  startLevel(c.g);
  const s = await loadCall('level_start', 0);
  const lo = parseInt(s.meta.range[0], 16);
  const mask = exclusionMask(lo, s.out.length, 'chain', [stackExclusion(c.regs), stackExclusion(s.regs)]);
  const d = diffMasked(c.mem, s.out, mask, lo);
  assert.equal(d.count, EXPECTED.chain, `differing bytes ${d.count}: ${showRuns(d.runs)}`);
});
