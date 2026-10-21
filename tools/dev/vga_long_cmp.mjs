// EXPLORATORY: the long VGA comparison of tests/unit/vgalong.test.js for one level with the differing
// pixels' bounding box per loop head. Usage: node tools/dev/vga_long_cmp.mjs LEVEL [FIRSTPASS=0]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { vgaLevel, vgaSnapshot } = await import(R + '/tests/unit/vgaroute.js');
const DIR = path.join(process.env.Z_DATA_ROOT || R, 'local/captures/oracle/vga_long');
const [lv, from = '0'] = process.argv.slice(2);
const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'meta.json'), 'utf8')).levels[lv];
const { h, g, s, startSha } = await vgaLevel(Number(lv));
if (startSha !== meta.start) console.log('start state differs from the oracle run\'s');
let p = 0;
for (const k of meta.heads) {
  if (k < Number(from)) continue;
  for (; p < k; p++) { s.addTicks(4); try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); process.exit(1); } }
  const o = zlib.gunzipSync(fs.readFileSync(path.join(DIR, `${String(lv).padStart(2, '0')}_${k}.vga.gz`)));
  const snap = vgaSnapshot(h, g);
  let n = 0, x0 = 999, y0 = 999, x1 = -1, y1 = -1;
  for (let i = 0; i < 64000; i++) {
    if (snap[i] !== o[i]) { n++; const x = i % 320, y = (i / 320) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  let dac = 0;
  for (let i = 64000; i < 64768; i++) if (snap[i] !== o[i]) dac++;
  if (process.env.OUT) fs.writeFileSync(`${process.env.OUT}.port_${k}.bin`, snap);
  if (n || dac || process.env.ALL) console.log(`head ${k}: ${n} px${n ? ` bbox ${x0},${y0}..${x1},${y1}` : ''}, ${dac} DAC`);
}
console.log(`level ${lv}: ${p} passes compared`);
