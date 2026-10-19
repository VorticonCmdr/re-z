// Dev comparison of whole main-loop passes with the in-game oracle: from a loop-head dump
// (live 0x21f000..0x860000, e.g. tools/dev/level_run.mjs LEVEL 0 1 0 OUT), the port runs N passes
// strictly (Session, 4 ticks per pass at the swap wait, no input) and the result is compared
// with tools/oracle/emu_m2.py --start-mem DUMP --lo 21f000 --entry 14741 --ingame --swapticks 4
// --stop 14741#(N+1). Differences outside the environment classes (tests/unit/levels.js
// INGAME_CLASSES) are listed as runs.
//   node tools/dev/level_pass_cmp.mjs DUMP N ORACLE.emu.bin
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { buildMemory } = await import(R + '/src/game/image.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { gameFile } = await import(R + '/tests/unit/fixtures.js');
const { classifyIngame } = await import(R + '/tests/unit/levels.js');
const [dump, nArg, oracle] = process.argv.slice(2);
const LO = 0x21f000;
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(LO, new Uint8Array(fs.readFileSync(dump)));
const s = new Session(mem, { strict: !process.env.LOOSE, fs: await nodeSyncFS() });
let p = 0;
for (; p < Number(nArg); p++) {
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); break; }
}
const o = new Uint8Array(fs.readFileSync(oracle));
const a = mem.u8a;
const st = (l) => (l < 0x2ce000 ? l - 0x20f000 : l < 0x402000 ? l - 0x1fe000 : l);
const { counts, rest } = classifyIngame(a, o);
const runs = [];
for (const l of rest) {
  const last = runs[runs.length - 1];
  if (last && l - (last[0] + last[1]) < 4) last[1] = l - last[0] + 1;
  else runs.push([l, 1]);
}
console.log(`after ${p} passes: ${rest.length} differing bytes outside the classes, ${runs.length} runs; classes ${JSON.stringify(counts)}`);
for (const [l, k] of runs.slice(0, Number(process.env.SHOW || 60))) {
  console.log(`  static ${st(l).toString(16)} +${k}  port ${[...a.slice(l, l + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}  oracle ${[...o.slice(l - LO, l - LO + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}`);
}
if (process.env.PORT_OUT) fs.writeFileSync(process.env.PORT_OUT, a.slice(LO, LO + o.length));
