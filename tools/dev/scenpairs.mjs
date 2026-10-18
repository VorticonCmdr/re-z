// EXPLORATORY (not a test): whole-pass pairs k -> k+1 from consecutive loop-head dumps of a
// capture_scenario directory (local/captures/scenarios/<name>/tick<k>.mem, range 0x2ce000..),
// non-strict, all ticks at swap_wait (as tools/dev/tickpairs.mjs).
// Usage: Z_DATA_ROOT=... node tools/dev/scenpairs.mjs idle_long 108-109 109-110
//   UNITS=1: list differing bytes inside the unit table (unit, offset, port, original)
import fs from 'node:fs';
import path from 'node:path';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { segmentExclusions } = await import(R + '/tests/unit/segment.js');
const { S } = await import(R + '/src/game/memory.js');
const { buildMemory } = await import(R + '/src/game/image.js');
const { Game } = await import(R + '/src/game/core.js');
await import(R + '/src/game/subsys/index.js');
const { runPass } = await import(R + '/src/game/pass.js');
const { referenceAudio, installDigDriver } = await import(R + '/src/game/ail.js');
const DATA = process.env.Z_DATA_ROOT || R;
const run = process.argv[2];
const dir = path.join(DATA, 'local/captures/scenarios', run);
const pairs = process.argv.slice(3).map((x) => x.split('-').map(Number));
const ex = segmentExclusions();
const exe = new Uint8Array(fs.readFileSync(path.join(DATA, 'game/Z/ZED.EXE')));
const LO = 0x2ce000;
const load = (k) => new Uint8Array(fs.readFileSync(path.join(dir, `tick${k}.mem`)));
for (const [a, b] of pairs) {
  const ta = load(a), exp = load(b);
  const { mem } = buildMemory(exe);
  mem.set(LO, ta);
  const at = (x) => exp[x - LO];
  const g = new Game(mem, { strict: false });
  g.env = {
    timing: { ticksBefore: () => 0, ticksElapsed: (gg) => Math.max(0, at(S(0xfe96d)) - gg.b(0xfe96a)) },
    input: { takeMouseEvents: () => [] },
    audio: referenceAudio(),
    video: { setDac() {}, framePixels: (x, y, w, h) => { const d = g.m.u32(S(0x1a4200)) + 0x12; return exp.slice(d - LO, d - LO + w * h); } },
  };
  installDigDriver(g);
  let err = '';
  try { runPass(g); } catch (e) { err = e.message; }
  const counts = new Map();
  for (const r of g.recoveries) counts.set(r, (counts.get(r) || 0) + 1);
  let n = 0; const buckets = new Map();
  const units = [];
  for (let x = LO; x < LO + exp.length && x < 0x860000; x++) {
    if (ex.some(([l, h]) => x >= l && x < h)) continue;
    if (mem.u8(x) !== at(x)) {
      n++; const k = (x - 0x1fe000) >> 8 << 8; buckets.set(k, (buckets.get(k) || 0) + 1);
      const u = x - S(0x162e54);
      if (u >= 0 && u < 0xb8 * 241) units.push(`u${Math.floor(u / 0xb8)}+${(u % 0xb8).toString(16)}:${mem.u8(x).toString(16)}/${at(x).toString(16)}`);
    }
  }
  console.log(`${run} ${a}->${b}: diff ${n}${err ? ' THROW ' + err : ''}`);
  for (const [r, c] of counts) console.log('   ', c, r.slice(0, 160));
  for (const r of (process.env.REGIONS || '').split(',').filter(Boolean)) {
    const [lo, hi] = r.split('-').map((x) => S(parseInt(x, 16)));
    let k = 0; for (let x = lo; x < hi; x++) if (mem.u8(x) !== at(x)) k++;
    console.log(`    region ${r}: ${k} differing`);
  }
  if (process.env.UNITS) console.log('    units (port/orig):', units.join(' '));
  console.log('    top', [...buckets].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, c]) => k.toString(16) + ':' + c).join(' '));
}
