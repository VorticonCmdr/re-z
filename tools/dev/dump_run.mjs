// EXPLORATORY (not a test): run the port from a loop-head dump (live 0x21f000..0x860000, e.g. the output of
// tools/dev/level_run.mjs / poke_dump.mjs) for N passes (4 ticks per pass, no input) and list the gates reached
// (non-strict) or the strict stop; optionally write the loop-head memory after the run.
//   node tools/dev/dump_run.mjs DUMP N [strict=0] [OUT.bin]
// (the oracle runs the same dump with tools/oracle/emu_m2.py --start-mem DUMP --lo 21f000 --entry 14741 --ingame
// --swapticks 4 --tickins 2000000 --stop 14741#(N+1); compare with tools/dev/level_pass_cmp.mjs)
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { buildMemory } = await import(R + '/src/game/image.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { gameFile } = await import(R + '/tests/unit/fixtures.js');
const { coverage } = await import(R + '/src/game/cover.js');
const [dump, nArg, strictArg, out] = process.argv.slice(2);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x21f000, new Uint8Array(fs.readFileSync(dump)));
const s = new Session(mem, { strict: strictArg === '1', fs: await nodeSyncFS() });
const first = new Map(), count = new Map();
let seen = 0, p = 0;
for (; p < Number(nArg); p++) {
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); if (process.env.STACK) console.log(e.stack); break; }
  const rec = s.g.recoveries;
  for (; seen < rec.length; seen++) {
    const k = (process.env.FULL ? String(rec[seen]) : String(rec[seen]).replace(/\(.*$/, '')).slice(0, 140);
    if (!first.has(k)) first.set(k, p);
    count.set(k, (count.get(k) || 0) + 1);
  }
}
if (p === Number(nArg)) console.log(`${p} passes${strictArg === '1' ? ' strict' : ''}`);
for (const [k, q] of [...first].sort((a, b) => a[1] - b[1])) console.log(String(q).padStart(5), String(count.get(k)).padStart(6) + 'x', k);
if (coverage.size) console.log('coverage', JSON.stringify([...coverage]));
if (out) fs.writeFileSync(out, mem.u8a.subarray(0x21f000, 0x860000));
