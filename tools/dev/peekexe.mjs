// EXPLORATORY: dump bytes/dwords of the relocated ZED.EXE image at static addresses.
// Usage: Z_DATA_ROOT=... node tools/dev/peekexe.mjs ADDR LEN [d]
import fs from 'node:fs';
import path from 'node:path';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { buildMemory } = await import(R + '/src/game/image.js');
const { S } = await import(R + '/src/game/memory.js');
const DATA = process.env.Z_DATA_ROOT || R;
const { mem } = buildMemory(new Uint8Array(fs.readFileSync(path.join(DATA, 'game/Z/ZED.EXE'))));
const a = parseInt(process.argv[2], 16), n = parseInt(process.argv[3] || '64', 16);
const live2static = (v) => (v >= 0x21f000 && v < 0x2ce000 ? v - 0x20f000 : v >= 0x2ce000 ? v - 0x1fe000 : v);
if (process.argv[4] === 'd') {
  for (let i = 0; i < n; i += 4) console.log((a + i).toString(16), live2static(mem.u32(S(a + i))).toString(16));
} else {
  const out = [];
  for (let i = 0; i < n; i++) out.push(mem.u8(S(a + i)).toString(16).padStart(2, '0'));
  for (let i = 0; i < out.length; i += 32) console.log((a + i).toString(16), out.slice(i, i + 32).join(' '));
}
