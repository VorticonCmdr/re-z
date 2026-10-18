import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { gameFile } from './fixtures.js';
import { loadLE } from '../../src/formats/le.js';

test('ZED.EXE LE image: objects, entry point, fixups and digest of the flattened image', async () => {
  const le = loadLE(await gameFile('hd:ZED.EXE'));
  assert.equal(le.base, 0x10000);
  assert.deepEqual(le.objects.map((o) => [o.base, o.vsize, o.flags]),
    [[0x10000, 0xaecc4, 0x2045], [0xc0000, 0x1040, 0x1045], [0xd0000, 0x133630, 0x2043]]);
  assert.equal(le.entry, 0x9ebb0);
  assert.equal(le.fixups, 43452);
  // same bytes as tools/le_flatten.py (independent implementation)
  const h = crypto.createHash('sha256').update(le.image).digest('hex');
  assert.equal(h, '636daa4f0356205c7c901fed69282f584db7ba92bfd9ecfd8cb73c4f9960d023');
});
