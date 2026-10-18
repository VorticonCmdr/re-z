// Local DOSBox reference captures (proprietary pixels, kept in ./local, never committed).
// Each capture directory is described by a committed manifest in docs/evidence/scenarios/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, DATA_ROOT } from './fixtures.js';

export function loadCapture(name) {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/evidence/scenarios', name + '.json'), 'utf8'));
  const dir = path.join(DATA_ROOT, manifest.artifacts.dir);
  const out = { manifest };
  for (const [key, a] of Object.entries(manifest.artifacts.files)) {
    const p = path.join(dir, a.file);
    if (!fs.existsSync(p)) {
      throw new Error(`SETUP FAILURE: capture artifact missing: ${p}\nRecreate with: ${manifest.recreate}`);
    }
    const buf = fs.readFileSync(p);
    const h = crypto.createHash('sha256').update(buf).digest('hex');
    if (h !== a.sha256) throw new Error(`SETUP FAILURE: ${p} checksum ${h} != manifest ${a.sha256}`);
    out[key] = new Uint8Array(buf);
  }
  return out;
}
