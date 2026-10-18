// Run the port's loadLevel/startLevel on a capture's entry state and write the resulting
// capture-range memory (for tools/oracle/attr.py --port). Usage:
//   Z_DATA_ROOT=... node tools/oracle/port_dump.mjs level_load|level_start|chain OUT.bin
import fs from 'node:fs';
import { loadCall } from '../../tests/unit/calls.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { loadLevel, startLevel } from '../../src/game/level.js';

const [which, out] = process.argv.slice(2);
const c = await loadCall(which === 'chain' ? 'level_load' : which, 0);
c.g.strict = false;
c.g.env.fs = await nodeSyncFS();
if (which !== 'level_start') loadLevel(c.g);
if (which !== 'level_load') startLevel(c.g);
const lo = parseInt(c.meta.range[0], 16);
fs.writeFileSync(out, c.mem.u8a.subarray(lo, lo + c.out.length));
const rec = c.g.recoveries;
console.log(`unsupported paths: ${rec.length}`);
for (const r of [...new Set(rec)].slice(0, 40)) console.log('  ' + r);
