// Trajectory check on run capture r500 (500 passes of idle level 1, same capture tool as r260;
// it predates the slot-2 accumulator recording). The strict replay of passes 0..449 (the
// first fight, from pass 451, is checked separately at the end of this file) equals the
// original at every one of the 45 checkpoint loop heads except a classified set of bytes with
// exact counts:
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
import { loadRun, replayRun, exclusionMask } from './replay.js';
import { replayExclusions } from './segment.js';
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

// Passes 451..500: the original's first fight. In pass 451 group 1 (team 0) takes the order-0xc
// fire path 0x7a95f at a critter (watch.json), units 3 and 4 shoot (state 0x14, bullet
// records 0 and 1 with shooters 3 / 4 stay in the table after they end), the critter dies and
// leaves burning debris and smoke; 0x61fae (salute) in passes 462..465. The strict replay runs
// through all of it and every game byte of the checkpoints 460..500 equals the original
// (units, groups, bullets, critters, particles, explosions, RNG). Besides the clocks above
// (speech clock; the panel clock one tick late at loop head 470 as at 250 / 370) the only
// differences are sound: which channel a sample gets depends on whether the rifle shot (sample
// 0x1b, priority 0x3c) is still playing, i.e. on the DMA clock (host time, see the Miles
// notes): in the original the shot had ended and the critter's death samples (7, 0x73,
// priority 10) took channels 0 and 1. These bytes are classified: the two HSAMPLE records
// 0x84c038.. (status, position, volume tables), the mixer statics S(0x144f74..0x144f8c), the
// channel table S(0x1e47ac..) and the channel flag S(0x10cc06), with exact counts.
const COMBAT = { 460: 988, 470: 4, 480: 3, 490: 7, 500: 787 };
const SOUND = [[0x84c038, 0x84c038 + 2 * 0x894], [S(0x144f74), S(0x144f8c)], [S(0x1e47ac), S(0x1e47c4)], [S(0x10cc06), S(0x10cc0a)]];
const inSound = (a) => SOUND.some(([lo, hi]) => a >= lo && a < hi);

function fullDiff(g, expected, mask) {
  const su = g.m.u32(S(0x1a4200)) + 0x12;
  const out = [];
  for (let a = run.lo; a < run.hi; a++) {
    if (mask[a - run.lo] || (a >= su && a < su + 256)) continue;
    if (g.m.u8(a) !== expected[a - run.lo]) out.push(a);
  }
  return out;
}

test('r500: strict replay through the first fight (passes 451..500): game state exact, sound classified', async () => {
  const mask = exclusionMask(run.lo, run.hi, replayExclusions());
  const seen = new Map();
  let control = null;
  const { stopped, results } = await replayRun(run, {
    last: 500,
    checkAt: (k) => k > LAST,
    onCheckpoint: (k, d, g) => {
      const exp = run.dump(k);
      seen.set(k, fullDiff(g, exp, mask));
      if (k === 460) {
        // negative control: the bullet table of loop head 450 (before the shots) as expectation
        const e2 = exp.slice();
        const b = S(0x17fd54) - run.lo;
        e2.set(run.dump(450).subarray(b, b + 200 * 0x1c), b);
        control = fullDiff(g, e2, mask).filter((a) => !inSound(a) && a !== SPEECH_CLOCK);
      }
    },
  });
  assert.equal(stopped, false, JSON.stringify(results.find((r) => r.stop)));
  assert.deepEqual([...seen.keys()], [460, 470, 480, 490, 500]);
  for (const [k, list] of seen) {
    const other = list.filter((a) => !inSound(a)).sort((a, b) => a - b);
    const want = k === 470 ? [PANEL_CLOCK, SPEECH_CLOCK].sort((a, b) => a - b) : [SPEECH_CLOCK];
    assert.deepEqual(other, want, `loop head ${k}: unclassified ${other.map((a) => a.toString(16))}`);
    assert.equal(list.length, COMBAT[k], `loop head ${k}: differing bytes`);
  }
  const bullets = run.dump(460).subarray(S(0x17fd54) - run.lo);
  assert.deepEqual([bullets[0xd], bullets[0x1c + 0xd]], [3, 4], 'the original fired: shooters 3 and 4');
  assert.ok(control.length > 20 && control.every((a) => a >= S(0x17fd54) && a < S(0x17fd54) + 0x38), 'control: the bullet records are compared');
});
