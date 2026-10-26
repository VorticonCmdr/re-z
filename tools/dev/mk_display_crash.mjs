// EXPLORATORY: adds a crash scenario to local/captures/oracle/display_gates (tests/unit/displaygates.test.js) from the files of an oracle run with --exc
// (tools/oracle/emu_m2.py --exc --vga|--svga ... --start-mem OUT.mem: OUT_x.emu.json, OUT_x.fault.bin; the start state OUT.mem / .vga is made by
// POKE=name node tools/dev/scenario_start.mjs vga|svga LEVEL PASSES OUT). Usage:
//   node tools/dev/mk_display_crash.mjs NAME svga|vga LEVEL PASSES POKE OUTPREFIX     (OUTPREFIX = the --out of the oracle run, e.g. .../slc_vga_x)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const [name, kind, level, passes, poke, src] = process.argv.slice(2);
const DEST = path.join(process.env.Z_DATA_ROOT || R, process.env.FIXTURE_DIR || 'local/captures/oracle/display_gates');
fs.mkdirSync(DEST, { recursive: true });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const metaFile = path.join(DEST, 'meta.json');
const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : { files: {} };
meta.crashes = meta.crashes || {};
const j = JSON.parse(fs.readFileSync(`${src}.emu.json`, 'utf8'));
if (!j.crash || !j.crash.text) throw new Error('the oracle run did not reach the fatal error screen');
const fault = fs.readFileSync(`${src}.fault.bin`);
const jf = `crash_${name}.json.gz`, ff = `crash_${name}.fault.gz`;
const raw = Buffer.from(JSON.stringify(j.crash));
fs.writeFileSync(path.join(DEST, jf), zlib.gzipSync(raw, { level: 9 }));
fs.writeFileSync(path.join(DEST, ff), zlib.gzipSync(fault, { level: 6 }));
meta.files[jf] = sha(raw);
meta.files[ff] = sha(fault);
meta.crashes[name] = { kind, level: Number(level), passes: Number(passes), poke, json: jf, fault: ff };
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
console.log(`crash scenario ${name}: code ${j.crash.code}`);
