// EXPLORATORY: unit summary of capture_scenario loop-head dumps (state, position, fields).
// Usage: Z_DATA_ROOT=... node tools/dev/scenunits.mjs idle_long 108 109 ...
import fs from 'node:fs';
import path from 'node:path';
const DATA = process.env.Z_DATA_ROOT;
const LO = 0x2ce000, S = (a) => a + 0x1fe000;
const run = process.argv[2];
for (const k of process.argv.slice(3)) {
  const b = fs.readFileSync(path.join(DATA, 'local/captures/scenarios', run, `tick${k}.mem`));
  const u8 = (a) => b[a - LO], u16 = (a) => b.readUInt16LE(a - LO), u32 = (a) => b.readUInt32LE(a - LO);
  const out = [];
  for (let i = 0; i < 24; i++) {
    const e = S(0x162e54) + i * 0xb8;
    if (!(u8(e + 0x31) & 4)) continue;
    const cell = u32(e + 0x10);
    const c = cell >= LO ? u8(cell) & 0x7f : -1;
    out.push(`u${i} st${u8(e + 0x35).toString(16)} ${u16(e + 0x2c).toString(16)},${u16(e + 0x2e).toString(16)} c${c.toString(16)} 48=${u16(e + 0x48)} 64=${u8(e + 0x64)} 5b=${u8(e + 0x5b)} 36=${u16(e + 0x36).toString(16)} 5a=${u8(e + 0x5a).toString(16)} 5c=${u8(e + 0x5c).toString(16)} 30=${u8(e + 0x30).toString(16)} 31=${u8(e + 0x31).toString(16)} 7b=${u8(e + 0x7b).toString(16)}`);
  }
  console.log(`tick ${k} pass ${u8(S(0xfe980))}\n  ` + out.join('\n  '));
}
