// Level initialisation against DOSBox captures (routine/segment level):
//   level_load : FUN_0005637a entry .. 0x56018
//   level_start: 0x56018 .. main-loop head 0x14741
//   chain      : level_load entry -> loadLevel -> startLevel -> level_start exit
// Remaining differing bytes outside tests/unit/level-exclusions.js are asserted exactly, so
// regressions and improvements both show up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCall, stackExclusion } from './calls.js';
import { exclusionMask, diffMasked, showRuns } from './level-exclusions.js';
import { nodeSyncFS } from './nodefs.js';
import { loadLevel, startLevel } from '../../src/game/level.js';

const EXPECTED = { load: 352181, start: 3566290 };

async function run(name, test, fn) {
  const c = await loadCall(name, 0);
  c.g.strict = false; // record unported paths instead of stopping, so counts stay measurable
  c.g.env.fs = await nodeSyncFS();
  fn(c.g);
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
