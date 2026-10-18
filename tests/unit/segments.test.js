import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runStepSegment, segmentExclusions } from './segment.js';
import { diffMemory } from './calls.js';
import '../../src/game/subsys/index.js';
import { IMPL } from '../../src/game/pass.js';

// [site, static fn] of main-loop steps checked against pass 200 (idle level 1)
const CASES = [
  [0x148e7, 0x1b173],
  [0x1494e, 0x19f1b],
  [0x15d82, 0x7c057], // do_sprite_list (sort + drawing state)
];

for (const [site, fn] of CASES) {
  test(`p200 segment at 0x${site.toString(16)} (fn 0x${fn.toString(16)}) is byte-exact`, async () => {
    const impl = IMPL.get(fn);
    assert.ok(impl, 'implementation registered');
    const { g, expected, lo } = await runStepSegment('p200', site, impl);
    const d = diffMemory(g.m, expected, segmentExclusions(), lo);
    const show = d.runs.slice(0, 12).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
    assert.equal(d.count, 0, `differing bytes ${d.count}: ${show}`);
  });
}
