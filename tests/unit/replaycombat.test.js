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
