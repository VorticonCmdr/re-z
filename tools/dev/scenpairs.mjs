// EXPLORATORY (not a test): whole pass k -> k+1 from consecutive loop-head dumps of a
// capture_scenario.py run (tick<k>.mem = live 0x2ce000.., low<k>.bin = linear 0..0x10000),
// non-strict, all ticks at swap_wait. Lists the recoveries (untranslated paths reached) and the
// differing bytes (standard segment exclusions), optionally per region (REGIONS=lo-hi,... static).
// Usage: Z_DATA_ROOT=... node tools/dev/scenpairs.mjs idle_long 85-86 97-98 ...
//        (UNITS=1 also lists the differing unit-record fields)
import fs from 'node:fs';
import path from 'node:path';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const D = process.env.Z_DATA_ROOT || R;
const { segmentExclusions } = await import(R + '/tests/unit/segment.js');
const { S } = await import(R + '/src/game/memory.js');
const { Game } = await import(R + '/src/game/core.js');
const { buildMemory } = await import(R + '/src/game/image.js');
await import(R + '/src/game/subsys/index.js');
const { runPass } = await import(R + '/src/game/pass.js');
const { referenceAudio, installDigDriver } = await import(R + '/src/game/ail.js');
const LO = 0x2ce000;
const dir = path.join(D, 'local/captures/scenarios', process.argv[2]);
const exe = new Uint8Array(fs.readFileSync(path.join(D, 'game/Z/ZED.EXE')));
const pairs = process.argv.slice(3).map((x) => x.split('-').map(Number));
const ex = segmentExclusions();
const dump = (k) => new Uint8Array(fs.readFileSync(path.join(dir, `tick${k}.mem`)));
for (const [a, b] of pairs) {
  const { mem } = buildMemory(exe);
  mem.set(0, new Uint8Array(fs.readFileSync(path.join(dir, `low${a}.bin`))));
  mem.set(LO, dump(a));
  const exp = dump(b);
  const g = new Game(mem, { strict: false });
  g.env = {
    timing: { ticksBefore: () => 0, ticksElapsed: (gg) => Math.max(0, exp[S(0xfe96d) - LO] - gg.b(0xfe96a)) },
    input: { takeMouseEvents: () => [] },
    audio: referenceAudio(),
    video: { setDac() {}, framePixels: (x, y, w, h) => { const d = g.m.u32(S(0x1a4200)) + 0x12 - LO; return exp.slice(d, d + w * h); } },
  };
  installDigDriver(g);
  let err = '';
  try { runPass(g); } catch (e) { err = e.message; }
  const counts = new Map();
  for (const r of g.recoveries) counts.set(r, (counts.get(r) || 0) + 1);
  let n = 0;
  const buckets = new Map();
  for (let x = LO; x < LO + exp.length; x++) {
    if (ex.some(([l, h]) => x >= l && x < h)) continue;
    if (mem.u8(x) !== exp[x - LO]) { n++; const k = (x - 0x1fe000) >> 8 << 8; buckets.set(k, (buckets.get(k) || 0) + 1); }
  }
  console.log(`${a}->${b}: diff ${n}${err ? ' THROW ' + err : ''}`);
  for (const [r, c] of counts) console.log('   ', c, r.slice(0, 140));
  for (const r of (process.env.REGIONS || '').split(',').filter(Boolean)) {
    const [lo, hi] = r.split('-').map((x) => S(parseInt(x, 16)));
    let k = 0; for (let x = lo; x < hi; x++) if (mem.u8(x) !== exp[x - LO]) k++;
    console.log(`    region ${r}: ${k} differing`);
  }
  if (process.env.UNITS) {
    for (let u = 0; u < 0xf0; u++) {
      const base = S(0x162e54) + u * 0xb8;
      const f = [];
      for (let o = 0; o < 0xb8; o++) if (mem.u8(base + o) !== exp[base + o - LO]) f.push(`+${o.toString(16)}:${mem.u8(base + o).toString(16)}/${exp[base + o - LO].toString(16)}`);
      if (f.length) console.log(`    unit ${u}: ${f.join(' ')}`);
    }
  }
  console.log('    top', [...buckets].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([k, c]) => k.toString(16) + ':' + c).join(' '));
}
