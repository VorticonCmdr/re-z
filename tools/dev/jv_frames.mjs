// Dev aid [oracle]: decoded JV film pictures of the port (VGA model, mode 13h) against the Unicorn
// oracle's VGA model. Oracle run (films played without keys after the publisher picture):
//   emu_m2.py --vga --vgasnap '20fa3#10,20fa3#40,...' --script '60:key:1;2000:key:1;4000:key:1'
// A snapshot at the N-th entry of FUN_00020fa3 (read the next frame) shows N-1 decoded frames;
// the port's (N-1)-th 'film' yield follows the (N-1)-th decode. Pixels are compared (the DAC can
// be one palette-fade step apart: FUN_000204a4 runs before the read).
// Usage: node tools/dev/jv_frames.mjs ORACLE_PREFIX N [N...]
import fs from 'node:fs';
import { bootFrames } from '../../tests/unit/frontend-run.js';

const [prefix, ...ns] = process.argv.slice(2);
const want = new Set(ns.map(Number));
const run = await bootFrames({ script: [{ key: 0x01 }] });
let films = 0;
const max = Math.max(...want);
for (let k = 0; k < 1e6 && films < max; k++) {
  const s = run.steps.next();
  if (s.done) break;
  if (s.value !== 'film') continue;
  films++;
  if (!want.has(films + 1)) continue;
  const pix = run.vga.display();
  const o = fs.readFileSync(`${prefix}.vga_20fa3_${films + 1}.bin`);
  let d = 0;
  for (let i = 0; i < 64000; i++) if (pix[i] !== o[i]) d++;
  let dd = 0;
  for (let i = 0; i < 768; i++) if (run.g.env.video.dac[i] !== o[64000 + i]) dd++;
  console.log(`film frame ${films} (scene ${run.g.d(0x10cc39 + 0x1fe000 - 0x1fe000)}): ${d} pixels differ, ${dd} DAC bytes differ, ${new Set(pix).size} colours`);
}
