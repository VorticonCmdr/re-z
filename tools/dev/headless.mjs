// EXPLORATORY (not a test): headless non-strict run of level 1 from its start
// (local/captures/calls/level_start/call0.out.bin at 0x2ce000), listing the gates reached
// (first pass, count). Usage:
//   Z_DATA_ROOT=... node tools/dev/headless.mjs [passes=2000] [dumpPass outFile]
// dumpPass: write the loop-head memory 0x2ce000..0x860000 before that pass.
import fs from 'node:fs';
import path from 'node:path';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { buildMemory } = await import(R + '/src/game/image.js');
const { Session } = await import(R + '/src/host/session.js');
const DATA = process.env.Z_DATA_ROOT || R;
const N = Number(process.argv[2] || 2000);
const dumpAt = process.argv[3] !== undefined ? Number(process.argv[3]) : -1;
const { mem } = buildMemory(new Uint8Array(fs.readFileSync(path.join(DATA, 'game/Z/ZED.EXE'))));
mem.set(0x2ce000, new Uint8Array(fs.readFileSync(path.join(DATA, 'local/captures/calls/level_start/call0.out.bin'))));
const s = new Session(mem, { strict: process.env.STRICT === '1' });
const first = new Map(), count = new Map();
let seen = 0;
for (let p = 0; p < N; p++) {
  if (p === dumpAt) fs.writeFileSync(process.argv[4], s.g.m.u8a.subarray(0x2ce000, 0x860000));
  s.addTicks(s.ticksPerPass());
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); break; }
  if (process.env.STATE) { // report units in that state at the loop head
    const want = parseInt(process.env.STATE, 16);
    for (let i = 0; i < 240; i++) {
      const e = 0x360e54 + i * 0xb8;
      if ((s.g.m.u8(e + 0x31) & 4) && s.g.m.u8(e + 0x35) === want) console.log('pass', p + 1, 'unit', i, 'state', want.toString(16));
    }
  }
  const rec = s.g.recoveries;
  for (; seen < rec.length; seen++) {
    if (process.env.GREP && String(rec[seen]).includes(process.env.GREP)) console.log('pass', p, String(rec[seen]));
    const k = (process.env.FULL ? String(rec[seen]) : String(rec[seen]).replace(/\(.*$/, '')).slice(0, 140);
    if (!first.has(k)) first.set(k, p);
    count.set(k, (count.get(k) || 0) + 1);
  }
}
for (const [k, p] of [...first].sort((a, b) => a[1] - b[1])) console.log(String(p).padStart(5), String(count.get(k)).padStart(6) + 'x', k);
