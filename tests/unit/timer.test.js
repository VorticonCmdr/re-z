// 70 Hz timer callback (0x6e84c) against entry/exit captures of consecutive calls
// (tools/dosbox/capture_call.py timer_tick 0x6e84c --after-loop 200 --count 8).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCall, diffMemory, stackExclusion } from './calls.js';
import { timerTick } from '../../src/game/timer.js';

const N = 8;

for (let i = 0; i < N; i++) {
  test(`timer tick ${i}: port reproduces the captured memory exactly`, async () => {
    const c = await loadCall('timer_tick', i);
    timerTick(c.g);
    const d = diffMemory(c.mem, c.out, [stackExclusion(c.regs)]);
    const show = d.runs.slice(0, 20).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
    assert.equal(d.count, 0, `differing bytes ${d.count}: ${show}`);
  });
}

for (let i = 0; i < 3; i++) {
  // timer_tick_roll: --skip 62 --count 3, call 1 rolls the level clock 11 -> 12
  test(`timer tick around the level-clock second ${i} is exact`, async () => {
    const c = await loadCall('timer_tick_roll', i);
    timerTick(c.g);
    const d = diffMemory(c.mem, c.out, [stackExclusion(c.regs)]);
    assert.equal(d.count, 0, `differing bytes ${d.count}`);
  });
}

test('negative control: a missing tick is detected', async () => {
  const c = await loadCall('timer_tick', 0);
  const d = diffMemory(c.mem, c.out, [stackExclusion(c.regs)]);
  assert.ok(d.count > 0, 'no-op not detected');
});
