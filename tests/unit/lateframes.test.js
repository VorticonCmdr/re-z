// Late parts of three long video runs that earlier stopped at known divergences [oracle]: the displayed picture + DAC hashed at EVERY loop head
// equals the in-game Unicorn oracle's (emu_m2.py --framehash; SVGA levels 6 and 18 with --ail-returns as docs/evidence/video-long.md) over
//   SVGA level 6 to pass 6116 (was 5837: a row of marks at y 11 from 5871),
//   SVGA level 18 to pass 5400 (was 4684: a rotated-sprite effect from 4694: the missile trail angle EBP, docs/re/NOTES.md "Late-level divergences"),
//   VGA level 20 to pass 5209 (was 3346: an effect blob from 3358: the same cause).
// Fixtures: local/captures/oracle/frames_late (hash lists gzip, sha256 in meta.json; made with tools/oracle/emu_m2.py from the port's start
// states: tools/dev/level_run.mjs L 0 1 0 / vga_run.mjs, see docs/evidence/video-long.md). The port starts as tests/unit/frameslong.js /
// vgaroute.js do. Negative controls: a missile trail left without its angle bit (level 18, SVGA and no other change) and a flipped RNG word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { levelSession, frameHash } from './frameslong.js';
import { vgaLevel, vgaSnapshot } from './vgaroute.js';

const DIR = path.join(DATA_ROOT, 'local/captures/oracle/frames_late');
function hashes(name) {
  const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'meta.json'), 'utf8'))[name];
  const raw = zlib.gunzipSync(fs.readFileSync(path.join(DIR, `${name}.hash.gz`)));
  assert.equal(crypto.createHash('sha256').update(raw).digest('hex'), meta.sha256, 'fixture checksum');
  const m = new Map();
  for (const line of raw.toString('utf8').split('\n')) { const [n, h] = line.split(' '); if (h) m.set(Number(n), h); }
  return { m, passes: meta.passes };
}
const vgaHash = (h, g) => crypto.createHash('sha1').update(vgaSnapshot(h, g)).digest('hex');

async function svgaRun(level, passes, want, before) {
  const { s } = await levelSession(level);
  const bad = [];
  for (let p = 0; p <= passes; p++) {
    if (p > 0) { before?.(s, p); s.addTicks(4); s.pass(); }
    if (want.get(p) !== frameHash(s)) { bad.push(p); if (bad.length >= 8) break; }
  }
  return bad;
}

test('SVGA level 6: every loop head to pass 6116 equals the oracle (no mark row at y 11 from 5871)', async () => {
  const { m, passes } = hashes('svga06');
  assert.equal(m.size, passes + 1);
  assert.deepEqual(await svgaRun(6, passes, m), []);
});

test('SVGA level 18: every loop head to pass 5400 equals the oracle (missile trail sprites from 4694)', async () => {
  const { m, passes } = hashes('svga18');
  assert.equal(m.size, passes + 1);
  assert.deepEqual(await svgaRun(18, passes, m), []);
});

test('SVGA level 18 negative controls: trails without their angle bit and a flipped RNG word are seen', async () => {
  const { m } = hashes('svga18');
  const noAngle = await svgaRun(18, 4700, m, (s, p) => {
    if (p === 4693) for (let k = 0; k < 400; k++) s.g.setb(0x16e424 + 10 * k + 7, s.g.b(0x16e424 + 10 * k + 7) & 0xfe);
  });
  assert.ok(noAngle.length > 0 && noAngle[0] >= 4694, `first differing head ${noAngle[0]}`);
  const rng = await svgaRun(18, 400, m, (s, p) => { if (p === 300) s.g.setw(0xf3cdf, s.g.w(0xf3cdf) ^ 1); });
  assert.ok(rng.length > 0);
});

test('VGA level 20: every loop head to pass 5209 equals the oracle (effect blob from 3358)', async () => {
  const { m, passes } = hashes('vga20');
  assert.equal(m.size, passes + 1);
  const { h, g, s } = await vgaLevel(20);
  const bad = [];
  for (let p = 0; p <= passes; p++) {
    if (p > 0) { s.addTicks(4); s.pass(); }
    if (m.get(p) !== vgaHash(h, g)) { bad.push(p); if (bad.length >= 8) break; }
  }
  assert.deepEqual(bad, []);
});

test('VGA level 20 negative control: a flipped RNG word is seen', async () => {
  const { m } = hashes('vga20');
  const { h, g, s } = await vgaLevel(20);
  let seen = false;
  for (let p = 0; p <= 600 && !seen; p++) {
    if (p > 0) { if (p === 300) g.setw(0xf3cdf, g.w(0xf3cdf) ^ 1); s.addTicks(4); s.pass(); }
    if (m.get(p) !== vgaHash(h, g)) seen = true;
  }
  assert.ok(seen);
});
