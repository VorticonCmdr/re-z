// EXPLORATORY: print static data tables from the level-1 memory image (static address, length).
//   node tools/dev/dump_tables.mjs 139f10:0x54 115839:0x30 ...
import { levelSetupFromCapture } from '../../tests/unit/levels.js';
import { S } from '../../src/game/memory.js';
const { c } = await levelSetupFromCapture(1);
const m = c.g.m;
for (const spec of process.argv.slice(2)) {
  const [a, n] = spec.split(':');
  const addr = parseInt(a, 16), len = Number(n);
  const bytes = [...m.u8a.subarray(S(addr), S(addr) + len)];
  for (let i = 0; i < len; i += 16) console.log((addr + i).toString(16).padStart(6, '0'), bytes.slice(i, i + 16).map((x) => x.toString(16).padStart(2, '0')).join(' '));
  console.log('');
}
