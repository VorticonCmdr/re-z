// Dev: the port's Session started at a REAL loop-head dump (e.g. a pass-0 dump of a new boot) runs a level-1 script and reports when the
// level ends ('levelend') or an untranslated path stops it. [pass of the level end = loop heads - 1]
//   node tools/dev/port_win.mjs START.mem SCRIPTFILE [MAXPASS]
import fs from 'node:fs';
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { bootEnvironment } from '../../src/game/bootlevel.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { Session } from '../../src/host/session.js';
import { parseScript } from '../../tests/unit/ingame.js';

const [file, script, max] = process.argv.slice(2);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x2ce000, new Uint8Array(fs.readFileSync(file)));
const fsys = await nodeSyncFS();
const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
const s = new Session(mem, { env, fs: fsys, svga: 'empty' });
s.dacFromFadeState();
const evs = parseScript(fs.readFileSync(script, 'utf8').trim());
const byK = new Map();
for (const e of evs) { if (!byK.has(e.k)) byK.set(e.k, []); byK.get(e.k).push(e); }
let k = 1;
for (; k <= +(max || 8000); k++) {
  for (const ev of byK.get(k) || []) {
    const [ax, bx, cx, dx] = ev.val.split(',').map((v) => parseInt(v, 0));
    s.mouse.push({ mouse: { ax, bx, cx, dx } });
  }
  s.addTicks(k === 1 ? 4 : 4);
  let r;
  try { r = s.pass(); } catch (e) { console.log('stopped at head', k, String(e.message).slice(0, 200)); break; }
  if (r !== 'continue') { console.log('pass result', r, 'at head', k, '(pass', k - 1, ')'); break; }
}
console.log('done heads', k);
