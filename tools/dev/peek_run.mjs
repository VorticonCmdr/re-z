// EXPLORATORY: run the port N strict passes from a loop-head dump and print dwords / bytes of the
// listed static addresses before and after. Usage:
//   node tools/dev/peek_run.mjs DUMP N ADDR[:b|w|d] ...   (hex addresses; default size d)
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { buildMemory } = await import(R + '/src/game/image.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { gameFile } = await import(R + '/tests/unit/fixtures.js');
const [dump, nArg, ...specs] = process.argv.slice(2);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x21f000, new Uint8Array(fs.readFileSync(dump)));
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
const g = s.g;
const rd = (spec) => { const [a, k = 'd'] = spec.split(':'); const addr = parseInt(a, 16); return (k === 'b' ? g.b(addr) : k === 'w' ? g.w(addr) : g.d(addr)).toString(16); };
console.log('before', specs.map((x) => `${x}=${rd(x)}`).join(' '));
for (let p = 0; p < Number(nArg); p++) {
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); break; }
  if (process.env.EVERY) console.log(p, specs.map((x) => `${x}=${rd(x)}`).join(' '));
}
console.log('after ', specs.map((x) => `${x}=${rd(x)}`).join(' '));
