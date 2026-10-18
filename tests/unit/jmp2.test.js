import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Jmp2 } from '../../src/formats/jmp2.js';
import { gameFile } from './fixtures.js';

const ARCHIVES = ['cd:Z/MAIN.PAC', 'cd:Z/WARDATA.PAC', 'cd:Z/HEADFX.PAC', 'cd:Z/SHEADFX.PAC', 'hd:DOOR.PAC'];

for (const a of ARCHIVES) {
  test(`JMP2 ${a}: every entry decodes to its directory size, no unwritten ring reads`, async () => {
    const pac = new Jmp2(await gameFile(a));
    assert.ok(pac.entries.length > 0, 'archive has entries');
    for (const e of pac.entries) {
      const r = pac.get(e.name, { track: true });
      assert.equal(r.data.length, e.size, e.name);
      assert.equal(r.untouched, 0, `${e.name} reads ring slots it never wrote`);
    }
  });
}
