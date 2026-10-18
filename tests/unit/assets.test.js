import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, gameFile, cd } from './fixtures.js';

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/evidence/assets.json'), 'utf8'));

test('CD image: files used by the port have the recorded hashes (read via the JS ISO reader)', async () => {
  const iso = await cd();
  assert.equal(iso.volumeId, 'Z_280796');
  const entries = Object.entries(manifest.cd_image_files);
  assert.ok(entries.length > 0);
  for (const [rel, want] of entries) {
    const h = crypto.createHash('sha256').update(await gameFile('cd:' + rel)).digest('hex');
    assert.equal(h, want, rel);
  }
});
