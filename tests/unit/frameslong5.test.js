// Levels 17..20 of the long runs (tests/unit/frameslong.js) and the negative control.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defineLevelTests, fixtureMeta, fixture, levelSession, frameDiff, parseHashes, frameHash } from './frameslong.js';
defineLevelTests([17, 18, 19, 20]);

test('long frame runs negative controls: the frame of another loop head', async () => {
  const lv = fixtureMeta().levels['2'];
  const { s } = await levelSession(2);
  const [k0, k1] = lv.heads.slice(-3, -1);
  for (let p = 0; p < k0; p++) { s.addTicks(4); s.pass(); }
  assert.equal(frameDiff(s, fixture(`02_${k0}.svga.gz`)).n, 0);
  // the frame of the next sampled loop head compared with this pass's frame
  assert.ok(frameDiff(s, fixture(`02_${k1}.svga.gz`)).n > 100, 'wrong loop head');
});

test('long frame runs negative control: the per-pass frame hash sees a production ring left out of one frame (level 4, pass 331)', async () => {
  const lv = fixtureMeta().levels['4'];
  const hashes = parseHashes(fixture(lv.hash));
  const { s } = await levelSession(4);
  for (let p = 1; p <= 331; p++) { s.addTicks(4); s.pass(); assert.equal(frameHash(s), hashes.get(p), `loop head ${p}`); }
  s.g.setd(0xf3f68, 1); // the switch FUN_0004cf02 tests: no ring in this pass
  s.addTicks(4); s.pass();
  s.g.setd(0xf3f68, 0);
  assert.notEqual(frameHash(s), hashes.get(332));
});
