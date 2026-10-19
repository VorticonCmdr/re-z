// Providers for GameFS. All paths are upper-cased for lookup (DOS is case-insensitive).
import { Iso9660 } from '../formats/iso9660.js';

const up = (s) => s.replace(/\\/g, '/').toUpperCase();

// Generic: hd files from a Map(path -> async reader), cd from an Iso9660 or a Map.
export class MapProvider {
  constructor({ hd, cd }) {
    this.roots = { hd, cd };
  }
  has(root, path) {
    const r = this.roots[root];
    return !!r && r.has(up(path));
  }
  async read(root, path) {
    const r = this.roots[root];
    if (!r || !r.has(up(path))) throw new Error(`missing ${root}:${path}`);
    return r.read(up(path));
  }
}

// A map of upper-case path -> () => Promise<Uint8Array>
export class LazyFiles {
  constructor(entries = new Map()) {
    this.entries = entries;
  }
  has(p) {
    return this.entries.has(p);
  }
  read(p) {
    return this.entries.get(p)();
  }
  keys() {
    return [...this.entries.keys()];
  }
}

export class IsoFiles {
  constructor(iso) {
    this.iso = iso;
  }
  has(p) {
    return this.iso.has(p);
  }
  read(p) {
    return this.iso.read(p);
  }
  readPrefix(p, len) {
    return this.iso.readPrefix(p, len);
  }
  size(p) {
    return this.iso.size(p);
  }
  keys() {
    return this.iso.list();
  }
}

// Dev server: the Vite middleware exposes ./game at /__game/ (dev only, never built).
export async function httpProvider(base = '/__game/') {
  const idx = await (await fetch(base + '__index.json')).json();
  const hd = new LazyFiles(new Map(idx.hd.map((p) => [up(p), async () => {
    const r = await fetch(base + 'Z/' + p);
    if (!r.ok) throw new Error('fetch failed ' + p);
    return new Uint8Array(await r.arrayBuffer());
  }])));
  const isoSize = idx.cdSize;
  const iso = await Iso9660.open({
    read: async (off, len) => {
      const r = await fetch(base + idx.cdImage, { headers: { Range: `bytes=${off}-${off + len - 1}` } });
      if (r.status !== 206) throw new Error('range request failed: ' + r.status);
      return new Uint8Array(await r.arrayBuffer());
    },
  }, isoSize);
  return new MapProvider({ hd, cd: new IsoFiles(iso) });
}

// Browser: File objects chosen by the user. `files` is an array of {path, file}.
// The CD can be given either as a .bin/.iso image (read via File.slice) or as copied files.
export async function fileProvider(files) {
  const hd = new Map();
  const cdFiles = new Map();
  let image = null;
  for (const { path, file } of files) {
    const p = up(path);
    const parts = p.split('/');
    // accept ".../Z/<file>" as the HD install and ".../CD/..." image or tree
    if (/\.(BIN|ISO)$/.test(p) && file.size > 100e6) image = file;
    const zi = parts.lastIndexOf('Z');
    if (zi >= 0 && !parts.includes('CD')) hd.set(parts.slice(zi + 1).join('/'), file);
    else if (parts.includes('CD')) cdFiles.set(parts.slice(parts.indexOf('CD') + 1).join('/'), file);
  }
  const rd = (f) => async () => new Uint8Array(await f.arrayBuffer());
  const hdFiles = new LazyFiles(new Map([...hd].map(([k, f]) => [k, rd(f)])));
  let cd;
  if (image) {
    const iso = await Iso9660.open({
      read: async (off, len) => new Uint8Array(await image.slice(off, off + len).arrayBuffer()),
    }, image.size);
    cd = new IsoFiles(iso);
  } else {
    cd = new LazyFiles(new Map([...cdFiles].map(([k, f]) => [k, rd(f)])));
  }
  return new MapProvider({ hd: hdFiles, cd });
}
