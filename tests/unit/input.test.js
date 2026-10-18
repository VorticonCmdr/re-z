// Mouse input environment (src/game/input.js) against scenario select_move
// (docs/evidence/scenarios/select_move.json): the driver events of events.json are delivered
// while DOSBox is paused at the main-loop head of the given pass, so they act before the head
// code. The dumps tick<k>.mem and seg_<k>/start.bin are taken before pass k's events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from './fixtures.js';
import { loadPass, memoryFrom } from './passes.js';
import { segmentOf, segmentExclusions } from './segment.js';
import { diffMemory } from './calls.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import { head, marker, STEPS } from '../../src/game/pass.js';
import { mouseEvent, applyPendingInput } from '../../src/game/input.js';
import '../../src/game/subsys/index.js';

const DIR = path.join(DATA_ROOT, 'local/captures/scenarios/select_move');
function need(p) {
  if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing capture ${p} (tools/dosbox/capture_scenario.py)`);
  return p;
}
const EVENTS = () => JSON.parse(fs.readFileSync(need(path.join(DIR, 'events.json')), 'utf8'));
const eventsOf = (pass) => EVENTS().filter((e) => e.pass === pass);
const LO = 0x2ce000;
const dump = (k) => new Uint8Array(fs.readFileSync(need(path.join(DIR, `tick${k}.mem`))));

// Press passes: start state + event + loop head + marker of the first step must equal the
// captured state before the first step's CALL (whole capture range, standard exclusions).
async function pressDiff(k, perturb = () => {}) {
  const pass = loadPass(`../scenarios/select_move/seg_${k}`);
  const g = new Game(await memoryFrom(pass.stateAt(0), pass.lo), { strict: true });
  const evs = eventsOf(k);
  assert.equal(evs.length, 1);
  assert.equal(evs[0].segments_so_far, 0, 'event delivered before the first call');
  perturb(g);
  const t0 = g.d(0x1d59f0);
  for (const e of evs) mouseEvent(g, e);
  assert.equal(g.d(0x1d59f0), t0, 'the press path does not reset the double-click counter');
  head(g);
  const [site, , mk, namePtr] = STEPS[0];
  marker(g, mk, namePtr, site);
  const expected = pass.stateAt(segmentOf(pass, site));
  return diffMemory(g.m, expected, segmentExclusions(), pass.lo);
}

for (const k of [200, 205]) {
  test(`select_move pass ${k}: left press event + loop head byte-exact`, async () => {
    const d = await pressDiff(k);
    const show = d.runs.slice(0, 12).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
    assert.equal(d.count, 0, `differing bytes ${d.count}: ${show}`);
  });
}

test('negative control: press with a stale double-click window is detected', async () => {
  // a release 0 ticks ago at the same doubled position makes this press a double click
  const d = await pressDiff(200, (g) => {
    g.setb(0x1d5a2b, 0);
    g.setw(0x1d5a22, 1168 * 2);
    g.setw(0x1d5a24, 440 * 2);
    g.setd(0x1d59f0, 0);
  });
  assert.ok(d.count > 0);
});

// Every byte the callback writes (FUN_0006ee6f and its helpers)
const CALLBACK_BYTES = [[0xf3ef5, 8], [0xf3cdb, 4], [0xfe968, 1], [0xfe97d, 2], [0xff35b, 1],
  [0x1d5a22, 4], [0x1d5a2b, 1], [0x1d5a00, 4], [0x1d59fc, 4], [0x10d562, 4], [0x115671, 4]];

// Move/release passes have full dumps only (before pass k and before a later pass). None of
// the bytes the callback writes is written by the main loop in these passes except where
// listed, so the callback's result must already be the later dump's value.
async function eventFromDump(k, later, change = (e) => e) {
  const mem = await memoryFrom(dump(k), LO);
  const g = new Game(mem, { strict: true });
  for (const e of eventsOf(k)) mouseEvent(g, change(e));
  const exp = dump(later);
  const diffs = [];
  for (const [a, n] of CALLBACK_BYTES) {
    for (let i = 0; i < n; i++) {
      const o = S(a + i) - LO;
      if (mem.u8(S(a + i)) !== exp[o]) diffs.push((a + i).toString(16));
    }
  }
  return { g, diffs, exp };
}

for (const [k, later] of [[201, 202], [206, 207]]) {
  test(`select_move pass ${k}: left release event (callback bytes equal the pass-end dump)`, async () => {
    const { g, diffs, exp } = await eventFromDump(k, later);
    assert.deepEqual(diffs, []);
    assert.equal(g.b(0xfe968), 0);
    assert.equal(g.d(0x1d59f0), 0, 'the release resets the double-click tick counter');
    // the counter then counts this pass's ticks, which swap_wait stored in 0xfe96d
    const r = (a) => exp[S(a) - LO];
    assert.equal(r(0x1d59f0), r(0xfe96d));
  });
}

test('select_move pass 196: move event sets the cursor to driver/4', async () => {
  const { g, diffs } = await eventFromDump(196, 199);
  assert.deepEqual(diffs, []);
  assert.deepEqual([g.w(0xf3cdb), g.w(0xf3cdd)], [292, 110]);
});

test('negative control: a release at another position is detected by the callback-byte check', async () => {
  const { diffs } = await eventFromDump(201, 202, (e) => ({ ...e, cx: e.cx + 8 }));
  assert.ok(diffs.includes('1d5a22'), `diffs ${diffs}`);
});

test('select_move pass 203: move event to open ground (callback bytes equal the dump before pass 205)', async () => {
  const dumps = new Set(JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8')).spec.dumps);
  assert.ok(dumps.has(202) && dumps.has(205));
  // tick202 is before pass 202; no event in 202 or 204, the move is delivered at 203
  const mem = await memoryFrom(dump(202), LO);
  const g = new Game(mem, { strict: true });
  for (const e of eventsOf(203)) mouseEvent(g, e);
  const exp = dump(205);
  const diffs = [];
  for (const [a, n] of CALLBACK_BYTES) {
    for (let i = 0; i < n; i++) if (g.m.u8(S(a + i)) !== exp[S(a + i) - LO]) diffs.push((a + i).toString(16));
  }
  assert.deepEqual(diffs, []);
  assert.deepEqual([g.w(0xf3cdb), g.w(0xf3cdd)], [150, 250]);
});

// Host contract: runPass drains g.env.input.takeMouseEvents() at the loop head, in order.
test('host input queue: move + press + release applied in order at the loop head', async () => {
  const mem = await memoryFrom(dump(196), LO);
  const g = new Game(mem, { strict: true });
  const queue = [...eventsOf(196), ...eventsOf(200), ...eventsOf(201)];
  g.env = { input: { takeMouseEvents: () => queue.splice(0) } };
  applyPendingInput(g);
  assert.equal(queue.length, 0);
  const ref = new Game(await memoryFrom(dump(196), LO), { strict: true });
  for (const e of [...eventsOf(196), ...eventsOf(200), ...eventsOf(201)]) mouseEvent(ref, e);
  assert.equal(diffMemory(g.m, ref.m.get(LO, 0x860000 - LO), [], LO).count, 0);
  assert.deepEqual([g.w(0xf3cdb), g.w(0xf3cdd), g.b(0xfe968), g.b(0x1d5a2b)], [292, 110, 0, 0]);
});
