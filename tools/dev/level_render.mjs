// EXPLORATORY (not a test): set up level N (tests/unit/levels.js) and run its main loop with the
// renderer after every pass (as the browser does), strict; reports the first stop of the
// simulation or the renderer. Optional: write the frame of the last pass as a PPM.
//   node tools/dev/level_render.mjs LEVEL [passes=100] [out.ppm]
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const [lv, nArg, out] = process.argv.slice(2);
const N = Number(nArg || 100);
const { c, error } = await levelSetupFromCapture(Number(lv));
if (error) throw error;
const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS() });
s.dacFromFadeState?.();
let p = 0;
let fb = null;
for (; p < N; p++) {
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`level ${lv} pass ${p} (simulation): ${e.message}`); break; }
  try { fb = s.render(); } catch (e) { console.log(`level ${lv} pass ${p} (renderer): ${e.message}`); if (process.env.STACK) console.log(e.stack); break; }
}
if (p === N) console.log(`level ${lv}: ${N} passes rendered`);
if (out && fb) {
  const w = 640, h = 400;
  const rgb = Buffer.alloc(w * h * 3);
  const pal = s.dac;
  for (let i = 0; i < w * h; i++) {
    const v = fb.pixels[i];
    rgb[i * 3] = (pal[v * 3] * 255 / 63) | 0;
    rgb[i * 3 + 1] = (pal[v * 3 + 1] * 255 / 63) | 0;
    rgb[i * 3 + 2] = (pal[v * 3 + 2] * 255 / 63) | 0;
  }
  fs.writeFileSync(out, Buffer.concat([Buffer.from(`P6\n${w} ${h}\n255\n`), rgb]));
}
