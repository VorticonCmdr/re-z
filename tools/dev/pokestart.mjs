// Dev aid: write the start dump of a poke / crash scenario (base dump + pokes) to a file, to run the oracle on it by hand.
//   node tools/dev/pokestart.mjs NAME OUT.bin                     (a scenario of tests/unit/pokescen.js)
//   node tools/dev/pokestart.mjs base:l1_4290 OUT.bin ADDR=HEX..  (a base dump with the crash handler's words (CRASH_ENV) and the given pokes: static ADDR = bytes in memory order)
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from '../../tests/unit/fixtures.js';
import { SCENARIOS, CRASH_SCENARIOS, CRASH_ENV } from '../../tests/unit/pokescen.js';
import { pokeStart } from '../../tests/unit/pokefix.js';

const name = process.argv[2];
let start, pokes, passes = 5;
if (name.startsWith('base:')) {
  start = name.slice(5);
  pokes = [...CRASH_ENV, ...process.argv.slice(4).map((a) => { const [ad, h] = a.split('='); return [parseInt(ad, 16), h]; })];
} else {
  const sc = [...SCENARIOS, ...CRASH_SCENARIOS].find((x) => x.name === name);
  if (!sc) throw new Error('no such scenario');
  ({ start, pokes, passes } = sc);
}
const base = fs.readFileSync(path.join(DATA_ROOT, 'local/captures/oracle/poke', `base_${start}.bin`));
fs.writeFileSync(process.argv[3], pokeStart(base, pokes));
console.log(passes);
