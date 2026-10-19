// Dev comparison with the Unicorn oracle (tools/oracle/emu_m2.py --entry 14741 --ingame): from a
// run capture's loop-head dump, Ctrl+Q at the next pass, Enter in the confirmation, New Game;
// diff the port against the oracle's snapshots (start-level call, second level's first loop
// head), summarised by address ranges. Dev aid only: the oracle's timing and Miles model differ.
// Usage: Z_DATA_ROOT=... node tools/dev/quit_oracle_cmp.mjs RUNDUMP ORACLE_OUT_PREFIX [enterFrame=4]
import '../../src/game/level.js';
import fs from 'node:fs';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { bootEnvironment, RETRACE } from '../../src/game/bootlevel.js';
import { loadLevel, startLevel } from '../../src/game/level.js';
import { mainLoopHead, writeOptions } from '../../src/game/boot-main.js';
import { frontEnd } from '../../src/game/frontend.js';
import { levelTeardown } from '../../src/game/subsys/leave.js';
import { scriptedInput, newGameScript } from '../../src/game/boot-input.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { Session } from '../../src/host/session.js';

const [dumpPath, oracle, enterArg] = process.argv.slice(2);
const enterFrame = +(enterArg ?? 4); // 4: the dialog frame count of the oracle run (9)
const LO = 0x21f000;
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(LO, new Uint8Array(fs.readFileSync(dumpPath)));
const env = bootEnvironment({ fs: await nodeSyncFS(), dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
const s = new Session(mem, { env });
s.dacFromFadeState();
const g = s.g;
const step = () => { s.addTicks(s.ticksPerPass()); const r = s.pass(); s.render(); return r; };
step();
s.keyEvent(0x1d); s.keyEvent(0x10);
let r = step();
let frame = 0;
while (r === 'modal') {
  frame++;
  if (frame === 2) { s.keyEvent(0x90); s.keyEvent(0x9d); }
  if (frame === enterFrame) s.keyEvent(0x1c);
  if (frame === enterFrame + 1) s.keyEvent(0x9c);
  r = step();
}
console.log('result', r, 'dialog frames', frame);
const snaps = {};
const snap = (k) => {
  snaps[k] = g.m.u8a.slice(LO, 0x860000);
  if (process.env.PORT_OUT) fs.writeFileSync(`${process.env.PORT_OUT}.${k}.bin`, snaps[k]);
};
const input = scriptedInput(newGameScript());
g.env.frame = input.frame;
g.env.video.retraceCalibration = RETRACE.load;
writeOptions(g);
g.setd(0x11598d, s.exit.code);
levelTeardown(g);
snap('13ae4');
mainLoopHead(g);
const fr = frontEnd(g);
snap('5637a');
g.env.frame = undefined;
loadLevel(g);
snap('56018');
g.env.video.retraceCalibration = RETRACE.start;
startLevel(g);
snap('14741');
console.log('front end', fr, 'menu frames', input.state.frames);

function ranges(a, b) {
  const runs = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const st = i;
    while (i < a.length && (a[i] !== b[i] || (i + 1 < a.length && a[i + 1] !== b[i + 1]) || (i + 2 < a.length && a[i + 2] !== b[i + 2]))) i++;
    runs.push([st, i]);
  }
  return runs;
}
const stat = (live) => (live < 0x2ce000 ? live - 0x20f000 : live < 0x402000 ? live - 0x1fe000 : live);
for (const [k, file] of [['13ae4', `${oracle}.snap_13ae4.bin`], ['5637a', `${oracle}.snap_5637a.bin`], ['56018', `${oracle}.snap_56018.bin`], ['14741', `${oracle}.emu.bin`]]) {
  if (!fs.existsSync(file)) continue;
  const o = new Uint8Array(fs.readFileSync(file));
  const p = snaps[k];
  const rs = ranges(p, o);
  let n = 0;
  for (let i = 0; i < p.length; i++) if (p[i] !== o[i]) n++;
  console.log(`== ${k}: ${n} differing bytes, ${rs.length} runs`);
  for (const [a, b] of rs.slice(0, Number(process.env.SHOW || 60))) {
    const live = LO + a;
    console.log(`  live ${live.toString(16)} (static ${stat(live).toString(16)}) +${b - a}`);
  }
}
