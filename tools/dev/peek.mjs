// EXPLORATORY: print values at static addresses in a pass capture before the CALL at SITE
// ('start', 'end' or '#N' = state after N segments).
// Usage: node tools/dev/peek.mjs PASS SITE|start|end|#N ADDR[:b|w|d|N] ...  (Lhex = live address)
import { loadPass } from '../../tests/unit/passes.js';
import { segmentOf } from '../../tests/unit/segment.js';
import { S } from '../../src/game/memory.js';

const [passName, where, ...specs] = process.argv.slice(2);
const pass = loadPass(passName);
let k;
if (where === 'start') k = 0;
else if (where === 'end') k = pass.index.segments.length;
else if (where.startsWith('#')) k = parseInt(where.slice(1));
else k = segmentOf(pass, parseInt(where, 16));
const st = pass.stateAt(k);
for (const sp of specs) {
  const [a, t = 'd'] = sp.split(':');
  const live = a.startsWith('L') ? parseInt(a.slice(1), 16) : S(parseInt(a, 16));
  const o = live - pass.lo;
  const n = t === 'b' ? 1 : t === 'w' ? 2 : t === 'd' ? 4 : parseInt(t);
  const bytes = Array.from(st.subarray(o, o + n));
  let v = '';
  if (n <= 4) v = ' = 0x' + bytes.reduceRight((acc, b) => acc * 256 + b, 0).toString(16);
  console.log(`${a}: ${bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ')}${v}`);
}
