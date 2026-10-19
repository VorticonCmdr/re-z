// Dev run: ported boot -> level 1, N idle passes, Ctrl+Q, Enter in the confirmation, back to the
// menu, New Game, M more passes (strict). Prints where it stops and the files opened on the way.
// Usage: Z_DATA_ROOT=... node tools/dev/quit_restart.mjs [N=40] [M=40] [--cancel]
import '../../src/game/level.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { bootToLevel } from '../../src/game/bootlevel.js';
import { Session } from '../../src/host/session.js';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const N = +(args[0] ?? 40), M = +(args[1] ?? 40);
const cancel = process.argv.includes('--cancel');
const t0 = Date.now();
const g0 = bootToLevel({ zedExe: await gameFile('hd:ZED.EXE'), fs: await nodeSyncFS(), console: { write() {} } });
console.log('boot', Date.now() - t0, 'ms');
const s = new Session(g0.m, { env: g0.env });
s.dacFromFadeState();
const step = () => { s.addTicks(s.ticksPerPass()); const r = s.pass(); if (r !== 'exit') s.render(); return r; };
for (let i = 0; i < N; i++) step();
console.log('passes', s.passes, 'pass counter', s.g.d(0xf3f78));
const mark = s.g.env.dosState.log.length;
s.keyEvent(0x1d); s.keyEvent(0x10); // Ctrl + Q
let r = step();
console.log('after Ctrl+Q:', r, 'dialog', s.inDialog);
s.keyEvent(0x90); s.keyEvent(0x9d);
for (let i = 0; i < 3; i++) console.log(' frame', step());
s.keyEvent(cancel ? 0x01 : 0x1c); // Esc / Enter
for (let i = 0; i < 12 && r !== 'exit' && (r = step()) === 'modal'; i++) console.log(' frame', r);
s.keyEvent(cancel ? 0x81 : 0x9c);
console.log('result', r, s.exit);
if (r === 'exit') {
  const lv = s.restart();
  console.log('restarted level', lv, 'pass counter', s.g.d(0xf3f78));
  console.log('opened:', s.g.env.dosState.log.slice(mark).filter((e) => e[0] === 'open').map((e) => e[1] + (e[2] ? '' : '(missing)')).join(' '));
}
for (let i = 0; i < M; i++) step();
console.log('done: passes', s.passes, 'pass counter', s.g.d(0xf3f78), Date.now() - t0, 'ms');
