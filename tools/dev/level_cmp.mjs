// Dev comparison of the level set-up of any level with the Unicorn oracle (tools/oracle/emu_call.py):
// the level_load capture's entry with [0xf3d63] = LEVEL, the port's loadLevel + startLevel, the
// oracle's run of the original from the same state to the main-loop head 0x14741.
//   node tools/dev/level_cmp.mjs inmem LEVEL OUT.bin       write the oracle's --inmem start state
//   node tools/dev/level_cmp.mjs cmp LEVEL ORACLE.emu.bin  run the port, diff (summarised runs)
// Dev aid only; the committed evidence is tests/unit/levels.test.js.
import '../../src/game/level.js';
import fs from 'node:fs';
import { loadCall, stackExclusion } from '../../tests/unit/calls.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { levelSetupFromCapture, levelOracleDiff } from '../../tests/unit/levels.js';

const [mode, lvArg, file] = process.argv.slice(2);
const level = +lvArg;
if (mode === 'inmem') {
  const c = await loadCall('level_load', 0);
  const lo = parseInt(c.meta.range[0], 16);
  c.g.setb(0xf3d63, level);
  fs.writeFileSync(file, c.mem.u8a.slice(lo, lo + c.out.length));
} else {
  const { c, error } = await levelSetupFromCapture(level, { strict: process.env.LOOSE ? false : true });
  if (error) console.log('PORT STOPPED:', error.message);
  if (c.g.skipped?.length) console.log('skipped', c.g.skipped.slice(0, 20));
  const o = new Uint8Array(fs.readFileSync(file));
  const r = levelOracleDiff(c, o);
  console.log(`level ${level}: ${r.count} differing bytes outside the classes; classified`, r.classes);
  for (const [a, n] of r.runs.slice(0, Number(process.env.SHOW || 80))) {
    const st = a < 0x2ce000 ? a - 0x20f000 : a < 0x402000 ? a - 0x1fe000 : a;
    console.log(`  live ${a.toString(16)} (static ${st.toString(16)}) +${n}  port ${[...c.mem.u8a.slice(a, a + Math.min(n, 8))].map((x) => x.toString(16)).join(' ')}  oracle ${[...o.slice(a - r.lo, a - r.lo + Math.min(n, 8))].map((x) => x.toString(16)).join(' ')}`);
  }
  if (process.env.PORT_OUT) fs.writeFileSync(process.env.PORT_OUT, c.mem.u8a.slice(r.lo, r.lo + o.length));
}
