// EXPLORATORY: list units of a loop-head dump (live 0x21f000..0x860000, e.g. an oracle fixture
// local/captures/oracle/play/NN_pN.emu.bin) that pass a filter.
//   node tools/dev/scan_units.mjs DUMP 'u => u.b(0x35) === 0x19' [off:size ...]
// u.b/u.w/u.d(off) read the unit's fields, u.i = the unit index, u.addr = its static address.
import fs from 'node:fs';
const [file, filt, ...specs] = process.argv.slice(2);
const buf = new Uint8Array(fs.readFileSync(file));
const LO = 0x21f000, D3 = 0x1fe000;
const rd = (a, n) => { let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + buf[a + D3 - LO + i]; return v; };
const f = eval(filt || '(u => true)');
const fields = specs.length ? specs : ['35:b', '5a:b', '5b:b', '5c:b', '5d:b', '30:b', '79:b', '2c:w', '2e:w', '36:w', '7f:b', '24:d'];
const cnt = Number(process.env.COUNT || 300);
for (let i = 0; i < cnt; i++) {
  const addr = 0x162e54 + i * 0xb8;
  const u = { i, addr, b: (o) => rd(addr + o, 1), w: (o) => rd(addr + o, 2), d: (o) => rd(addr + o, 4), rd };
  if (!f(u)) continue;
  console.log(`unit ${i}: ${fields.map((x) => { const [o, t] = x.split(':'); return `+${o}=${rd(addr + parseInt(o, 16), t === 'b' ? 1 : t === 'w' ? 2 : 4).toString(16)}`; }).join(' ')}`);
}
