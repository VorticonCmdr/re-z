// Dev: the port's in-game dialogs from a REAL DOSBox loop-head dump (tools/dosbox/capture_dialog.py: tick100.mem + dialog_<name>.rgb/.dac)
// against the real frames: the menu (M) and the pause sign (P, two animation frames). Each port dialog frame n is compared with the real shots.
//   node tools/dev/dialogs_vs_real.mjs DIR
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

const dir = process.argv[2];
const CAP = 0x2ce000;
async function session() {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(CAP, new Uint8Array(fs.readFileSync(path.join(dir, 'tick100.mem'))));
  const fsys = await nodeSyncFS();
  const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
  const s = new Session(mem, { env, fs: fsys, svga: 'seed' });
  s.dacFromFadeState();
  return s;
}
const box = [999, 999, -1, -1]; // BOX=1 prints the bounding box of the differing pixels (x0 y0 x1 y1)
function diff(s, rgbFile) {
  const real = fs.readFileSync(rgbFile);
  const fb = s.render();
  let n = 0;
  for (let i = 0; i < 640 * 400; i++) {
    const c = fb.pixels[i] * 3;
    for (let j = 0; j < 3; j++) if (Math.round((s.dac[c + j] * 255) / 63) !== real[i * 3 + j]) { n++; if (process.env.LIST && n <= 12) console.log('    px', i % 640, (i / 640) | 0, 'port', [0, 1, 2].map((q) => Math.round((s.dac[c + q] * 255) / 63)).join(','), 'real', [0, 1, 2].map((q) => real[i * 3 + q]).join(',')); if (process.env.BOX) { const x = i % 640, y = (i / 640) | 0; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); } break; }
  }
  return n;
}
const shots = (names) => names.map((n) => path.join(dir, `dialog_${n}.rgb`)).filter((f) => fs.existsSync(f));
for (const [title, script, names, until] of [
  ['menu (M)', 'L1:make:0x32;F2:brk:0xb2', ['menu'], 4],
  ['pause sign (P)', 'L1:make:0x19;F1:brk:0x99', (process.env.ONLY ? [process.env.ONLY] : ['pause_a', 'pause_b']), 4],
]) {
  const s = await session();
  const out = [];
  runScript(s, script, until, { ticks: 4, maxFrames: 12, frame: (n, ss) => { out.push([n, shots(names).map((f) => diff(ss, f))]); } });
  console.log(title, process.env.BOX ? JSON.stringify(box) : '');
  for (const [n, d] of out) console.log(`  dialog frame ${n}: differing pixels vs ${names.join(' / ')}: ${d.join(' / ')}`);
}
