// Test fixtures read the user's original game files from ./game (never committed).
// Missing files are a hard setup failure, not a skip.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Iso9660 } from '../../src/formats/iso9660.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// Proprietary inputs (./game, ./local) can live in another checkout (e.g. when tests run in a
// git worktree): set Z_DATA_ROOT to the directory that contains game/ and local/.
export const DATA_ROOT = process.env.Z_DATA_ROOT ? path.resolve(process.env.Z_DATA_ROOT) : ROOT;
export const GAME = path.join(DATA_ROOT, 'game');

function need(p) {
  if (!fs.existsSync(p)) {
    throw new Error(`SETUP FAILURE: original game file missing: ${p}\n` +
      'Place your copy of Z (1996) in ./game (game/Z = HD install, game/cd/z.bin + z.cue = CD image).');
  }
  return p;
}

let iso;
export async function cd() {
  if (!iso) {
    const p = need(path.join(GAME, 'cd/z.BIN'));
    const fd = fs.openSync(p, 'r');
    const size = fs.fstatSync(fd).size;
    iso = await Iso9660.open({
      read: async (off, len) => {
        const b = Buffer.alloc(len);
        fs.readSync(fd, b, 0, len, off);
        return new Uint8Array(b.buffer, b.byteOffset, len);
      },
    }, size);
  }
  return iso;
}

// 'cd:Z/MAIN.PAC' (from the CD image) or 'hd:DOOR.PAC' (from game/Z)
export async function gameFile(spec) {
  const [where, rel] = spec.split(':');
  if (where === 'hd') return new Uint8Array(fs.readFileSync(need(path.join(GAME, 'Z', rel))));
  if (where === 'cd') return (await cd()).read(rel);
  throw new Error('bad spec ' + spec);
}
