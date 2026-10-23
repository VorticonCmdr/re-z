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
import { pokeFixture, pokeStart } from './pokefix.js';

const D3 = 0x1fe000;
// the sample channel bytes the oracle's stubbed Miles never updates (the speechStub class of tests/unit/economy.test.js, 0x11d738 added)
const CLASSES = { ...INGAME_CLASSES, speechStub: [[0x11d630 + D3, 0x11d631 + D3], [0x11d730 + D3, 0x11d73c + D3], [0x13c96e + D3, 0x13c970 + D3]] };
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

let exe;
async function run(sc, mutate) {
  exe ??= await gameFile('hd:ZED.EXE');
  const base = pokeFixture(`base_${sc.start}.bin`);
  const start = pokeStart(base, mutate ? mutate(sc.pokes) : sc.pokes);
  const { mem } = buildMemory(exe);
  mem.set(0x21f000, start);
  const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
  coverageReset();
  for (let p = 0; p < sc.passes; p++) { s.addTicks(4); s.pass(); }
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
