import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameFile } from './fixtures.js';
import { SpriteFile } from '../../src/formats/rsc.js';

test('SPRITES.RSC: every entry size = table span, multiple of 4 (alignment invariant)', async () => {
  const f = new SpriteFile(await gameFile('hd:SPRITES.RSC'));
  assert.equal(f.count, 7211);
  let n = 0;
  for (let i = 0; i < f.count - 1; i++) {
    const [a, b] = f.range(i);
    const s = f.get(i);
    assert.equal(s.size, b - a, `sprite ${i}`);
    // pixels start at align4(2+h) relative to the entry; the cache places entries back to back,
    // so relative == absolute alignment only if every size is a multiple of 4
    assert.equal(s.size % 4, 0, `sprite ${i} size ${s.size}`);
    assert.equal(((2 + s.height + 3) & ~3) + s.width * s.height, s.size, `sprite ${i} layout`);
    n++;
  }
  assert.equal(n, 7210);
  // The final table entry has end offset 0 (no valid span): explicitly unsupported.
  const [a, b] = f.range(f.count - 1);
  assert.ok(b < a, 'last entry has no valid end offset');
});
