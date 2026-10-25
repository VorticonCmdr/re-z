// Dev aid: write the start dump of a poke / crash scenario (base dump + pokes) to a file, to run the oracle on it by hand.
//   node tools/dev/pokestart.mjs NAME OUT.bin
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from '../../tests/unit/fixtures.js';
import { SCENARIOS, CRASH_SCENARIOS } from '../../tests/unit/pokescen.js';
import { pokeStart } from '../../tests/unit/pokefix.js';

const sc = [...SCENARIOS, ...CRASH_SCENARIOS].find((x) => x.name === process.argv[2]);
if (!sc) throw new Error('no such scenario');
const base = fs.readFileSync(path.join(DATA_ROOT, 'local/captures/oracle/poke', `base_${sc.start}.bin`));
fs.writeFileSync(process.argv[3], pokeStart(base, sc.pokes));
console.log(sc.passes, sc.call ? JSON.stringify(sc.call) : '');
