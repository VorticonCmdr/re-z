// EXPLORATORY: compare two memory images of live 0x21f000..0x860000 (a port dump and an oracle
// emu.bin) by the in-game classes of tests/unit/levels.js; prints the counts per class and the
// unclassified differing runs (static addresses).
// Usage: node tools/dev/memcmp.mjs PORT.bin ORACLE.bin [all|level]   (all: INGAME_CLASSES incl. the pass-only ones)
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { classifyIngame, INGAME_CLASSES, INGAME_ONLY_PASSES } = await import(R + '/tests/unit/levels.js');
const [pf, of, mode] = process.argv.slice(2);
const LO = 0x21f000;
const p = new Uint8Array(fs.readFileSync(pf));
const o = new Uint8Array(fs.readFileSync(of));
const mem = new Uint8Array(0x860000);
mem.set(p, LO);
const names = mode === 'level' ? Object.keys(INGAME_CLASSES).filter((k) => !INGAME_ONLY_PASSES.includes(k)) : Object.keys(INGAME_CLASSES);
const { counts, rest } = classifyIngame(mem, o, names);
console.log(JSON.stringify(counts), 'unclassified', rest.length);
const st = (l) => (l < 0x2ce000 ? l - 0x20f000 : l < 0x402000 ? l - 0x1fe000 : l);
const runs = [];
for (const l of rest) {
  const last = runs[runs.length - 1];
  if (last && l - (last[0] + last[1]) < 4) last[1] = l - last[0] + 1;
  else runs.push([l, 1]);
}
for (const [l, k] of runs.slice(0, Number(process.env.SHOW || 60))) {
  const hx = (a) => [...a].map((x) => x.toString(16).padStart(2, '0')).join(' ');
  console.log(`  ${st(l).toString(16)} +${k}  port ${hx(p.slice(l - LO, l - LO + Math.min(k, 12)))}  oracle ${hx(o.slice(l - LO, l - LO + Math.min(k, 12)))}`);
}
