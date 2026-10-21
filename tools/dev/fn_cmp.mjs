// Dev comparison of one ported function with the oracle called as a function: from a loop-head dump
// (live 0x21f000..0x860000) the oracle runs the original function (tools/oracle/emu_m2.py --start-mem
// DUMP --lo 21f000 --entry FUNC --regs ebp=sADDR,... --retaddr RET --ingame --swapticks 4 --out OUT),
// the port calls its translation with the same registers, and the memories are compared outside the
// classes of tests/unit/levels.js INGAME_CLASSES.
//   node tools/dev/fn_cmp.mjs DUMP ORACLE.emu.bin MODULE EXPORT ARGS_JSON
// MODULE: path under src/ (e.g. game/subsys/draw.js); the export is called as fn(g, ...ARGS) with
// ARGS a JSON array whose strings "s:ADDR" are static addresses converted to live (S()) and "l:ADDR" live.
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { buildMemory } = await import(R + '/src/game/image.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { gameFile } = await import(R + '/tests/unit/fixtures.js');
const { classifyIngame } = await import(R + '/tests/unit/levels.js');
const { S } = await import(R + '/src/game/memory.js');
const [dump, oracle, mod, name, argsJson] = process.argv.slice(2);
const LO = 0x21f000;
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(LO, new Uint8Array(fs.readFileSync(dump)));
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
const args = JSON.parse(argsJson || '[]').map((a) => (typeof a === 'string' ? (a.startsWith('s:') ? S(parseInt(a.slice(2), 16)) : a.startsWith('l:') ? parseInt(a.slice(2), 16) : a) : a));
const fn = (await import(R + '/src/' + mod))[name];
try { fn(s.g, ...args); } catch (e) { console.log('port stopped: ' + e.message); }
const o = new Uint8Array(fs.readFileSync(oracle));
const { counts, rest } = classifyIngame(mem.u8a, o);
const runs = [];
for (const l of rest) {
  const last = runs[runs.length - 1];
  if (last && l - (last[0] + last[1]) < 4) last[1] = l - last[0] + 1;
  else runs.push([l, 1]);
}
const st = (l) => (l < 0x2ce000 ? l - 0x20f000 : l < 0x402000 ? l - 0x1fe000 : l);
console.log(`${rest.length} differing bytes outside the classes, ${runs.length} runs; classes ${JSON.stringify(counts)}`);
for (const [l, k] of runs.slice(0, Number(process.env.SHOW || 40))) {
  console.log(`  static ${st(l).toString(16)} +${k}  port ${[...mem.u8a.slice(l, l + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}  oracle ${[...o.slice(l - LO, l - LO + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}`);
}
