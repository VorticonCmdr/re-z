// EXPLORATORY: level 1 units, buildings and objects at the first loop head.
import { levelSetupFromCapture } from '../../tests/unit/levels.js';
import { S } from '../../src/game/memory.js';
const { c } = await levelSetupFromCapture(Number(process.argv[2] || 1));
const g = c.g, m = g.m;
console.log('scroll', g.w(0xf3f60), g.w(0xf3f64), 'team', g.b(0xfe91d));
console.log('roster', [...m.u8a.subarray(S(0xfe98b), S(0xfe98b) + 48)].map((x) => x.toString(16)).join(' '));
for (let i = 0; i < 240; i++) {
  const e = S(0x162e54) + i * 0xb8;
  if (!(m.u8(e + 0x31) & 4)) continue;
  console.log(`u${i} team${m.u8(e + 0x31) & 3} kind${m.u8(e + 0x30)} st${m.u8(e + 0x35).toString(16)} pos ${m.u16(e + 0x2c)},${m.u16(e + 0x2e)} grp${m.u8(e + 0x5d)} 5c=${m.u8(e + 0x5c).toString(16)} 79=${m.u8(e + 0x79)}`);
}
for (let i = 0; i < 0x23; i++) {
  const a = S(0x17c0d8) + i * 0x50;
  if (m.u8(a + 4) === 0xff) continue;
  console.log(`bld${i} type${m.u8(a + 4)} pos ${m.u16(a)},${m.u16(a + 2)} +1c=${m.u16(a + 0x1c)} +1a=${m.u16(a + 0x1a)} owner=${m.u8(m.u32(a + 0x1e) + 8)}`);
}
let n = 0;
for (let i = 0; i < 200; i++) { const e = S(0x1b188c) + i * 0x28; if (m.u16(e) !== 0xffff) n++; }
console.log('objects', n);
