// Per-call segmentation of one main-loop pass (tools/dosbox/capture_pass.py): state at the
// pass start plus sparse diffs at every executed CALL site of the loop body.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { buildMemory } from '../../src/game/image.js';

export function loadPass(name) {
  // a bare name is a pass capture in local/captures/passes; a path (with '/') is relative to
  // local/captures, e.g. scenarios/select_move/seg_205 (tools/dosbox/capture_scenario.py)
  const dir = name.includes('/') ? path.join(DATA_ROOT, 'local/captures', name) : path.join(DATA_ROOT, 'local/captures/passes', name);
  const ip = path.join(dir, 'index.json');
  if (!fs.existsSync(ip)) throw new Error(`SETUP FAILURE: missing pass capture ${dir} (tools/dosbox/capture_pass.py)`);
  const index = JSON.parse(fs.readFileSync(ip, 'utf8'));
  const start = new Uint8Array(fs.readFileSync(path.join(dir, 'start.bin')));
  if (crypto.createHash('sha256').update(start).digest('hex') !== index.start_sha256) {
    throw new Error('SETUP FAILURE: pass start checksum mismatch');
  }
  const lo = parseInt(index.range[0], 16);
  const diffs = index.segments.map((s) => {
    const blob = zlib.inflateSync(fs.readFileSync(path.join(dir, `seg${s.seg}.diff`)));
    const runs = [];
    for (let o = 0; o < blob.length;) {
      const off = blob.readUInt32LE(o);
      const len = blob.readUInt32LE(o + 4);
      runs.push([off, new Uint8Array(blob.subarray(o + 8, o + 8 + len))]);
      o += 8 + len;
    }
    return runs;
  });
  // state (capture-range bytes) after applying the first `n` segments (n=0: pass start)
  const stateAt = (n) => {
    const s = new Uint8Array(start);
    for (let i = 0; i < n; i++) for (const [off, b] of diffs[i]) s.set(b, off);
    return s;
  };
  return { index, lo, start, diffs, stateAt };
}

export async function memoryFrom(bytes, lo) {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(lo, bytes);
  return mem;
}
