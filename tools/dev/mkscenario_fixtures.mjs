// EXPLORATORY: adds an input scenario to local/captures/oracle/vga_long (tests/unit/videoscenarios.test.js) from the files of the oracle
// run (emu_m2.py --framehash [--svga --vram | --vga --vgainit] --start-mem OUT.start.mem, see tools/dev/scenario_start.mjs):
// OUT.framehash.txt, OUT.emu.bin (memory at the stop) and OUT.start.mem (the start state). Usage:
//   node tools/dev/mkscenario_fixtures.mjs NAME svga|vga LEVEL PASSES UNTIL 'SCRIPT' OUTPREFIX
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { runScenario } = await import(R + '/tests/unit/scenarios.js');
const { classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
const [name, kind, level, passes, until, script, src] = process.argv.slice(2);
const DEST = path.join(process.env.Z_DATA_ROOT || R, 'local/captures/oracle/vga_long');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const metaFile = path.join(DEST, 'meta.json');
const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
meta.scenarios = meta.scenarios || {};
const { s, hashes } = await runScenario(kind, Number(level), Number(passes), script, Number(until));
const want = new Map(fs.readFileSync(`${src}.framehash.txt`, 'utf8').split('\n').filter(Boolean).map((l) => l.split(' ')).map(([n, h]) => [Number(n) + 1, h]));
for (const [k, h] of hashes) if (want.get(k) !== h) throw new Error(`loop head ${k} differs from the oracle`);
const NAMES = Object.keys(INGAME_CLASSES);
const mem = new Uint8Array(fs.readFileSync(`${src}.emu.bin`));
const c = classifyIngame(s.g.m.u8a, mem, NAMES);
console.log(`memory unclassified ${c.rest.length}: ${c.rest.map((a) => a.toString(16)).join(' ')}`);
const hf = `sc_${name}_hashes.txt.gz`, mf = `sc_${name}.emu.gz`;
const raw = fs.readFileSync(`${src}.framehash.txt`);
fs.writeFileSync(path.join(DEST, hf), zlib.gzipSync(raw, { level: 9 }));
fs.writeFileSync(path.join(DEST, mf), zlib.gzipSync(Buffer.from(mem), { level: 6 }));
meta.files[hf] = sha(raw);
meta.files[mf] = sha(Buffer.from(mem));
meta.scenarios[name] = { kind, level: Number(level), passes: Number(passes), until: Number(until), script, start: sha(fs.readFileSync(`${src}.start.mem`)), hash: hf, mem: mf, rest: c.rest };
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
console.log(`scenario ${name}: ${hashes.size} loop heads`);
