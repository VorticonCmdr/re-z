// EXPLORATORY: adds a scenario to local/captures/oracle/vga_long (tests/unit/vgaextra.test.js): an
// oracle VGA run from a level's start state with pokes and mouse events, its pictures after chosen
// passes and its memory at the end. Usage:
//   node tools/dev/mkvga_extra.mjs NAME LEVEL SRCPREFIX PASSES FRAMES [POKES] [EVENTS]
// SRCPREFIX: the oracle's --out (SRCPREFIX.vga_14741_J.bin, SRCPREFIX.emu.bin); FRAMES: k,k,..; POKES
// 'addr=val,...' (static addresses, bytes, as emu_m2.py --poke and vga_scn.mjs POKE); EVENTS
// 'k:ax,bx,cx,dx;...' (INT 33h at the k-th loop head, driver units; emu_m2.py --script 'L<k>:mouse:ax,bx,cx,dx').
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const [name, level, src, passes, frames, pokes = '', events = ''] = process.argv.slice(2);
const DEST = path.join(process.env.Z_DATA_ROOT || R, 'local/captures/oracle/vga_long');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const metaFile = path.join(DEST, 'meta.json');
const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
meta.extras = meta.extras || {};
const put = (n, buf, lvl) => { fs.writeFileSync(path.join(DEST, n), zlib.gzipSync(buf, { level: lvl })); meta.files[n] = sha(buf); };
const ks = frames.split(',').map(Number);
for (const k of ks) put(`x_${name}_${k}.vga.gz`, fs.readFileSync(`${src}.vga_14741_${k + 1}.bin`), 9);
put(`x_${name}.emu.gz`, fs.readFileSync(`${src}.emu.bin`), 6);
meta.extras[name] = {
  level: Number(level), passes: Number(passes), frames: ks, mem: `x_${name}.emu.gz`,
  pokes: pokes.split(',').filter(Boolean).map((kv) => { const [a, v] = kv.split('='); return [parseInt(a, 16), parseInt(v, 16)]; }),
  events: events.split(';').filter(Boolean).map((e) => { const [k, r] = e.split(':'); return [Number(k), ...r.split(',').map(Number)]; }),
};
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
console.log(`extra ${name}: ${ks.length} frames, memory`);
