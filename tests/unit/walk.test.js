import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runStepSegment, segmentExclusions } from './segment.js';
import { diffMemory } from './calls.js';
import { S } from '../../src/game/memory.js';
import { doRobots, STATE_HANDLERS } from '../../src/game/subsys/robots.js';

// do_robots (site 0x15634) on idle pass 200 (local/captures/passes/p200) with the walking
// handlers: units 3, 7, 10 are in state 2, units 11, 12, 15 in state 7, the others in state
// 1 except units 9 and 19 (state 0x33, not ported yet). Strict mode, except that the gate of
// gates listed in `tolerated` are recorded and skipped exactly as non-strict mode does
// (updateUnit returns before the sprite-list producer). Every other unit record, the
// waypoint pool, the groups, the RNG state, ring and index must be byte-exact; every
// remaining differing byte is classified and the counts are exact.
const UNIT0 = 0x162e54;
const UNIT = 0xb8;
const unitRange = (i) => [S(UNIT0 + i * UNIT), S(UNIT0 + (i + 1) * UNIT)];
const range = (lo, hi) => [S(lo), S(hi)];
const TODO_UNITS = [];

// `tolerated`: gates (static addresses) of unported code of OTHER states that are recorded
// as [address, unit] and skipped as in non-strict mode; any other gate throws.
async function run(wrap = (h) => h, pass = 'p200', tolerated = [], before = null) {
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
      if (before) before(game);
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

// Since state 0x33 is ported (vehicles.js) nothing remains: the whole segment is exact.
const REST = [];

test('p200 do_robots: walking units (states 2, 7) and all other ported units byte-exact', async () => {
  const { addrs, skipped, states } = await run();
  assert.deepEqual(skipped, TODO_UNITS, 'no unit is skipped');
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

// Scenario select_move (docs/evidence/scenarios/select_move.json), segmented passes 200
// (unit 0 turns in state 0x2a after its squad was selected), 205 (leader 0 executes the move
// order: order step 0x7a5c4 / handler 0x7ab60 with the route planner 0x4b9a2; unit 3 arrives
// in state 0) and 230 (the squad walks: leader 0 in state 2, members 1 and 2 in state 7).
// No gate is tolerated: the whole do_robots segment is byte-exact.
const SM = '../scenarios/select_move/seg_';
for (const [k, want] of [[200, { 0: 0x2a, 3: 2, 7: 2, 10: 2, 11: 7, 12: 7, 15: 7 }],
  [205, { 0: 0x25, 3: 0, 4: 2, 5: 7, 10: 2, 11: 7, 12: 7, 15: 7 }],
  [230, { 0: 2, 1: 7, 2: 7 }]]) {
  test(`select_move pass ${k}: do_robots byte-exact (all units, waypoints, groups, RNG)`, async () => {
    const r = await run(undefined, SM + k);
    assert.deepEqual(r.skipped, []);
    for (const [i, st] of Object.entries(want)) assert.equal(r.states[i], st, `unit ${i} state`);
    const show = r.addrs.slice(0, 16).map((a) => (a - 0x1fe000).toString(16)).join(' ');
    assert.equal(r.addrs.length, 0, `differing bytes: ${show}`);
  });
}

test('negative controls: the order step and the selected unit\'s turn are checked', async () => {
  const skipUnit0 = (state) => (h, k) => (k !== state ? h : (g, ebp) => {
    if (ebp !== S(UNIT0)) h(g, ebp);
  });
  const a = await run(skipUnit0(0x2a), SM + '200');
  assert.ok(inside(a.addrs, [unitRange(0)]) > 0, 'state 0x2a of unit 0 not checked');
  // pass 205: leader 0 without its order (+0x5a = 0 before the update)
  const b = await run((h) => (g, ebp) => h(g, ebp), SM + '205', [], (g) => g.m.w8(S(UNIT0) + 0x5a, 0));
  assert.ok(inside(b.addrs, [unitRange(0)]) > 0, 'move order of unit 0 not checked');
});
