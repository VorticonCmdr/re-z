import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runStepSegment, segmentExclusions } from './segment.js';
import { diffMemory } from './calls.js';
import { S } from '../../src/game/memory.js';
import { doRobots, STATE_HANDLERS } from '../../src/game/subsys/robots.js';

// do_robots (site 0x15634) on idle pass 200 (local/captures/passes/p200) with the walking
// handlers: units 3, 7, 10 are in state 2, units 11, 12, 15 in state 7, the others in state
// 1 except units 9 and 19 (state 0x33, not ported yet). Strict mode, except that the gate of
// the state 0x33 handler (0x27b24) is recorded and skipped exactly as non-strict mode does
// (updateUnit returns before the sprite-list producer). Every other unit record, the
// waypoint pool, the groups, the RNG state, ring and index must be byte-exact; every
// remaining differing byte is classified and the counts are exact.
const UNIT0 = 0x162e54;
const UNIT = 0xb8;
const unitRange = (i) => [S(UNIT0 + i * UNIT), S(UNIT0 + (i + 1) * UNIT)];
const range = (lo, hi) => [S(lo), S(hi)];
const TODO_UNITS = [9, 19];

// `tolerated`: gates (static addresses) of unported code of OTHER states that are recorded
// as [address, unit] and skipped as in non-strict mode; any other gate throws.
async function run(wrap = (h) => h, pass = 'p200', tolerated = [0x27b24]) {
  const saved = new Map(STATE_HANDLERS);
  for (const [k, h] of saved) STATE_HANDLERS.set(k, wrap(h, k));
  const skipped = [];
  const states = []; // unit states at the segment start
  try {
    const { g, expected, lo } = await runStepSegment(pass, 0x15634, (game) => {
      const strict = game.unsupported.bind(game);
      game.unsupported = (where, detail) => {
        if (tolerated.includes(where)) { skipped.push(pass === 'p200' ? game.b(0xfe980) : [where, game.b(0xfe980)]); return; }
        strict(where, detail);
      };
      for (let i = 0; i < 20; i++) states.push(game.m.u8(S(UNIT0 + i * UNIT) + 0x35));
      doRobots(game);
    });
    const d = diffMemory(g.m, expected, segmentExclusions(), lo);
    const addrs = [];
    for (const [a, n] of d.runs) for (let i = 0; i < n; i++) if (g.m.u8(a + i) !== expected[a + i - lo]) addrs.push(a + i);
    assert.equal(addrs.length, d.count);
    return { addrs, skipped, states };
  } finally {
    for (const [k, h] of saved) STATE_HANDLERS.set(k, h);
  }
}
const inside = (addrs, ranges) => addrs.filter((a) => ranges.some(([l, h]) => a >= l && a < h)).length;

// Remaining differences, all caused by units 9 and 19 not running their state-0x33 handler
// and therefore not their sprite-list producer either:
const REST = [
  ['units 9/19 records (+0x3c each)', TODO_UNITS.map(unitRange), 2],
  ['sprite list end pointer 0xf4010 (one 8-byte entry missing)', [range(0xf4010, 0xf4014)], 1],
  ['sprite list entry at 0xf49c8', [range(0xf49c8, 0xf49d0)], 4],
  ['sprite producer scratch 0x13be21 (FUN_0007b8cb)', [range(0x13be21, 0x13be25)], 3],
  ['target scan cone pointer 0xf40ac (last scan)', [range(0xf40ac, 0xf40b0)], 1],
  ['target scan candidate list 0x1b0f95 (last scan)', [range(0x1b0f95, 0x1b10b6)], 10],
];

test('p200 do_robots: walking units (states 2, 7) and all other ported units byte-exact', async () => {
  const { addrs, skipped, states } = await run();
  assert.deepEqual(skipped, TODO_UNITS, 'only the state-0x33 units are skipped');
  assert.deepEqual(states, [1, 1, 1, 2, 1, 1, 1, 2, 1, 0x33, 2, 7, 7, 1, 1, 7, 1, 1, 1, 0x33]);
  for (let i = 0; i < 20; i++) {
    if (!TODO_UNITS.includes(i)) assert.equal(inside(addrs, [unitRange(i)]), 0, `unit ${i} record`);
  }
  for (const [name, lo, hi] of [['waypoint pool', 0xd7adb, 0xf3cdb], ['groups', 0x1857a4, 0x1857a4 + 0xf0 * 0x48],
    ['RNG state', 0xf3cdf, 0xf3ce1], ['RNG ring', 0x13a1e2, 0x13a5e2], ['ring index', 0x1d5afa, 0x1d5afe]]) {
    assert.equal(inside(addrs, [range(lo, hi)]), 0, name);
  }
  let total = 0;
  for (const [name, ranges, n] of REST) {
    assert.equal(inside(addrs, ranges), n, name);
    total += n;
  }
  const show = addrs.map((a) => (a - 0x1fe000).toString(16)).join(' ');
  assert.equal(addrs.length, total, `unclassified differing bytes: ${show}`);
});

test('negative controls: a walking unit that is not updated is detected', async () => {
  const skipUnit = (state, unit) => (h, k) => (k !== state ? h : (g, ebp) => {
    if (ebp !== S(UNIT0 + unit * UNIT)) h(g, ebp);
  });
  const a = await run(skipUnit(2, 3));
  assert.ok(inside(a.addrs, [unitRange(3)]) > 0, 'state-2 leader 3 not checked');
  assert.ok(inside(a.addrs, [unitRange(5)]) > 0, 'its member 5 follows the leader');
  const b = await run(skipUnit(7, 11));
  assert.ok(inside(b.addrs, [unitRange(11)]) > 0, 'state-7 unit 11 not checked');
});

// Scenario select_move (docs/evidence/scenarios/select_move.json), segmented passes 200 and
// 205 (local/captures/scenarios/select_move/seg_*). Other units run gated code there (unit 0:
// its squad was selected / ordered; unit 3 has arrived and is in state 0), so only the
// records of the units that walk (states 2 and 7 at the segment start) are checked, plus the
// shared state in pass 200 where no RNG-drawing gate precedes them.
const SM = '../scenarios/select_move/seg_';
test('select_move pass 200: walking units, waypoints, groups and RNG byte-exact', async () => {
  const r = await run(undefined, SM + '200', [0x27b24, 0x6151b]);
  assert.deepEqual(r.skipped, [[0x6151b, 0], [0x27b24, 9], [0x27b24, 19]]);
  assert.deepEqual([3, 7, 10, 11, 12, 15].map((i) => r.states[i]), [2, 2, 2, 7, 7, 7]);
  for (const i of [3, 7, 10, 11, 12, 15]) assert.equal(inside(r.addrs, [unitRange(i)]), 0, `unit ${i} record`);
  for (const [name, lo, hi] of [['waypoint pool', 0xd7adb, 0xf3cdb], ['groups', 0x1857a4, 0x1857a4 + 0xf0 * 0x48],
    ['RNG state', 0xf3cdf, 0xf3ce1], ['RNG ring', 0x13a1e2, 0x13a5e2], ['ring index', 0x1d5afa, 0x1d5afe]]) {
    assert.equal(inside(r.addrs, [range(lo, hi)]), 0, name);
  }
});

test('select_move pass 205: walking units byte-exact (leader 10 with a pending order +0x5a = -1)', async () => {
  const r = await run(undefined, SM + '205', [0x27b24, 0x7a5ca, 0x620eb, 0x76e10]);
  assert.deepEqual(r.skipped, [[0x7a5ca, 0], [0x620eb, 0], [0x76e10, 3], [0x27b24, 9], [0x27b24, 19]]);
  assert.deepEqual([4, 5, 10, 11, 12, 15].map((i) => r.states[i]), [2, 7, 2, 7, 7, 7]);
  for (const i of [4, 5, 10, 11, 12, 15]) assert.equal(inside(r.addrs, [unitRange(i)]), 0, `unit ${i} record`);
});
