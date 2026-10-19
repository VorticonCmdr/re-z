// EXPLORATORY: replay a run capture strictly to checkpoint K and print the differing bytes as
// static-address ranges (port/original), merged when closer than 16 bytes.
// Usage: Z_DATA_ROOT=... node tools/dev/diff_at.mjs NAME K [maxRanges]
import { loadRun, replayRun, exclusionMask } from '../../tests/unit/replay.js';
import { replayExclusions } from '../../tests/unit/segment.js';

const [name, kArg, maxArg = '60'] = process.argv.slice(2);
const run = loadRun(name);
const k = +kArg;
const toStatic = (a) => (a >= 0x21f000 && a < 0x2ce000 ? a - 0x20f000 : a >= 0x2ce000 && a < 0x402000 ? a - 0x1fe000 : a);
await replayRun(run, {
  last: k,
  checkAt: (c) => c === k,
  onCheckpoint: (c, d, g) => {
    const exp = run.dump(c);
    const mask = exclusionMask(run.lo, run.hi, replayExclusions());
    const diffs = [];
    for (let o = 0; o < exp.length; o++) {
      const a = run.lo + o;
      if (mask[o] || g.m.u8(a) === exp[o]) continue;
      diffs.push(a);
    }
    const ranges = [];
    for (const a of diffs) {
      const r = ranges.at(-1);
      if (r && a - r[1] < 16) r[1] = a; else ranges.push([a, a]);
    }
    console.log(`loop head ${c}: ${diffs.length} bytes in ${ranges.length} ranges`);
    for (const [a, b] of ranges.slice(0, +maxArg)) {
      const port = [], orig = [];
      for (let x = a; x <= Math.min(b, a + 11); x++) { port.push(g.m.u8(x).toString(16)); orig.push(exp[x - run.lo].toString(16)); }
      console.log(`  ${toStatic(a).toString(16)}..${toStatic(b).toString(16)} (${b - a + 1}) port ${port.join(' ')} orig ${orig.join(' ')}`);
    }
  },
});
