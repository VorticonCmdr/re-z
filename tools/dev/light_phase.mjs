// Dev: the colour of one screen pixel at every loop head of the port's own idle run from a real pass-0 dump (the pause-sign light probe)
//   node tools/dev/light_phase.mjs START_MEM X Y [PASSES]
import fs from 'node:fs';
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { bootEnvironment } from '../../src/game/bootlevel.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { Session } from '../../src/host/session.js';

const [file, X, Y, N] = process.argv.slice(2);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x2ce000, new Uint8Array(fs.readFileSync(file)));
const fsys = await nodeSyncFS();
const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
const s = new Session(mem, { env, fs: fsys, svga: 'seed' });
s.dacFromFadeState();
s.render();
const out = [];
for (let i = 0; i < +(N || 110); i++) {
  s.addTicks(i === 0 ? 130 : 4);
  s.pass();
  const fb = s.render();
  const c = fb.pixels[+Y * 640 + +X] * 3;
  out.push(`${i + 1}:${[0, 1, 2].map((q) => Math.round((s.dac[c + q] * 255) / 63)).join(',')}`);
}
console.log(out.join(' '));
