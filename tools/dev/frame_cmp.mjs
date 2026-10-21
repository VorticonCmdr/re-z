// EXPLORATORY (not a test): the port's displayed frame (Session.render, the whole 640x400 screen)
// at the main-loop heads of a level against the in-game oracle's SVGA framebuffer
// (tools/oracle/emu_m2.py --svga --svgaheads 0-N, OUT.svga_K.bin = displayed page + DAC after K
// passes), palette indices compared directly. Usage:
//   [SVGA=empty|seed] node tools/dev/frame_cmp.mjs LEVEL N ORACLE_PREFIX [first=0] [ppmDir]
// SVGA: the session draws into the SVGA model (src/game/svga.js) instead of rendering the
// loop-head state.
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const [lv, nArg, prefix, firstArg, ppm] = process.argv.slice(2);
const N = Number(nArg);
const first = Number(firstArg || 0);
const { c, error } = await levelSetupFromCapture(Number(lv));
if (error) throw error;
const s = new Session(c.mem, { strict: process.env.LOOSE ? false : true, fs: await nodeSyncFS(), svga: process.env.SVGA || null });
s.dacFromFadeState();

function writePpm(file, idx, dac) {
  const rgb = Buffer.alloc(640 * 400 * 3);
  for (let i = 0; i < 640 * 400; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = ((dac[idx[i] * 3 + k] & 63) * 255 + 31) / 63 | 0;
  fs.writeFileSync(file, Buffer.concat([Buffer.from('P6\n640 400\n255\n'), rgb]));
}

let worst = 0;
let compared = 0;
for (let k = 0; k <= N; k++) {
  if (k >= first) {
    const file = `${prefix}.svga_${k}.bin`;
    if (!fs.existsSync(file)) { if (k === N) console.log(`no ${file}`); }
    else {
    const o = new Uint8Array(fs.readFileSync(file));
    let fb;
    try { fb = s.render(); } catch (e) { console.log(`loop head ${k} (renderer): ${e.message}`); if (process.env.STACK) console.log(e.stack); break; }
    const px = fb.pixels;
    let n = 0, vp = 0, x0 = 640, y0 = 400, x1 = -1, y1 = -1;
    for (let i = 0; i < 256000; i++) {
      if (px[i] !== o[i]) {
        n++;
        const x = i % 640, y = (i / 640) | 0;
        if (x < 544 && y < 368) vp++;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
    }
    let dac = 0;
    for (let i = 0; i < 768; i++) if (s.dac[i] !== o[256000 + i]) dac++;
    worst = Math.max(worst, n);
    if (n || dac || process.env.ALL) console.log(`loop head ${k}: ${n} px (viewport ${vp})${n ? ` bbox ${x0},${y0}..${x1},${y1}` : ''} dac ${dac}${s.ambiguous && s.ambiguous.length ? ' ambiguous ' + s.ambiguous.join(';') : ''}`);
    if (ppm && n) {
      writePpm(`${ppm}/port_${lv}_${k}.ppm`, px, o.subarray(256000));
      writePpm(`${ppm}/orac_${lv}_${k}.ppm`, o, o.subarray(256000));
    }
    compared++;
    }
  }
  if (k === N) break;
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${k} (simulation): ${e.message}`); break; }
}
console.log(`level ${lv}: ${compared} frames compared, worst ${worst} px`);
