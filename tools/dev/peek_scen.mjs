// EXPLORATORY: run a poke scenario (tests/unit/pokescen.js) in the port for N passes (default: all) and print the values of
// static addresses before the run and after each pass.
//   node tools/dev/peek_scen.mjs NAME PASSES ADDR:SIZE[,ADDR:SIZE...]    (SIZE 1, 2 or 4)
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { Session } from '../../src/host/session.js';
import { SCENARIOS } from '../../tests/unit/pokescen.js';
import { pokeFixture, pokeStart, pokeNow } from '../../tests/unit/pokefix.js';

const [name, nArg, spec] = process.argv.slice(2);
const sc = SCENARIOS.find((x) => x.name === name);
if (!sc) throw new Error(`no scenario ${name}`);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x21f000, pokeStart(pokeFixture(`base_${sc.start}.bin`), sc.pokes));
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
// UNITS=filter: after the run list the units passing the filter (u = live address, m = memory) with fields FIELDS (default 35:b 30:b 31:b 67:b 2c:w 2e:w)
const items = spec === '-' ? [] : spec.split(',').map((x) => x.split(':')).map(([a, n]) => [parseInt(a, 16), Number(n)]);
const show = (p) => console.log(p, items.map(([a, n]) => `${a.toString(16)}=${(n === 1 ? s.g.b(a) : n === 2 ? s.g.w(a) : s.g.d(a)).toString(16)}`).join(' '));
show('start');
const N = Number(nArg || sc.passes);
for (let p = 0; p < N; p++) {
  for (const [pass, pk] of sc.at || []) if (pass === p) pokeNow(mem, pk);
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); break; }
  show(p);
}
if (process.env.UNITS) {
  const { S } = await import('../../src/game/memory.js');
  const m = s.g.m;
  const f = eval(process.env.UNITS);
  const fields = (process.env.FIELDS || '35:b 30:b 31:b 67:b 2c:w 2e:w').split(' ');
  for (let i = 0; i < 0x100; i++) {
    const u = S(0x162e54) + i * 0xb8;
    if (!f(u, m)) continue;
    console.log(`unit ${i}: ` + fields.map((x) => { const [o, t] = x.split(':'); const off = parseInt(o, 16); return `+${o}=${(t === 'b' ? m.u8(u + off) : t === 'w' ? m.u16(u + off) : m.u32(u + off)).toString(16)}`; }).join(' '));
  }
}
