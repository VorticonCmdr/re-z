// EXPLORATORY: adds a VGA dialog case to local/captures/oracle/vga_long (tests/unit/vgadialogs.test.js): the oracle's pictures at
// the dialog's frame waits (tools/dev/oracle... vdlg runs: emu_m2.py --vga --vgaswap --vgainit START.vga --start-mem START.mem
// --lo 21f000 --entry 14741 --ingame --swapticks 4 --vgasnap WAIT#1,... --script ORACLESCRIPT --stop WAIT#N) and the port's script
// that shows the same frames. Usage:
//   node tools/dev/mkvga_dialogs.mjs NAME LEVEL SRCPREFIX WAITADDR 'PORTSCRIPT' 'n:m,n:m,...' 'ORACLESCRIPT' [ORACLECMD]
// pairs n:m = the port's dialog frame n shows what the oracle shows at its m-th execution of WAITADDR.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const [name, level, src, wait, portScript, pairs, oracleScript] = process.argv.slice(2);
const DEST = path.join(process.env.Z_DATA_ROOT || R, 'local/captures/oracle/vga_long');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const metaFile = path.join(DEST, 'meta.json');
const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
meta.dialogs = meta.dialogs || {};
const frames = pairs.split(',').map((p) => p.split(':').map(Number));
for (const [, m] of frames) {
  const raw = fs.readFileSync(`${src}.vga_${wait}_${m}.bin`);
  const f = `d_${name}_${m}.vga.gz`;
  fs.writeFileSync(path.join(DEST, f), zlib.gzipSync(raw, { level: 9 }));
  meta.files[f] = sha(raw);
}
meta.dialogs[name] = { level: Number(level), script: portScript, oracleScript, wait, frames };
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
console.log(`dialog ${name}: ${frames.length} frames`);
