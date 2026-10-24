// Dev: the port's displayed frames (SVGA model seeded with the real pass-0 frame, the passes run by the port) against the real frames tick<k>.rgb of a
// capture_game.py run at the loop heads of passes k (the scripted win: the fort gun's kill, the fort sequence).
//   node tools/dev/win_frames.mjs DIR SCRIPT K,K,...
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

const [dir, script, list] = process.argv.slice(2);
const ks = list.includes('-') ? Array.from({ length: +list.split('-')[1] - +list.split('-')[0] + 1 }, (_, i) => +list.split('-')[0] + i) : list.split(',').map(Number); // K,K,... or FROM-TO
const START = +(process.env.START || 0); // the dump tick<START>.mem the port starts from (SCRIPT must be shifted to it: tools/dev/shift_script.py)
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x2ce000, new Uint8Array(fs.readFileSync(path.join(dir, `tick${START}.mem`))));
const fsys = await nodeSyncFS();
const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
const s = new Session(mem, { env, fs: fsys, svga: 'seed' });
s.dacFromFadeState();
const BEFORE = +(process.env.BEFORE || 0); // BEFORE=n: n of the pass's 4 ticks arrive at the loop head, before the pass's drawing (env.timing.ticksBefore), the rest at swap_wait
if (BEFORE) s.g.env.timing.ticksBefore = (g, site) => (site === 0x14741 ? BEFORE : 0);
if (process.env.EXTRA_TICKS) s.addTicks(+process.env.EXTRA_TICKS); // the real first pass takes 130 ticks (EXTRA_TICKS=126) and the phase words of the 70 Hz counter follow
runScript(s, fs.readFileSync(script, 'utf8').trim(), Math.max(...ks) - START + 1, {
  ticks: 4 - BEFORE,
  at: (head, ss) => {
    const k = head - 1 + START;
    if (!ks.includes(k)) return;
    const f = path.join(dir, `tick${k}.rgb`);
    if (!fs.existsSync(f)) return;
    const real = fs.readFileSync(f);
    const fb = ss.render();
    // DACREAL=1: the port's pixel indices through the REAL DAC of that head (tick<k>.dac) instead of the port's own: separates the picture from the palette
    // cycling phase (the fire colours rotate with the 70 Hz tick phase, an environment input)
    const dac = process.env.DACREAL && fs.existsSync(path.join(dir, `tick${k}.dac`)) ? fs.readFileSync(path.join(dir, `tick${k}.dac`)) : ss.dac;
    let n = 0, x0 = 999, y0 = 999, x1 = -1, y1 = -1;
    for (let i = 0; i < 640 * 400; i++) {
      const c = fb.pixels[i] * 3;
      for (let j = 0; j < 3; j++) if (Math.round((dac[c + j] * 255) / 63) !== real[i * 3 + j]) { n++; const x = i % 640, y = (i / 640) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); break; }
    }
    console.log(`pass ${k}: differing pixels ${n}${n ? ` bbox ${x0},${y0}..${x1},${y1}` : ''}`);
  },
});
