// Load a saved game in the port: SAVEn.Z (a file, e.g. one tools/dev/savecmp.mjs or the oracle
// wrote) is put into the DOS model's overlay of a session at DUMP, then the in-game script runs.
//   node tools/dev/loadrun.mjs DUMP SAVEFILE SLOT 'SCRIPT' UNTIL [OUT_PREFIX]
// OUT_PREFIX: writes OUT_PREFIX.port.bin (memory from 0x21f000) at the end, for
// tools/dev/ingame_oracle.mjs-style comparisons
import fs from 'node:fs';
import { sessionAtDump, runScript, LO } from '../../tests/unit/ingame.js';
import { dos } from '../../src/game/dos.js';

const [dump, file, slot, script, until, out] = process.argv.slice(2);
const s = await sessionAtDump(dump);
dos(s.g).overlay.set(`C:SAVE${slot}.Z`, new Uint8Array(fs.readFileSync(file)));
const g = s.g;
const r = runScript(s, script, Number(until), {
  maxFrames: Number(process.env.MAXF || 80),
  frame: (k) => { if (process.env.TRACE) console.log('F', k, g.dialog); },
  at: (k) => { if (process.env.TRACE) console.log('L', k); },
});
console.log('result', r, 'level', g.b(0xf3d63), 'clock', g.d(0xd6a5c));
if (out) fs.writeFileSync(out + '.port.bin', g.m.u8a.subarray(LO, LO + 0x650000));
