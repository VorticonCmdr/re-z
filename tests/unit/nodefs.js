// SyncFS over the user's game files (HD install + CD image) for Node tests.
import fs from 'node:fs';
import path from 'node:path';
import { GAME, cd } from './fixtures.js';
import { SyncFS } from '../../src/assets/syncfs.js';
import { MapProvider, LazyFiles, IsoFiles } from '../../src/assets/providers.js';

let cached;
export async function nodeSyncFS() {
  if (cached) return cached;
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
  cached = await SyncFS.preload(null, provider);
  return cached;
}
