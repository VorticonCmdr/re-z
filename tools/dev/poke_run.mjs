// Dev aid: run a poke scenario (tests/unit/pokescen.js) in the port only and print the coverage marks reached and the first strict stop.
//   node tools/dev/poke_run.mjs NAME [strict=1]
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { Session } from '../../src/host/session.js';
import { coverage } from '../../src/game/cover.js';
import { SCENARIOS } from '../../tests/unit/pokescen.js';
import { pokeFixture, pokeStart, pokeNow } from '../../tests/unit/pokefix.js';

const [name, strictArg] = process.argv.slice(2);
const sc = SCENARIOS.find((x) => x.name === name);
if (!sc) throw new Error(`no scenario ${name}`);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x21f000, pokeStart(pokeFixture(`base_${sc.start}.bin`), sc.pokes));
const s = new Session(mem, { strict: strictArg !== '0', fs: await nodeSyncFS() });
if (sc.call) {
  const { blast } = await import('../../src/game/subsys/blast.js');
  const { buildingDamage } = await import('../../src/game/subsys/blast.js');
  const { S } = await import('../../src/game/memory.js');
  const { remarkEvent } = await import('../../src/game/subsys/timers.js');
  const a = sc.call.args;
  ({ blast: () => blast(s.g, a.ax, a.bx, a.dl, S(a.ebp)), buildingDamage: () => buildingDamage(s.g, a.ax, a.bx, a.dl, S(a.ebp)), remarkEvent: () => remarkEvent(s.g) })[sc.call.fn]();
}
let p = 0;
for (; p < sc.passes; p++) {
  for (const [pass, pk] of sc.at || []) if (pass === p) pokeNow(mem, pk);
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); break; }
}
console.log(`${p} passes; coverage ${JSON.stringify([...coverage])}`);
const rec = s.g.recoveries;
if (rec.length) console.log(`gates: ${[...new Set(rec.map((r) => String(r).replace(/\(.*$/, '').slice(0, 100)))].join(' | ')}`);
