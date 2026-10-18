// Whole main-loop passes: run runPass (strict) from a pass capture's loop head and compare with
// the next loop head. Environment inputs replayed from the capture: the 70 Hz tick schedule
// (ticks before each step, from the counter 0xfe96a at each segment start; the ticks of
// swap_wait from 0xfe96d at the end), the mouse events of that pass (events.json, delivered at
// the loop head), and the 16x16 pointer save-under pixels, which come from the screen and are
// fed back from the expected state (those 256 bytes are therefore not verified here). Audio: the
// reference Miles environment (src/game/ail.js: HDIGDRIVER facts, XMIDI answers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadPass, memoryFrom } from './passes.js';
import { segmentExclusions, segmentOf, strictEnv } from './segment.js';
import { diffMemory } from './calls.js';
import { DATA_ROOT } from './fixtures.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import '../../src/game/subsys/index.js';
import { runPass, STEPS } from '../../src/game/pass.js';
import { referenceAudio, installDigDriver } from '../../src/game/ail.js';

const SM = path.join(DATA_ROOT, 'local/captures/scenarios/select_move/events.json');

// opts.early: steps whose segment contains a tick that the capture shows arriving before the
// step's own timer read (the schedule otherwise delivers it before the next step);
// opts.strict = false: untranslated paths are skipped and recorded (g.recoveries).
async function wholePass(name, passNo, perturb, opts = {}) {
  const p = loadPass(name);
  const n = p.index.segments.length;
  const g = new Game(await memoryFrom(p.stateAt(0), p.lo), { strict: opts.strict !== false });
  const end = p.stateAt(n);
  const at = (state, a) => state[S(a) - p.lo];
  const sched = new Map();
  let prev = at(p.stateAt(0), 0xfe96a);
  for (const [site] of STEPS) {
    if (site === 0x176b5) break; // swap_wait: counted by ticksElapsed
    const v = at(p.stateAt(segmentOf(p, site)), 0xfe96a);
    sched.set(site, (v - prev) & 0xff);
    prev = v;
  }
  for (const site of opts.early || []) {
    const i = STEPS.findIndex((s) => s[0] === site);
    const next = STEPS[i + 1][0];
    sched.set(site, sched.get(site) + sched.get(next));
    sched.set(next, 0);
  }
  const events = passNo === undefined ? [] : JSON.parse(fs.readFileSync(SM, 'utf8')).filter((e) => e.pass === passNo);
  const env = strictEnv();
  env.timing = {
    ticksBefore: (_, site) => sched.get(site) || 0,
    ticksElapsed: (gg) => Math.max(0, at(end, 0xfe96d) - gg.b(0xfe96a)),
  };
  let pending = events.map(({ ax, bx, cx, dx }) => ({ ax, bx, cx, dx }));
  env.input = { takeMouseEvents: () => { const e = pending; pending = []; return e; } };
  env.video.framePixels = (x, y, w, h) => {
    const dst = g.m.u32(S(0x1a4200)) + 0x12;
    return end.slice(dst - p.lo, dst - p.lo + w * h);
  };
  env.audio = referenceAudio();
  g.env = env;
  installDigDriver(g);
  if (perturb) perturb(g);
  const r = runPass(g);
  return { r, g, d: diffMemory(g.m, end, segmentExclusions(), p.lo) };
}

const show = (d) => d.runs.slice(0, 10).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');

for (const [name, passNo] of [['p200'], ['p400'], ['../scenarios/select_move/seg_230', 230]]) {
  test(`whole pass ${name}: runPass reproduces the next loop head`, async () => {
    const { r, d } = await wholePass(name, passNo);
    assert.equal(r, 'continue');
    assert.equal(d.count, 0, `differing bytes ${d.count}: ${show(d)}`);
  });
}

// Passes that still reach untranslated original code: they must stop exactly there.
for (const [name, passNo, where] of [['../scenarios/select_move/seg_200', 200, 0x9979f],
  ['../scenarios/select_move/seg_205', 205, 0x9979f]]) {
  test(`whole pass ${name} stops at the untranslated path 0x${where.toString(16)}`, async () => {
    await assert.rejects(wholePass(name, passNo), new RegExp(`unsupported original code path at 0x${where.toString(16)}:`));
  });
}

// select_move pass 205 with the computer player turn skipped (non-strict): everything else of
// the pass is reproduced. The 70 Hz tick inside the check_hotspots segment arrived before the
// speech start read the counter 0xf3f13 (as in the control.test.js segment case). What remains:
// 0x14382c, written by the skipped turn (FUN_00099740 0x99859 / FUN_0009bc5c), and five bytes of
// the Miles mixer's periodic work at 0x144f78..0x144f7f (driver state outside SOUND_ISR_RANGES).
const S205 = ['../scenarios/select_move/seg_205', 205];
const addrsOf = (d) => {
  const out = [];
  for (const [a, k] of d.runs) for (let i = 0; i < k; i++) out.push(a + i);
  return out;
};
// The same for pass 200 (selection; the speech start there finds the channel busy): only the
// computer player's byte remains.
for (const [pass, mixerBytes] of [[S205, 5], [['../scenarios/select_move/seg_200', 200], 0]]) {
  test(`whole pass select_move ${pass[1]} without the computer player turn differs only in its byte and the mixer`, async () => {
    const { r, g, d } = await wholePass(...pass, null, { strict: false, early: [0x15193] });
    assert.equal(r, 'continue');
    assert.deepEqual(g.recoveries.map((x) => x.split(':')[0]), ['unsupported original code path at 0x9979f']);
    const a = addrsOf(d);
    const mixer = a.filter((x) => x >= S(0x144f78) && x < S(0x144f80));
    assert.equal(mixer.length, mixerBytes, 'Miles mixer bytes');
    assert.deepEqual(a.filter((x) => !mixer.includes(x)).map((x) => (x - 0x1fe000).toString(16)), ['14382c']);
  });
}

test('negative control: without the early tick the speech start time 0x129dac differs in pass 205', async () => {
  const { g, d } = await wholePass(...S205, null, { strict: false });
  assert.equal(g.recoveries.length, 1);
  assert.ok(addrsOf(d).includes(S(0x129dac)), 'speech start time not affected');
});

test('negative control: a perturbed RNG state at the loop head is detected', async () => {
  const { d } = await wholePass('p200', undefined, (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 0x100));
  assert.ok(d.count > 2, `only ${d.count} bytes differ`);
});
