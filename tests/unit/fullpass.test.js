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

async function wholePass(name, passNo, perturb) {
  const p = loadPass(name);
  const n = p.index.segments.length;
  const g = new Game(await memoryFrom(p.stateAt(0), p.lo), { strict: true });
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
  return { r, d: diffMemory(g.m, end, segmentExclusions(), p.lo) };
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
  ['../scenarios/select_move/seg_205', 205, 0x19539]]) {
  test(`whole pass ${name} stops at the untranslated path 0x${where.toString(16)}`, async () => {
    await assert.rejects(wholePass(name, passNo), new RegExp(`unsupported original code path at 0x${where.toString(16)}:`));
  });
}

test('negative control: a perturbed RNG state at the loop head is detected', async () => {
  const { d } = await wholePass('p200', undefined, (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 0x100));
  assert.ok(d.count > 2, `only ${d.count} bytes differ`);
});
