import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPass, memoryFrom } from './passes.js';
import { segmentOf, segmentExclusions } from './segment.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import { doRobots, STATE_HANDLERS } from '../../src/game/subsys/robots.js';
import { stateVehicleGuard33 } from '../../src/game/subsys/vehicles.js';

// State 0x33 (FUN_00027b24 -> FUN_0007674c), the stationary guns of level 1 (units 9 and 19,
// +0x79 = 2). Checked by running the whole do_robots (0x15634) in strict mode on pass
// captures. The other unported states (2 and 7, and 0x2a in select_move) always get a no-op
// stub, also once they are ported elsewhere, so the residual differences they leave stay
// exactly countable. The stubs cannot change the guns' results: units 3 and 7 are unit 9's
// team mates, units 10..15 update after unit 9's search, and all of unit 19's search
// candidates are its team mates (only enemy units are tested).
const UNIT = 0xb8;
const unitAt = (i) => S(0x162e54) + i * UNIT;
const VEHICLES = [9, 19];
const OTHERS = [3, 7, 10, 11, 12, 15]; // states 2/7 in p200

// select_move pass 200 (local/captures/scenarios/select_move/seg_200, same segmentation
// format): do_robots runs with 0xfe91b = 0, i.e. the other branch (0x7694c), and unit 0 is
// in state 0x2a (selected squad).
const SELECT_MOVE_200 = '../scenarios/select_move/seg_200';

async function runP200(vehicleImpl = stateVehicleGuard33, passName = 'p200', stubStates = [2, 7]) {
  const pass = loadPass(passName);
  const k = segmentOf(pass, 0x15634);
  const mem = await memoryFrom(pass.stateAt(k), pass.lo);
  const g = new Game(mem, { strict: true });
  const saved = new Map(STATE_HANDLERS);
  const calls = [];
  const marks = []; // [unit, 'in'/'out', sprite-list end, chain end] around every handler
  for (const st of stubStates) STATE_HANDLERS.set(st, () => {});
  STATE_HANDLERS.set(0x33, (gg, ebp) => {
    const rng = [gg.w(0xf3cdf), gg.d(0x1d5afa)];
    vehicleImpl(gg, ebp);
    calls.push((ebp - S(0x162e54)) / UNIT);
    assert.deepEqual([gg.w(0xf3cdf), gg.d(0x1d5afa)], rng, 'vehicle state 0x33 draws no random numbers');
  });
  for (const [st, h] of [...STATE_HANDLERS]) {
    STATE_HANDLERS.set(st, (gg, ebp) => {
      const u = (ebp - S(0x162e54)) / UNIT;
      marks.push([u, 'in', gg.d(0xf4010), gg.d(0xf401c)]);
      h(gg, ebp);
      marks.push([u, 'out', gg.d(0xf4010), gg.d(0xf401c)]);
    });
  }
  try {
    doRobots(g);
  } finally {
    STATE_HANDLERS.clear();
    for (const [st, h] of saved) STATE_HANDLERS.set(st, h);
  }
  marks.push([-1, 'in', g.d(0xf4010), g.d(0xf401c)]);
  // sprite-list entries (8 bytes) and chain records (16 bytes) each vehicle appended
  // (0x7b8cc runs after the handler, before the next unit's handler)
  const sprites = new Map();
  for (let j = 0; j < marks.length; j++) {
    const [u, w] = marks[j];
    if (w !== 'out' || !VEHICLES.includes(u)) continue;
    const next = marks.slice(j + 1).find((x) => x[1] === 'in');
    sprites.set(u, { list: [marks[j][2], next[2] - marks[j][2]], chain: [marks[j][3], next[3] - marks[j][3]] });
  }
  return { g, mem, expected: pass.stateAt(k + 1), lo: pass.lo, calls, sprites };
}

const inRange = (a, lo, n) => a >= lo && a < lo + n;
function diffList(mem, expected, lo) {
  const ex = segmentExclusions();
  const out = [];
  for (let i = 0; i < expected.length; i++) {
    const a = lo + i;
    if (mem.u8(a) === expected[i]) continue;
    if (ex.some(([l, h]) => a >= l && a < h)) continue;
    out.push(a);
  }
  return out;
}

// The guns' own sprite-list output must be exact (lengths asserted so it is not vacuous).
function checkSprites(d, sprites) {
  assert.deepEqual(VEHICLES.map((i) => [sprites.get(i).list[1], sprites.get(i).chain[1]]), SPRITE_LENGTHS);
  for (const i of VEHICLES) {
    for (const [a, n] of [sprites.get(i).list, sprites.get(i).chain]) {
      assert.deepEqual(d.filter((x) => inRange(x, a, n)), [], `unit ${i} sprite output`);
    }
  }
}
// unit 9 is in view: one 8-byte entry, no chain record; unit 19 (y = 0xa8) is not
const SPRITE_LENGTHS = [[8, 0], [0, 0]];

// Globals the last active unit (19, a vehicle) leaves behind with its unit search
// (FUN_00077515): the cone pointer 0xf40ac and the candidate list 0x1b0f95 up to its 0xff
// terminator (10 bytes in p200; beyond it the list holds leftovers of longer lists).
const SEARCH = [[S(0xf40ac), 4], [S(0x1b0f95), 10]];

test('state 0x33 on p200: vehicles 9 and 19 byte-exact, residual differences attributed', async () => {
  const { mem, expected, lo, calls, sprites } = await runP200();
  assert.deepEqual(calls, VEHICLES);
  const d = diffList(mem, expected, lo);
  for (const i of VEHICLES) {
    assert.deepEqual(d.filter((a) => inRange(a, unitAt(i), UNIT)), [], `unit ${i} record`);
  }
  checkSprites(d, sprites);
  for (const [a, n] of [...SEARCH, [S(0xf3cdf), 2], [S(0x1d5afa), 4]]) {
    assert.deepEqual(d.filter((x) => inRange(x, a, n)), [], `global 0x${(a - 0x1fe000).toString(16)}`);
  }
  assert.equal(expected[S(0x1b0f95) + 9 - lo], 0xff, 'search list terminator');
  // Residual differences, all attributable to the stubbed state-2/7 units. The vehicle path
  // (0x27b24, 0x7674c, 0x77515, 0x9a349) writes none of these addresses except the
  // line-of-sight scratch, and in the port its unit searches run no line-of-sight check
  // (all of unit 19's candidates are team mates; the scratch keeps unit 5's values).
  const buckets = {
    records: (a) => OTHERS.some((i) => inRange(a, unitAt(i), UNIT)),
    // unit 5 is a member (+0x5c = 2) of group 1, whose leader is the stubbed unit 3
    member5: (a) => inRange(a, unitAt(5), UNIT),
    spriteList: (a) => inRange(a, S(0xf4978), 0xf68ca - 0xf4978) || inRange(a, S(0xf4010), 4),
    searchTail: (a) => inRange(a, S(0x1b0f95) + 10, 0x120), // longer candidate lists of units 10..15
    losScratch: (a) => inRange(a, S(0xf3e87), 0xf3eac - 0xf3e87), // line of sight 0x6c935.., last port writer: unit 5
    // the profiling marker words (=1 in the original after unit 3), also logged by the
    // RNG calls of units 5 and 16 into the ring's +0x0c fields
    profile: (a) => inRange(a, S(0x10cbe9), 4) || inRange(a, S(0x11d530), 4),
    ringProfile: (a) => inRange(a, S(0x13a1e2), 0x400) && ((a - S(0x13a1e2)) & 0xf) >= 0xc,
  };
  const counts = Object.fromEntries(Object.keys(buckets).map((k) => [k, 0]));
  const rest = [];
  for (const a of d) {
    const k = Object.keys(buckets).find((b) => buckets[b](a));
    if (k) counts[k]++;
    else rest.push((a - 0x1fe000).toString(16));
  }
  assert.deepEqual(rest, [], 'unattributed differences');
  assert.deepEqual(counts, EXPECTED_RESIDUAL);
  assert.equal(d.length, 59);
});

// exact counts with states 2/7 stubbed (59 bytes); they change once those states are ported
const EXPECTED_RESIDUAL = { records: 25, member5: 4, spriteList: 5, searchTail: 3, losScratch: 10, profile: 6, ringProfile: 6 };

test('negative controls: no state 0x33 update, or no unit search, are detected', async () => {
  // handler skipped: the turret counter +0x3c of both guns differs
  {
    const { mem, expected, lo } = await runP200(() => {});
    const d = diffList(mem, expected, lo);
    for (const i of VEHICLES) assert.deepEqual(d.filter((a) => inRange(a, unitAt(i), UNIT)).map((a) => a - unitAt(i)), [0x3c]);
  }
  // same record effects but without the unit search: the search globals differ
  {
    const { mem, expected, lo } = await runP200((g, ebp) => {
      g.m.w8(ebp + 0x3c, g.m.u8(ebp + 0x3c) - 1);
    });
    const d = diffList(mem, expected, lo);
    for (const i of VEHICLES) assert.deepEqual(d.filter((a) => inRange(a, unitAt(i), UNIT)), []);
    assert.ok(d.some((a) => SEARCH.some(([s, n]) => inRange(a, s, n))), 'missing search not detected');
  }
});

test('state 0x33 on select_move pass 200 (sweep branch 0x7694c): vehicles 9 and 19 byte-exact', async () => {
  const { mem, expected, lo, calls, sprites } = await runP200(stateVehicleGuard33, SELECT_MOVE_200, [2, 7, 0x2a]);
  assert.deepEqual(calls, VEHICLES);
  assert.equal(expected[S(0xfe91b) - lo], 0, 'sweep branch');
  const d = diffList(mem, expected, lo);
  for (const i of VEHICLES) {
    assert.deepEqual(d.filter((a) => inRange(a, unitAt(i), UNIT)), [], `unit ${i} record`);
    assert.equal(mem.u8(unitAt(i) + 0x74), 4, 'facing scanned this pass');
  }
  checkSprites(d, sprites);
  assert.equal(expected[S(0x1b0f95) + 9 - lo], 0xff, 'search list terminator');
  for (const [a, n] of [...SEARCH, [S(0xf3cdf), 2], [S(0x1d5afa), 4], [S(0x13a1e2), 0x400]]) {
    assert.deepEqual(d.filter((x) => inRange(x, a, n)), [], `global 0x${(a - 0x1fe000).toString(16)}`);
  }
  // Residual differences (41 bytes), all from the stubbed units. None of these addresses is
  // written by the vehicle path (0x27b24, 0x7674c, 0x77515, 0x9a349).
  const buckets = {
    records: (a) => [0, 3, 7, 10, 11, 12, 15].some((i) => inRange(a, unitAt(i), UNIT)),
    group1: (a) => inRange(a, S(0x1857a4) + 0x48, 0x48), // group of the walking leader 3
    spriteList: (a) => inRange(a, S(0xf4978), 0xf68ca - 0xf4978),
    profile: (a) => inRange(a, S(0x10cbe9), 4) || inRange(a, S(0x11d530), 4),
    f3dbd: (a) => a === S(0xf3dbd),
  };
  const counts = Object.fromEntries(Object.keys(buckets).map((k) => [k, 0]));
  for (const a of d) {
    const k = Object.keys(buckets).find((b) => buckets[b](a));
    assert.ok(k, `unattributed difference at 0x${(a - 0x1fe000).toString(16)}`);
    counts[k]++;
  }
  assert.deepEqual(counts, { records: 27, group1: 2, spriteList: 5, profile: 6, f3dbd: 1 });
  assert.equal(d.length, 41);
});

test('negative control on the sweep branch: no update is detected', async () => {
  const { mem, expected, lo } = await runP200(() => {}, SELECT_MOVE_200, [2, 7, 0x2a]);
  const d = diffList(mem, expected, lo);
  for (const i of VEHICLES) assert.deepEqual(d.filter((a) => inRange(a, unitAt(i), UNIT)).map((a) => a - unitAt(i)), [0x74]);
});

// Loop-head dumps of l1s_runC (full guest memory) far apart: the turret counters only
// depend on the pass parity, so running the handler alone once per pass (0xfe91b toggled
// as `animation` 0x1a900 does before do_robots) must reach the next dump's fields. Covers
// the facing turn 0x7682f (mask 0xff) between ticks 2/60, 61/200 and 201/400. The unit
// searches run on the loop-head sector lists (no enemy is near the guns in this scene).
async function loopHeads(impl) {
  const { loadTick } = await import('./ticks.js');
  const { gameFile } = await import('./fixtures.js');
  const { buildMemory } = await import('../../src/game/image.js');
  const zed = await gameFile('hd:ZED.EXE');
  const FIELDS = [0x32, 0x35, 0x39, 0x3c, 0x3d, 0x74, 0x78, 0x81, 0x82];
  let turns = 0;
  const bad = [];
  for (const [a, b] of [[2, 60], [61, 200], [201, 400]]) {
    const { mem } = buildMemory(zed);
    mem.set(0x2ce000, loadTick('l1s_runC', a).mem.subarray(0x2ce000, 0x480000));
    const want = loadTick('l1s_runC', b).mem;
    const g = new Game(mem, { strict: true });
    for (let p = a; p < b; p++) {
      g.setb(0xfe91b, g.b(0xfe91b) ^ 0xff);
      for (const i of VEHICLES) {
        const ebp = unitAt(i);
        g.setd(0xf3f84, S(0x1857a4) + 0x48 * mem.u8(ebp + 0x5d));
        g.setb(0xfe980, i);
        const d39 = mem.u8(ebp + 0x39);
        impl(g, ebp);
        if (mem.u8(ebp + 0x39) !== d39) turns++;
      }
    }
    assert.equal(g.b(0xfe91b), want[S(0xfe91b)], 'parity');
    for (const i of VEHICLES) {
      for (const o of FIELDS) if (mem.u8(unitAt(i) + o) !== want[unitAt(i) + o]) bad.push(`u${i}+${o.toString(16)} ${a}->${b}`);
    }
  }
  return { bad, turns };
}

test('l1s_runC loop heads: turret fields follow ticks 2 -> 60 -> 200 -> 400', async () => {
  const { bad, turns } = await loopHeads(stateVehicleGuard33);
  assert.deepEqual(bad, []);
  assert.equal(turns, 24, 'facing turns exercised'); // 12 per gun: 6->7 (1), 7->4 (5), 4->2 (6)
  // negative control: +0x39 not restored after the sweep scan (XCHG at 0x76958)
  const neg = await loopHeads((g, ebp) => { stateVehicleGuard33(g, ebp); if (!g.b(0xfe91b)) g.m.w8(ebp + 0x39, g.m.u8(ebp + 0x74)); });
  assert.ok(neg.bad.length > 0, 'missing restore not detected');
});
