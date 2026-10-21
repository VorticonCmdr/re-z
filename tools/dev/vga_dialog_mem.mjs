// EXPLORATORY: memory of a VGA-mode dialog run against the oracle's (OUT.emu.bin at the stop): the port runs the script
// (tests/unit/ingame.js syntax) to loop head UNTIL and the differing bytes outside the environment classes are listed in runs.
//   node tools/dev/vga_dialog_mem.mjs LEVEL 'SCRIPT' UNTIL ORACLE.emu.bin
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { vgaLevel } = await import(R + '/tests/unit/vgaroute.js');
const { runScript } = await import(R + '/tests/unit/ingame.js');
const { classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
const [lv, script, until, memFile] = process.argv.slice(2);
const { g, s } = await vgaLevel(Number(lv));
const r = runScript(s, script, Number(until), { ticks: Number(process.env.TICKS || 4) });
console.log(JSON.stringify(r));
const NAMES = Object.keys(INGAME_CLASSES);
const orc = new Uint8Array(fs.readFileSync(memFile));
const c = classifyIngame(g.m.u8a, orc, NAMES);
console.log(JSON.stringify(NAMES.map((k) => c.counts[k])), 'unclassified', c.rest.length);
let start = null, prev = null;
const runs = [];
for (const a of c.rest) {
  if (prev !== null && a === prev + 1) { prev = a; continue; }
  if (start !== null) runs.push([start, prev]);
  start = a; prev = a;
}
if (start !== null) runs.push([start, prev]);
for (const [a, b] of runs.slice(0, 80)) {
  const stat = (x) => (x >= 0x2ce000 ? x - 0x1fe000 : x - 0x20f000).toString(16); // live -> static (obj3 data / obj1 code)
  console.log(`live ${a.toString(16)}..${b.toString(16)} static ${stat(a)}..${stat(b)} (${b - a + 1}) port ${Buffer.from(g.m.u8a.subarray(a, Math.min(b + 1, a + 8))).toString('hex')} oracle ${Buffer.from(orc.subarray(a - 0x21f000, Math.min(b + 1, a + 8) - 0x21f000)).toString('hex')}`);
}
