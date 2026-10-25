// Dev aid: run a poke scenario (tests/unit/pokescen.js) in the port and list the bytes that differ from the oracle's fixture
// (local/captures/oracle/poke/NAME.emu.bin) outside the classes of tests/unit/poke.test.js, as runs with port / oracle values.
//   node tools/dev/poke_cmp.mjs NAME
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { Session } from '../../src/host/session.js';
import { coverage } from '../../src/game/cover.js';
import { INGAME_CLASSES } from '../../tests/unit/levels.js';
import { S } from '../../src/game/memory.js';
import { SCENARIOS } from '../../tests/unit/pokescen.js';
import { pokeFixture, pokeStart, pokeNow } from '../../tests/unit/pokefix.js';
import { blast, buildingDamage, explosion } from '../../src/game/subsys/blast.js';
import { remarkEvent } from '../../src/game/subsys/timers.js';
import { fireShell } from '../../src/game/subsys/engage.js';
import { drawCursorType } from '../../src/game/subsys/hud.js';
import { playfieldLeftClick } from '../../src/game/subsys/orders.js';

const D3 = 0x1fe000, LO = 0x21f000;
const CLASSES = { ...INGAME_CLASSES, speechStub: [[0x11d630 + D3, 0x11d631 + D3], [0x11d730 + D3, 0x11d73c + D3], [0x13c96e + D3, 0x13c970 + D3]], scratchEsi: [[0x136354 + D3, 0x136358 + D3]] };
const name = process.argv[2];
const sc = SCENARIOS.find((x) => x.name === name);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(LO, pokeStart(pokeFixture(`base_${sc.start}.bin`), sc.pokes));
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
if (sc.call) {
  const a = sc.call.args;
  ({ blast: () => blast(s.g, a.ax, a.bx, a.dl, S(a.ebp)), buildingDamage: () => buildingDamage(s.g, a.ax, a.bx, a.dl, S(a.ebp)), remarkEvent: () => remarkEvent(s.g), fireShell: () => fireShell(s.g, S(a.ebp)), pointer: () => drawCursorType(s.g), click: () => playfieldLeftClick(s.g), explosion: () => explosion(s.g, a.ax, a.bx, a.dl, S(a.ebp)) })[sc.call.fn]();
}
for (let p = 0; p < sc.passes; p++) {
  for (const [pass, pk] of sc.at || []) if (pass === p) pokeNow(mem, pk);
  s.addTicks(4);
  s.pass();
}
const o = pokeFixture(`${name}.emu.bin`);
const cls = new Uint8Array(o.length);
for (const k of Object.keys(CLASSES)) for (const [a, b] of CLASSES[k]) cls.fill(1, Math.max(a, LO) - LO, Math.max(Math.min(b, LO + o.length) - LO, 0));
const st = (l) => (l < 0x2ce000 ? l - 0x20f000 : l < 0x402000 ? l - 0x1fe000 : l);
const runs = [];
for (let i = 0; i < o.length; i++) {
  if (cls[i] || mem.u8a[LO + i] === o[i]) continue;
  const last = runs[runs.length - 1];
  if (last && LO + i - (last[0] + last[1]) < 4) last[1] = LO + i - last[0] + 1; else runs.push([LO + i, 1]);
}
console.log(`${runs.reduce((n, r) => n + r[1], 0)} bytes differ outside the classes; coverage ${JSON.stringify([...coverage])}`);
for (const [l, k] of runs.slice(0, 30)) console.log(`  static ${st(l).toString(16)} +${k}  port ${[...mem.u8a.slice(l, l + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}  oracle ${[...o.slice(l - LO, l - LO + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}`);
