// EXPLORATORY: the long SVGA frame comparison of tests/unit/frameslong.test.js for one level with
// the differing pixels' bounding box per loop head. Usage: node tools/dev/frames_long_cmp.mjs LEVEL [FIRSTPASS=0]
// OUT=prefix writes the port's frame as prefix.port_K.bin (displayed page + DAC, the oracle's layout).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { Session } = await import(R + '/src/host/session.js');
const DIR = path.join(process.env.Z_DATA_ROOT || R, 'local/captures/oracle/frames_long');
const [lv, from = '0'] = process.argv.slice(2);
const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'meta.json'), 'utf8')).levels[lv];
const { c, error } = await levelSetupFromCapture(Number(lv));
if (error) throw error;
const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS(), svga: 'empty' });
s.dacFromFadeState();
let p = 0;
for (const k of meta.heads) {
  if (k < Number(from)) continue;
  for (; p < k; p++) { s.addTicks(4); try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); process.exit(1); } }
  const o = zlib.gunzipSync(fs.readFileSync(path.join(DIR, `${String(lv).padStart(2, '0')}_${k}.svga.gz`)));
  const px = s.render().pixels;
  let n = 0, x0 = 999, y0 = 999, x1 = -1, y1 = -1;
  for (let i = 0; i < 256000; i++) {
    if (px[i] !== o[i]) { n++; const x = i % 640, y = (i / 640) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  let dac = 0;
  for (let i = 0; i < 768; i++) if (s.dac[i] !== o[256000 + i]) dac++;
  if (process.env.OUT) fs.writeFileSync(`${process.env.OUT}.port_${k}.bin`, Buffer.concat([Buffer.from(px), Buffer.from(s.dac)]));
  if (n || dac || process.env.ALL) console.log(`head ${k}: ${n} px${n ? ` bbox ${x0},${y0}..${x1},${y1}` : ''}, ${dac} DAC`);
}
console.log(`level ${lv}: ${p} passes compared`);
