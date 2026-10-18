// EXPLORATORY (not a test): pass k -> k+1 from consecutive loop-head RAM dumps, non-strict, all ticks at swap_wait.
// Usage: Z_DATA_ROOT=... node tools/dev/tickpairs.mjs l1s_runA 0-1 1-2   (runs: docs/evidence/scenarios)
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { loadTick } = await import(R + '/tests/unit/ticks.js');
const { segmentExclusions } = await import(R + '/tests/unit/segment.js');
const { Memory, S } = await import(R + '/src/game/memory.js');
const { Game } = await import(R + '/src/game/core.js');
await import(R + '/src/game/subsys/index.js');
const { runPass } = await import(R + '/src/game/pass.js');
const run = process.argv[2];
const pairs = process.argv.slice(3).map((x) => x.split('-').map(Number));
const ex = segmentExclusions();
for (const [a, b] of pairs) {
  const ta = loadTick(run, a, { verify: false }), tb = loadTick(run, b, { verify: false });
  const mem = new Memory(); mem.u8a.set(ta.mem.subarray(0, mem.u8a.length));
  const g = new Game(mem, { strict: false });
  const exp = tb.mem;
  g.env = {
    timing: { ticksBefore: () => 0, ticksElapsed: (gg) => Math.max(0, exp[S(0xfe96d)] - gg.b(0xfe96a)) },
    input: { takeMouseEvents: () => [] },
    audio: new Proxy({}, { get: (_, n) => () => { throw new Error('Miles ' + String(n)); } }),
    video: { setDac() {}, framePixels: (x, y, w, h) => { const d = g.m.u32(S(0x1a4200)) + 0x12; return exp.slice(d, d + w * h); } },
  };
  let err = '';
  try { runPass(g); } catch (e) { err = e.message; }
  const counts = new Map();
  for (const r of g.recoveries) counts.set(r, (counts.get(r) || 0) + 1);
  let n = 0; const buckets = new Map();
  for (let x = 0x2ce000; x < 0x860000; x++) {
    if (ex.some(([l, h]) => x >= l && x < h)) continue;
    if (mem.u8(x) !== exp[x]) { n++; const k = (x - 0x1fe000) >> 8 << 8; buckets.set(k, (buckets.get(k) || 0) + 1); }
  }
  console.log(`${run} ${a}->${b}: diff ${n}${err ? ' THROW ' + err : ''}`);
  for (const [r, c] of counts) console.log('   ', c, r.slice(0, 140));
  for (const r of (process.env.REGIONS || '').split(',').filter(Boolean)) {
    const [lo, hi] = r.split('-').map((x) => S(parseInt(x, 16)));
    let k = 0; for (let x = lo; x < hi; x++) if (mem.u8(x) !== exp[x]) k++;
    console.log(`    region ${r}: ${k} differing`);
  }
  console.log('    top', [...buckets].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, c]) => k.toString(16) + ':' + c).join(' '));
}
