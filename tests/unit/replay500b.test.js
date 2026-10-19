// Trajectory check on run capture r500b (500 passes of idle level 1, recorded with the Miles
// slot-2 accumulator at every main-loop step, so PIT interrupts are placed exactly). The strict
// replay runs passes 0..449 (the original takes the order-0xc fire path 0x7a95f in pass 451, as
// does the port) and every checkpoint loop head equals the original except:
//  - S(0x10cbfe) at loop heads 220, 310, 360: a 70 Hz tick inside step 0x170a2 before its read
//    at 0x36b1f (the schedule only has values at the step boundaries).
//  - Loop heads 20, 270, 360: a sample still playing in the port that the original had
//    finished (the sound card's DMA clock follows host time in the captures).
// With the accumulator schedule the speech clock S(0x129dac) is exact (unlike r500).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRun, replayRun } from './replay.js';
import { S } from '../../src/game/memory.js';

const run = loadRun('r500b');
const PANEL_CLOCK = S(0x10cbfe);
const SAMPLE0 = [0x84c03c, 0x84c050, 0x84c051];
const SAMPLE1 = [0x84c8d0, 0x84c8e4, 0x84c8e5];
function expectedDiff(k) {
  const e = [];
  if (k === 220 || k === 310 || k === 360) e.push(PANEL_CLOCK);
  if (k === 20 || k === 360) e.push(S(0x144f79), ...SAMPLE0);
  if (k === 270) e.push(S(0x144f74), S(0x144f79), ...SAMPLE0, ...SAMPLE1);
  return e.sort((a, b) => a - b);
}

test('r500b: strict replay to pass 449 equals the original at 45 checkpoints except the classified bytes', async () => {
  const { results, stopped } = await replayRun(run, { last: 450 });
  assert.equal(stopped, false, JSON.stringify(results.find((r) => r.stop)));
  assert.equal(results.length, 45);
  for (const r of results) {
    const got = r.first.map(([a]) => a).sort((a, b) => a - b);
    assert.deepEqual(got, expectedDiff(r.checkpoint), `loop head ${r.checkpoint}: ${JSON.stringify(r.first)}`);
    assert.equal(r.count, got.length);
    for (const [a, port, orig] of r.first) if (a === PANEL_CLOCK) assert.equal(port + 1, orig, 'one tick later in the port');
  }
});

test('negative control (r500b): a perturbed RNG state at the start is detected at the first checkpoint', async () => {
  const { results } = await replayRun(run, { last: 10, checkAt: (k) => k === 10, wrapEnv: (env, g) => { if (g) g.setw(0xf3cdf, g.w(0xf3cdf) ^ 0x100); } });
  assert.ok(results[0].count > 0);
});
