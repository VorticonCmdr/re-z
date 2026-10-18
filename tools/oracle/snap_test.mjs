// Development check of one translated function against oracle sub-call snapshots
// (emu_call.py --snap FUNC writes PREFIX.FUNC_N.in.bin/.json and .out.bin/.json).
// Not a regression test: the snapshots come from the Unicorn oracle, not from DOSBox.
//
// Usage:
//   Z_DATA_ROOT=... node tools/oracle/snap_test.mjs SNAP_PREFIX MODULE EXPORT [ARGS_JSON]
//   e.g. node tools/oracle/snap_test.mjs /tmp/snaps/ls.9bd3a_0 src/game/territory.js cpuPlayersInit
// ARGS_JSON (optional): array of extra arguments; the strings "eax", "ebx", ... are replaced by
// the snapshot's entry register values. Prints the differing ranges (static addresses for obj3)
// outside the stack below the entry ESP and the 70 Hz ISR counters.
import fs from 'node:fs';
import path from 'node:path';
import { buildMemory } from '../../src/game/image.js';
import { Game } from '../../src/game/core.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { referenceAudio } from '../../src/game/ail.js';

const [prefix, modPath, exportName, argsJson] = process.argv.slice(2);
const LO = 0x2ce000;
const regs = JSON.parse(fs.readFileSync(prefix + '.in.json', 'utf8'));
const inp = fs.readFileSync(prefix + '.in.bin');
const out = fs.readFileSync(prefix + '.out.bin');
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(LO, inp);
const g = new Game(mem, { strict: process.env.STRICT === '1' });
g.env.fs = await nodeSyncFS();
g.env.audio = referenceAudio();
const mod = await import(path.resolve(modPath));
const fn = mod[exportName];
if (!fn) throw new Error(`${modPath} has no export ${exportName}`);
const args = argsJson ? JSON.parse(argsJson).map((a) => (typeof a === 'string' && a in regs ? regs[a] : a)) : [];
const ret = fn(g, ...args);
// ISR (FUN_0006e84c) counters and callbacks: advanced by the oracle's ticks during the call
const ISR = [0xd6a5c, 0xf3f13, 0xfe96a, 0xff345, 0xff344, 0x10cbfa, 0x10d4c6, 0x115667, 0x129db3, 0x129df4,
  0x13a5e2, 0x1d59f0, 0x1d5a2c, 0x1d5b03, 0x1f242c, 0x10cc4f];
const skip = new Uint8Array(out.length);
const mark = (a, n) => { for (let i = 0; i < n; i++) if (a + i - LO >= 0 && a + i - LO < out.length) skip[a + i - LO] = 1; };
for (const a of ISR) mark(a + 0x1fe000, 4);
mark(0x1f242c + 0x1fe000, 8);
mark(regs.esp - 0x4000, 0x401630 - (regs.esp - 0x4000));
let count = 0;
const runs = [];
let s = -1, last = -100;
for (let i = 0; i < out.length; i++) {
  if (skip[i] || mem.u8a[LO + i] === out[i]) continue;
  count++;
  if (i > last + 16) { if (s >= 0) runs.push([s, last]); s = i; }
  last = i;
}
if (s >= 0) runs.push([s, last]);
const st = (i) => { const a = LO + i; return (a < 0x402000 ? a - 0x1fe000 : a).toString(16); };
console.log(`return: ${JSON.stringify(ret)}  unsupported: ${g.recoveries.length}`);
for (const r of [...new Set(g.recoveries)].slice(0, 20)) console.log('  ' + r);
console.log(`differing bytes: ${count}`);
for (const [a, b] of runs.slice(0, 60)) {
  const n = Math.min(b - a + 1, 12);
  console.log(`  ${st(a)}..${st(b)} (${b - a + 1})  port ${Buffer.from(mem.u8a.subarray(LO + a, LO + a + n)).toString('hex')}  want ${out.subarray(a, a + n).toString('hex')}`);
}
