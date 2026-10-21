// Levels 17..20 of the long runs (tests/unit/vgalong.js) and the negative control.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { defineLevelTests, fixtureMeta, fixture, diffSnapshot, parseHashes } from './vgalong.js';
import { vgaLevel, vgaSnapshot, runPasses } from './vgaroute.js';
defineLevelTests([17, 18, 19, 20]);

test('long VGA runs negative control: the picture of another loop head', async () => {
  const lv = fixtureMeta().levels['2'];
  const [k0, k1] = lv.heads.slice(8, 10);
  const { h, g, s } = await vgaLevel(2);
  runPasses(s, k0);
  assert.deepEqual(diffSnapshot(vgaSnapshot(h, g), fixture(`02_${k0}.vga.gz`)), { px: 0, dac: 0 });
  assert.ok(diffSnapshot(vgaSnapshot(h, g), fixture(`02_${k1}.vga.gz`)).px > 100, 'wrong loop head');
});

test('long VGA runs negative control: the per-pass hash sees the view scrolled by 8 pixels before one pass (level 2, pass 100)', async () => {
  const lv = fixtureMeta().levels['2'];
  const hashes = parseHashes(fixture(lv.hash));
  const { h, g, s } = await vgaLevel(2);
  const hash = () => crypto.createHash('sha1').update(vgaSnapshot(h, g)).digest('hex');
  for (let p = 1; p <= 100; p++) { runPasses(s, p, p - 1); assert.equal(hash(), hashes.get(p), `pass ${p}`); }
  g.setw(0xf3f60, g.w(0xf3f60) + 8);
  runPasses(s, 101, 100);
  assert.notEqual(hash(), hashes.get(101));
});
