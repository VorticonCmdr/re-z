// Dev aid: run the port from an oracle loop-head dump and print the passes where a static dword changes.
//   node tools/dev/watch_var.mjs DUMP PASSES ADDR [ADDR...]   (ADDR static hex)
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { buildMemory } = await import(R + '/src/game/image.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { gameFile } = await import(R + '/tests/unit/fixtures.js');
const [dump, nArg, ...addrs] = process.argv.slice(2);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x21f000, new Uint8Array(fs.readFileSync(dump)));
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
const last = addrs.map((a) => s.g.d(parseInt(a, 16)));
for (let p = 0; p < Number(nArg); p++) {
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); if (process.env.STACK) console.log(e.stack); break; }
  addrs.forEach((a, i) => {
    const v = s.g.d(parseInt(a, 16));
    if (v !== last[i]) { console.log(`pass ${p}: ${a} ${last[i].toString(16)} -> ${v.toString(16)}`); last[i] = v; }
  });
}
