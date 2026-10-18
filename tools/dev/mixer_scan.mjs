// EXPLORATORY: per segment, changed bytes in the Miles areas (static 0x144000..0x145000 and
// live 0x402000..0x40a000) outside the standard exclusions.
import { loadPass } from '../../tests/unit/passes.js';
import { segmentExclusions } from '../../tests/unit/segment.js';
import { S } from '../../src/game/memory.js';

const pass = loadPass(process.argv[2]);
const ex = segmentExclusions();
const areas = [[S(0x144000), S(0x145000)], [0x402000, 0x40a000]];
let prev = pass.stateAt(0);
const union = new Set();
for (let k = 0; k < pass.index.segments.length; k++) {
  const cur = pass.stateAt(k + 1);
  let n = 0;
  let lo = Infinity;
  let hi = 0;
  for (const [l, h] of areas) {
    for (let a = l; a < h; a++) {
      if (ex.some(([x, y]) => a >= x && a < y)) continue;
      if (prev[a - pass.lo] !== cur[a - pass.lo]) { n++; lo = Math.min(lo, a); hi = Math.max(hi, a); union.add(a < 0x400000 ? (a - 0x1fe000).toString(16) : 'L' + (a >> 8).toString(16)); }
    }
  }
  if (n) console.log(`seg ${k} stop ${pass.index.segments[k].stop_at}: ${n} bytes, ${(lo).toString(16)}..${hi.toString(16)}`);
  prev = cur;
}
console.log([...union].join(' '));
