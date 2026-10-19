// Idle level 1 (scenario idle_long, docs/evidence/scenarios/idle_long.json): whole main-loop
// passes from one loop-head dump to the next (tick<k>.mem = live 0x2ce000.., low<k>.bin =
// linear 0..0x10000), strict, all ticks of the pass at swap_wait (ticks from the next dump's
// 0xfe96d), reference Miles environment. The compared range is the whole dump minus the
// standard segment exclusions (stack, sound ISR, timer ISR counters).
// Paths covered (from instrumented runs of these pairs):
//   86: idle animation starters 0x6288d and 0x628dd (table 0x1395eb, row 2 = group +0x41);
//   88, 89: states 0x22 (FUN_0006200e) and 0x26 (FUN_00062116) incl. FUN_0006149e's
//           nearest-enemy scan (its 0xf3e99 store is rewritten later in the pass);
//   98: the order step in the pass the route graph rebuild completes ([0x1f21bd]):
//       FUN_0007b659 for all 20 units (no group order pending);
//   144: a due computer-player queue entry (FUN_000966c1, command 1) -> route planner with
//        the smoothing FUN_0004bc51 (line costs FUN_00027b7c / 27bce / 27cd9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { diffMemory } from './calls.js';
import { segmentExclusions } from './segment.js';
import { buildMemory } from '../../src/game/image.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import '../../src/game/subsys/index.js';
import { runPass } from '../../src/game/pass.js';
import { referenceAudio, installDigDriver } from '../../src/game/ail.js';

const DIR = path.join(DATA_ROOT, 'local/captures/scenarios/idle_long');
const LO = 0x2ce000;
function read(name) {
  const p = path.join(DIR, name);
  if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing capture ${p} (tools/dosbox/capture_scenario.py idle_long)`);
  return new Uint8Array(fs.readFileSync(p));
}

async function pass(k, { perturb, strict = true } = {}) {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(0, read(`low${k}.bin`));
  mem.set(LO, read(`tick${k}.mem`));
  const exp = read(`tick${k + 1}.mem`);
  const g = new Game(mem, { strict });
  g.env = {
    timing: { ticksBefore: () => 0, ticksElapsed: (gg) => Math.max(0, exp[S(0xfe96d) - LO] - gg.b(0xfe96a)) },
    input: { takeMouseEvents: () => [] },
    audio: referenceAudio(),
    video: { setDac() {}, framePixels: (x, y, w, h) => { const d = g.m.u32(S(0x1a4200)) + 0x12 - LO; return exp.slice(d, d + w * h); } },
  };
  installDigDriver(g);
  if (perturb) perturb(g);
  const r = runPass(g);
  return { r, g, d: diffMemory(g.m, exp, segmentExclusions(), LO) };
}

const show = (d) => d.runs.slice(0, 10).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
const GROUP = (i) => 0x1857a4 + i * 0x48;
const unitState = (g, u) => g.b(0x162e54 + u * 0xb8 + 0x35);

for (const k of [86, 88, 89, 98, 144]) {
  test(`idle_long whole pass ${k} -> ${k + 1} byte-exact (strict)`, async () => {
    const { r, d } = await pass(k);
    assert.equal(r, 'continue');
    assert.equal(d.count, 0, `differing bytes ${d.count}: ${show(d)}`);
  });
}

test('idle_long pass 86 starts the idle animations (state 0x2a -> +0x85 0x22 / 0x26)', async () => {
  const { g } = await pass(86);
  const started = [];
  for (let u = 0; u < 0xf0; u++) if (unitState(g, u) === 0x2a) started.push(g.b(0x162e54 + u * 0xb8 + 0x85));
  assert.deepEqual(started.sort(), [0x22, 0x26]);
});

test('negative control: another starter row (group +0x41 = 4) is detected', async () => {
  const { d } = await pass(86, { perturb: (g) => { for (const i of [0, 1, 2, 120, 121, 122]) g.setb(GROUP(i) + 0x41, 4); } });
  assert.ok(d.count > 6, `only ${d.count} differing bytes`);
});

test('negative control: a holding group (+9 bit 0) ends the idle states early', async () => {
  const { d } = await pass(89, {
    perturb: (g) => {
      for (let u = 0; u < 0xf0; u++) {
        const st = unitState(g, u);
        if (st === 0x22 || st === 0x26) { const a = GROUP(g.b(0x162e54 + u * 0xb8 + 0x5d)) + 9; g.setb(a, g.b(a) | 1); }
      }
    },
  });
  assert.ok(d.count > 2, `only ${d.count} differing bytes`);
});

test('negative control: a pending group order is taken over in the route-graph pass 98', async () => {
  const { d } = await pass(98, { strict: false, perturb: (g) => { g.setb(GROUP(0) + 0x3a, 1); } });
  assert.ok(d.count > 1, `only ${d.count} differing bytes`);
});

// FUN_000966c1 quirk: [0xf3e13] (and so the leader's +0x54) comes from the copy at 0xd0c74
function dueEntry(g) {
  for (let i = 0; i < 0xf0; i++) {
    const e = 0xd6a68 + i * 0x10;
    if (g.b(e + 0xe) !== 0xff && g.d(e) === 0) return i;
  }
  throw new Error('no queue entry due');
}

test('idle_long pass 144: the extra word of a due queue entry comes from the copy (0xd0c74)', async () => {
  let i;
  const main = await pass(144, { perturb: (g) => { i = dueEntry(g); g.setw(0xd6a68 + i * 0x10 + 0xc, 0x1234); } });
  assert.equal(main.d.count, 2, 'only the perturbed word of the main entry differs');
  const copy = await pass(144, { perturb: (g) => { g.setw(0xd0c74 + dueEntry(g) * 0x10 + 0xc, 0x1234); } });
  assert.ok(copy.d.count > 2, `the copy's word must reach the order: ${copy.d.count}`);
});

test('negative control: pass 144 without the route smoothing ([0x135211] = 1) is detected', async () => {
  const { d } = await pass(144, { perturb: (g) => g.setb(0x135211, 1) });
  assert.ok(d.count > 1, `only ${d.count} differing bytes`);
});
