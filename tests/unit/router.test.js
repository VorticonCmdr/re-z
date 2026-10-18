// multi_frame_router 0x943b0 (route-graph next hops, src/game/subsys/misc2.js) against the
// level-1 loop-head dumps (docs/evidence/scenarios/l1s_run*.json). The router state is written
// only by this step within a pass (start at level start, then one row per pass), so the state
// after running the step on loop head k must equal loop head k+1 in the router's memory: the
// graph [0xf40a8], the work buffer [0x1f2408] (0x3310 bytes each) and the globals
// 0x1f21b8..0x1f2410 (inside the harness STACK_RANGE, so compared here explicitly).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTick } from './ticks.js';
import { Memory, S } from '../../src/game/memory.js';
import { Game } from '../../src/game/core.js';
import { multiFrameRouter } from '../../src/game/subsys/misc2.js';
import { segmentExclusions, stepDiff, STACK_RANGE } from './segment.js';
import '../../src/game/subsys/index.js';

const SIZE = 0x3310;

function gameAt(run, k) {
  const t = loadTick(run, k);
  const mem = new Memory();
  mem.u8a.set(t.mem.subarray(0, mem.u8a.length));
  return new Game(mem, { strict: true });
}

// router-owned ranges (live) of state `m` (a Memory)
function regions(m) {
  return [
    ['graph', m.u32(S(0xf40a8)), SIZE],
    ['buffer', m.u32(S(0x1f2408)), SIZE],
    ['globals', S(0x1f21b8), 0x1f2410 - 0x1f21b8],
    ['count', S(0x143820), 4],
  ];
}

function diff(g, exp) {
  const out = [];
  for (const [name, a, n] of regions(g.m)) {
    let c = 0, first = -1;
    for (let i = 0; i < n; i++) if (g.m.u8(a + i) !== exp[a + i]) { c++; if (first < 0) first = i; }
    if (c) out.push(`${name}: ${c} bytes from +0x${first.toString(16)}`);
  }
  return out;
}

const PAIRS = [];
for (const run of ['l1s_runA', 'l1s_runB']) for (let k = 0; k < 5; k++) PAIRS.push([run, k, k + 1]);
PAIRS.push(['l1s_runC', 0, 1], ['l1s_runC', 1, 2], ['l1s_runC', 60, 61], ['l1s_runC', 200, 201]);

for (const [run, a, b] of PAIRS) {
  test(`multi_frame_router ${run} pass ${a}: router state equals loop head ${b}`, () => {
    const g = gameAt(run, a);
    const state = g.b(0x1f21bc);
    const before = Uint8Array.from(g.m.u8a);
    multiFrameRouter(g);
    const exp = loadTick(run, b).mem;
    assert.deepEqual(diff(g, exp), [], `state ${state}, row ${g.d(0x1f2400)}`);
    // nothing else written except the CPU stack below the subsystem's entry ESP
    const esp = g.d(0xf4034) - 4;
    let other = 0;
    const own = regions(g.m);
    for (let x = 0; x < before.length; x++) {
      if (before[x] === g.m.u8a[x]) continue;
      if (own.some(([, l, n]) => x >= l && x < l + n)) continue;
      if (x < esp && x >= esp - 0x10000) continue;
      other++;
    }
    assert.equal(other, 0, 'writes outside the router state');
  });
}

// All 0x60 rows from the start at loop head 0 to the copy-back: the graph at loop head 200
// (router idle again since pass 97) must be reproduced entirely.
test('multi_frame_router l1s_runC: start + 96 rows + copy-back give the graph of loop head 200', () => {
  const g = gameAt('l1s_runC', 0);
  // the level's own links and next hops are wiped first: everything is recomputed
  for (let i = 0, a = g.d(0xf40a8); i < 0x60; i++, a += 0x88) g.m.fill(a + 0xa, 0x88 - 0xa, 0);
  let passes = 0;
  do { multiFrameRouter(g); passes++; } while (g.b(0x1f21bc) !== 0 && passes < 200);
  assert.equal(passes, 98);
  assert.equal(g.b(0x1f21bd), 1);
  const exp = loadTick('l1s_runC', 200).mem;
  const a = g.d(0xf40a8);
  let c = 0;
  for (let i = 0; i < SIZE; i++) if (g.m.u8(a + i) !== exp[a + i]) c++;
  assert.equal(c, 0);
  // negative control: the wiped input differs from the expected graph almost everywhere
  const w = gameAt('l1s_runC', 0);
  for (let i = 0, p = w.d(0xf40a8); i < 0x60; i++, p += 0x88) w.m.fill(p + 0xa, 0x88 - 0xa, 0);
  let c0 = 0;
  for (let i = 0; i < SIZE; i++) if (w.m.u8(a + i) !== exp[a + i]) c0++;
  assert.ok(c0 > 4000, `wiped graph differs in only ${c0} bytes`);
});

test('multi_frame_router negative controls: a moved node edge or a wrong distance table is detected', () => {
  // node 7's rectangle edge moved: other neighbour lists / distances at the start
  let g = gameAt('l1s_runA', 0);
  const n7 = g.d(0xf40a8) + 7 * 0x88;
  g.m.w16(n7 + 4, g.m.u16(n7 + 4) + 1);
  multiFrameRouter(g);
  let d = diff(g, loadTick('l1s_runA', 1).mem);
  assert.ok(d.some((s) => s.startsWith('buffer')), 'perturbed graph must change the work buffer');
  // the square-root table pointer moved by 0x100: distances (+0x19) differ, so the row-0 hops may too
  g = gameAt('l1s_runA', 0);
  g.setd(0xf4028, g.d(0xf4028) + 0x100);
  multiFrameRouter(g);
  d = diff(g, loadTick('l1s_runA', 1).mem);
  assert.ok(d.some((s) => s.startsWith('buffer')), 'distance table must matter');
  // a row step with the first-hop flag set reads stale first hops
  g = gameAt('l1s_runA', 2);
  const fn = g.m.u32(S(0x1f2408)) + 0x88 + 0x28; // row 1 in the buffer
  multiFrameRouter(g);
  g.m.w8(fn + 3, g.m.u8(fn + 3) ^ 1);
  d = diff(g, loadTick('l1s_runA', 3).mem);
  assert.ok(d.length > 0);
});

// p001 (level-1 pass 1, segmented at every main-loop call): the router step of row 0 is
// byte-exact, including the router globals 0x1f21b8..0x1f2410 that lie inside STACK_RANGE
// (the default exclusion is narrowed so that they are compared).
// p000 (pass 0, segmented) holds the start (state 1).
for (const [pass, state, what] of [['p000', 1, 'start'], ['p001', 2, 'row 0']]) {
  test(`${pass} segment at 0x15ad2 (multi_frame_router, ${what}) is byte-exact incl. router globals`, async () => {
    const ex = segmentExclusions().filter(([l, h]) => !(l === STACK_RANGE[0] && h === STACK_RANGE[1]));
    ex.push([STACK_RANGE[0], S(0x1f21b8)], [S(0x1f2410), STACK_RANGE[1]]);
    let pre;
    const d = await stepDiff(pass, 0x15ad2, (g) => { pre = [g.b(0x1f21bc), g.d(0x1f2400)]; multiFrameRouter(g); }, ex);
    assert.deepEqual(pre, [state, 0]);
    assert.equal(d.count, 0, `differing bytes ${d.count}`);
    // negative control: skipping the step is detected in the work buffer
    const n = await stepDiff(pass, 0x15ad2, () => {}, ex);
    assert.ok(n.count > 0x20, `no-op differs in ${n.count} bytes`);
  });
}
