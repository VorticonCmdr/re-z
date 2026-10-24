// EXPLORATORY: write the start dump of a poke scenario (its base + pokes; `call` / `at` events are not applied) for the oracle:
//   node tools/dev/poke_start.mjs NAME OUT.bin
// then e.g. emu_m2.py --image IMAGE --start-mem OUT.bin --lo 21f000 --entry 14741 --ingame --swapticks 4 --tickins 2000000 --stop 14741#2 --blocks --out X
// lists the executed basic blocks (static addresses) in X.emu.json: which code the original ran in the scenario's first pass.
import fs from 'node:fs';
import { SCENARIOS } from '../../tests/unit/pokescen.js';
import { pokeFixture, pokeStart } from '../../tests/unit/pokefix.js';
const [name, out] = process.argv.slice(2);
const sc = SCENARIOS.find((x) => x.name === name);
if (!sc) throw new Error(`no scenario ${name}`);
fs.writeFileSync(out, pokeStart(pokeFixture(`base_${sc.start}.bin`), sc.pokes));
