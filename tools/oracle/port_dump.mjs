// Run the port's loadLevel/startLevel on a capture's entry state and write the resulting
// capture-range memory (for tools/oracle/attr.py --port). Usage:
//   Z_DATA_ROOT=... node tools/oracle/port_dump.mjs level_load|level_start|chain OUT.bin
import fs from 'node:fs';
import { loadCall } from '../../tests/unit/calls.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { loadLevel, startLevel } from '../../src/game/level.js';
import { referenceAudio } from '../../src/game/ail.js';

const [which, out] = process.argv.slice(2);
const c = await loadCall(which === 'chain' ? 'level_load' : which, 0);
c.g.strict = false;
c.g.env.fs = await nodeSyncFS();
c.g.env.audio = referenceAudio();
const lso = fs.readFileSync(process.env.Z_DATA_ROOT + '/local/captures/calls/level_start/call0.out.bin');
const vbeModeInfo = new Uint8Array(lso.subarray(0x1e6773 + 0x1fe000 - 0x2ce000).subarray(0, 256));
c.g.env.video = { vbeModeInfo, retraceCalibration: 0x1c };
if (which !== 'level_start') loadLevel(c.g);
if (which !== 'level_load') { c.g.env.video.retraceCalibration = 0x10; startLevel(c.g); }
const lo = parseInt(c.meta.range[0], 16);
fs.writeFileSync(out, c.mem.u8a.subarray(lo, lo + c.out.length));
const rec = c.g.recoveries;
console.log(`unsupported paths: ${rec.length}`);
for (const r of [...new Set(rec)].slice(0, 40)) console.log('  ' + r);
