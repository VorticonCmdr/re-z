// Trajectory check on run capture r500 (500 passes of idle level 1, same capture tool as r260;
// it predates the slot-2 accumulator recording). The strict replay runs passes 0..449 (the
// original takes the order-0xc fire path 0x7a95f, not ported yet, in pass 451 and so does the
// port) and every one of the 45 checkpoint loop heads equals the original except a classified
// set of bytes with exact counts:
//  - S(0x129dac), the speech clock (FUN_0002cebe copies [0xf3f13] at 0x2cee9), from pass 6 on,
//    and S(0x10cbfe) at loop heads 250 and 370 (FUN_00036b19 copies [0x10cbfa] at 0x36b1f):
//    70 Hz ticks that fire inside step 0x170a2 (FUN_00036b19) before those reads. The run
//    records the tick only at the next stop (0x17114), so the port takes it after the step.
//  - Loop heads 20, 270, 360: a sample still playing in the port (HSAMPLE status 4, position,
//    mixer statics [0x144f74] / [0x144f78]) that the original had finished: the sound card's DMA
//    clock, which follows host time in the captures (docs/re/NOTES.md, Miles timer).
// Before the targeting fix (cone-modified AX in the scan distance) loop head 190 differed in
// the line-of-sight scratch and unit 10 diverged from pass ~245.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRun, replayRun } from './replay.js';
import { S } from '../../src/game/memory.js';
import { gameFile } from './fixtures.js';
import { buildMemory } from '../../src/game/image.js';
import { Game } from '../../src/game/core.js';
import { findCritter } from '../../src/game/subsys/targeting.js';

const run = loadRun('r500');
const LAST = 450;

const SPEECH_CLOCK = S(0x129dac);
const PANEL_CLOCK = S(0x10cbfe);
const SAMPLE0 = [0x84c03c, 0x84c050, 0x84c051]; // HSAMPLE 0: status, position (bytes 0, 1)
const SAMPLE1 = [0x84c8d0, 0x84c8e4, 0x84c8e5]; // HSAMPLE 1
const MIX74 = S(0x144f74);
const MIX79 = S(0x144f79);
function expectedDiff(k, movedTicks) {
  const e = movedTicks ? [] : [SPEECH_CLOCK];
  if (!movedTicks && (k === 250 || k === 370)) e.push(PANEL_CLOCK);
  if (k === 20 || k === 360) e.push(MIX79, ...SAMPLE0);
  if (k === 270) e.push(MIX74, MIX79, ...SAMPLE0, ...SAMPLE1);
  return e.sort((a, b) => a - b);
}

// ticks recorded at 0x17114 moved to before step 0x170a2 in the given passes
function moveTicks(passes) {
  return (env) => {
    let pass = 0;
    const t = env.timing.ticksBefore;
    env.timing.ticksBefore = (g, site) => {
      let n = t(g, site);
      if (passes.has(pass) && site === 0x170a2) n++;
      if (passes.has(pass) && site === 0x17114) n--;
      if (site === 0x14741) pass++;
      return n;
    };
  };
}

test('r500: strict replay to pass 449 equals the original at 45 checkpoints except the classified bytes', async () => {
  const { results, stopped } = await replayRun(run, { last: LAST });
  assert.equal(stopped, false, JSON.stringify(results.find((r) => r.stop)));
  assert.equal(results.length, 45);
  for (const r of results) {
    const got = r.first.map(([a]) => a).sort((a, b) => a - b);
    assert.deepEqual(got, expectedDiff(r.checkpoint, false), `loop head ${r.checkpoint}: ${JSON.stringify(r.first)}`);
    assert.equal(r.count, got.length);
    for (const [a, port, orig] of r.first) {
      if (a === SPEECH_CLOCK || a === PANEL_CLOCK) assert.equal(port + 1, orig, 'one tick later in the port');
    }
  }
});

test('r500: the ticks of passes 6, 249, 369 taken before step 0x170a2 make the clock copies exact', async () => {
  const { results } = await replayRun(run, { last: LAST, wrapEnv: moveTicks(new Set([6, 249, 369])) });
  for (const r of results) {
    assert.deepEqual(r.first.map(([a]) => a).sort((a, b) => a - b), expectedDiff(r.checkpoint, true), `loop head ${r.checkpoint}`);
  }
});

test('negative control: the in-step tick of pass 99 fired after the read at 0x36b1f', async () => {
  const { results } = await replayRun(run, { last: 100, checkAt: (k) => k === 100, wrapEnv: moveTicks(new Set([99])) });
  const got = results[0].first.map(([a]) => a).sort((a, b) => a - b);
  assert.deepEqual(got, [PANEL_CLOCK, SPEECH_CLOCK].sort((a, b) => a - b));
});

// Quirk of the target scans (0x7793d / 0x777cf / 0x77b3d): the distance squares the low byte of
// AX SAR 3 where AX is the dx the cone test left (|dx| for the variants at 0x7799a / 0x779af,
// -dx at 0x779d9). A critter 4 px left of and 8 px above the unit, cone A (direction 0):
// (|-4| >> 3)^2 + (-8 >> 3)^2 = 1 -> sqrt table 1; with the raw dx: (-1)^2 + 1 = 2 -> 2.
test('findCritter: the distance uses the cone-modified dx', async () => {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(run.lo, run.start);
  const g = new Game(mem, { strict: true });
  const m = g.m;
  const ebp = S(0x162e54); // unit 0
  m.w8(ebp + 0x87, m.u8(ebp + 0x87) & ~0x10);
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) & ~0x20);
  m.w8(ebp + 0x39, 0); // facing 0, AL = 0: direction 0 (cone A)
  g.setb(0xfe980, 0);
  const x = m.u16(ebp + 0x2c), y = m.u16(ebp + 0x2e);
  const crit = S(0x182f54); // critter 0
  m.w16(crit, x - 4);
  m.w16(crit + 2, y - 8);
  for (const o of [0x35, 0x36, 0x3d]) m.w8(crit + o, 0);
  m.fill(S(0x1b9ff0), 0x100, 0);
  const sec = m.u8(ebp + 0x38);
  m.w8(S(0x1b9ff0) + sec, 1);
  m.w8(S(0x1b7ff0) + sec * 32, 0);
  const sqrt = g.d(0xf4028);
  assert.deepEqual([m.u8(sqrt + 1), m.u8(sqrt + 2)], [1, 2]);
  const r = findCritter(g, ebp, 0);
  assert.equal(r.dh, 0, 'critter 0 found (line of sight clear)');
  assert.equal(r.dl, 1);
  // negative control: cone C (direction 2) keeps dx; a critter 8 px right and 4 px above
  // gives (8 >> 3)^2 + (-4 >> 3)^2 = 2 -> 2
  m.w8(ebp + 0x39, 2);
  m.w16(crit, x + 8);
  m.w16(crit + 2, y - 4);
  const r2 = findCritter(g, ebp, 0);
  assert.equal(r2.dh, 0);
  assert.equal(r2.dl, 2);
});
