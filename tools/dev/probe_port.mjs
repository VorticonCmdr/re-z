// Dev aid: run the port (strict) from a poke base for N passes and print what happens (a crash outcome, the first pass's view and unit bytes).
//   node tools/dev/probe_port.mjs BASE PASSES [ADDR=HEX ...]     (BASE e.g. l1_4290; static addresses, bytes in memory order; the crash handler words are poked too)
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import '../../src/game/level.js';
import { Session } from '../../src/host/session.js';
import { CRASH_ENV } from '../../tests/unit/pokescen.js';
import { pokeFixture, pokeStart } from '../../tests/unit/pokefix.js';
import { S } from '../../src/game/memory.js';

const [base, passes, ...pk] = process.argv.slice(2);
const pokes = [...CRASH_ENV, ...pk.map((a) => { const [ad, h] = a.split('='); return [parseInt(ad, 16), h]; })];
const start = pokeStart(pokeFixture(`base_${base}.bin`), pokes);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x21f000, start);
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
const g = s.g;
const hex = (v) => '0x' + (v >>> 0).toString(16);
console.log('view', g.d(0xf3f60), g.d(0xf3f64));
for (let p = 0; p < Number(passes); p++) {
  s.addTicks(4);
  let r;
  try { r = s.pass(); } catch (e) { console.log('pass', p, 'threw', e.message); break; }
  if (r === 'crash') {
    const c = s.crash;
    console.log('pass', p, 'CRASH', c.kind, 'code', c.code, 'eip', hex(c.eip), 'vector', c.vector, JSON.stringify(Object.fromEntries(Object.entries(c.regs).map(([k, v]) => [k, v === null ? null : hex(v)]))));
    console.log(c.text);
    break;
  }
}
