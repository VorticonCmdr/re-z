// Dev aid: values at static addresses in a 0x21f000-based memory dump (run dumps, oracle
// .emu.bin / .snap_*.bin, ingame_oracle.mjs .port.bin).
// Usage: node tools/dev/peekdump.mjs DUMP ADDR[:b|w|d|N] ...   (Lhex = live address; N = bytes)
import fs from 'node:fs';
const [file, ...specs] = process.argv.slice(2);
const d = new Uint8Array(fs.readFileSync(file));
const LO = 0x21f000;
const live = (a) => a + (a >= 0xd0000 ? 0x1fe000 : 0x20f000);
for (const sp of specs) {
  const [as, ty = 'd'] = sp.split(':');
  const l = as.startsWith('L') ? parseInt(as.slice(1), 16) : live(parseInt(as, 16));
  const o = l - LO;
  let v;
  if (ty === 'b') v = d[o].toString(16);
  else if (ty === 'w') v = (d[o] | (d[o + 1] << 8)).toString(16);
  else if (ty === 'd') v = ((d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0).toString(16);
  else v = [...d.subarray(o, o + Number(ty))].map((x) => x.toString(16).padStart(2, '0')).join(' ');
  console.log(`${as}: ${v}`);
}
