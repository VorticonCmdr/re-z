// Dev aid: a scenario with input events and no rendering. The port runs N passes strictly from a loop-head
// dump (tools/dev/level_run.mjs / poke_dump.mjs), the events of the oracle's script syntax delivered at their loop
// heads (L<k>:mouse:AX,BX,CX,DX | L<k>:make:SCAN | L<k>:brk:SCAN; k = 1 is the dump's loop head, i.e. before pass 0),
// and the memory is compared with the oracle's (emu_m2.py --start-mem DUMP --script SCRIPT --stop 14741#(N+1)).
//   node tools/dev/scen_run.mjs DUMP 'SCRIPT' N [ORACLE.emu.bin|-] [ADDR[:b|w|d] ...]
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { buildMemory } = await import(R + '/src/game/image.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { gameFile } = await import(R + '/tests/unit/fixtures.js');
const { classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
export const parse = (script) => script.split(';').filter(Boolean).map((e) => { const [when, kind, val] = e.split(':'); return { k: +when.slice(1), kind, val }; });
const [dump, script, nArg, oracle, ...peek] = process.argv.slice(2);
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(0x21f000, new Uint8Array(fs.readFileSync(dump)));
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
const evs = parse(script);
let p = 0;
for (; p < Number(nArg); p++) {
  for (const ev of evs.filter((e) => e.k === p + 1)) {
    if (ev.kind === 'mouse') {
      const [ax, bx, cx, dx] = ev.val.split(',').map((v) => parseInt(v, 0));
      s.mouse.push({ mouse: { ax, bx, cx, dx } });
    } else s.keyEvent(parseInt(ev.val, 0));
  }
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); break; }
}
console.log(`ran ${p} passes`);
for (const sp of peek) { const [a, k = 'd'] = sp.split(':'); const addr = parseInt(a, 16); console.log(`${sp} = ${(k === 'b' ? s.g.b(addr) : k === 'w' ? s.g.w(addr) : s.g.d(addr)).toString(16)}`); }
if (oracle && oracle !== '-') {
  const o = new Uint8Array(fs.readFileSync(oracle));
  const { counts, rest } = classifyIngame(mem.u8a, o, Object.keys(INGAME_CLASSES));
  console.log(`${rest.length} differing bytes outside the classes; ${JSON.stringify(counts)}`);
  const st = (l) => (l < 0x2ce000 ? l - 0x20f000 : l < 0x402000 ? l - 0x1fe000 : l);
  const runs = [];
  for (const l of rest) { const last = runs[runs.length - 1]; if (last && l - (last[0] + last[1]) < 4) last[1] = l - last[0] + 1; else runs.push([l, 1]); }
  for (const [l, k] of runs.slice(0, 30)) console.log(`  static ${st(l).toString(16)} +${k}  port ${[...mem.u8a.slice(l, l + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}  oracle ${[...o.slice(l - 0x21f000, l - 0x21f000 + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}`);
}
