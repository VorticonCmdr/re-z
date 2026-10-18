import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GAME, cd } from './fixtures.js';
import { SyncFS } from '../../src/assets/syncfs.js';
import { MapProvider, LazyFiles, IsoFiles } from '../../src/assets/providers.js';

export async function nodeSyncFS() {
  const hdRoot = path.join(GAME, 'Z');
  const hd = new Map();
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else hd.set(r.toUpperCase(), async () => new Uint8Array(fs.readFileSync(path.join(d, e.name))));
    }
  };
  walk(hdRoot, '');
  const provider = new MapProvider({ hd: new LazyFiles(hd), cd: new IsoFiles(await cd()) });
  provider.roots.hd.keys = () => [...hd.keys()];
  return SyncFS.preload(null, provider);
}

test('SyncFS: every data file name has a single content across HD and CD locations', async () => {
  const s = await nodeSyncFS();
  const names = new Set([...s.cd.keys(), ...s.hd.keys()].map((k) => k.split('/').pop()));
  let ambiguous = [];
  for (const n of names) {
    const locs = s.locations(n);
    if (locs.length < 2) continue;
    // level files repeat per level directory by design (LEVELnn); compare only non-level duplicates
    const nonLevel = locs.filter(([, k]) => !/\/LEVEL\d\d\//.test(k));
    for (let i = 1; i < nonLevel.length; i++) {
      if (Buffer.compare(Buffer.from(nonLevel[0][2]), Buffer.from(nonLevel[i][2])) !== 0) ambiguous.push(n);
    }
  }
  assert.deepEqual(ambiguous, [], 'names with differing contents in several locations');
  assert.ok(s.find('robots.dat'), 'ROBOTS.DAT');
  assert.ok(s.find('level01.map', 1), 'level map');
  assert.ok(s.find('sprites.rsc'), 'SPRITES.RSC');
});
