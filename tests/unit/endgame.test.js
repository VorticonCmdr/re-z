// Winning and losing a level against the in-game Unicorn oracle [oracle] (tests/unit/endgame.js,
// docs/evidence/levels.md "Win and lose"). From level 1's first main-loop head (set up from the
// level_load capture entry, tests/unit/levels.js) with one poke, the port runs strictly in a
// Session (4 ticks per pass, no input) and is compared with the original run by
// tools/oracle/emu_m2.py --ingame --swapticks 4 from the same state (fixtures
// local/captures/oracle/endgame/*.emu.bin, sha256 in meta.json):
//   win1: unit 0 (team 0) put on fort 2's cells: the fort is taken (FUN_000781f5 ->
//     FUN_00012935), the fort sequence runs 0xaa steps (team 1 dies, cheers, the units in the
//     fort area are sent away, explosions, debris, an object destroyed), JMP 0x1a3a5, the results
//     screen (Enter), the next level's set-up: level 2's first loop head;
//   lose1: unit 10 (team 1) on fort 1 with the player's gun (unit 9) taken out: the boo (team 0's
//     units give up), JMP 0x1a3a5, the mission report (R: retry), level 1 again;
//   quit1: a running own-fort sequence at step 0xa8: the mission report with Q: code 0x2e at the
//     new-game loop head 0x13ae4.
// Every byte of live 0x21f000..0x860000 is compared; the differing bytes are counted per
// environment class (tests/unit/levels.js INGAME_CLASSES) and asserted exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { levelSetupFromCapture, classifyIngame, INGAME_CLASSES } from './levels.js';
import { endgameSession, applyPokes, runLevelEnd } from './endgame.js';
import { levelEndFrames } from '../../src/game/levelend.js';

const NAMES = Object.keys(INGAME_CLASSES);
const DIR = path.join(DATA_ROOT, 'local/captures/oracle/endgame');

function oracle(name) {
  const file = path.join(DIR, `${name}.emu.bin`);
  if (!fs.existsSync(file) || !fs.existsSync(path.join(DIR, 'meta.json'))) {
    throw new Error(`SETUP FAILURE: missing oracle fixture ${file} (docs/evidence/levels.md, "Win and lose")`);
  }
  const buf = fs.readFileSync(file);
  const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'meta.json'), 'utf8'));
  if (crypto.createHash('sha256').update(buf).digest('hex') !== meta.files[name]) throw new Error(`SETUP FAILURE: ${file} checksum mismatch`);
  return new Uint8Array(buf);
}

function check(mem, name, counts) {
  const r = classifyIngame(mem, oracle(name), NAMES);
  if (process.env.ENDGAME_PRINT) console.log(name, JSON.stringify(NAMES.map((k) => r.counts[k])));
  assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${name}: ${r.rest.length} unclassified differing bytes`);
  if (counts) assert.deepEqual(NAMES.map((k) => r.counts[k]), counts, name);
  return r;
}

// runs the level with `pokes` until the level ends (at most `max` passes); `snaps`: pass -> fn(mem)
// at that loop head (before the pass); `perturb(g)` after the pokes
async function play(pokes, max, snaps = {}, perturb, level = 1) {
  const { c, error } = await levelSetupFromCapture(level);
  if (error) throw error;
  const s = await endgameSession(c);
  applyPokes(s.g, pokes);
  if (perturb) perturb(s.g);
  for (let p = 0; p < max; p++) {
    if (snaps[p]) snaps[p](s.g.m.u8a);
    s.addTicks(4);
    if (s.pass() === 'levelend') return { s, passes: p + 1 };
  }
  return { s, passes: null };
}

const WIN1 = '162e80=1f0:2,162e82=c0:2'; // unit 0 at (496, 192): fort 2's cell (31, 12)
const LOSE1 = '1635b0=1f0:2,1635b2=450:2,1634fd=0'; // unit 10 at (496, 1104), unit 9 inactive
// fort 1's sequence at step 0xa8 (owner team 1): [0xf3f68] = 1, fort 1 taken ([0x10d43d] = 2)
const QUIT1 = '10d4d4=a8:4,10d4d8=1:4,10d4dc=1,f3f68=1:4,fe933=1,10d441=1:4,10d43d=2';

// no active unit of team 1 (units 10 and 19's +0x31 bit 2 and the squads' leaders cleared): check_movable
// (0x1a286) gives team 1's fort to team 4 (fort 2, EAX = 4), the sequence runs and level 2 follows;
// the debris blasts a rock face (FUN_00044288) and damages a building (FUN_0003f7cb)
const CM1 = '1635b5=1,1637dd=1,163a05=1,163c2d=1';

// a flag capture by the computer's soldier: territory 6 (flag cell (12, 65)) is owned by the local
// team 0, unit 10 (team 1) stands on its flag: FUN_00078390 captures it in pass 0 (owner, zone maps,
// salute) and the local player's loss message (FUN_00046364: sample 8) plays
const FLAG1 = '17df44=0,1635b0=c0:2,1635b2=410:2';

// the computer player's planning block forced at pass 0 ([0x14382c] = 0) with territory 1 flagged 0xc0
// (bit 0x40: only a unit with a group strength may enter): FUN_00097ac6 reaches FUN_00078d2a (0x97aeb)
const CPU1 = '14382c=0:4,17debe=c0';

// planning forced at pass 0 with the CPU's only territory (1, its fort) given to team 0: the CPU
// groups have no own territory (FUN_0009b988 towards territory -1 reads the real-mode low memory;
// gates 0x9b2ec / 0x9a153)
const NT1 = '14382c=0:4,17deae=0';

// FUN_0009b671 / FUN_0009b6c2 (reinforce a territory): unit 0 (team 0) stands in the neutral territory 4
// (+0xa = 0x40 >= +0xc) and is put on the CPU's target list (0x1fb3b0) at the call, as the oracle's
// '@9b671#1:poke:1fb134=1:4,1fb3b0=0,1fb3b1=ff' event does: FUN_0009bb7a, 9b88c / 9b8ec, 9b721 and 9b7d9 run
// (9b798 / 9b988 are not reached: [static] only)
const RF1 = '14382c=0:4,162e80=190:2,162e82=208:2,17df0a=40:2';
const RF1_HOOK = (g) => {
  let done = false;
  g.markHook = (a) => { if (a === 0x99baa && !done) { done = true; applyPokes(g, '1fb134=1:4,1fb3b0=0,1fb3b1=ff'); } };
};

// the results screen's score and rank: level 4 with the fort sequence at its last step and 9 kills, 3 losses
// and 500 s of level time poked; the score (FUN_0008a2d6: 4000 + (9 - 3) * (par << 8) / 500 >> 8 = 0xfa8) and
// the rank (FUN_0008a252: 50) are in the memory the next level's start leaves
const SCORE4 = '10d4d4=a8:4,10d4d8=0:4,10d4dc=2,f3f68=1:4,fe933=2,10d441=0:4,10d43e=2,10d43a=0,d6a50=9:4,d6a54=3:4,d6a5c=1f4:4';

const C = {
  score4_next: [20, 1, 0, 22, 8177, 2312, 7, 256, 3, 0, 0, 1],
  rf1_head1: [20, 0, 0, 0, 1298, 206, 0, 256, 3, 2, 1, 0],
  rf1_head3: [20, 0, 0, 0, 5256, 204, 0, 242, 3, 12, 1, 1],
  nt1_head2: [20, 0, 0, 0, 5256, 204, 0, 242, 3, 12, 1, 1],
  nt1_head6: [20, 0, 0, 0, 5243, 201, 0, 242, 3, 12, 1, 1],
  cpu1_head1: [20, 0, 0, 0, 1298, 206, 0, 256, 3, 2, 1, 0],
  cpu1_head3: [20, 0, 0, 0, 5256, 204, 0, 242, 3, 12, 1, 1],
  flag1_head1: [20, 0, 0, 0, 2541, 258, 0, 256, 3, 4, 1, 0],
  flag1_head6: [20, 0, 0, 0, 7430, 253, 0, 242, 3, 15, 1, 1],
  cm1_head125: [20, 0, 0, 0, 2851, 302, 0, 232, 3, 16, 1, 1],
  cm1_head168: [20, 0, 0, 0, 3704, 302, 0, 232, 3, 18, 1, 1],
  cm1_next: [20, 1, 0, 22, 7754, 2315, 7, 232, 3, 12, 0, 1],
  win1_head81: [20, 0, 0, 0, 7883, 269, 0, 232, 3, 18, 1, 1],
  win1_head168: [20, 0, 0, 0, 6441, 269, 0, 232, 3, 19, 1, 1],
  win1_next: [20, 1, 0, 22, 7759, 2315, 7, 232, 3, 13, 0, 1],
  lose1_head40: [20, 0, 0, 0, 8400, 269, 0, 244, 3, 14, 1, 1],
  lose1_head168: [20, 0, 0, 0, 2552, 302, 0, 244, 3, 18, 1, 1],
  lose1_retry: [20, 1, 0, 22, 7735, 2310, 7, 244, 3, 12, 0, 1],
  quit1: [20, 1, 0, 16, 1524, 466, 7, 256, 3, 0, 1, 1],
};

test('win: a soldier on the enemy fort, the fort sequence, the results screen and level 2 equal the oracle', async () => {
  const snaps = {
    81: (mem) => check(mem, 'win1_head81', C.win1_head81),
    168: (mem) => check(mem, 'win1_head168', C.win1_head168),
  };
  const { s, passes } = await play(WIN1, 200, snaps);
  assert.equal(passes, 169, 'the level ends in pass 168 (step 0xaa)');
  assert.equal(s.g.b(0x10d43e), 0, 'fort 2 is gone (step 0x11)');
  const { level, polls } = await runLevelEnd(s, 3);
  assert.equal(level, 2);
  assert.equal(polls, 2);
  check(s.g.m.u8a, 'win1_next', C.win1_next);
});

test('lose: an enemy soldier on the own fort, the boo, the mission report (retry) and level 1 again equal the oracle', async () => {
  const snaps = {
    40: (mem) => check(mem, 'lose1_head40', C.lose1_head40),
    168: (mem) => check(mem, 'lose1_head168', C.lose1_head168),
  };
  const { s, passes } = await play(LOSE1, 200, snaps);
  assert.equal(passes, 169);
  const { level, swaps } = await runLevelEnd(s, 3, { reportKey: 0x13 });
  assert.equal(level, 1);
  assert.equal(swaps, 2);
  check(s.g.m.u8a, 'lose1_retry', C.lose1_retry);
});

test('lose: Q in the mission report leaves to the new-game loop head with code 0x2e (oracle)', async () => {
  const { s, passes } = await play(QUIT1, 5);
  assert.equal(passes, 2);
  s.levelEnd = null;
  const it = levelEndFrames(s.g);
  let swaps = 0, r;
  for (;;) {
    const x = it.next();
    if (x.done) { r = x.value; break; }
    if (x.value === 'reportSwap' && ++swaps === 2) s.mouse.push({ key: 0x10 }, { key: 0x90 });
  }
  assert.deepEqual(r, { exit: 0x13ae4, code: 0x2e });
  assert.equal(s.g.d(0x11598d), 0x2e);
  check(s.g.m.u8a, 'quit1', C.quit1);
});

test('win by check_movable: a team without units loses its fort to team 4 (oracle)', async () => {
  const snaps = {
    125: (mem) => check(mem, 'cm1_head125', C.cm1_head125),
    168: (mem) => check(mem, 'cm1_head168', C.cm1_head168),
  };
  const { s, passes } = await play(CM1, 200, snaps);
  assert.equal(passes, 169);
  const { level } = await runLevelEnd(s, 3);
  assert.equal(level, 2);
  check(s.g.m.u8a, 'cm1_next', C.cm1_next);
});

test('flag capture by a team-1 soldier on a team-0 flag and the local loss message (oracle)', async () => {
  const snaps = {
    1: (mem) => check(mem, 'flag1_head1', C.flag1_head1),
    6: (mem) => check(mem, 'flag1_head6', C.flag1_head6),
  };
  const { s } = await play(FLAG1, 7, snaps);
  assert.equal(s.g.b(0x17df44), 1, 'territory 6 now belongs to team 1');
  assert.notEqual(s.g.d(0x10cc4f), 0, 'the loss message ran');
  let diff = 0;
  await play('1635b0=c0:2,1635b2=410:2', 7, { 1: (mem) => { diff = classifyIngame(mem, oracle('flag1_head1'), NAMES).rest.length; } });
  assert.ok(diff > 0, 'without the owner poke the capture does not happen: loop head 1 differs');
});

test('computer planning with a territory that needs a group strength (FUN_00097ac6 -> FUN_00078d2a) equals the oracle', async () => {
  const snaps = {
    1: (mem) => check(mem, 'cpu1_head1', C.cpu1_head1),
    3: (mem) => check(mem, 'cpu1_head3', C.cpu1_head3),
  };
  await play(CPU1, 4, snaps);
  let diff = 0;
  await play('14382c=0:4', 4, { 3: (mem) => { diff = classifyIngame(mem, oracle('cpu1_head3'), NAMES).rest.length; } });
  assert.ok(diff > 0, 'without the territory flag the planning differs: loop head 3');
});

test('computer planning without an own territory (territory -1, low memory reads) equals the oracle', async () => {
  const snaps = {
    2: (mem) => check(mem, 'nt1_head2', C.nt1_head2),
    6: (mem) => check(mem, 'nt1_head6', C.nt1_head6),
  };
  await play(NT1, 7, snaps);
  let diff = 0;
  await play('14382c=0:4', 7, { 6: (mem) => { diff = classifyIngame(mem, oracle('nt1_head6'), NAMES).rest.length; } });
  assert.ok(diff > 0, 'with the territory kept the planning differs: loop head 6');
});

test('computer planning reinforcing a territory (FUN_0009b6c2 chain) equals the oracle', async () => {
  const snaps = {
    1: (mem) => check(mem, 'rf1_head1', C.rf1_head1),
    3: (mem) => check(mem, 'rf1_head3', C.rf1_head3),
  };
  await play(RF1, 4, snaps, RF1_HOOK);
  let diff = 0;
  await play(RF1, 4, { 3: (mem) => { diff = classifyIngame(mem, oracle('rf1_head3'), NAMES).rest.length; } });
  assert.ok(diff > 0, 'without the target list entry the planning differs: loop head 3');
});

test('the results screen: score and rank of a level 4 win equal the oracle', async () => {
  const { s } = await play(SCORE4, 5, {}, undefined, 4);
  const { level } = await runLevelEnd(s, 3);
  assert.equal(level, 5);
  assert.equal(s.g.w(0xd6a5a), 0xfa8, 'the score');
  assert.equal(s.g.d(0x115e60), 50, 'the rank');
  check(s.g.m.u8a, 'score4_next', C.score4_next);
  const t = await play(SCORE4.replace('d6a54=3:4', 'd6a54=4:4'), 5, {}, undefined, 4);
  await runLevelEnd(t.s, 3);
  assert.notEqual(t.s.g.w(0xd6a5a), 0xfa8, 'one more loss changes the score');
});

test('negative controls: no poke, no level end; the RNG and the cheer phrases reach the compared state', async () => {
  const a = await play('', 170);
  assert.equal(a.passes, null, 'level 1 without the poke does not end in 170 passes');
  let diff = 0;
  await play(WIN1, 82, { 81: (mem) => { diff = classifyIngame(mem, oracle('win1_head81'), NAMES).rest.length; } },
    (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 1));
  assert.ok(diff > 0, 'RNG word flipped: loop head 81 differs');
  let diff2 = 0;
  await play(WIN1, 82, { 81: (mem) => { diff2 = classifyIngame(mem, oracle('win1_head81'), NAMES).rest.length; } },
    (g) => g.setw(0x10d2b1, 0x3e));
  assert.ok(diff2 > 0, 'cheer phrases used: loop head 81 differs (FUN_00046596)');
});
