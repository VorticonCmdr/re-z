// Trajectory check on run capture r500b (500 passes of idle level 1, recorded with the 70 Hz
// counter, the Miles slot-2 accumulator and the HSAMPLE states at every main-loop step). The
// strict replay runs all 500 passes, through the first fight, and every checkpoint loop head
// equals the original except S(0x10cbfe) at loop heads 220, 310, 360: a 70 Hz tick inside step
// 0x170a2 before its read at 0x36b1f (the schedule only has values at the step boundaries).
// Two environment models make this exact (tests/unit/replay.js):
//  - the sound card's DMA clock follows the recorded sample states (the captures' DMA runs on
//    host time), instead of the nominal 92.88 ms per half;
//  - PIT interrupts inside the AIL API lock (src/game/miles.js apiLock): in pass 487 one falls
//    into the sample start of random_atmosphere (step 0x16942, AIL_allocate_sample_handle):
//    the slot-2 accumulator wraps (9600 -> 315) while [0xfe96a] stays 7, and the deferred 70 Hz
//    callback runs at the next PIT interrupt (stop 0x16c09: tick 8, accumulator 5315).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRun, replayRun } from './replay.js';
import { S } from '../../src/game/memory.js';
import { Game } from '../../src/game/core.js';
import { buildMemory } from '../../src/game/image.js';
import { gameFile } from './fixtures.js';
import { pitInterrupt } from '../../src/game/miles.js';

const run = loadRun('r500b');
const PANEL_CLOCK = S(0x10cbfe);
const expectedDiff = (k) => (k === 220 || k === 310 || k === 360 ? [PANEL_CLOCK] : []);

test('r500b: strict replay of 500 passes equals the original at 50 checkpoints except the classified bytes', async () => {
  const { results, stopped } = await replayRun(run, { last: 500 });
  assert.equal(stopped, false, JSON.stringify(results.find((r) => r.stop)));
  assert.equal(results.length, 50);
  for (const r of results) {
    const got = r.first.map(([a]) => a).sort((a, b) => a - b);
    assert.deepEqual(got, expectedDiff(r.checkpoint), `loop head ${r.checkpoint}: ${JSON.stringify(r.first)}`);
    assert.equal(r.count, got.length);
    for (const [a, port, orig] of r.first) if (a === PANEL_CLOCK) assert.equal(port + 1, orig, 'one tick later in the port');
  }
});

test('negative control (r500b): without PIT interrupts in the API lock pass 487 cannot be placed', async () => {
  const { results, stopped } = await replayRun(run, {
    last: 488,
    checkAt: () => false,
    wrapEnv: (env) => { env.timing.pitInLock = () => 0; },
  });
  assert.equal(stopped, true);
  assert.equal(results[0].pass, 487);
  assert.match(results[0].stop, /accumulator 315 not reachable from 9600/);
});

test('negative control (r500b): the nominal DMA clock leaves samples playing the original had finished', async () => {
  const { results } = await replayRun(run, { last: 20, dmaClock: 'nominal', checkAt: (k) => k === 20 });
  assert.ok(results[0].first.some(([a]) => a === 0x84c03c), 'HSAMPLE 0 status differs');
});

// the ISR rule itself (0xac3fe: CMP [0x144262],0 / JG 0xac436)
test('Miles timer ISR: with the API lock held callbacks stay due and run at the next interrupt', async () => {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(run.lo, run.start); // the run's loop head: the timer table and the 70 Hz callback's state
  const g = new Game(mem, { strict: true });
  for (const i of [0, 1]) g.setd(0x14410c + i * 4, 0); // only slot 2 (the 70 Hz callback) here
  let ticks70 = 0;
  g.env = { audio: { pitInterrupt() {} } };
  // slot 2 = the 70 Hz callback 0x6e84c (14285 us), PIT period 5000 us
  g.setd(0x14425a, 5000);
  g.setd(0x1440cc + 8, 0x6e84c + 0x20f000);
  g.setd(0x14410c + 8, 2);
  g.setd(0x14418c + 8, 14285);
  g.setd(0x14414c + 8, 9600);
  const t0 = g.b(0xfe96a);
  g.setd(0x144262, 1); // lock held
  ticks70 += pitInterrupt(g);
  assert.equal(ticks70, 0);
  assert.equal(g.d(0x14414c + 8), 315);
  assert.equal(g.d(0x1441cc + 8), 1, 'due');
  assert.equal(g.b(0xfe96a), t0);
  g.setd(0x144262, 0);
  ticks70 += pitInterrupt(g);
  assert.equal(ticks70, 1, 'the deferred callback ran');
  assert.equal(g.d(0x14414c + 8), 5315);
  assert.equal(g.d(0x1441cc + 8), 0);
});

test('negative control (r500b): a perturbed RNG state at the start is detected at the first checkpoint', async () => {
  const { results } = await replayRun(run, { last: 10, checkAt: (k) => k === 10, wrapEnv: (env, g) => { if (g) g.setw(0xf3cdf, g.w(0xf3cdf) ^ 0x100); } });
  assert.ok(results[0].count > 0);
});
