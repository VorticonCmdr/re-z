// The displayed SVGA frames of the campaign levels over the whole strict run [oracle]: from each
// level's first loop head (both pages empty, as the oracle starts) the port runs strictly (4 ticks
// per pass, no input) to the level's strict stop (docs/STATUS.md levels table) and its displayed
// frame and DAC equal the in-game Unicorn oracle's SVGA model (tools/oracle/emu_m2.py --svga,
// validated on ~90 DOSBox frames: docs/evidence/playfield.md "SVGA model") at sampled loop heads
// (every 53rd from 7, the stop). frames.test.js holds the dense early loop heads (to 1036).
// Fixtures: local/captures/oracle/frames_long (meta.json: sha256 of the uncompressed files and of
// each start state; rebuild: tools/dev/oracle_frames_long.sh, tools/dev/mkframes_long.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { levelSetupFromCapture, classifyIngame } from './levels.js';
import { ALL_NAMES, BASE_NAMES } from './videoclasses.js';
import { nodeSyncFS } from './nodefs.js';
import { Session } from '../../src/host/session.js';

const DIR = path.join(DATA_ROOT, 'local/captures/oracle/frames_long');
let meta;
export function fixtureMeta() {
  if (!meta) {
    const p = path.join(DIR, 'meta.json');
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (tools/dev/oracle_frames_long.sh, tools/dev/mkframes_long.mjs)`);
    meta = JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  return meta;
}
export function fixture(name) {
  const p = path.join(DIR, name);
  if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing oracle fixture ${p}`);
  const b = zlib.gunzipSync(fs.readFileSync(p));
  if (crypto.createHash('sha256').update(b).digest('hex') !== fixtureMeta().files[name]) throw new Error(`SETUP FAILURE: ${p} checksum mismatch`);
  return new Uint8Array(b.buffer, b.byteOffset, b.length);
}
export function frameDiff(s, o) {
  const px = s.render().pixels;
  let n = 0;
  for (let i = 0; i < 256000; i++) if (px[i] !== o[i]) n++;
  let dac = 0;
  for (let i = 0; i < 768; i++) if (s.dac[i] !== o[256000 + i]) dac++;
  return { n, dac };
}
export async function levelSession(level) {
  const { c, error } = await levelSetupFromCapture(level);
  if (error) throw error;
  const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS(), svga: 'empty' });
  s.dacFromFadeState();
  const start = crypto.createHash('sha256').update(s.g.m.u8a.subarray(0x21f000, 0x860000)).digest('hex');
  return { s, start };
}

// the oracle's per-pass hashes (emu_m2.py --framehash): "N sha1" per loop head, sha1 of the displayed page + DAC
export function parseHashes(buf) {
  const m = new Map();
  for (const line of Buffer.from(buf).toString('utf8').split('\n')) {
    const [n, h] = line.split(' ');
    if (h) m.set(Number(n), h);
  }
  return m;
}
export const frameHash = (s) => crypto.createHash('sha1').update(s.render().pixels.subarray(0, 256000)).update(s.dac).digest('hex');

export function defineLevelTests(levels) {
  for (const level of levels) {
  test(`level ${level}: the displayed frames equal the oracle's SVGA frames over the whole strict run`, async () => {
    const lv = fixtureMeta().levels[String(level)];
    assert.ok(lv, `no long-run fixture for level ${level}`);
    assert.ok(lv.hash, `no per-pass hashes for level ${level}`);
    const hashes = parseHashes(fixture(lv.hash));
    assert.equal(hashes.size, lv.passes + 1, 'a hash for every loop head');
    const { s, start } = await levelSession(level);
    assert.equal(start, lv.start, 'the start state the oracle ran from');
    const bad = [];
    const heads = new Set(lv.heads);
    for (let p = 0; p <= lv.passes; p++) {
      if (p > 0) { s.addTicks(4); s.pass(); }
      if (hashes.get(p) !== frameHash(s)) bad.push(`loop head ${p}: frame or DAC differs`);
      if (heads.has(p)) {
        const d = frameDiff(s, fixture(`${String(level).padStart(2, '0')}_${p}.svga.gz`));
        if (d.n || d.dac) bad.push(`loop head ${p}: ${d.n} px, ${d.dac} DAC bytes`);
      }
    }
    assert.deepEqual(bad.slice(0, 8), [], `${bad.length} loop heads differ`);
    if (lv.mem) { // the memory at the stop equals the oracle's outside the environment classes (counts asserted)
      const r = classifyIngame(s.g.m.u8a, fixture(lv.mem), ALL_NAMES);
      assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${r.rest.length} unclassified differing bytes`);
      assert.deepEqual(BASE_NAMES.map((n) => r.counts[n]), lv.counts);
    }
  });
}
}
