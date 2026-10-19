// EXPLORATORY (not a test): set up level N from the level_load capture's entry (tests/unit/levels.js)
// and run its main loop headlessly (4 ticks per pass, no input). Lists the gates reached (non-strict)
// or the strict stop. Usage:
//   node tools/dev/level_run.mjs LEVEL [passes=1000] [strict=0] [dumpPass outFile]
// dumpPass: write the loop-head memory 0x21f000..0x860000 before that pass (start state of
// tools/oracle/emu_m2.py --lo 21f000 --entry 14741 --ingame).
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const [lv, nArg, strictArg, dumpArg, out] = process.argv.slice(2);
const N = Number(nArg || 1000);
const strict = strictArg === '1';
const dumpAt = dumpArg !== undefined ? Number(dumpArg) : -1;
const { c, error } = await levelSetupFromCapture(Number(lv));
if (error) throw error;
const s = new Session(c.mem, { strict, fs: await nodeSyncFS() });
const first = new Map(), count = new Map();
let seen = 0;
let p = 0;
for (; p < N; p++) {
  if (p === dumpAt) fs.writeFileSync(out, s.g.m.u8a.subarray(0x21f000, 0x860000));
  s.addTicks(s.ticksPerPass());
  try { s.pass(); } catch (e) { console.log(`level ${lv} pass ${p}: ${e.message}`); if (process.env.STACK) console.log(e.stack); break; }
  const rec = s.g.recoveries;
  for (; seen < rec.length; seen++) {
    const k = (process.env.FULL ? String(rec[seen]) : String(rec[seen]).replace(/\(.*$/, '')).slice(0, 140);
    if (!first.has(k)) first.set(k, p);
    count.set(k, (count.get(k) || 0) + 1);
  }
}
if (p === N) console.log(`level ${lv}: ${N} passes${strict ? ' strict' : ''}`);
for (const [k, q] of [...first].sort((a, b) => a[1] - b[1])) console.log(String(q).padStart(5), String(count.get(k)).padStart(6) + 'x', k);
if (p === dumpAt) fs.writeFileSync(out, s.g.m.u8a.subarray(0x21f000, 0x860000));
