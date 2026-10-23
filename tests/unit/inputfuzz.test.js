// Differential fuzz of the player input on level 1 against the Unicorn oracle [oracle]: six random sessions (seeds 1..6 of
// tools/dev/fuzz_input.mjs, STRICT=1 EMITFILE: clicks on own / enemy units and the gun, ground clicks, drag boxes, group hotkeys, Shift
// clicks, radar clicks, 800 passes each, tools/dev/scen/fuzzN.mjs) must equal the oracle's memory at the last pass outside the
// environment classes. Regression for the Shift test of the edge scroll hot spots (the DS-relative [0xf4158] wraps: the key state byte
// has to be read at the address modulo 2^32, input.js shiftKeysHeld; seeds 1, 2, 3, 5 differed by the scroll speed [0xf3db5] while
// Shift was held at the bottom edge) and for the move order's spread probe (FUN_0006d4df stores nothing: seed 4). The negative control
// delivers the events one pass late.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPort, loadFixtures, oracleMemory, diffAgainst } from './inputscen.js';

const meta = loadFixtures();
const names = Object.keys(meta.runs).filter((n) => n.startsWith('fuzz'));
assert.ok(names.length === 6, 'SETUP FAILURE: the six fuzz fixtures are missing from local/captures/oracle/input/meta.json (tools/dev/input_fixture.mjs)');

for (const name of names) {
  const r = meta.runs[name];
  test(`fuzz ${name}: ${r.passes} passes equal the oracle outside the classified bytes`, async () => {
    const { s, sc } = await runPort(r.scenario, r.passes, { level: r.level || 1 });
    assert.equal(sc.oracleScript(), r.script, 'the scenario now produces another oracle script');
    const d = diffAgainst(s, oracleMemory(name, meta));
    assert.deepEqual(d.rest.slice(0, 16).map((a) => a.toString(16)), [], `${d.rest.length} unclassified differing bytes`);
  });
  test(`fuzz ${name} negative control: the events one pass late differ from the oracle`, async () => {
    let s;
    try {
      ({ s } = await runPort(r.scenario, r.passes, { shift: 1, level: r.level || 1 }));
    } catch (e) {
      if (!e.where) throw e;
      return;
    }
    const d = diffAgainst(s, oracleMemory(name, meta));
    assert.ok(d.rest.length > 0, 'the shifted run still equals the oracle');
  });
}
