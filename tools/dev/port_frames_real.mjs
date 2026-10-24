// Dev: the port's displayed frame at each loop head from a REAL DOSBox dump, against the real 640x400 frames of later stops
// (capture_scenario.py tick<k>.rgb + .dac, 6-bit DAC scaled to 8 bit by DOSBox as round(v * 255 / 63)).
//   node tools/dev/port_frames_real.mjs DIR START_STOP SCRIPTFILE FIRST LAST
//   env PAIRS=HEAD:STOP,.. compares chosen heads with chosen stops instead.
//   the real stop START_STOP + i (consecutive dumps) is compared with the port's loop head 1 + i.
import fs from 'node:fs';
import path from 'node:path';
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { bootEnvironment } from '../../src/game/bootlevel.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { Session } from '../../src/host/session.js';
import { runScript } from '../../tests/unit/ingame.js';

const [dir, startStop, scriptFile, first, last] = process.argv.slice(2);
const CAP = 0x2ce000;
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(CAP, new Uint8Array(fs.readFileSync(path.join(dir, `tick${startStop}.mem`))));
const fsys = await nodeSyncFS();
const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
const s = new Session(mem, { env, fs: fsys, svga: process.env.SVGA === '0' ? null : 'seed' }); // the SVGA video memory model: draw-time frames (object names, effects), seeded with the start frame
s.dacFromFadeState();
export function frameDiff(fb, rgbFile, dac = fb.palette6) { // dac: the session's 6-bit DAC (s.dac; fb.palette6 can hold the environment's stale one with the SVGA model)
  const real = fs.readFileSync(rgbFile);
  let n = 0;
  const bad = [];
  for (let i = 0; i < 640 * 400; i++) {
    const c = fb.pixels[i] * 3;
    const r = Math.round((dac[c] * 255) / 63), g = Math.round((dac[c + 1] * 255) / 63), b = Math.round((dac[c + 2] * 255) / 63);
    if (r !== real[i * 3] || g !== real[i * 3 + 1] || b !== real[i * 3 + 2]) { n++; if (bad.length < 3) bad.push([i % 640, (i / 640) | 0]); }
  }
  return { n, bad };
}
const pairs = process.env.PAIRS ? new Map(process.env.PAIRS.split(',').map((x) => x.split(':').map(Number))) : null; // HEAD:STOP,..
runScript(s, fs.readFileSync(scriptFile, 'utf8').trim(), pairs ? Math.max(...pairs.keys()) : +last, {
  ticks: 4,
  at: (k, ss) => {
    if (pairs ? !pairs.has(k) : k < +first) return;
    const stop = pairs ? pairs.get(k) : +startStop + k - 1;
    const fbr = ss.render();
    if (process.env.OUT) { // OUT=prefix: the port's frame as raw 640x400 RGB (OUTprefix<head>.rgb, tools/dev/rgb2png.py)
      const o = Buffer.alloc(640 * 400 * 3);
      for (let i = 0; i < 640 * 400; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = Math.round((ss.dac[fbr.pixels[i] * 3 + j] * 255) / 63);
      fs.writeFileSync(`${process.env.OUT}${k}.rgb`, o);
    }
    const r = frameDiff(fbr, path.join(dir, `tick${stop}.rgb`), ss.dac);
    console.log(`port head ${k} vs real stop ${stop}: differing pixels ${r.n} ${JSON.stringify(r.bad)}`);
  },
});
