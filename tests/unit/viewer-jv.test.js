import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { cd, gameFile } from './fixtures.js';
import { JvClip } from '../../src/viewer/jv.js';
const hash = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);

test('viewer JV: all 63 films decode every frame with bounded seek checkpoints', async () => {
  const iso = await cd(); let files = 0, frames = 0;
  for (const path of iso.list().filter(p => p.endsWith('.JV'))) {
    const clip = new JvClip(await iso.read(path));
    clip.seek(clip.info.frames - 1);
    assert.equal(clip.frame, clip.info.frames - 1, path);
    assert.ok(clip.checkpoints.size <= 24, path);
    assert.equal(clip.pixels.length, 64000, path);
    frames += clip.info.frames; files++;
  }
  assert.equal(files, 63); assert.equal(frames, 23240);
});

test('viewer JV: source pictures/palettes match the original-code oracle; backward seeking is exact', async () => {
  // Independent oracle hashes also used by tests/unit/jv.test.js (not produced by this adapter).
  const logo = new JvClip(await gameFile('cd:CUTS/E_LOGO.JV'));
  for (const [n, expected] of [[9, '4036a66e1acdf84f'], [39, '6b5a0f1b4be1d996'], [79, '22a1db5cf4d1635f'], [139, '4aedae4fa67b0ec5']]) {
    logo.seek(n - 1); assert.equal(hash(logo.pixels), expected); assert.equal(hash(logo.palette6), 'f24076295b7fd081');
  }
  const intro = new JvClip(await gameFile('cd:CUTS/E_INTRO.JV'));
  // Deliberately seek in both directions, covering cached and uncached history.
  for (const [n, pixels, palette] of [
    [400, 'a9b935f00a841910', '4e89d5783452e9fa'], [20, '8d52dde11299a50d', '8199d2b03d9cef62'],
    [200, '5c3a2d943f43fe2e', '8199d2b03d9cef62'], [100, '2f71725fdfa02fff', '8199d2b03d9cef62'],
    [400, 'a9b935f00a841910', '4e89d5783452e9fa'],
  ]) {
    intro.seek(n - 1); assert.equal(hash(intro.pixels), pixels, `frame ${n}`); assert.equal(hash(intro.palette6), palette);
  }
});

test('viewer JV: audio is contiguous across preload and frame chunks, trimmed to video duration', async () => {
  const bytes = await gameFile('cd:CUTS/E_LOGO.JV'), clip = new JvClip(bytes);
  const wav = clip.audioWav(), v = new DataView(wav.buffer);
  assert.equal(v.getUint32(24, true), 22050); assert.equal(v.getUint16(22, true), 1);
  assert.equal(v.getUint32(40, true), Math.ceil(clip.duration * 22050));
  const [first, second] = clip.entries;
  assert.equal(first.audio, 131072, 'the first frame preloads several seconds of audio');
  assert.deepEqual(wav.subarray(44, 44 + first.audio), bytes.subarray(first.offset, first.offset + first.audio));
  assert.deepEqual(wav.subarray(44 + first.audio, 44 + first.audio + second.audio), bytes.subarray(second.offset, second.offset + second.audio));
});

test('viewer JV: truncated files and unknown audio encoding fail explicitly', async () => {
  const bytes = await gameFile('cd:CUTS/E_LOGO.JV');
  assert.throws(() => new JvClip(bytes.subarray(0, 200)), /Truncated/);
  assert.throws(() => new JvClip(bytes.subarray(0, bytes.length - 100)), /Truncated/);
  const bad = bytes.slice(); bad[104 + 13] = 1;
  assert.throws(() => new JvClip(bad), /Compressed JV audio/);
});
