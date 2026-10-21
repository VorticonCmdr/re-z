// EXPLORATORY: the port's memory after N strict passes of LEVEL against an in-game oracle dump
// (emu_m2 --start-mem <level start> --lo 21f000 ... OUT.emu.bin, live 0x21f000..0x860000),
// differing bytes classified as in tests/unit/levelplay.test.js. Usage:
//   node tools/dev/mem_cmp.mjs LEVEL N ORACLE.emu.bin
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture, classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const [lv, nArg, file] = process.argv.slice(2);
const { c, error } = await levelSetupFromCapture(Number(lv));
if (error) throw error;
const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS(), svga: process.env.SVGA || null });
for (let p = 0; p < Number(nArg); p++) { s.addTicks(4); s.pass(); }
const NAMES = Object.keys(INGAME_CLASSES);
const r = classifyIngame(s.g.m.u8a, new Uint8Array(fs.readFileSync(file)), NAMES);
console.log(JSON.stringify(NAMES.map((k) => r.counts[k])), 'unclassified', r.rest.length, r.rest.slice(0, 20).map((a) => a.toString(16)).join(' '));
