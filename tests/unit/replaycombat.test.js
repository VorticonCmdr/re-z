// Trajectory checks on the combat scenario (docs/evidence/scenarios/combat.json): level 1, the
// player selects unit 0's squad (passes 196..201), scrolls with a click into the radar (pass
// 203, FUN_0006735b; radar_scroll glides the view to (176, 148)) and orders a move just south
// of the team-1 squad of unit 16 (passes 228..231, map (440, 360)). Recorded with
// tools/dosbox/capture_run.py: the 70 Hz counter, the slot-2 accumulator and the HSAMPLE
// states at every main-loop step and at the in-step counter reads of INNER_POINTS
// (tests/unit/replay.js), dumps every 10 passes.
//   combat2400: passes 0..700 of one run (the capture was cut at 780 by a host crash; its
//     index holds the 700 flushed passes), the selection, the radar scroll, the order, the
//     walk west and north.
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRun, replayRun } from './replay.js';
import { S } from '../../src/game/memory.js';

const A = loadRun('combat2400');
const UNIT0 = S(0x162e54);
const u8 = (r, b, a) => b[a - r.lo];
const u16 = (r, b, a) => b[a - r.lo] | (b[a - r.lo + 1] << 8);

// Two 70 Hz ticks of combat2400 fell inside a step between a counter read and the next
// recorded stop, at reads that had no stop in this capture (0x2cf42 and 0x2cff0 joined
// INNER_POINTS after it): pass 203, between the speech start's read 0x2cee9 (recorded) and
// its phrase counter reset 0x2cf42: [0x129db3] one higher in the port until the next reset
// (loop heads 205..230); pass 539, between the panel clock 0x36b1f and the face's read of
// that counter 0x2cff0: the face frame [0x129dc3] / [0x129dcd] one phrase step behind and the
// portrait drawn from it (loop head 540).
const PHRASE = S(0x129db3);
const LATE_PHRASE = new Set([205, 210, 220, 230]);
const FACE = new Set([S(0x129dc3), S(0x129dc4), S(0x129dcd), S(0x129dce)]);
const PORTRAIT = [0x79ffc2, 0x7a0e00]; // panel portrait in the heap (live), loop head 540
const FACE_540 = 4218; // differing bytes at loop head 540 (all face / portrait)

function movedTicks(run, moves) {
  const schedule = run.schedule.map((p) => p.slice());
  for (const [p, afterSite, site] of moves) {
    const st = schedule[p];
    const i = st.findIndex(([a]) => a === afterSite);
    assert.ok(i >= 0, `pass ${p}: no stop at ${afterSite}`);
    st.splice(i + 1, 0, [site, st[i + 1][1]]); // the tick count of the next stop, before it
  }
  return { ...run, schedule };
}

test('combat2400: strict replay of 700 passes equals the original at 72 checkpoints except the classified in-step ticks', async () => {
  const { results, stopped } = await replayRun(A);
  assert.equal(stopped, false, JSON.stringify(results.find((r) => r.stop)));
  assert.equal(results.length, 72);
  for (const r of results) {
    const k = r.checkpoint;
    if (LATE_PHRASE.has(k)) {
      assert.deepEqual(r.first.map(([a]) => a), [PHRASE], `loop head ${k}`);
      const [, port, orig] = r.first[0];
      assert.equal(port, orig + 1, `loop head ${k}: one tick more in the port`);
    } else if (k === 540) {
      assert.equal(r.count, FACE_540);
      for (const [a] of r.first) assert.ok(FACE.has(a) || (a >= PORTRAIT[0] && a < PORTRAIT[1]), a.toString(16));
    } else {
      assert.equal(r.count, 0, `loop head ${k}: ${JSON.stringify(r.first)}`);
    }
  }
});

test('combat2400: with the two ticks at the counter reads they preceded every checkpoint is exact', async () => {
  const run = movedTicks(A, [[203, '0x2cee9', '0x2cf42'], [539, '0x36b1f', '0x2cff0']]);
  const { results, stopped } = await replayRun(run);
  assert.equal(stopped, false);
  for (const r of results) assert.equal(r.count, 0, `loop head ${r.checkpoint}: ${JSON.stringify(r.first)}`);
});

test('combat2400: the recorded ticks sit inside those steps (schedule)', () => {
  const ticks = (p, site) => A.schedule[p].find(([a]) => a === site)[1][0];
  const after = (p, site) => {
    const st = A.schedule[p];
    return st[st.findIndex(([a]) => a === site) + 1][1][0];
  };
  assert.equal(after(203, '0x2cee9'), ticks(203, '0x2cee9') + 1, 'pass 203: a tick after the read 0x2cee9');
  assert.equal(after(539, '0x36b1f'), ticks(539, '0x36b1f') + 1, 'pass 539: a tick after 0x36b1f');
});

test('combat2400: the original scrolled with the radar and took the order (dumps, watch.json)', () => {
  const watch = JSON.parse(fs.readFileSync(path.join(A.dir, 'watch.json'), 'utf8'));
  assert.deepEqual(watch.filter(([, a]) => a === '0x6735b').map(([p]) => p), [203], 'radar handler once, pass 203');
  assert.deepEqual(watch.filter(([, a]) => a === '0x73008').map(([p]) => p), [230], 'move order FUN_00073008, pass 230');
  const d199 = A.dump(199), d230 = A.dump(230), d240 = A.dump(240);
  assert.deepEqual([u16(A, d199, S(0xf3f60)), u16(A, d199, S(0xf3f64))], [208, 924], 'start view');
  assert.deepEqual([u16(A, d230, S(0xf3f60)), u16(A, d230, S(0xf3f64))], [176, 148], 'radar target reached');
  assert.equal(u16(A, d230, S(0xf3ce1)), 1, 'unit 0 still selected after the radar click');
  assert.deepEqual([u16(A, d240, S(0x1857a4) + 0x2c), u16(A, d240, S(0x1857a4) + 0x2e)], [440, 360], 'group target');
  assert.equal(u8(A, d240, UNIT0 + 0x35), 2, 'unit 0 walks');
});

// (the view still moves: with the selection it glides towards the selected squad, as in
// fight700, (196, 848) here)
test('negative control: without the radar click (events of passes 202..204) the view stays near the squad', async () => {
  const run = { ...A, events: A.events.filter((e) => e.pass < 202 || e.pass > 204) };
  let view = null;
  await replayRun(run, {
    strict: false,
    last: 210,
    checkAt: (k) => k === 210,
    onCheckpoint: (k, d, g) => { view = [g.w(0xf3f60), g.w(0xf3f64)]; },
  });
  assert.deepEqual(view, [196, 848]);
});

// combat880: the same scenario in another run, recorded from the loop head of game pass 880
// (index.json start_pass; capture_run.py START: the first 880 passes ran with only the
// loop-head breakpoint). The squad meets the team-1 jeep (unit 11, type 0x22): the soldiers
// fire (state 5, FUN_0007444c) and unit 0 throws grenades (state 0x31, projectiles), the jeep's
// machine gun (0x5815b / 0x583b0) kills unit 2 (bullet hits 0x5a3f4, damage FUN_00085344,
// death FUN_000604cc at relative pass 98), the jeep is destroyed (114: wreck object, burning
// pieces) and unit 0 dies (116).
const B = loadRun('combat880');
const unit = (i) => UNIT0 + i * 0xb8;
const dead = (r, b, i) => !(u8(r, b, unit(i) + 0x31) & 4);

test('combat880: strict replay of 600 passes equals the original at all 60 checkpoints (no classified bytes)', async () => {
  assert.equal(B.index.start_pass, 880);
  assert.equal(B.schedule.length, 600);
  const { results, stopped } = await replayRun(B);
  assert.equal(stopped, false, JSON.stringify(results.find((r) => r.stop)));
  assert.equal(results.length, 60);
  for (const r of results) assert.equal(r.count, 0, `loop head ${r.checkpoint}: ${JSON.stringify(r.first)}`);
});

test('combat880: the original damaged and killed units (dumps, watch.json)', () => {
  const watch = JSON.parse(fs.readFileSync(path.join(B.dir, 'watch.json'), 'utf8'));
  const at = (a) => watch.filter(([, b]) => b === a).map(([p]) => p);
  assert.deepEqual(at('0x604cc').slice(0, 3), [98, 114, 116], 'three deaths');
  assert.ok(at('0x5a3f4').length >= 10, 'bullets hit units');
  assert.ok(at('0x85344').length >= 10, 'damage FUN_00085344');
  const d90 = B.dump(90), d100 = B.dump(100), d110 = B.dump(110), d120 = B.dump(120);
  // unit 2: hit points 30 -> 14 (two rifle hits of 0xf less the clamp) then dead
  assert.equal(u8(B, d90, unit(2) + 0x3a), 14);
  assert.ok(!dead(B, d90, 2) && dead(B, d100, 2));
  assert.equal(u8(B, d100, unit(2) + 0x30), 0xff, 'no sprite type after death');
  // unit 0 threw grenades (+0x95: 8 at the start)
  assert.equal(u8(B, B.start, unit(0) + 0x95), 8);
  assert.ok(u8(B, d110, unit(0) + 0x95) < 8);
  assert.ok(!dead(B, d110, 0) && dead(B, d120, 0));
  // the jeep: the stat record's health word +8 50 -> below 0, destroyed, the record freed
  const u32 = (b, a) => (u16(B, b, a) | (u16(B, b, a + 2) << 16)) >>> 0;
  const rec = u32(B.start, unit(11) + 8);
  assert.equal(u16(B, B.start, rec + 8), 50);
  assert.ok(!dead(B, d110, 11) && dead(B, d120, 11));
  assert.ok(u16(B, d120, rec + 8) & 0x8000, 'health below 0');
  assert.equal(u16(B, d120, rec), 0xffff, 'stat record freed');
});

test('negative control (combat880): unit 2 with one more hit point at loop head 90 survives past 100', async () => {
  let alive = null;
  await replayRun(B, {
    last: 100,
    checkAt: (k) => k === 90 || k === 100,
    onCheckpoint: (k, d, g) => {
      if (k === 90) g.m.w8(unit(2) + 0x3a, g.m.u8(unit(2) + 0x3a) + 16);
      else alive = (g.m.u8(unit(2) + 0x31) & 4) !== 0;
    },
  });
  assert.equal(alive, true);
});

test('negative control (combat880): without its grenades unit 0 does not throw (loop head 70 differs)', async () => {
  const start = B.start.slice();
  start[unit(0) + 0x95 - B.lo] = 0;
  const { results } = await replayRun({ ...B, start }, { strict: false, last: 70, checkAt: (k) => k === 70 });
  assert.ok(results.find((r) => r.checkpoint === 70).count > 10);
});
