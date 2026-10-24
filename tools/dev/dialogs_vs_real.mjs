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
const START0 = process.env.START0; // START0=path of a real pass-0 loop-head dump (e.g. local/captures/game/win1_real2/tick0.mem): the port runs the first 100 idle passes itself (real ticks 130, 4, 4, ...) so the page history is the port's own, not the seed's
const CAP = 0x2ce000;
async function session(startFile) {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(CAP, new Uint8Array(fs.readFileSync(START0 || path.join(dir, startFile))));
  const fsys = await nodeSyncFS();
  const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
  const s = new Session(mem, { env, fs: fsys, svga: 'seed' });
  s.dacFromFadeState();
  if (START0) {
    s.render();
    for (let i = 0; i < 100; i++) { s.addTicks(i === 0 ? 130 : 4); s.pass(); s.render(); }
    console.log('  head pass 100: differing pixels vs the real tick100.rgb', diff(s, path.join(dir, 'tick100.rgb')));
  }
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
// each dialog from the head dump it started from (capture_dialog.py: tick100 = the menu's, quithead / pausehead = the later heads; dumps of
// an older capture without them: tick100 for all). 0x1d = Ctrl, 0x10 = Q, 0x19 = P
const have = (f) => fs.existsSync(path.join(dir, f));
for (const [title, startFile, script, names, until] of [
  ['menu (M)', 'tick100.mem', 'L1:make:0x32;F2:brk:0xb2', ['menu'], 4],
  ['quit box (Ctrl+Q)', have('quithead.mem') ? 'quithead.mem' : 'tick100.mem', 'L1:make:0x1d;L1:make:0x10;F2:brk:0x90;F2:brk:0x9d', ['quit'], 4],
  ['pause sign (P)', have('pausehead.mem') ? 'pausehead.mem' : 'tick100.mem', 'L1:make:0x19;F1:brk:0x99', (process.env.ONLY ? [process.env.ONLY] : ['pause_a', 'pause_b', 'pause_c']), 4],
]) {
  if (!shots(names).length) continue;
  const s = await session(startFile);
  const out = [];
  runScript(s, script, until, { ticks: 4, maxFrames: +(process.env.FRAMES || 12), frame: (n, ss) => { out.push([n, shots(names).map((f) => diff(ss, f))]); } });
  console.log(title, startFile, process.env.BOX ? JSON.stringify(box) : '');
  for (const [n, d] of out) console.log(`  dialog frame ${n}: differing pixels vs ${names.join(' / ')}: ${d.join(' / ')}`);
}
