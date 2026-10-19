// Trajectory check on run capture fight700_fixed (698 passes of idle level 1, recorded with the
// 70 Hz counter, the slot-2 accumulator and the HSAMPLE states at every main-loop step; the
// mouse events were reconstructed from the input spec, tools/dosbox/fix_run_duplicates.py).
// The player selects unit 0's squad (passes 196..200) and orders a move at screen (450, 360)
// (passes 202..204). The leader walks into an obstacle (FUN_00063190 at pass 255: an order 0xc
// at the blocking cell, watch.json: 0x631aa at 255 and 269), the pathfinder coroutine
// (src/game/subsys/pathfind.js) routes it around in two searches (loop heads 258..298), the
// squads fire at critters (0x7a95f at 341, 483, 611, 637) and kill some.
// The strict replay runs all 698 passes and every one of the 70 checkpoint loop heads equals
// the original except S(0x10cbfe) at loop heads 80, 170, 199, 308, 428: a 70 Hz tick inside
// step 0x170a2 before its read at 0x36b1f (the schedule only has values at the step
// boundaries), as in replay500b.test.js; moving those ticks before the step makes them exact.
// Note: the move target (646, 1236) lies away from team 1, so this capture holds no fight
// between units: no unit loses hit points or dies in it (asserted below).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRun, replayRun } from './replay.js';
import { S } from '../../src/game/memory.js';

const run = loadRun('fight700_fixed');
const PANEL_CLOCK = S(0x10cbfe);
const LATE = new Set([80, 170, 199, 308, 428]);
const expectedDiff = (k) => (LATE.has(k) ? [PANEL_CLOCK] : []);
const UNIT0 = S(0x162e54);
const CODE = 0x20f000;

const u8 = (b, a) => b[a - run.lo];
const u16 = (b, a) => b[a - run.lo] | (b[a - run.lo + 1] << 8);
const u32 = (b, a) => (u16(b, a) | (u16(b, a + 2) << 16)) >>> 0;

test('fight700: strict replay of 698 passes equals the original at 70 checkpoints except the classified bytes', async () => {
  const { results, stopped } = await replayRun(run);
  assert.equal(stopped, false, JSON.stringify(results.find((r) => r.stop)));
  assert.equal(results.length, 70);
  assert.equal(results.at(-1).checkpoint, 698);
  for (const r of results) {
    const got = r.first.map(([a]) => a).sort((a, b) => a - b);
    assert.deepEqual(got, expectedDiff(r.checkpoint),`loop head ${r.checkpoint}: ${JSON.stringify(r.first)}`);
    assert.equal(r.count, got.length);
    for (const [a, port, orig] of r.first) if (a === PANEL_CLOCK) assert.equal(port + 1, orig, 'one tick later in the port');
  }
});

// The classification: in each pass before a late loop head the schedule records a 70 Hz tick
// between the stop at step 0x170a2 and the next stop (0x17114), i.e. inside that step. Not
// every such tick shows (pass 9: loop head 10 is exact; the tick came after the read). The
// run records the slot-2 accumulator at the stops, so the port cannot move a tick into the
// step to show it exact, as replay500.test.js does for r500. The byte is rewritten every
// pass, so it never carries over (the next checkpoints are exact).
test('fight700: every late panel-clock byte follows a pass with a 70 Hz tick inside step 0x170a2', () => {
  const inStep = new Set();
  run.schedule.forEach((stops, p) => {
    for (let i = 0; i + 1 < stops.length; i++) {
      if (parseInt(stops[i][0], 16) !== 0x170a2) continue;
      if (parseInt(stops[i + 1][0], 16) === 0x17114 && stops[i + 1][1][0] !== stops[i][1][0]) inStep.add(p + 1);
    }
  });
  for (const k of LATE) assert.ok(inStep.has(k), `loop head ${k}`);
  assert.ok(inStep.has(10) && !LATE.has(10), 'pass 9: a tick inside the step, loop head 10 exact');
});

test('fight700: the original ran the pathfinder and the fire orders (dumps)', () => {
  // the pathfinder coroutine in progress for unit 0 ([0xf3fbc] = live resume address)
  assert.equal(u32(run.dump(258), S(0xf3fbc)), 0x4a18d + CODE, 'loop head 258: plane clears');
  assert.equal(u32(run.dump(258), S(0xf3f90)), UNIT0);
  assert.equal(u32(run.dump(268), S(0xf3fbc)), 0xffffffff, 'loop head 268: first search done');
  assert.equal(u32(run.dump(278), S(0xf3fbc)), 0x4a286 + CODE, 'loop head 278: second search ends next pass');
  // after the first search unit 0 follows the trace: secondary chain +0xc in the order pool
  // from 0xe10db, +0x31 bit 5
  const d268 = run.dump(268);
  assert.ok(u32(d268, UNIT0 + 0xc) >= S(0xe10db) && u32(d268, UNIT0 + 0xc) < S(0xf3cdb));
  assert.ok(u8(d268, UNIT0 + 0x31) & 0x20);
  // shots: bullet records 0x17fd54 (0x1c bytes, shooter +0xd)
  const shooters = (k) => [0, 1].map((i) => u8(run.dump(k), S(0x17fd54) + i * 0x1c + 0xd));
  assert.deepEqual(shooters(338), [0, 0], 'no shot before pass 341');
  assert.deepEqual(shooters(348), [5, 3], 'team-0 units 5 and 3 fired');
  assert.deepEqual(shooters(648), [0xd, 0xe], 'team-1 units 13 and 14 fired');
  // critter 31 (0x182f54, 0x40 bytes; x = 0xffff when free) is killed between 338 and 348
  assert.notEqual(u16(run.dump(338), S(0x182f54) + 31 * 0x40), 0xffff);
  assert.equal(u16(run.dump(348), S(0x182f54) + 31 * 0x40), 0xffff);
  // no unit died: all 20 level-1 units still active (+0x31 bit 2) at the end
  const d698 = run.dump(698);
  for (let i = 0; i < 20; i++) assert.ok(u8(d698, UNIT0 + i * 0xb8 + 0x31) & 4, `unit ${i} active`);
});

// The damage routines subtract from the unit's +0x3a byte (FUN_000852b8 / FUN_00085086 via
// 0x85344, also 0x853bf) and, for units with a stat record +8, from its word +8 (0x8539a).
// Neither changes in this capture: the move target (group 0 +0x2c/+0x2e = (646, 1236) at loop
// head 208) lies away from team 1; the nearest team-0 and team-1 units are 661 px apart.
test('fight700: no unit takes damage in the capture (hit points +0x3a and stat record +8)', () => {
  for (const k of run.checkpoints) {
    const d = run.dump(k);
    for (let i = 0; i < 20; i++) {
      const u = UNIT0 + i * 0xb8;
      assert.equal(u8(d, u + 0x3a), 0x1e, `loop head ${k} unit ${i}`);
      const st = u32(d, u + 8);
      if (st > run.lo && st < run.hi) assert.equal(u16(d, st + 8), 0x32, `loop head ${k} unit ${i} record`);
    }
  }
  const d208 = run.dump(208);
  assert.deepEqual([u16(d208, S(0x1857a4) + 0x2c), u16(d208, S(0x1857a4) + 0x2e)], [646, 1236]);
});

test('negative control: without the move order (events of passes 202..204) loop head 208 differs in unit 0', async () => {
  const r2 = { ...run, events: run.events.filter((e) => e.pass < 202) };
  let unit0 = 0;
  const { results } = await replayRun(r2, {
    last: 208,
    checkAt: (k) => k === 208,
    onCheckpoint: (k, d, g) => {
      const exp = run.dump(k);
      for (let a = UNIT0; a < UNIT0 + 0xb8; a++) if (g.m.u8(a) !== exp[a - run.lo]) unit0++;
    },
  });
  const d = results.find((r) => r.checkpoint === 208);
  assert.ok(d.count > 20, `${d.count} differing bytes`);
  assert.ok(unit0 > 4, `unit 0: ${unit0} differing bytes`);
});

test('negative control: a different blocking cell (+0x56 of unit 0) at loop head 258 changes the search results', async () => {
  const seen = new Map();
  await replayRun(run, {
    last: 268,
    checkAt: (k) => k === 258 || k === 268,
    onCheckpoint: (k, d, g) => {
      seen.set(k, d);
      if (k === 258) g.m.w16(UNIT0 + 0x56, g.m.u16(UNIT0 + 0x56) + 1);
    },
  });
  assert.equal(seen.get(258).count, 0);
  const d = seen.get(268);
  assert.ok(d.count > 0);
  // the waypoint chain built from the trace (order pool from 0xe10db) differs
  assert.ok(d.first.some(([a]) => a >= S(0xe10db) && a < S(0xe10db) + 0x40), JSON.stringify(d.first));
});
