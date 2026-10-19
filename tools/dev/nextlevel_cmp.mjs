// Dev comparison of the level end (0x1a3a5, victory) and the start of the next level with the
// in-game oracle, from a synthetic state: level LEVEL set up from the level_load capture entry
// (tests/unit/levels.js), at its first loop head, with the enemy fort taken ([0xfe933] = 2) and
// the state do_fort_sequence leaves at 0x126d8 (ESP = [0xf4034], [0x1d5b05] = 1).
//   node tools/dev/nextlevel_cmp.mjs dump LEVEL OUT.bin       start state for the oracle (0x21f000..)
//   node tools/dev/nextlevel_cmp.mjs cmp LEVEL ORACLE.emu.bin [KEYPOLL=3]
// Oracle: emu_m2.py --start-mem OUT.bin --lo 21f000 --entry 1a3a5 --esp <[0xf4034]> --ingame
//   --swapticks 4 --script '@89617#KEYPOLL:key:1c' --stop 14741
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { nextLevelState } = await import(R + '/tests/unit/nextlevel.js');
const [mode, lv, file, keyArg] = process.argv.slice(2);
const LO = 0x21f000;
const { c } = await levelSetupFromCapture(Number(lv));
if (mode === 'dump') {
  c.g.setb(0xfe933, 2);
  c.g.setb(0x1d5b05, 1);
  fs.writeFileSync(file, c.mem.u8a.slice(LO, 0x860000));
  console.log('esp', (c.g.d(0xf4034) >>> 0).toString(16));
} else {
  const r = await nextLevelState(c, Number(keyArg || 3));
  console.log('result', r.result, 'level', c.g.b(0xf3d63), 'polls', r.polls);
  const o = new Uint8Array(fs.readFileSync(file));
  const a = c.mem.u8a;
  const st = (l) => (l < 0x2ce000 ? l - 0x20f000 : l < 0x402000 ? l - 0x1fe000 : l);
  let n = 0;
  const runs = [];
  for (let i = 0; i < o.length; i++) {
    if (a[LO + i] === o[i]) continue;
    n++;
    const l = LO + i;
    const last = runs[runs.length - 1];
    if (last && l - (last[0] + last[1]) < 4) last[1] = l - last[0] + 1;
    else runs.push([l, 1]);
  }
  console.log(`${n} differing bytes, ${runs.length} runs`);
  for (const [l, k] of runs.slice(0, Number(process.env.SHOW || 80))) {
    console.log(`  static ${st(l).toString(16)} +${k}  port ${[...a.slice(l, l + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}  oracle ${[...o.slice(l - LO, l - LO + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}`);
  }
}
