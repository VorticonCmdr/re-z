// EXPLORATORY: the particle pool (0x149714, 0x2c-byte records, 0xfc18 = free) of a loop-head dump: counts [0xf41ac] / [0x1c5414], the first
// records (x, flags, callbacks) of the active ones.   node tools/dev/scan_particles.mjs DUMP [max=40]
import fs from 'node:fs';
const [file, max] = process.argv.slice(2);
const buf = new Uint8Array(fs.readFileSync(file));
const LO = 0x21f000, D3 = 0x1fe000;
const u8 = (a) => buf[a + D3 - LO];
const u16 = (a) => u8(a) | (u8(a + 1) << 8);
const u32 = (a) => (u16(a) | (u16(a + 2) << 16)) >>> 0;
console.log('count f41ac', u32(0xf41ac), '1c5414', u32(0x1c5414), 'view', u16(0xf3f60), u16(0xf3f64));
let act = 0, first = -1;
for (let i = 0; i < u32(0xf41ac); i++) {
  const a = 0x149714 + i * 0x2c;
  if (u16(a) === 0xfc18) { if (first < 0) first = i; continue; }
  act++;
  if (act <= Number(max || 40)) console.log(i, 'x', u16(a).toString(16), 'y', u16(a + 2).toString(16), 'z', u16(a + 4).toString(16), '+6', u16(a + 6).toString(16), '+8', u16(a + 8).toString(16), 'k', u8(a + 0x18).toString(16), 'life', u16(a + 0x12).toString(16), 'cb', (u32(a + 0x14) - 0x20f000).toString(16), 'v', u8(a + 0xa).toString(16), u8(a + 0xb).toString(16), u8(a + 0xc).toString(16));
}
console.log('active', act, 'first free', first);
