// EXPLORATORY: territory records (0x17de88, 0x1e bytes) of a loop-head dump: rectangle (cells), owner, flag cell, flags.
//   node tools/dev/territories.mjs DUMP
import fs from 'node:fs';
const d = new Uint8Array(fs.readFileSync(process.argv[2]));
const o = (0x17de88 + 0x1fe000) - 0x21f000;
const w = (a) => d[a] | (d[a + 1] << 8);
for (let i = 0; i < 64; i++) {
  const r = o + i * 0x1e;
  if (d.slice(r, r + 0x1e).every((x) => x === 0)) continue;
  console.log(i, 'rect', [0, 2, 4, 6].map((k) => w(r + k)).join(','), 'owner', d[r + 8], 'flagcell', d[r + 0x12], d[r + 0x13], 'flags', d[r + 0x18].toString(16), [...d.slice(r, r + 0x1e)].map((x) => x.toString(16).padStart(2, '0')).join(' '));
}
