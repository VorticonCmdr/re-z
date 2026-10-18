// EXPLORATORY (not an acceptance test): run one main-loop step of a pass capture in
// NON-STRICT mode, list unsupported paths hit, and diff selected regions.
// Usage: node tools/dev/seg_explore.mjs PASS SITE [region...]  (regions: static hex lo-hi)
import { loadPass, memoryFrom } from '../../tests/unit/passes.js';
import { segmentOf, segmentExclusions } from '../../tests/unit/segment.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import '../../src/game/subsys/index.js';
import { IMPL, STEPS } from '../../src/game/pass.js';

const [passName, siteHex, ...regions] = process.argv.slice(2);
const site = parseInt(siteHex, 16);
const pass = loadPass(passName);
const k = segmentOf(pass, site);
const mem = await memoryFrom(pass.stateAt(k), pass.lo);
const g = new Game(mem, { strict: false });
const step = STEPS.find((s) => s[0] === site);
IMPL.get(step[1])(g);
const exp = pass.stateAt(k + 1);
const counts = new Map();
for (const r of g.recoveries) counts.set(r, (counts.get(r) || 0) + 1);
console.log('unsupported paths hit:');
for (const [r, n] of counts) console.log(`  ${n}x ${r}`);
const ex = segmentExclusions();
for (const r of regions) {
  const [lo, hi] = r.split('-').map((x) => S(parseInt(x, 16)));
  let n = 0;
  const lines = [];
  for (let a = lo; a < hi; a++) {
    if (ex.some(([l, h]) => a >= l && a < h)) continue;
    if (mem.u8(a) !== exp[a - pass.lo]) {
      n++;
      if (lines.length < 40) lines.push(`${(a - 0x1fe000).toString(16)}: port ${mem.u8(a).toString(16)} orig ${exp[a - pass.lo].toString(16)}`);
    }
  }
  console.log(`region ${r}: ${n} differing bytes`);
  for (const l of lines) console.log('  ' + l);
}
