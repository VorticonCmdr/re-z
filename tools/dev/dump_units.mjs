// EXPLORATORY: list the active units of a loop-head dump (tools/dev/level_run.mjs LEVEL PASS 1 PASS OUT).
// Usage: node tools/dev/dump_units.mjs DUMP [team]
// Columns: index, +0x30 type, +0x79 kind, team, state +0x35, order +0x5a, group +0x5d, member +0x5c,
// x +0x2c, y +0x2e, health-ish +0xa5, flags +0x31.
import fs from 'node:fs';
const LO = 0x21f000;
const buf = new Uint8Array(fs.readFileSync(process.argv[2]));
const want = process.argv[3] === undefined ? null : Number(process.argv[3]);
const base = 0x162e54 + 0x1fe000 - LO;
const u8 = (o) => buf[o];
const u16 = (o) => buf[o] | (buf[o + 1] << 8);
for (let i = 0; i < 0xf0; i++) {
  const u = base + i * 0xb8;
  if (!(u8(u + 0x31) & 4)) continue;
  const team = u8(u + 0x31) & 3;
  if (want !== null && team !== want) continue;
  console.log(`${String(i).padStart(3)} type ${u8(u + 0x30).toString(16).padStart(2)} kind ${u8(u + 0x79).toString(16).padStart(2)} team ${team} st ${u8(u + 0x35).toString(16).padStart(2)} ord ${u8(u + 0x5a).toString(16).padStart(2)} grp ${String(u8(u + 0x5d)).padStart(3)} mem ${u8(u + 0x5c).toString(16).padStart(2)} x ${String(u16(u + 0x2c)).padStart(5)} y ${String(u16(u + 0x2e)).padStart(5)} a5 ${u8(u + 0xa5).toString(16)} f31 ${u8(u + 0x31).toString(16)}`);
}
