// EXPLORATORY: adds a mode-switch scenario to local/captures/oracle/vga_long (tests/unit/modeswitch.test.js): the dual-model oracle
// (emu_m2.py --svga --vga [--vgainit START.vga] --shots 1,2,..) run's pictures at the loop heads and its memory at the stop, and the
// port's script. Usage:
//   node tools/dev/mkswitch_fixtures.mjs NAME svga|vga LEVEL ORACLEPREFIX UNTIL 'PORTSCRIPT' 'ORACLESCRIPT'
// The oracle's shot_<k - 1>.bin is the picture at loop head k (k = 1 the start).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { svgaStart, vgaStart, runSwitch, pictureDiff } = await import(R + '/tests/unit/modeswitch.js');
const { classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
const [name, kind, level, src, until, script, oracleScript] = process.argv.slice(2);
const DEST = path.join(process.env.Z_DATA_ROOT || R, 'local/captures/oracle/vga_long');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const metaFile = path.join(DEST, 'meta.json');
const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
meta.switches = meta.switches || {};
const { s, vga, startSha } = await (kind === 'svga' ? svgaStart : vgaStart)(Number(level));
const frames = [];
const r = runSwitch(s, vga, script, Number(until), (k, pic) => {
  const f = `${src}.shot_${k - 1}.bin`;
  if (!fs.existsSync(f)) return;
  const o = new Uint8Array(fs.readFileSync(f));
  const d = pictureDiff(pic, o);
  if (d.mode || d.px || d.dac) throw new Error(`loop head ${k} differs: ${JSON.stringify(d)}`);
  const name_ = `s_${name}_${k}.pic.gz`;
  fs.writeFileSync(path.join(DEST, name_), zlib.gzipSync(o, { level: 9 }));
  meta.files[name_] = sha(o);
  frames.push(k);
});
const NAMES = Object.keys(INGAME_CLASSES);
const mem = new Uint8Array(fs.readFileSync(`${src}.emu.bin`));
const c = classifyIngame(s.g.m.u8a, mem, NAMES);
console.log(`memory unclassified ${c.rest.length}: ${c.rest.map((a) => a.toString(16)).join(' ')}`);
const memName = `s_${name}.emu.gz`;
fs.writeFileSync(path.join(DEST, memName), zlib.gzipSync(Buffer.from(mem), { level: 6 }));
meta.files[memName] = sha(Buffer.from(mem));
meta.switches[name] = { kind, level: Number(level), until: Number(until), start: startSha, script, oracleScript, frames, mem: memName, rest: c.rest, vgaAtEnd: s.g.b(0xff352) === 0 };
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
console.log(`switch ${name}: ${frames.length} pictures, final ${JSON.stringify(r)}`);
