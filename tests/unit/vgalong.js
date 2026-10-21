// The displayed VGA picture (SVGA Off: mode X, 320x200) of the campaign levels over the whole strict
// run [oracle]: from each level's start state (the first loop head after SVGA Off, Scenes Off and
// New Game / Replay Level, tests/unit/vgaroute.js) the port runs strictly (4 ticks per pass, no
// input) to the level's VGA strict stop and its picture and DAC equal the in-game Unicorn oracle's
// VGA model (tools/oracle/emu_m2.py --vga --vgaswap --vgainit, docs/evidence/vga.md) at sampled loop
// heads (every 53rd from 7, the stop). vga.test.js holds the shorter runs with memory comparisons.
// Fixtures: local/captures/oracle/vga_long (meta.json: sha256 of the uncompressed files and of
// each start state; rebuild: tools/dev/oracle_vga_long.sh, tools/dev/mkvga_long.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { vgaLevel, vgaSnapshot, runPasses } from './vgaroute.js';
import { classifyIngame } from './levels.js';
import { ALL_NAMES, BASE_NAMES } from './videoclasses.js';

const DIR = path.join(DATA_ROOT, 'local/captures/oracle/vga_long');
let meta;
export function fixtureMeta() {
  if (!meta) {
    const p = path.join(DIR, 'meta.json');
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (tools/dev/oracle_vga_long.sh, tools/dev/mkvga_long.mjs)`);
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
export function diffSnapshot(a, b) {
  let px = 0;
  for (let i = 0; i < 64000; i++) if (a[i] !== b[i]) px++;
  let dac = 0;
  for (let i = 64000; i < 64768; i++) if (a[i] !== b[i]) dac++;
  return { px, dac };
}

export function parseHashes(buf) {
  const m = new Map();
  for (const line of Buffer.from(buf).toString('utf8').split('\n')) {
    const [n, h] = line.split(' ');
    if (h) m.set(Number(n), h);
  }
  return m;
}

export function defineLevelTests(levels) {
  for (const level of levels) {
  test(`VGA level ${level}: the displayed picture equals the oracle's over the whole strict run`, async () => {
    const lv = fixtureMeta().levels[String(level)];
    assert.ok(lv, `no long-run fixture for level ${level}`);
    assert.ok(lv.hash, `no per-pass hashes for level ${level}`);
    const hashes = parseHashes(fixture(lv.hash));
    assert.equal(hashes.size, lv.passes + 1, 'a hash for every loop head');
    const { h, g, s, startSha } = await vgaLevel(level);
    assert.equal(startSha, lv.start, 'the start state the oracle ran from');
    const bad = [];
    const heads = new Set(lv.heads);
    for (let p = 0; p <= lv.passes; p++) {
      if (p > 0) runPasses(s, p, p - 1);
      const snap = vgaSnapshot(h, g);
      if (hashes.get(p) !== crypto.createHash('sha1').update(snap).digest('hex')) bad.push(`pass ${p}: picture or DAC differs`);
      if (heads.has(p)) {
        const d = diffSnapshot(snap, fixture(`${String(level).padStart(2, '0')}_${p}.vga.gz`));
        if (d.px || d.dac) bad.push(`pass ${p}: ${d.px} px, ${d.dac} DAC bytes`);
      }
    }
    assert.deepEqual(bad.slice(0, 8), [], `${bad.length} loop heads differ`);
    if (lv.mem) { // the memory at the stop equals the oracle's outside the environment classes (counts asserted)
      const r = classifyIngame(g.m.u8a, fixture(lv.mem), ALL_NAMES);
      assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${r.rest.length} unclassified differing bytes`);
      assert.deepEqual(BASE_NAMES.map((n) => r.counts[n]), lv.counts);
    }
  });
}
}
