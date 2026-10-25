// EXPLORATORY: print NUL / 0xff-terminated strings (ADDR) or dwords (ADDR:d) of the fresh memory image (static addresses).
//   node tools/dev/strs.mjs 652a9 67193:d ...
import fs from 'node:fs';
import { buildMemory } from '../../src/game/image.js';
import { S } from '../../src/game/memory.js';
const { mem } = buildMemory(new Uint8Array(fs.readFileSync('game/Z/ZED.EXE')));
for (const spec of process.argv.slice(2)) {
  const [a, n] = spec.split(':');
  const addr = parseInt(a, 16);
  if (n) { console.log(a, mem.u32(S(addr)).toString(16)); continue; }
  let s = '';
  for (let i = 0; i < 200; i++) { const c = mem.u8(S(addr) + i); if (c === 0 || c === 0xff) break; s += c < 32 || c > 126 ? `\\x${c.toString(16)}` : String.fromCharCode(c); }
  console.log(a, JSON.stringify(s));
}
