// Poke scenarios against the Unicorn oracle [oracle] (tests/unit/pokescen.js, docs/evidence/levels.md "Poke scenarios"): paths of the
// simulation that the compared games do not reach are forced by changing bytes of a loop-head dump; the port runs the changed dump
// strictly for N passes and its whole memory (live 0x21f000..0x860000) is compared with the oracle's loop head after the same N passes.
// 0 differing bytes outside the environment classes (tests/unit/levels.js INGAME_CLASSES + the Miles-stub sample channels below), each
// scenario must reach the branches it names (src/game/cover.js), and negative controls: a changed target position and a missing poke.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameFile } from './fixtures.js';
import { INGAME_CLASSES } from './levels.js';
import { nodeSyncFS } from './nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import '../../src/game/level.js';
import { Session } from '../../src/host/session.js';
import { coverage, coverageReset } from '../../src/game/cover.js';
import { SCENARIOS } from './pokescen.js';
import { S } from '../../src/game/memory.js';
import { blast, explosion } from '../../src/game/subsys/blast.js';
import { buildingDamage } from '../../src/game/subsys/blast.js';
import { remarkEvent } from '../../src/game/subsys/timers.js';
import { fireShell } from '../../src/game/subsys/engage.js';
import { drawCursorType, orderEndMarker } from '../../src/game/subsys/hud.js';
import { playfieldLeftClick, issueCommand } from '../../src/game/subsys/orders.js';
import { fn46a75 } from '../../src/game/territory.js';
import { orderDone } from '../../src/game/subsys/walk.js';
import { fn8a7d0 } from '../../src/game/subsys/savegame.js';
import { pokeFixture, pokeStart, pokeNow } from './pokefix.js';

const D3 = 0x1fe000;
// the sample channel bytes the oracle's stubbed Miles never updates (the speechStub class of tests/unit/economy.test.js, 0x11d738 added)
const CLASSES = { ...INGAME_CLASSES, speechStub: [[0x11d630 + D3, 0x11d631 + D3], [0x11d730 + D3, 0x11d73c + D3], [0x13c96e + D3, 0x13c970 + D3]],
  // [0x136354] = ESI at FUN_0004fb02: what the sprite blitter FUN_0003cf5a left in ESI (as economy.test.js)
  scratchEsi: [[0x136354 + D3, 0x136358 + D3]] };
const NAMES = Object.keys(CLASSES);
const LO = 0x21f000;
function classify(mem, o) {
  const cls = new Int8Array(o.length).fill(-1);
  NAMES.forEach((k, i) => { for (const [a, b] of CLASSES[k]) cls.fill(i, Math.max(a, LO) - LO, Math.max(Math.min(b, LO + o.length) - LO, 0)); });
  const counts = Object.fromEntries(NAMES.map((k) => [k, 0]));
  const rest = [];
  for (let i = 0; i < o.length; i++) {
    if (mem[LO + i] === o[i]) continue;
    if (cls[i] >= 0) counts[NAMES[cls[i]]]++;
    else rest.push(LO + i);
  }
  return { counts, rest };
}

// the ported functions of the `call` scenarios (the oracle calls the original with the same registers, tools/dev/mkpoke.mjs)
const CALLS = {
  blast: (g, a) => blast(g, a.ax, a.bx, a.dl, S(a.ebp)), // FUN_00085003
  explosion: (g, a) => { if (a.popped) g.beamPopped = a.popped; return explosion(g, a.ax, a.bx, a.dl, S(a.ebp)); }, // FUN_00082e0c
  buildingDamage: (g, a) => buildingDamage(g, a.ax, a.bx, a.dl, S(a.ebp)), // FUN_0003f7cb
  remarkEvent: (g) => remarkEvent(g), // FUN_00042fbc
  fireShell: (g, a) => fireShell(g, S(a.ebp)), // FUN_00058255
  pointer: (g) => drawCursorType(g), // FUN_000192e2
  issueCommand: (g) => issueCommand(g), // FUN_00046a75 (the player's path)
  fn46a75: (g) => fn46a75(g), // FUN_00046a75 (the computer player's copy)
  orderDone: (g, a) => orderDone(g, S(a.ebp)), // FUN_0007b3b5
  endMarker: (g, a) => orderEndMarker(g, S(a.ebp), a.ax, a.bx), // FUN_0004d424
  click: (g) => playfieldLeftClick(g), // FUN_00067d9a
  fn8a7d0: (g) => fn8a7d0(g), // FUN_0008a7d0 (+ FUN_000671f0)
};

let exe;
async function run(sc, mutate) {
  exe ??= await gameFile('hd:ZED.EXE');
  const base = pokeFixture(`base_${sc.start}.bin`);
  const start = pokeStart(base, mutate ? mutate(sc.pokes) : sc.pokes);
  const { mem } = buildMemory(exe);
  mem.set(0x21f000, start);
  const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
  coverageReset();
  if (sc.call) CALLS[sc.call.fn](s.g, sc.call.args);
  if (sc.beamStop) { // stop at the return of FUN_00083508 of the first beam impact (the oracle: --stop 8322d#1)
    s.g.beamProbe = () => { throw new Error('BEAM-STOP'); };
    try {
      for (let p = 0; p < sc.passes; p++) { s.addTicks(4); s.pass(); }
    } catch (e) { if (e.message !== 'BEAM-STOP') throw e; return s; }
    throw new Error('no beam impact');
  }
  for (let p = 0; p < sc.passes; p++) {
    for (const [pass, pk] of sc.at || []) if (pass === p) pokeNow(mem, pk);
    s.addTicks(4);
    s.pass();
  }
  return s;
}

for (const sc of SCENARIOS) {
  test(`poke ${sc.name}: ${sc.passes} passes equal to the oracle (${sc.what})`, async () => {
    const s = await run(sc);
    const r = classify(s.g.m.u8a, pokeFixture(`${sc.name}.emu.bin`));
    if (process.env.PLAY_PRINT) console.log(sc.name, JSON.stringify(NAMES.map((k) => r.counts[k])));
    assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${r.rest.length} unclassified differing bytes`);
    for (const key of sc.cover) assert.ok((coverage.get(key) || 0) > 0, `the scenario never reached ${key} (reached: ${JSON.stringify([...coverage])})`);
  });
}

// negative controls: the first scenario with its target one pixel off (a different aim) and with the order poke missing differ from the oracle
test('poke negative controls: a moved target and a missing order are detected', async () => {
  const sc = SCENARIOS[0];
  const o = pokeFixture(`${sc.name}.emu.bin`);
  const moved = await run(sc, (pk) => pk.map(([a, h], i) => (i === 0 ? [a, (parseInt(h.slice(0, 2), 16) + 20).toString(16).padStart(2, '0') + h.slice(2)] : [a, h])));
  assert.ok(classify(moved.g.m.u8a, o).rest.length > 0, 'a target 20 pixels off');
  const missing = await run(sc, (pk) => pk.filter(([a]) => a !== pk[2][0]));
  assert.ok(classify(missing.g.m.u8a, o).rest.length > 0, 'no order');
});

// negative controls for the other kinds of scenario: the RNG word changed at the start makes every one of them leave the oracle's state
// (a path that consumed the random numbers differently, or a changed target, must be seen)
test('poke negative controls: a changed RNG word is detected in a call scenario, a bridge, a building and a takeover run', async () => {
  for (const name of ['blast-vehicle', 'bridge-destroyed', 'building-damage-t8', 'l11-takeover']) {
    const sc = SCENARIOS.find((x) => x.name === name);
    const bad = await run(sc, (pk) => [...pk, [0xf3cdf, '0100']]);
    assert.ok(classify(bad.g.m.u8a, pokeFixture(`${name}.emu.bin`)).rest.length > 0, `${name}: the RNG word`);
  }
});

// a scenario whose timed poke (`at`) is missing leaves the oracle's state: the soldier is not moved next to the vehicle, its crew does not fire
test('poke negative control: the crew of vehicle 28 does not fire without the soldier moved next to it', async () => {
  const sc = SCENARIOS.find((x) => x.name === 'tank-crew');
  const noAt = { ...sc, at: [] };
  const s = await run(noAt);
  assert.ok(classify(s.g.m.u8a, pokeFixture('tank-crew.emu.bin')).rest.length > 0, 'no moved soldier');
});

// negative controls of the gate scenarios (src/game/subsys vehicles, idle, music, melee, particles, units): a poke left out or a changed random
// word leaves the oracle's state, so each scenario depends on the path it names
test('poke negative controls of the gate scenarios: a missing poke or a changed RNG word is detected', async () => {
  const U1_HP = 0x162e54 + 0xb8 * 1 + 0x3a;
  const cases = [
    ['particle-life-near', (pk) => pk.map(([a, h]) => (a === 0x149714 + 5 * 0x2c ? [a, h.slice(0, 0x24) + '0500' + h.slice(0x28)] : [a, h]))], // the fort debris piece lives on: no expiry
    ['particle-life-sprite', (pk) => pk.map(([a, h]) => (a === 0x149714 + 161 * 0x2c ? [a, h.slice(0, 0x24) + '0500' + h.slice(0x28)] : [a, h]))],
    ['join-walk-end', (pk) => [...pk, [0xf3cdf, '0100']]], // the walk end's random draw
    ['kind24-leave', (pk) => pk.filter(([a]) => a !== 0xff4be + 0xf)], // the record not taken: the worker stays
    ['kind24-leave-cpu', (pk) => pk.filter(([a]) => a !== 0xff4be + 0xf)],
    ['melee-hit', (pk) => pk.map(([a, h]) => (a === U1_HP ? [a, '40'] : [a, h]))], // another hit point count
    ['danger-notice-expiry', (pk) => pk.filter(([a]) => a !== 0x115ea6)], // the countdown not at 1
    ['veh-aim-unit', (pk) => pk.filter(([a]) => a !== 0x162e54 + 0xb8 * 2 + 0x2c)], // the enemy unit not moved next to the jeep: the approach instead of the shot
    ['veh-aim-group', (pk) => pk.map(([a, h]) => (a === 0x177fcc + 0x10 ? [a, '4826'] : [a, h]))], // another group offset (0x2648: not a group)
    ['state3c-burst', (pk) => pk.filter(([a]) => a !== 0x162e54 + 0xb8 * 10 + 0x87)], // no burst running
    ['state3c-order-end', (pk) => pk.map(([a, h]) => (a === 0x162e54 + 0xb8 * 10 + 0x28 ? [a, '84200000'] : [a, h]))], // a ground target: no order end
    ['list-death-nearest', (pk) => pk.map(([a, h]) => (a === 0x18e804 ? [a, '010102'] : [a, h]))], // the list {1, 2}: the one left is selected, not the nearest
    ['list-death-next', (pk) => pk.filter(([a]) => a !== 0xf3ce1)], // the dying unit is not the selection
    ['boarded-group-order', (pk) => pk.filter(([a]) => a !== 0x1857a4 + 3 * 0x48 + 0x3a)], // the group has no order: the leader keeps its own
    ['boarded-issue-team1', (pk) => pk.map(([a, h]) => (a === 0xf4048 ? [a, h.replace(/^../, (x) => (parseInt(x, 16) - 0xb8 * 10 & 0xff).toString(16).padStart(2, '0'))] : [a, h]))], // another unit (the player's gun): executed, not queued
    ['endmark24-in', (pk) => pk.map(([a, h]) => (a === 0x162e54 + 0xb8 * 5 + 0x30 ? [a, '22'] : [a, h]))], // kind 0x22: only 0x24 takes the repair marker
    ['idle-states-a', (pk) => [...pk, [0xf3cdf, '0100']]],
    ['building-damage-t7', (pk) => [...pk, [0xf3cdf, '0100']]],
  ];
  for (const [name, mutate] of cases) {
    const sc = SCENARIOS.find((x) => x.name === name);
    const bad = await run(sc, mutate);
    assert.ok(classify(bad.g.m.u8a, pokeFixture(`${name}.emu.bin`)).rest.length > 0, `${name}: the changed start`);
  }
  const sc = SCENARIOS.find((x) => x.name === 'tank-burst');
  const noAt = await run({ ...sc, at: [] });
  assert.ok(classify(noAt.g.m.u8a, pokeFixture('tank-burst.emu.bin')).rest.length > 0, 'tank-burst: no burst order');
});

// negative controls of the crew / passenger / type 0x26 scenarios: the same start without the poke that makes the path, and a scenario against a neighbour's
// oracle state (a 0-pass call comparison must discriminate), differ from the oracle
test('poke negative controls: passenger, order 3, type 0x26 shell / pointer scenarios', async () => {
  const find = (n) => SCENARIOS.find((x) => x.name === n);
  const noPassenger = await run(find('passenger-spot'), (pk) => pk.filter(([a]) => a !== 0x162e54 + 0xb8 + 0x31));
  assert.ok(classify(noPassenger.g.m.u8a, pokeFixture('passenger-spot.emu.bin')).rest.length > 0, 'passenger bit missing');
  const noOrder3 = await run(find('order3-walk'), (pk) => pk.filter(([a]) => a !== 0x162e54 + 0x5a));
  assert.ok(classify(noOrder3.g.m.u8a, pokeFixture('order3-walk.emu.bin')).rest.length > 0, 'order 3 missing');
  const obj = await run(find('fire26-object'));
  assert.ok(classify(obj.g.m.u8a, pokeFixture('fire26-none.emu.bin')).rest.length > 0, 'fire26-object against the state of fire26-none');
  const dmg = await run(find('ptr26-damaged'));
  assert.ok(classify(dmg.g.m.u8a, pokeFixture('ptr26-undamaged.emu.bin')).rest.length > 0, 'ptr26-damaged against the state of ptr26-undamaged');
  const clk = await run(find('click26-object'));
  assert.ok(classify(clk.g.m.u8a, pokeFixture('click26-ground.emu.bin')).rest.length > 0, 'click26-object against the state of click26-ground');
});

// ---- divergences bisected from the long runs (docs/re/NOTES.md "Late-level divergences") ----
const UNIT = (i) => 0x162e54 + 0xb8 * i;

// level 16, pass 5236 (2394 passes after 2841): FUN_00062935 stores the terrain byte FUN_000622c6 left in AL as the facing, not the
// direction it was called with (4 passed, 7 stored). The old port left unit 10's +0x7f / +0x86 at 4 / 6 to the end of the run (oracle 7 / 5).
test('poke l16-late: the buggy facing (+0x7f = 4, +0x86 = 6 for unit 10, pass 2394) is detected at the end', async () => {
  const sc = SCENARIOS.find((x) => x.name === 'l16-late');
  const s = await run({ ...sc, at: [[2395, [[UNIT(10) + 0x7f, '04'], [UNIT(10) + 0x86, '06']]]] });
  const rest = classify(s.g.m.u8a, pokeFixture('l16-late.emu.bin')).rest;
  assert.deepEqual(rest.map((a) => a.toString(16)), [(UNIT(10) + 0x7f + 0x1fe000).toString(16), (UNIT(10) + 0x86 + 0x1fe000).toString(16)]);
});

// level 18, pass 4693: the missile trails' angle 0xff - [EBP + 0x18] (EBP one entry past the bullet table, 0x18134c) turned the rotated
// sprites by one step; without the angle bit the spans table of the rotozoom at the next loop head differs from the oracle's.
test('poke l18-trails: trail sprites drawn without their angle differ from the oracle (spans table)', async () => {
  const sc = SCENARIOS.find((x) => x.name === 'l18-trails');
  const bits = [];
  for (let k = 0; k < 10; k++) bits.push([0x16e424 + 10 * k + 7, '00']);
  const s = await run({ ...sc, at: [[10, bits]] });
  assert.ok(classify(s.g.m.u8a, pokeFixture('l18-trails.emu.bin')).rest.length > 0);
});

// level 7: the oracle with the port's sample handle answers (--ail-returns) agrees on every byte of the channel table, the pan and speech
// state over the whole late run (no speechStub byte differs); the stubbed oracle's run differs in exactly those bytes.
test('poke l7-late-ail: the sample channel / pan / speech bytes equal the oracle (no stub bytes), and the stubbed oracle is not', async () => {
  const sc = SCENARIOS.find((x) => x.name === 'l7-late-ail');
  const s = await run(sc);
  assert.equal(classify(s.g.m.u8a, pokeFixture('l7-late-ail.emu.bin')).counts.speechStub, 0);
  // control: the oracle's run of the same level part with its stubbed Miles (l7-late.emu.bin, from the oracle's own loop head) leaves
  // the channel bytes busy: the port differs from it in the stub class, and only there
  const stub = classify(s.g.m.u8a, pokeFixture('l7-late.emu.bin'));
  assert.ok(stub.counts.speechStub > 0, 'the stubbed oracle disagrees in the sample channel bytes');
  assert.deepEqual(stub.rest.slice(0, 8).map((a) => a.toString(16)), []);
});

// negative controls of the beam scenarios (FUN_00082e0c 0x83227..): without the damaged building / the near-type object the port's run leaves the oracle's state
test('poke negative controls of the beam scenarios: a missing damaged building or object is detected', async () => {
  for (const [name, drop] of [['beam-building', 6], ['beam-object', 6]]) {
    const sc = SCENARIOS.find((x) => x.name === name);
    const bad = await run(sc, (pk) => pk.filter((_, i) => i !== drop));
    assert.ok(classify(bad.g.m.u8a, pokeFixture(`${name}.emu.bin`)).rest.length > 0, `${name}: the poke ${drop}`);
  }
});

// negative controls of the video-mode view switch (FUN_0008a7d0): the saved mode byte left equal to the current one moves nothing and leaves the oracle's state; a view not near the edges is not clamped
test('poke negative controls: viewswitch without the mode difference, and the clamp scenarios against the plain one', async () => {
  const sc = SCENARIOS.find((x) => x.name === 'viewswitch-svga');
  const none = await run(sc, (pk) => pk.map(([a, h]) => (a === 0x1c543a ? [a, '02'] : [a, h])));
  assert.ok(classify(none.g.m.u8a, pokeFixture('viewswitch-svga.emu.bin')).rest.length > 0, 'no mode difference: the view stays');
  const min = SCENARIOS.find((x) => x.name === 'viewswitch-svga-min');
  const plain = await run(min, (pk) => pk.filter(([a]) => a !== 0xf3f60 && a !== 0xf3f64));
  assert.ok(classify(plain.g.m.u8a, pokeFixture('viewswitch-svga-min.emu.bin')).rest.length > 0, 'without the corner view the clamp differs');
});
