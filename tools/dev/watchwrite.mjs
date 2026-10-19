// Dev aid: run the port from a loop-head dump and print a JS stack for every write to the given
// live byte range during the passes FROM..TO (Memory.w8/w16/w32/set/fill/copy are wrapped).
//   node tools/dev/watchwrite.mjs DUMP FROM TO LIVE_LO LIVE_HI
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { buildMemory } = await import(R + '/src/game/image.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { gameFile } = await import(R + '/tests/unit/fixtures.js');
const [dump, fromA, toA, loA, hiA] = process.argv.slice(2);
const lo = parseInt(loA, 16), hi = parseInt(hiA, 16);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x21f000, new Uint8Array(fs.readFileSync(dump)));
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
let on = false;
const hit = (a, n, v) => {
  if (!on || a + n <= lo || a >= hi) return;
  const st = new Error().stack.split('\n').slice(3, 9).map((l) => l.trim().replace(/\(file:.*\/src\//, '(').replace(/^at /, '')).join(' < ');
  console.log(`pass ${p} write ${a.toString(16)}+${n} = ${v === undefined ? '?' : v.toString(16)}  ${st}`);
};
for (const [k, n] of [['w8', 1], ['w16', 2], ['w32', 4]]) {
  const f = mem[k].bind(mem);
  mem[k] = (a, v) => { hit(a, n, v); return f(a, v); };
}
let p = 0;
for (; p <= Number(toA); p++) {
  on = p >= Number(fromA);
  s.addTicks(4);
  s.pass();
}
