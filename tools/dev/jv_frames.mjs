// Dev aid [oracle]: decoded JV film pictures of the port (VGA model, mode 13h) against the Unicorn
// oracle's VGA model (tools/oracle/emu_m2.py --vga --jvsnap SCENE:FRAME,...: the picture at the
// entry of FUN_00020fa3 when [0x1e0f98] = FRAME frames of cutscene SCENE are decoded). The port's
// picture is taken at its 'film' yield with the same counter. Pixels are compared; the DAC can be
// one palette-fade step apart (FUN_000204a4 runs before the next read).
// Usage: node tools/dev/jv_frames.mjs ORACLE_PREFIX SCENE:FRAME [SCENE:FRAME...]
//   e.g. an oracle run with --script '60:key:1;250:key:1;9000:key:1' --jvsnap 3:20,3:100 (the logo
//   cut short, the intro played) and the port with the same keys (the logo's Esc after 30 frames).
import fs from 'node:fs';
import { bootFrames } from '../../tests/unit/frontend-run.js';

const [prefix, ...specs] = process.argv.slice(2);
const want = specs.map((s) => s.split(':').map(Number));
const jvAt = (scene, n) => (g) => g.d(0x10cc39) === scene && g.d(0x11de40) !== 0 && (g.d(0x1e0f98) | 0) >= n;
const run = await bootFrames({ script: [{ key: 0x01 }, { key: 0x01, when: jvAt(2, 30) }] });
const left = new Set(want.map((w) => w.join(':')));
for (let k = 0; k < 1e7 && left.size; k++) {
  const s = run.steps.next();
  if (s.done) break;
  if (s.value !== 'film') continue;
  const key = `${run.g.d(0x10cc39)}:${run.g.d(0x1e0f98)}`;
  if (!left.has(key)) continue;
  left.delete(key);
  const pix = run.vga.display();
  const o = fs.readFileSync(`${prefix}.jv_${key.replace(':', '_')}.bin`);
  let d = 0;
  for (let i = 0; i < 64000; i++) if (pix[i] !== o[i]) d++;
  let dd = 0;
  for (let i = 0; i < 768; i++) if (run.g.env.video.dac[i] !== o[64000 + i]) dd++;
  console.log(`cutscene ${key}: ${d} pixels differ, ${dd} DAC bytes differ, ${new Set(pix).size} colours`);
}
if (left.size) console.log('not reached:', [...left].join(' '));
