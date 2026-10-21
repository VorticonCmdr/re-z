// EXPLORATORY: the forts of level N at its first loop head (tests/unit/levels.js): corners, states
// and the plane-1 cells whose terrain class (table 0x1057ea) is a fort class (0x64 fort 1, 0x65
// fort 2, 0x6f fort 3, 0x70 fort 4), with the pixel position a unit must stand on (FUN_00077c48:
// cell = ((x + 8) >> 4, (y + 8) >> 4)). Also the units nearest to each fort.
// Usage: node tools/dev/fortcells.mjs LEVEL
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { S } = await import(R + '/src/game/memory.js');
const { c } = await levelSetupFromCapture(Number(process.argv[2] || 1));
const g = c.g, m = g.m;
const pos = { 1: 0x1dcce2, 2: 0x1dcce0, 3: 0x1dcce4, 4: 0x1dcce6 };
for (let n = 1; n <= 4; n++) {
  console.log(`fort ${n}: state ${g.b(0x10d43c + n)} corner (${g.w(pos[n])}, ${g.w(pos[n] + 8)}) team flag 0x10d439: ${g.b(0x10d438 + n)} 0xfe934: ${g.b(0xfe933 + n)}`);
}
const cls = { 0x64: 1, 0x65: 2, 0x6f: 3, 0x70: 4 };
const cells = {};
for (let y = 0; y < 128; y++) {
  for (let x = 0; x < 128; x++) {
    const v = m.u8(S(0xfa910) + x + y * 0x80) & 0x7f; // plane 1 (FUN_00077c48 base)
    const k = g.b(0x1057ea + v);
    if (cls[k]) (cells[cls[k]] ||= []).push([x, y, v]);
  }
}
for (const [n, l] of Object.entries(cells)) console.log(`fort ${n} cells:`, l.slice(0, 12).map(([x, y, v]) => `(${x},${y})=0x${v.toString(16)} px(${x * 16},${y * 16})`).join(' '), l.length);
for (let i = 0; i < 0xf0; i++) {
  const e = S(0x162e54) + i * 0xb8;
  if (!(m.u8(e + 0x31) & 4)) continue;
  if (process.env.UNITS) console.log(`unit ${i} team ${m.u8(e + 0x31) & 3} kind 0x${m.u8(e + 0x30).toString(16)} +79 ${m.u8(e + 0x79)} state 0x${m.u8(e + 0x35).toString(16)} at (${m.u16(e + 0x2c)}, ${m.u16(e + 0x2e)}) grp ${m.u8(e + 0x5d)} +5c ${m.s8(e + 0x5c)}`);
}
