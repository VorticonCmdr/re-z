// draw_buildings 0x3f0a3, fort factories without an item (0x4145a): pass 0 of level 1 makes
// both fort factories choose their first item (team 0: the item [0xf3d79] through
// FUN_00026ace; team 1, the computer player: FUN_0009c451 -> FUN_0009c851 with the territory
// strengths FUN_00096c38/FUN_000964ac, the candidate list 0x1fb390 and the item values
// FUN_00097028), then the production time FUN_00041710 and the first production step.
// Checked against loop head 1 (docs/evidence/scenarios/l1s_run*.json): the two building
// records and the computer player's globals, which no later step of pass 0 changes again
// (they equal loop head 1). The RNG debug ring cannot be checked from loop heads (later steps
// of the pass overwrite it); that needs the segmented pass 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTick } from './ticks.js';
import { Memory, S } from '../../src/game/memory.js';
import { Game } from '../../src/game/core.js';
import '../../src/game/subsys/index.js';
import { IMPL } from '../../src/game/pass.js';
import { segmentExclusions, stepDiff, strictEnv, withEnv, STACK_RANGE } from './segment.js';

const drawBuildings = IMPL.get(0x3f0a3);

function gameAt(run, k) {
  const t = loadTick(run, k);
  const mem = new Memory();
  mem.u8a.set(t.mem.subarray(0, mem.u8a.length));
  return new Game(mem, { strict: true });
}

const REGIONS = [
  ['fort factory team 1 (record 4)', S(0x17c0d8) + 4 * 0x50, 0x50],
  ['fort factory team 0 (record 7)', S(0x17c0d8) + 7 * 0x50, 0x50],
  ['candidates 0x1fb390', S(0x1fb390), 0x20],
  ['strength sums 0xd6a60', S(0xd6a60), 8],
  ['advantage 0x143858', S(0x143858), 4],
  ['half difference 0x143378', S(0x143378), 4],
  ['item value 0x14368c', S(0x14368c), 4],
  ['averages 0x1dc5b8..0x1dc5c3', S(0x1dc5b8), 12],
  ['team totals 0xf3f50', S(0xf3f50), 16],
  ['territories', S(0x17de88), 0x40 * 0x1e],
];

function diffs(g, exp) {
  const out = [];
  for (const [n, a, len] of REGIONS) {
    let c = 0;
    for (let i = 0; i < len; i++) if (g.m.u8(a + i) !== exp[a + i]) c++;
    if (c) out.push(`${n}: ${c}`);
  }
  return out;
}

for (const run of ['l1s_runA', 'l1s_runB', 'l1s_runC']) {
  test(`draw_buildings ${run} pass 0: both fort factories choose an item as at loop head 1`, () => {
    const g = gameAt(run, 0);
    const rec = (i, o) => g.m.u8(S(0x17c0d8) + i * 0x50 + o);
    assert.deepEqual([rec(4, 7), rec(7, 7)], [0xff, 0xff]);
    drawBuildings(g);
    assert.deepEqual([rec(4, 7), rec(7, 7)], [0x0b, 0x02]);
    assert.deepEqual(diffs(g, loadTick(run, 1).mem), []);
  });
}

test('draw_buildings item choice negative controls', () => {
  const exp = loadTick('l1s_runA', 1).mem;
  const cases = [
    ['player item [0xf3d79] = 3', (g) => g.setw(0xf3d79, 3), 'record 7'],
    ['production divisor [0xf3d81] = 11', (g) => g.setd(0xf3d81, 11), 'record 4'],
    ['computer tier list 0x1437de emptied', (g) => g.setb(0x1437de, 0xff), 'record 4'],
    ['team 0 fort factory with +6 bit 0 set (item 0xff: 0x11111111 time)', (g) => {
      const a = S(0x17c0d8) + 7 * 0x50 + 6;
      g.m.w8(a, g.m.u8(a) | 1);
    }, 'record 7'],
  ];
  for (const [name, perturb, where] of cases) {
    const g = gameAt('l1s_runA', 0);
    perturb(g);
    drawBuildings(g);
    assert.ok(diffs(g, exp).some((s) => s.includes(where)), name);
  }
});

// p000 (level-1 pass 0, segmented at every main-loop call): the draw_buildings segment with
// both item choices is byte-exact, including the RNG debug ring of FUN_00096c38's draws and
// the candidate list 0x1fb390 (inside STACK_RANGE, compared here by narrowing the exclusion).
test('p000 segment at 0x14f24 (draw_buildings, both fort factories choose) is byte-exact', async () => {
  const ex = segmentExclusions().filter(([l, h]) => !(l === STACK_RANGE[0] && h === STACK_RANGE[1]));
  ex.push([STACK_RANGE[0], S(0x1fb390)], [S(0x1fb3b0), STACK_RANGE[1]]);
  let pre;
  const d = await stepDiff('p000', 0x14f24, withEnv((g) => {
    pre = [4, 7].map((i) => g.m.u8(S(0x17c0d8) + i * 0x50 + 7));
    return drawBuildings(g);
  }, strictEnv()), ex);
  assert.deepEqual(pre, [0xff, 0xff]);
  assert.equal(d.count, 0, `differing bytes ${d.count}`);
  const n = await stepDiff('p000', 0x14f24, withEnv((g) => { g.setw(0xf3d79, 3); return drawBuildings(g); }, strictEnv()), ex);
  assert.ok(n.count > 0, 'another player item must be detected');
});
