// EXPLORATORY: run poke scenario A in the port and count the bytes that differ from the oracle fixture of scenario B outside the classes of
// tests/unit/poke.test.js (does the difference between two scenarios show in memory?).   node tools/dev/cross_cmp.mjs A B
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { Session } from '../../src/host/session.js';
import { INGAME_CLASSES } from '../../tests/unit/levels.js';
import { SCENARIOS } from '../../tests/unit/pokescen.js';
import { pokeFixture, pokeStart, pokeNow } from '../../tests/unit/pokefix.js';

const D3 = 0x1fe000, LO = 0x21f000;
const CLASSES = { ...INGAME_CLASSES, speechStub: [[0x11d630 + D3, 0x11d631 + D3], [0x11d730 + D3, 0x11d73c + D3], [0x13c96e + D3, 0x13c970 + D3]], scratchEsi: [[0x136354 + D3, 0x136358 + D3]] };
const [a, b] = process.argv.slice(2);
const sc = SCENARIOS.find((x) => x.name === a);
const o = pokeFixture(`${b}.emu.bin`);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x21f000, pokeStart(pokeFixture(`base_${sc.start}.bin`), sc.pokes));
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
for (let p = 0; p < sc.passes; p++) {
  for (const [pass, pk] of sc.at || []) if (pass === p) pokeNow(mem, pk);
  s.addTicks(4);
  s.pass();
}
const cls = new Int8Array(o.length).fill(-1);
Object.keys(CLASSES).forEach((k, i) => { for (const [x, y] of CLASSES[k]) cls.fill(i, Math.max(x, LO) - LO, Math.max(Math.min(y, LO + o.length) - LO, 0)); });
const rest = [];
for (let i = 0; i < o.length; i++) if (mem.u8a[LO + i] !== o[i] && cls[i] < 0) rest.push(LO + i);
console.log(`${a} against the oracle's ${b}: ${rest.length} differing bytes outside the classes`, rest.slice(0, 8).map((x) => x.toString(16)).join(' '));
