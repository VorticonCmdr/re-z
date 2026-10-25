// DOS / DPMI environment for the translated game code. Everything here is environment, not
// game logic: what the reference setup (DOSBox, DOS/4GW, C: = HD install dir, D: = CD) answered
// to the original's INT 21h / INT 31h calls. The game-side code that issues these calls is
// translated in files.js; this module only answers them.
//
// Values marked [obs] were observed in the reference DOSBox setup (see
// docs/evidence/level-init.md, "Environment"); the defaults can be overridden per run.

export const DOSBOX_REFERENCE = {
  // [obs] DOS handles in use when a level is loaded: 0-4 standard, 5 = SPRITES.RSC (kept open
  // by the game since boot, [0xf3d93]), 6 = in use (DOSBox returned 7 for the next open).
  busyHandles: [0, 1, 2, 3, 4, 5, 6],
  spritesHandle: 5,
  // [obs] DPMI 0501h results (local/traces/dpmi.json): blocks up to 0x4000 bytes at 0x1a0000,
  // larger ones (0x10520, 0x10d00) at 0x855000; handle SI:DI = 0001:9899 for every block.
  dpmiBlock: (size) => (size <= 0x4000 ? 0x1a0000 : 0x855000),
  dpmiHandle: { si: 0x0001, di: 0x9899 },
  // [obs] after DPMI 0502h the first 8 bytes of a freed block at 0x855000 read
  // 00 00 00 00 00 ab 07 00 (DOS/4GW bookkeeping; both captures).
  dpmiFreeHeader: { 0x855000: [0, 0, 0, 0, 0, 0xab, 0x07, 0] },
  // [obs] current directories when a level starts
  cwd: { C: '\\Z', D: '\\' },
  drive: 'C',
};

// File system as the original sees it: C:\Z = HD install directory, D:\ = CD.
// fs: SyncFS (hd/cd maps of upper-case relative paths).
export class Dos {
  constructor(fs, profile = DOSBOX_REFERENCE, saves = null) {
    this.fs = fs;
    this.p = profile;
    this.cwd = { ...profile.cwd };
    this.drive = profile.drive;
    this.handles = new Map();
    for (const h of profile.busyHandles) this.handles.set(h, null);
    if (profile.spritesHandle !== undefined) {
      this.handles.set(profile.spritesHandle, { data: fs.hd.get('SPRITES.RSC'), pos: 0, name: 'SPRITES.RSC' });
    }
    this.dirs = new Set(['C:', 'D:', 'D:Z']);
    const addDirs = (drive, key, strip) => {
      const parts = key.split('/');
      parts.pop();
      let acc = strip;
      for (const p of parts) {
        acc = acc ? acc + '/' + p : p;
        this.dirs.add(drive + acc);
      }
    };
    for (const k of fs.hd.keys()) addDirs('C:', k, '');
    for (const k of fs.cd.keys()) addDirs('D:', k, '');
    this.log = [];
    this.overlay = new Map(); // files written by the game (dirKey -> bytes)
    // files the host kept from earlier sessions (saved games, OPTIONS.CFG; src/ui/saves.js):
    // { overlay: Map key -> bytes, persist(key, bytes) } (g.env.saves)
    this.saves = saves;
    if (saves && saves.overlay) for (const [k, v] of saves.overlay) this.overlay.set(k, v);
  }

  // absolute 'X:' + upper-case path parts joined by '/', relative to the drive root; for C:
  // the HD install directory is C:\Z, so 'Z/' is stripped (paths outside C:\Z do not exist)
  resolve(name) {
    let n = name.replace(/\//g, '\\');
    let d = this.drive;
    if (n.length > 1 && n[1] === ':') { d = n[0].toUpperCase(); n = n.slice(2); }
    if (!n.startsWith('\\')) n = this.cwd[d].replace(/\\$/, '') + '\\' + n;
    const parts = [];
    for (const p of n.split('\\')) {
      if (!p || p === '.') continue;
      if (p === '..') parts.pop(); else parts.push(p.toUpperCase());
    }
    if (d === 'C') {
      if (parts[0] !== 'Z') return { drive: d, key: null, dir: null };
      parts.shift();
    }
    return { drive: d, key: parts.join('/'), dirKey: d + ':' + parts.join('/') };
  }

  // INT 21h/3Bh: true on success
  chdir(path) {
    const r = this.resolve(path);
    this.log.push(['chdir', path]);
    if (r.key === null || !this.dirs.has(r.drive + ':' + r.key)) return false;
    let n = path.replace(/\//g, '\\');
    let d = this.drive;
    if (n.length > 1 && n[1] === ':') { d = n[0].toUpperCase(); n = n.slice(2); }
    this.cwd[d] = n.startsWith('\\') ? n : this.cwd[d].replace(/\\$/, '') + '\\' + n;
    return true;
  }
  setDrive(n0) { this.drive = String.fromCharCode(65 + n0); } // INT 21h/0Eh (0 = A:)
  getDrive() { return this.drive.charCodeAt(0) - 65; } // INT 21h/19h

  // INT 21h/3Dh: handle, or -1 (file not found)
  open(name) {
    const r = this.resolve(name);
    let data = null;
    if (r.key !== null) data = this.overlay.get(r.dirKey) || (r.drive === 'C' ? this.fs.hd : this.fs.cd).get(r.key) || null;
    this.log.push(['open', name, !!data]);
    if (!data) return -1;
    let h = 0;
    while (this.handles.has(h)) h++;
    this.handles.set(h, { data, pos: 0, name, key: r.dirKey });
    return h;
  }
  // a handle the environment keeps open (e.g. the AIL driver file); lowest free number
  hold(name) {
    let h = 0;
    while (this.handles.has(h)) h++;
    this.handles.set(h, { data: new Uint8Array(0), pos: 0, name });
    this.log.push(['hold', name, h]);
    return h;
  }
  // INT 21h/3Dh with write access (mode 1/2): opens an existing file whose writes go to an
  // in-memory copy (the user's files stay unchanged; later reads see the written bytes)
  openWrite(name) {
    const h = this.open(name);
    if (h === -1) return -1;
    const f = this.handles.get(h);
    f.writable = true;
    return h;
  }
  truncate(h) { // INT 21h/40h with CX = 0 at the current position
    const f = this.file(h);
    f.data = f.data.slice(0, f.pos);
    this.overlay.set(f.key, f.data);
  }
  write(h, bytes) { // INT 21h/40h
    const f = this.file(h);
    if (!f.writable) throw new Error(`DOS: write to read-only handle ${h} (${f.name})`);
    const end = f.pos + bytes.length;
    if (end > f.data.length) { const n = new Uint8Array(end); n.set(f.data); f.data = n; } else f.data = f.data.slice();
    f.data.set(bytes, f.pos);
    f.pos = end;
    this.overlay.set(f.key, f.data);
    return bytes.length;
  }
  file(h) {
    const f = this.handles.get(h);
    if (!f) throw new Error(`DOS: handle ${h} is not an open file in the environment model`);
    return f;
  }
  read(h, n) { // INT 21h/3Fh
    const f = this.file(h);
    const pl = f.data.partialLength;
    if (pl !== undefined && f.pos + n > f.data.length && f.data.length < pl) {
      throw new Error(`DOS: read past the loaded part of ${f.name} (${f.pos}+${n} > ${f.data.length})`);
    }
    const out = f.data.subarray(Math.min(f.pos, f.data.length), Math.min(f.pos + n, f.data.length));
    f.pos += out.length;
    return out;
  }
  seek(h, off, whence) { // INT 21h/42h
    const f = this.file(h);
    f.pos = [0, f.pos, f.data.partialLength ?? f.data.length][whence] + off;
    return f.pos;
  }
  length(h) { const d = this.file(h).data; return d.partialLength ?? d.length; }
  close(h) { // INT 21h/3Eh; a written file goes to the host's store (saves.persist)
    const f = this.handles.get(h);
    if (f && f.writable && this.saves && this.saves.persist) this.saves.persist(f.key, f.data);
    this.handles.delete(h);
  }

  // DPMI 0501h / 0502h
  dpmiAlloc(size) {
    if (this.p.dpmiAllocator) return this.p.dpmiAllocator(size);
    return { addr: this.p.dpmiBlock(size), si: this.p.dpmiHandle.si, di: this.p.dpmiHandle.di };
  }
  dpmiFree(m, addr) {
    const h = this.p.dpmiFreeHeader[addr];
    if (h && addr + h.length <= m.u8a.length) m.set(addr, h);
  }
}

// the Dos instance of a game context (created on first use from g.env.fs / g.env.dos)
export function dos(g) {
  if (!g.env.dosState) g.env.dosState = new Dos(g.env.fs, g.env.dos || DOSBOX_REFERENCE, g.env.saves || null);
  return g.env.dosState;
}

// Real-mode interrupt vector table at linear 0 as DOSBox sets it up (environment, not game
// data): some effect spawns pass a pointer of 0..4 and the original reads these words
// (src/game/subsys/critters.js lowMemoryWord) [obs: identical first 0x30 bytes in the full RAM
// dumps of l1s_runA/B/C: 60 10 00 f0 f4 00 70 00 ...; 0x11..0x18 are read for the territory -1 of the
// CPU's orders, src/game/territory.js terrByte].
export const DOSBOX_IVT_LOW = Uint8Array.of(
  0x60, 0x10, 0x00, 0xf0, 0xf4, 0x00, 0x70, 0x00,
  0xf4, 0x00, 0x70, 0x00, 0xf4, 0x00, 0x70, 0x00,
  0xf4, 0x00, 0x70, 0x00, 0x54, 0xff, 0x00, 0xf0,
  0x60, 0x10, 0x00, 0xf0, 0x60, 0x10, 0x00, 0xf0,
  0x1c, 0x11, 0x2e, 0x06, 0x00, 0x00, 0xad, 0x0d,
  0x55, 0xff, 0x00, 0xf0, 0x20, 0x13, 0x00, 0xf0);

// FUN_0009c35e tests the byte at linear 0x15 + group * 0x16 (it means the CPU group record
// 0x17e734 + group * 0x16 + 0x15, the base is missing): the bytes of DOSBox's low memory (IVT,
// BIOS data, DOS) there for the 240 groups [obs: identical in all 27 full RAM dumps of
// l1s_runA/B/C and l1_ticks, linear 0..0x1600].
export const DOSBOX_GROUP_PROBE = Uint8Array.of(
  0xff, 0xf0, 0x11, 0x06, 0x11, 0xf0, 0x14, 0xf0, 0x10, 0xf0, 0x10, 0xf0, 0x10, 0xf0, 0x10, 0xf0,
  0x10, 0x00, 0x10, 0xf0, 0x13, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x2e,
  0x0b, 0x00, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0x01,
  0x20, 0x00, 0xff, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x20, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x18, 0xff, 0xff, 0x00, 0x00, 0x20,
  0x20, 0x45, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x43, 0x32, 0x5c, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
);

import { DOSBOX_LOW } from './doslow.js';

// g.env.lowMemory provider over the known bytes; anything else is unknown environment
export function dosboxLowMemory() {
  const u8 = (addr) => {
    if (addr >= 0 && addr < DOSBOX_IVT_LOW.length) return DOSBOX_IVT_LOW[addr];
    const k = (addr - 0x15) / 0x16;
    if (Number.isInteger(k) && k >= 0 && k < DOSBOX_GROUP_PROBE.length) return DOSBOX_GROUP_PROBE[k];
    if (addr >= 0 && addr < DOSBOX_LOW.length) return DOSBOX_LOW[addr];
    throw new Error(`low memory 0x${addr.toString(16)} not modelled`);
  };
  return {
    u8,
    u16(addr) {
      if (addr < 0 || addr + 1 >= DOSBOX_IVT_LOW.length) throw new Error(`low memory 0x${addr.toString(16)} not modelled`);
      return DOSBOX_IVT_LOW[addr] | (DOSBOX_IVT_LOW[addr + 1] << 8);
    },
  };
}
