// EXPLORATORY (not an acceptance test): run do_robots NON-STRICT on a loop-head tick capture
// and compare every unit record with the next loop head (a whole pass: other subsystems may
// also touch units; only the fe91b/f3d07 toggle of `animation` is applied first). Prints unit states, unsupported paths and per-unit differing offsets.
// Usage: node tools/dev/tick_units.mjs RUN PASS     (local/captures/<RUN>/tick<PASS>.mem)
//        node tools/dev/tick_units.mjs DIR PASS     (DIR containing tick<PASS>.mem, e.g. a scenario)
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT, gameFile } from '../../tests/unit/fixtures.js';
import { buildMemory } from '../../src/game/image.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import { doRobots } from '../../src/game/subsys/robots.js';

const [run, passStr] = process.argv.slice(2);
const n = Number(passStr);
const dir = fs.existsSync(run) ? run : path.join(DATA_ROOT, 'local/captures', run);
// full 16 MB RAM, or (scenario dumps) only the data range 0x2ce000..0x860000
const read = (k) => {
  const f = new Uint8Array(fs.readFileSync(path.join(dir, `tick${k}.mem`)));
  if (f.length === 0x860000 - 0x2ce000) {
    const full = new Uint8Array(0x880000);
    full.set(f, 0x2ce000);
    return full;
  }
  return f;
};
const a = read(n);
const b = read(n + 1);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
const hi = 0x880000;
mem.set(S(0xd0000), a.subarray(S(0xd0000), hi));
const g = new Game(mem, { strict: false });
const unsup = g.unsupported.bind(g);
g.unsupported = (w, d) => unsup(w, `${d} [unit ${g.b(0xfe980)}]`);
const states = [];
for (let i = 0; i < 0xf0; i++) {
  const e = S(0x162e54) + i * 0xb8;
  if (a[e + 0x31] & 4) states.push(`${i}:${a[e + 0x35].toString(16)}`);
}
console.log('units (index:state):', states.join(' '));
// approximate the earlier steps of the pass that unit code reads: animation (0x1a900)
g.setb(0xfe91b, ~g.b(0xfe91b));
if (g.b(0xfe91b)) g.setw(0xf3d07, (g.w(0xf3d07) + 1) & 3);
doRobots(g);
const counts = new Map();
for (const r of g.recoveries) counts.set(r, (counts.get(r) || 0) + 1);
console.log('unsupported paths hit:');
for (const [r, c] of counts) console.log(`  ${c}x ${r}`);
for (let i = 0; i < 0xf0; i++) {
  const e = S(0x162e54) + i * 0xb8;
  if (!(a[e + 0x31] & 4)) continue;
  const offs = [];
  for (let o = 0; o < 0xb8; o++) {
    if (mem.u8(e + o) !== b[e + o]) offs.push(`+${o.toString(16)}:${mem.u8(e + o).toString(16)}/${b[e + o].toString(16)}`);
  }
  console.log(`unit ${i} state ${a[e + 0x35].toString(16)}->${b[e + 0x35].toString(16)} ${offs.length ? offs.join(' ') : 'exact'}`);
}
