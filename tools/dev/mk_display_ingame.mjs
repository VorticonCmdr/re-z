// EXPLORATORY: adds an in-game input scenario from a run capture dump (tests/unit/ingame.js sessionAtDump) to local/captures/oracle/display_gates (tests/unit/displaygates.test.js "ingame_*"):
// the oracle run (tools/oracle/emu_m2.py --start-mem DUMP --lo 21f000 --entry 14741 --ingame --swapticks 4 --tickins 2000000 --svga --vram V --poke P --script S --stop 14741#N --out PREFIX, V by
// `tools/dev/ingame_oracle.mjs vram DUMP V`) leaves PREFIX.emu.bin; the port's run from the same dump is compared by the test. Usage:
//   node tools/dev/mk_display_ingame.mjs NAME RUN DUMPK POKE UNTIL 'SCRIPT' PREFIX      (POKE as ingame_oracle.mjs POKE=addr=byte,..; RUN / DUMPK as local/captures/runs/RUN/dumpK.bin)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const [name, run, dumpk, poke, until, script, src] = process.argv.slice(2);
const DEST = path.join(process.env.Z_DATA_ROOT || R, process.env.FIXTURE_DIR || 'local/captures/oracle/display_gates');
fs.mkdirSync(DEST, { recursive: true });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const metaFile = path.join(DEST, 'meta.json');
const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : { files: {} };
meta.ingame = meta.ingame || {};
const mem = fs.readFileSync(`${src}.emu.bin`);
const f = `ingame_${name}.emu.gz`;
fs.writeFileSync(path.join(DEST, f), zlib.gzipSync(mem, { level: 6 }));
meta.files[f] = sha(mem);
const dump = fs.readFileSync(path.join(process.env.Z_DATA_ROOT || R, 'local/captures/runs', run, `dump${dumpk}.bin`));
meta.ingame[name] = { run, dump: Number(dumpk), dumpSha: sha(dump), poke, until: Number(until), script, mem: f };
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
console.log(`ingame scenario ${name}: ${mem.length} bytes`);
