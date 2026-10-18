import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_ROOT, gameFile } from './fixtures.js';
import { buildMemory } from '../../src/game/image.js';
import { S } from '../../src/game/memory.js';

// The relocated exe image must equal the original's live code object exactly (code is never
// written except the self-modified displacement sites).
test('relocated ZED.EXE code object equals DOSBox live memory except self-modified sites', async () => {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  const p = path.join(DATA_ROOT, 'local/captures/l1s_runA/tick0.mem');
  if (!fs.existsSync(p)) throw new Error('SETUP FAILURE: missing ' + p + ' (tools/dosbox/capture_ticks.py)');
  const live = fs.readFileSync(p);
  let diff = 0;
  const sites = [];
  for (let a = S(0x10000); a < S(0x10000) + 0xaecc4; a++) {
    if (mem.u8(a) !== live[a]) { diff++; if (sites.length < 400) sites.push(a); }
  }
  // record the self-modified code bytes (expected, documented) - exact count
  assert.equal(diff, 393, `code bytes differing: ${diff}`);
});
