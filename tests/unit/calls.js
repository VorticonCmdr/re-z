// Routine-level captures from tools/dosbox/capture_call.py (local, never committed).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, DATA_ROOT, gameFile } from './fixtures.js';
import { buildMemory } from '../../src/game/image.js';
import { Game } from '../../src/game/core.js';

export const CAP_LO = 0x2ce000;
export const CAP_HI = 0x480000;

export async function loadCall(name, i = 0) {
  const dir = path.join(DATA_ROOT, 'local/captures/calls', name);
  const metaPath = path.join(dir, `call${i}.json`);
  if (!fs.existsSync(metaPath)) {
    throw new Error(`SETUP FAILURE: missing routine capture ${metaPath}\n` +
      `Recreate: tools/dosbox/capture_call.py ${name} <func> (see docs/evidence/routines.md)`);
  }
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const inp = fs.readFileSync(path.join(dir, `call${i}.in.bin`));
  const out = fs.readFileSync(path.join(dir, `call${i}.out.bin`));
  for (const [buf, want] of [[inp, meta.in_sha256], [out, meta.out_sha256]]) {
    const h = crypto.createHash('sha256').update(buf).digest('hex');
    if (h !== want) throw new Error(`SETUP FAILURE: ${name} call${i} checksum mismatch`);
  }
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  const lo = parseInt(meta.range[0], 16);
  mem.set(lo, inp);
  const regs = meta.regs_in.registers || meta.regs_in;
  return { meta, mem, regs, out: new Uint8Array(out), g: new Game(mem, { strict: true }) };
}

// Compare memory with an expected capture over [CAP_LO, CAP_HI) minus exclusions.
// Returns {count, runs: [[liveStart, len]]}.
export function diffMemory(mem, expected, exclusions = [], lo = CAP_LO) {
  let count = 0;
  const runs = [];
  let start = -1;
  let last = -10;
  for (let i = 0; i < expected.length; i++) {
    const a = lo + i;
    if (exclusions.some(([lo, hi]) => a >= lo && a < hi)) continue;
    if (mem.u8(a) !== expected[i]) {
      count++;
      if (a > last + 1) {
        if (start >= 0) runs.push([start, last - start + 1]);
        start = a;
      }
      last = a;
    }
  }
  if (start >= 0) runs.push([start, last - start + 1]);
  return { count, runs };
}

// the stack lives at the top of obj3 (live 0x401630); exclude what lies below the entry ESP
export function stackExclusion(regs) {
  return [regs.esp - 0x4000, 0x401630];
}
