// Control-panel face frame drawer, speech states 1 and 2 (the scope switching on / off,
// src/game/subsys/panel.js faceSwitch) against the level-1 loop-head dumps. The scope rows
// (0x4a rows of 0x60 bytes at [0x129f10] + 0xfc2, columns 4..0x59) and the speech globals are
// written only by the face drawer in these passes, so running it on loop head k must give
// loop head k+1 there. The 70 Hz counter 0xf3f13 at the drawer's time is an input: in passes
// 2..4 it equals the loop-head value (t = [0x129d98] of loop head k+1 = counter - [0x129dac]),
// in pass 0 one tick had elapsed (the state-1 -> 3 change stores the counter in 0x129dac).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTick } from './ticks.js';
import { Memory, S } from '../../src/game/memory.js';
import { Game } from '../../src/game/core.js';
import { faceFrame } from '../../src/game/subsys/panel.js';
import { stepDiff, strictEnv, withEnv, segmentOf } from './segment.js';
import { loadPass, memoryFrom } from './passes.js';
import '../../src/game/subsys/index.js';
import { IMPL } from '../../src/game/pass.js';

function gameAt(run, k) {
  const t = loadTick(run, k);
  const mem = new Memory();
  mem.u8a.set(t.mem.subarray(0, mem.u8a.length));
  return new Game(mem, { strict: true });
}

// [name, live address, length]; the speech block 0x129d8c..0x129e12 without the two 70 Hz ISR
// counters in it (0x129db3, 0x129df4: advanced by the timer interrupt, not by the drawer)
const regions = (g) => [
  ['scope rows', g.d(0x129f10) + 0xfc2, 0x4c * 0x60], // the switch runs cover 0x4c rows
  ['speech block', S(0x129d8c), 0x129db3 - 0x129d8c],
  ['speech block 2', S(0x129db7), 0x129df4 - 0x129db7],
  ['speech block 3', S(0x129df8), 0x129e12 - 0x129df8],
  ['scope LCGs', S(0x120a24), 0xa],
];
// also written by FUN_0002cd6f, unchanged in these passes: copy flag 0x12e9ed, the face part
// file pointer 0x12136c, the face buffer pointer 0x11f8a8
const ALSO = [[S(0x12e9ed), 1], [S(0x12136c), 4], [S(0x11f8a8), 4]];

function diffs(g, exp) {
  const out = [];
  for (const [n, a, len] of regions(g)) {
    let c = 0;
    for (let i = 0; i < len; i++) if (g.m.u8(a + i) !== exp[a + i]) c++;
    if (c) out.push(`${n}: ${c}`);
  }
  return out;
}

const changed = (before, exp, g) => {
  let c = 0;
  for (const [, a, len] of regions(g)) for (let i = 0; i < len; i++) if (before[a + i] !== exp[a + i]) c++;
  return c;
};

const CASES = [];
for (const run of ['l1s_runA', 'l1s_runB', 'l1s_runC']) {
  if (run !== 'l1s_runC') for (const k of [2, 3, 4]) CASES.push([run, k, 2, null]); // runC: no loop head 3
  CASES.push([run, 0, 1, 'from 0x129dac of the next loop head']);
}

for (const [run, k, state, tick] of CASES) {
  test(`face frame drawer, speech state ${state}: ${run} pass ${k} gives loop head ${k + 1}`, () => {
    const g = gameAt(run, k);
    const exp = loadTick(run, k + 1).mem;
    assert.equal(g.d(0x129d94), state);
    assert.equal(g.d(0x129d8c), 1); // face state block 1 (the panel face)
    if (tick) g.setd(0xf3f13, (g.d(0xf3f13) & 0xffff0000) | (exp[S(0x129dac)] | (exp[S(0x129dac) + 1] << 8)));
    const before = Uint8Array.from(g.m.u8a);
    faceFrame(g);
    assert.deepEqual(diffs(g, exp), []);
    assert.ok(changed(before, exp, g) > 100, 'the pass changes these regions');
    let other = 0;
    const own = [...regions(g).map(([, a, n]) => [a, n]), ...ALSO];
    for (let x = 0; x < before.length; x++) {
      if (before[x] !== g.m.u8a[x] && !own.some(([a, n]) => x >= a && x < a + n)) { if (!other) console.log('first outside write', (x - 0x1fe000).toString(16)); other++; }
    }
    assert.equal(other, 0, `writes outside the face state: ${other}`);
  });
}

test('face frame drawer negative controls: wrong run table or one tick off is detected', () => {
  let g = gameAt('l1s_runA', 3);
  const exp = loadTick('l1s_runA', 4).mem;
  g.setd(0xf3f13, g.d(0xf3f13) + 1);
  faceFrame(g);
  assert.ok(diffs(g, exp).some((s) => s.startsWith('scope rows')));
  g = gameAt('l1s_runA', 3);
  g.setd(0x129d94, 1); // switching on instead of off
  faceFrame(g);
  assert.ok(diffs(g, exp).some((s) => s.startsWith('scope rows')));
});

// p000 (pass 0, segmented): the whole panel step still reaches other gates (portrait clear,
// digits), so the face drawer alone runs on the state before the panel call (with the real
// 70 Hz counter, not taken from the result) and its regions are compared after the segment.
test('p000 segment at 0x170a2: face speech state 1 regions are byte-exact', async () => {
  const p = loadPass('p000');
  const k = segmentOf(p, 0x170a2);
  const g = new Game(await memoryFrom(p.stateAt(k), p.lo), { strict: true });
  assert.deepEqual([g.d(0x129d94), g.d(0x129d8c)], [1, 1]);
  const after = p.stateAt(k + 1);
  const exp = new Uint8Array(g.m.u8a.length);
  exp.set(after, p.lo);
  faceFrame(g);
  assert.equal(g.d(0x129d94), 3);
  assert.deepEqual(diffs(g, exp), []);
  const n = new Game(await memoryFrom(p.stateAt(k), p.lo), { strict: true });
  n.setd(0xf3f13, n.d(0xf3f13) + 1);
  faceFrame(n);
  assert.ok(diffs(n, exp).length > 0, 'one tick later must differ (state clock)');
});

// p001 (level-1 pass 1, segmented): the control panel step runs the face in speech state 2
// (set by monitor_speech earlier in the pass, t = 0) with the real counter: byte-exact.
test('p001 segment at 0x170a2 (control panel, face speech state 2) is byte-exact', async () => {
  const impl = IMPL.get(0x36b19);
  let pre;
  const d = await stepDiff('p001', 0x170a2, withEnv((g) => { pre = g.d(0x129d94); return impl(g); }, strictEnv()));
  assert.equal(pre, 2);
  assert.equal(d.count, 0, `differing bytes ${d.count}`);
  const n = await stepDiff('p001', 0x170a2, withEnv((g) => { g.setd(0x129d94, 1); return impl(g); }, strictEnv()));
  assert.ok(n.count > 100, `state 1 instead of 2 differs in only ${n.count} bytes`);
});
