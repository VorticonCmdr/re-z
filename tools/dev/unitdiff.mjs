// Dev aid: unit records (0x162e54, 0xb8 bytes) and group records (0x1857a4, 0x48 bytes) of two
// loop-head dumps (live 0x21f000..): the fields that differ, per unit. Also prints a unit's
// whole record from the first dump with UNIT=n.
//   node tools/dev/unitdiff.mjs A.bin B.bin
import fs from 'node:fs';
const [fa, fb] = process.argv.slice(2);
const a = new Uint8Array(fs.readFileSync(fa));
const b = new Uint8Array(fs.readFileSync(fb));
const LO = 0x21f000;
const L = (st) => st + 0x1fe000 - LO;
for (const [name, base, size, n] of [['unit', 0x162e54, 0xb8, 240], ['group', 0x1857a4, 0x48, 240]]) {
  for (let i = 0; i < n; i++) {
    const o = L(base) + i * size;
    const d = [];
    for (let k = 0; k < size; k++) if (a[o + k] !== b[o + k]) d.push(`+${k.toString(16)}:${a[o + k].toString(16)}/${b[o + k].toString(16)}`);
    if (d.length) console.log(`${name} ${i} (state ${a[o + 0x35].toString(16)}/${b[o + 0x35].toString(16)}, +0x30 ${a[o + 0x30].toString(16)}):`, d.join(' '));
  }
}
if (process.env.UNIT) {
  const o = L(0x162e54) + Number(process.env.UNIT) * 0xb8;
  const row = [];
  for (let k = 0; k < 0xb8; k++) row.push(a[o + k].toString(16).padStart(2, '0'));
  for (let k = 0; k < 0xb8; k += 16) console.log((k).toString(16).padStart(2, '0'), row.slice(k, k + 16).join(' '));
}
