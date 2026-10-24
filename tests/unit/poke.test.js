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
