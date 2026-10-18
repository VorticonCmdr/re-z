// Main-loop-head captures (tools/dosbox/capture_ticks.py): full guest RAM + displayed frame.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, DATA_ROOT } from './fixtures.js';

const cache = new Map();

export function loadTick(run, k, { verify = true } = {}) {
  const key = `${run}/${k}`;
  if (cache.has(key)) return cache.get(key);
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/evidence/scenarios', run + '.json'), 'utf8'));
  const t = manifest.ticks.find((x) => x.tick === k);
  if (!t) throw new Error(`no tick ${k} in ${run}`);
  const dir = path.join(DATA_ROOT, manifest.artifacts.dir);
  const out = { manifest, tick: t };
  for (const [name, f] of Object.entries(t.files)) {
    const p = path.join(dir, f.file);
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p}\nRecreate: ${manifest.recreate}`);
    const buf = fs.readFileSync(p);
    if (verify && crypto.createHash('sha256').update(buf).digest('hex') !== f.sha256) {
      throw new Error(`SETUP FAILURE: checksum mismatch ${p}`);
    }
    out[name] = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  cache.set(key, out);
  return out;
}
