// Dev: trace the quit dialog's button countdown per frame (Ctrl+Q, Enter at frame K)
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { bootToLevel } from '../../src/game/bootlevel.js';
import { Session } from '../../src/host/session.js';

const K = +(process.argv[2] ?? 4);
const g0 = bootToLevel({ zedExe: await gameFile('hd:ZED.EXE'), fs: await nodeSyncFS(), console: { write() {} } });
const s = new Session(g0.m, { env: g0.env });
const g = s.g;
const step = () => { s.addTicks(s.ticksPerPass()); const r = s.pass(); s.render(); return r; };
for (let i = 0; i < 10; i++) step();
s.keyEvent(0x1d); s.keyEvent(0x10);
let r = step();
const show = (n) => console.log(n, r, 'f1e', g.b(0x140f1e), 'f1f', g.b(0x140f1f), '4d3', g.b(0x10d4d3), 'f6d', g.b(0x140f6d), '5186', g.b(0x1c5186), 'key', (g.m.u16((g.d(0xf4158) + 0x19d000 + 0xf0) >>> 0)).toString(16));
show(0);
for (let n = 1; n < 14 && r === 'modal'; n++) {
  if (n === 1) { s.keyEvent(0x90); s.keyEvent(0x9d); }
  if (n === K) s.keyEvent(0x1c);
  r = step();
  show(n);
}
