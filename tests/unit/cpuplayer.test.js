// Computer player FUN_00099740 (src/game/subsys/cpuplayer.js) on the select_move passes.
// The turn runs when 0xfe91b = 0 at the call: seg_200 and seg_205 (the countdown 0x14382c
// does not run out there, so the planning block is not reached); seg_230 has 0xfe91b = 0xff
// (prologue only). p200/p400 are covered by tests/unit/segments.test.js (prologue only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepDiff, strictEnv, withEnv } from './segment.js';
import '../../src/game/subsys/index.js';
import { IMPL } from '../../src/game/pass.js';
import { S } from '../../src/game/memory.js';

const SITE = 0x15692;
const SM = (pn) => `../scenarios/select_move/${pn}`;
const impl = IMPL.get(0x99740);
const show = (d) => d.runs.slice(0, 12).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
const rec = (i) => S(0x17e734) + i * 0x16; // CPU record of group i

for (const pn of ['seg_200', 'seg_205', 'seg_230']) {
  test(`select_move ${pn} segment at 0x15692 (computer player) is byte-exact`, async () => {
    const d = await stepDiff(SM(pn), SITE, withEnv(impl, strictEnv()));
    assert.equal(d.count, 0, `differing bytes ${d.count}: ${show(d)}`);
  });
}

// p001 (idle level-1 pass 1): the first turn; FUN_0009bb0f writes the territory pointers of
// the CPU records 120..122 and +0x10 bit 3 (real changes, not rewrites)
test('p001 segment at 0x15692 (first computer player turn) is byte-exact', async () => {
  const d = await stepDiff('p001', SITE, withEnv(impl, strictEnv()));
  assert.equal(d.count, 0, `differing bytes ${d.count}: ${show(d)}`);
});

test('negative control p001: the turn without FUN_0009bb0f (records unchanged) is detected', async () => {
  const d = await stepDiff('p001', SITE, withEnv((g) => {
    const saved = g.m.get(rec(120), 4 * 0x16).slice();
    impl(g);
    g.m.set(rec(120), saved);
  }, strictEnv()));
  assert.ok(d.count >= 13, `only ${d.count} bytes differ`);
});

test('the turn runs on seg_200 and seg_205, not on seg_230 (0xfe91b at the call)', async () => {
  for (const [pn, runs] of [['seg_200', true], ['seg_205', true], ['seg_230', false]]) {
    let gate;
    await stepDiff(SM(pn), SITE, (g) => { gate = g.b(0xfe91b) === 0 && g.w(0xf3f39) !== 0 && g.b(0xfe91e) === 0; });
    assert.equal(gate, runs, pn);
  }
});

// Overwrite controls: bytes the turn recomputes (with the same values on seg_200) are
// perturbed before the call; the port must still be byte-exact and a no-op must not be.
const OVERWRITE = [
  ['FUN_0009bb0f: +0x10 bit 3 of CPU record 120 cleared', (g) => g.m.w8(rec(120) + 0x10, g.m.u8(rec(120) + 0x10) & 0xf7)],
  ['FUN_0009bb0f: territory pointer +0 of CPU record 121', (g) => g.m.w32(rec(121), 0x12345678)],
  ['FUN_0009bb0f: territory pointer +0 of CPU record 123 (the gun group of unit 19)',
    (g) => g.m.w32(rec(123), 0xffffffff)],
];
for (const [name, perturb] of OVERWRITE) {
  test(`overwrite control seg_200: ${name}`, async () => {
    const port = await stepDiff(SM('seg_200'), SITE, withEnv((g) => { perturb(g); return impl(g); }, strictEnv()));
    assert.equal(port.count, 0, `port leaves ${port.count} differing bytes: ${show(port)}`);
    const noop = await stepDiff(SM('seg_200'), SITE, (g) => perturb(g));
    assert.ok(noop.count > 0, 'a no-op is not detected');
  });
}

test('negative control seg_200: the turn without the countdown DEC differs in exactly 1 byte', async () => {
  const d = await stepDiff(SM('seg_200'), SITE, withEnv((g) => {
    const c = g.d(0x14382c);
    impl(g);
    g.setd(0x14382c, c);
  }, strictEnv()));
  assert.equal(d.count, 1, show(d));
});

test('negative control seg_200: the turn skipped (0xfe91b forced to 0xff) differs in the countdown', async () => {
  const d = await stepDiff(SM('seg_200'), SITE, withEnv((g) => {
    g.setb(0xfe91b, 0xff);
    impl(g);
    g.setb(0xfe91b, 0);
  }, strictEnv()));
  assert.equal(d.count, 1, show(d));
});
