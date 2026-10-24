// EXPLORATORY: run a poke scenario (tests/unit/pokescen.js) in the port and print the arguments of the expiry callbacks of the pixel effects
// (src/game/subsys/fxcommon.js CODE_CALLBACKS) at the given static addresses.   node tools/dev/trace_cb.mjs NAME 6b734,6b87f
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { Session } from '../../src/host/session.js';
import { SCENARIOS } from '../../tests/unit/pokescen.js';
import { pokeFixture, pokeStart, pokeNow } from '../../tests/unit/pokefix.js';
import { CODE_CALLBACKS } from '../../src/game/subsys/fxcommon.js';

const [name, list] = process.argv.slice(2);
const sc = SCENARIOS.find((x) => x.name === name);
for (const a of list.split(',').map((x) => parseInt(x, 16))) {
  const f = CODE_CALLBACKS.get(a);
  CODE_CALLBACKS.set(a, (g, r) => { console.log(`callback 0x${a.toString(16)} ebp ${(r.ebp - 0x1fe000 - 0x149714) / 0x2c} ax ${r.ax === null ? 'null' : r.ax.toString(16)} bx ${r.bx === null ? 'null' : r.bx.toString(16)}`); return f(g, r); });
}
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x21f000, pokeStart(pokeFixture(`base_${sc.start}.bin`), sc.pokes));
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
for (let p = 0; p < sc.passes; p++) {
  for (const [pass, pk] of sc.at || []) if (pass === p) pokeNow(mem, pk);
  s.addTicks(4);
  s.pass();
}
