// Scripted player input on level 1 against the Unicorn oracle [oracle] (docs/re/NOTES.md "Level 1 input"): every
// scenario of local/captures/oracle/input/meta.json runs strictly in the port and its memory equals the oracle's
// outside the environment classes. The scenarios and what they exercise are in tools/dev/scen/*.mjs. The
// recorded oracle script must be the one the scenario produces now (events resolved from the game), and a
// negative control per scenario (the events one pass late) must differ from the oracle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPort, loadFixtures, oracleMemory, diffAgainst } from './inputscen.js';

const meta = loadFixtures();
// the differential fuzz sessions (fuzzN) run in inputfuzz.test.js
const names = Object.keys(meta.runs).filter((n) => !n.startsWith('fuzz'));
assert.ok(names.length > 0, 'SETUP FAILURE: no input fixtures in meta.json');

for (const name of names) {
  const r = meta.runs[name];
  test(`input ${name}: ${r.passes} passes equal the oracle outside the classified bytes`, async () => {
    const { s, sc } = await runPort(r.scenario, r.passes, { level: r.level || 1 });
    assert.equal(sc.oracleScript(), r.script, 'the scenario now produces another oracle script');
    const d = diffAgainst(s, oracleMemory(name, meta));
    assert.deepEqual(d.rest.slice(0, 16).map((a) => a.toString(16)), [], `${d.rest.length} unclassified differing bytes`);
  });
  test(`input ${name} negative control: the events one pass late differ from the oracle`, async () => {
    let s;
    try {
      ({ s } = await runPort(r.scenario, r.passes, { shift: 1, level: r.level || 1 }));
    } catch (e) {
      if (!e.where) throw e; // a gate reached through the shifted events is a difference as well
      return;
    }
    const d = diffAgainst(s, oracleMemory(name, meta));
    assert.ok(d.rest.length > 0, 'the shifted run still equals the oracle: the scenario does not depend on its events');
  });
}
