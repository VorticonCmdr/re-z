// EXPLORATORY: selected fields of units in a pass capture before the CALL at SITE.
// Usage: node tools/dev/units.mjs PASS SITE|start|end|#N UNIT[,UNIT...] [off:size ...]
import { loadPass } from '../../tests/unit/passes.js';
import { segmentOf } from '../../tests/unit/segment.js';
import { S } from '../../src/game/memory.js';

const [passName, where, list, ...specs] = process.argv.slice(2);
const pass = loadPass(passName);
let k;
if (where === 'start') k = 0;
else if (where === 'end') k = pass.index.segments.length;
else if (where.startsWith('#')) k = parseInt(where.slice(1));
else k = segmentOf(pass, parseInt(where, 16));
const st = pass.stateAt(k);
const fields = specs.length ? specs : ['35:b', '5a:b', '5c:b', '5d:b', '2c:w', '2e:w', '32:w', '98:b', '67:b', '62:b', '14:d', '48:w', '7e:b'];
for (const u of list.split(',').map(Number)) {
  const base = S(0x162e54) + u * 0xb8 - pass.lo;
  const out = fields.map((f) => {
    const [o, t] = f.split(':');
    const off = parseInt(o, 16);
    const n = t === 'b' ? 1 : t === 'w' ? 2 : 4;
    let v = 0;
    for (let i = n - 1; i >= 0; i--) v = v * 256 + st[base + off + i];
    return `+${o}=${v.toString(16)}`;
  });
  console.log(`unit ${u}: ${out.join(' ')}`);
}
