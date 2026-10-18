import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCall, diffMemory, stackExclusion } from './calls.js';
import { spawnStartingForces } from '../../src/game/spawn.js';

test('FUN_0004f7c0 level-start spawn: port reproduces the captured memory exactly', async () => {
  const c = await loadCall('spawn_units', 0);
  spawnStartingForces(c.g);
  const d = diffMemory(c.mem, c.out, [stackExclusion(c.regs)]);
  const show = d.runs.slice(0, 20).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
  assert.equal(d.count, 0, `differing bytes ${d.count}: ${show}`);
});

test('negative control: a perturbed RNG state before spawning is detected', async () => {
  const c = await loadCall('spawn_units', 0);
  c.g.setw(0xf3cdf, c.g.w(0xf3cdf) ^ 1);
  spawnStartingForces(c.g);
  const d = diffMemory(c.mem, c.out, [stackExclusion(c.regs)]);
  assert.ok(d.count > 0, 'perturbation not detected');
});
