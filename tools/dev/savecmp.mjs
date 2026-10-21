// Compare a saved game the port writes with one the oracle wrote (tools/oracle/emu_m2.py
// --files-out).
//   node tools/dev/savecmp.mjs snap SNAP SLOT ORACLE_FILE [@PTR_STATIC]
//     the writer FUN_0001c5f8 alone on a memory snapshot taken at its entry
//   node tools/dev/savecmp.mjs run DUMP 'SCRIPT' UNTIL SLOT ORACLE_FILE
//     the in-game script (tests/unit/ingame.js syntax), then the slot's file
import fs from 'node:fs';
import { sessionAtDump, runScript } from '../../tests/unit/ingame.js';
import { writeSave } from '../../src/game/subsys/savegame.js';
import { dos } from '../../src/game/dos.js';

const [mode, ...a] = process.argv.slice(2);
let s, slot, ref;
if (mode === 'snap') {
  const [snap, sl, r, esiArg = '@1410ec'] = a;
  slot = sl; ref = r;
  s = await sessionAtDump(snap);
  const cf = writeSave(s.g, Number(slot), 0, s.g.d(parseInt(esiArg.slice(1), 16)));
  console.log('cf', cf);
} else {
  const [dump, script, until, sl, r] = a;
  slot = sl; ref = r;
  s = await sessionAtDump(dump);
  const res = runScript(s, script, Number(until), { maxFrames: Number(process.env.MAXF || 60) });
  console.log('result', res);
}
const d = dos(s.g);
const key = [...d.overlay.keys()].find((k) => k.endsWith(`SAVE${slot}.Z`));
const out = key && d.overlay.get(key);
if (!out) { console.log('no file written'); process.exit(1); }
const want = fs.readFileSync(ref);
let diffs = 0;
for (let i = 0; i < Math.max(out.length, want.length); i++) {
  if (out[i] !== want[i]) { if (diffs < 20) console.log('  diff at', i.toString(16), out[i], want[i]); diffs++; }
}
console.log('file', key, out.length, 'oracle', want.length, 'differing bytes', diffs);
