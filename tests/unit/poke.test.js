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
import { blast } from '../../src/game/subsys/blast.js';
import { buildingDamage } from '../../src/game/subsys/blast.js';
import { remarkEvent } from '../../src/game/subsys/timers.js';
import { fireShell } from '../../src/game/subsys/engage.js';
import { drawCursorType } from '../../src/game/subsys/hud.js';
import { playfieldLeftClick } from '../../src/game/subsys/orders.js';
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
  buildingDamage: (g, a) => buildingDamage(g, a.ax, a.bx, a.dl, S(a.ebp)), // FUN_0003f7cb
  remarkEvent: (g) => remarkEvent(g), // FUN_00042fbc
  fireShell: (g, a) => fireShell(g, S(a.ebp)), // FUN_00058255
  pointer: (g) => drawCursorType(g), // FUN_000192e2
  click: (g) => playfieldLeftClick(g), // FUN_00067d9a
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
