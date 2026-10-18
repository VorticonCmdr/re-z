// EXPLORATORY: dump unit records before / after the do_robots segment of a pass capture
// (second line: only the bytes that changed).
// Usage: node tools/dev/units_dump.mjs PASS SITE unit...
import { loadPass } from '../../tests/unit/passes.js';
import { segmentOf } from '../../tests/unit/segment.js';
import { S } from '../../src/game/memory.js';

const [passName, siteHex, ...units] = process.argv.slice(2);
const pass = loadPass(passName);
const k = segmentOf(pass, parseInt(siteHex, 16));
const a = pass.stateAt(k);
const b = pass.stateAt(k + 1);
const hex = (v) => v.toString(16).padStart(2, '0');
for (const u of units.map(Number)) {
  const base = S(0x162e54 + u * 0xb8) - pass.lo;
  console.log(`unit ${u} state ${hex(a[base + 0x35])} -> ${hex(b[base + 0x35])}`);
  for (let r = 0; r < 0xb8; r += 16) {
    let l1 = '';
    let l2 = '';
    for (let i = r; i < Math.min(r + 16, 0xb8); i++) {
      l1 += hex(a[base + i]) + ' ';
      l2 += (a[base + i] === b[base + i] ? '.. ' : hex(b[base + i]) + ' ');
    }
    console.log(`  +${hex(r)} ${l1}\n       ${l2}`);
  }
}
