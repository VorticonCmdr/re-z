// File loading as ZED.EXE does it: directory selection (FUN_00011cb3), the generic loader
// FUN_00043bea (main.pac, then the language's wardata.pac, then the loose file), the JMP2/LZSS
// reader FUN_0006ce4d with its persistent 4 KB ring at 0x1ef180 and 8 KB read buffer at
// 0x1f0180, and the temporary DPMI buffer FUN_0006dce8/FUN_0006dd62.
// The DOS/DPMI answers come from dos.js (environment); everything written to game memory is
// reproduced here.
import { S } from './memory.js';
import { dos } from './dos.js';
import { strcpy, strncat, sprintf, toupper, cstr } from './crt.js';

const RING = 0x1ef180;
const RDBUF = 0x1f0180;

// --- directory selection ---------------------------------------------------------------

// FUN_00011660: chdir to the path (with drive letter) and select that drive. 0 = ok.
export function chdirDrive(g, pathAddr) {
  const d = dos(g);
  g.setd(0x1dec24, 1);
  g.setd(0x1dec24, 0);
  if (!d.chdir(cstr(g.m, pathAddr))) {
    // the critical-error retry (0x6f3d3) only runs when the handler set [0x1dec24]
    return 1;
  }
  const drive = toupper(g.m.u8(pathAddr)) - 0x40;
  d.setDrive(drive - 1);
  return d.getDrive() + 1 === drive ? 0 : 1;
}

// FUN_000115ef: C:\Z + sub -> 0x1deb90, chdir there (creating it if missing)
function chdirSub(g, subAddr) {
  strcpy(g.m, S(0x1deb90), S(0x1dea9c));
  strncat(g.m, S(0x1deb90), subAddr, 0x14);
  for (;;) {
    if (chdirDrive(g, S(0x1deb90)) === 0) return 0;
    g.unsupported(0x11639, `mkdir ${cstr(g.m, S(0x1deb90))}`);
    return -1;
  }
}

// FUN_000113e0
function dirHome(g) {
  if (g.d(0x1deb5c) === 1) {
    g.unsupported(0x113f7, 'home directory with trailing backslash ([0x1deb5c] = 1)');
    return 1;
  }
  return chdirDrive(g, S(0x1dea9c));
}

// FUN_00011cb3: select one of the game's directories
export function selectDir(g, n) {
  switch (n) {
    case 0: case 8: return dirHome(g);
    case 1: return chdirSub(g, S(0x14677f)); // \stats
    case 2: return chdirSub(g, S(0x146786)); // \hiscore
    case 3: // FUN_000114d0: CD directory
      if (g.b(0x1dec63) === 0) return dirHome(g);
      return chdirDrive(g, S(0x115eb8));
    case 4: return levelDir(g);
    case 5: return chdirSub(g, S(0x146778)); // \audio
    case 6: return 0;
    case 7: // FUN_000115a0: \patch
      strcpy(g.m, S(0x1deb90), S(0x1dea9c));
      strncat(g.m, S(0x1deb90), S(0x14678f), 0x14);
      return chdirDrive(g, S(0x1deb90));
    default: return -1;
  }
}

// FUN_0001144a: the current level's directory (\levelNN on the CD, or under the home dir)
export function levelDir(g) {
  sprintf(g.m, S(0x1dea5c), S(0x14676d), [g.b(0xf3d63)]);
  if (g.b(0x1dec63) === 0) return chdirSub(g, S(0x1dea5c));
  // local buffer [EBP-0x90] on the stack: D:\z + \levelNN
  const tmp = scratch(g);
  strcpy(g.m, tmp, S(0x115eb8));
  strncat(g.m, tmp, S(0x1dea5c), 0x80);
  return chdirDrive(g, tmp);
}

// a stack-local buffer of the original (below the entry ESP, outside the compared range)
function scratch(g) {
  if (!g.env.scratch) g.env.scratch = 0x880000 - 0x400;
  return g.env.scratch;
}

// FUN_00011aae: open (O_RDONLY|O_BINARY) with the critical-error retry flag
function openRetry(g, nameAddr) {
  g.setd(0x1dec24, 1);
  g.setd(0x1dec24, 0);
  const h = dos(g).open(cstr(g.m, nameAddr));
  if (h !== -1) watcomMode(g, h, 0x4041);
  return h;
}

// Watcom open/close keep a mode dword per handle in the table at [0x143f4c] (FUN_000a9a23;
// table size [0x143ef8]); raw INT 21h/3Eh closes do not touch it
export function watcomMode(g, h, v) {
  if (h <= g.d(0x143ef8)) g.m.w32(g.d(0x143f4c) + h * 4, v);
}

// FUN_000118d7: open a file: the patch directory first (dir >= 3), then directory `dir`
export function openFile(g, nameAddr, dir) {
  strcpy(g.m, S(0x1de91c), nameAddr);
  if (dir >= 3 && selectDir(g, 7) === 0) {
    const h = openRetry(g, nameAddr);
    if (h !== -1) return h;
  }
  selectDir(g, dir);
  return openRetry(g, nameAddr);
}

// FUN_000119bc: like openFile, but only tests for existence (closes the handle again)
export function fileExists(g, nameAddr, dir) {
  const h = openFile(g, nameAddr, dir);
  if (h !== -1) { dos(g).close(h); watcomMode(g, h, 0x4000); } // Watcom close (FUN_0009e26b)
  return h;
}

// --- temporary DPMI buffer ---------------------------------------------------------------

// FUN_0006dce8: allocate `paras` paragraphs, zero them, lock the region
export function allocTemp(g, paras) {
  paras &= 0xffff;
  if ((g.d(0x1dc9ba) | 0) <= paras) g.setd(0x1dc9ba, paras); // JG on the signed compare
  const { addr, si, di } = dos(g).dpmiAlloc(paras << 4);
  g.setw(0xf4024, addr & 0xffff);
  g.setw(0xf4026, addr >>> 16);
  g.setw(0xf3ee7, di);
  g.setw(0xf3ee9, si);
  g.m.fill(addr, paras << 4, 0); // REP STOSD over paras*4 dwords
  g.setd(0x1dc9a0, paras << 4);
  // FUN_0006e3c7: DPMI 0600h lock succeeds in the reference environment -> AL = 0
  g.setb(0x1dc99f, 0);
  g.setd(0x1dc9be, g.d(0x1dc9be) + 0);
  g.setd(0x1dc9b6, g.d(0x1dc9b6) + 1);
  return addr;
}

// FUN_0006dd62: free the temporary buffer
export function freeTemp(g) {
  if (g.d(0xf4024) !== 0xffffffff) {
    if (g.b(0x1dc99f) !== 0) g.unsupported(0x6dd81, 'unlock of a temporary buffer');
    dos(g).dpmiFree(g.m, g.d(0xf4024));
    g.setd(0x1dc9b6, g.d(0x1dc9b6) - 1);
  }
  g.setd(0xf4024, 0xffffffff);
  g.setb(0x1dc99f, 0);
  g.setd(0x1dc9a0, 0);
}

// --- JMP2 archive reader -----------------------------------------------------------------

const upper = (c) => (c >= 0x61 && c <= 0x7a ? c - 0x20 : c); // FUN_0006ce42 (signed compares)

// FUN_0006ce0c: refill the 8 KB read buffer; false = read error or end of file (CF)
function refill(g, h) {
  const bytes = dos(g).read(h, 0x2000);
  if (bytes.length === 0) return false;
  g.m.set(S(RDBUF), bytes);
  g.setd(0x139908, S(RDBUF));
  g.setd(0x13990c, S(RDBUF) + bytes.length);
  return true;
}

// FUN_0006ce4d: load entry `nameAddr` of archive `pacAddr` (opened in directory `dir`) to
// `dest` (0 = only return the size). Returns the decoded size or -1/-2/-3/-4.
export function pacLoad(g, pacAddr, dir, nameAddr, dest) {
  const d = dos(g);
  const m = g.m;
  g.setd(0x139910, 0xffffffff);
  const h = openFile(g, pacAddr, dir);
  g.setd(0x139910, h >>> 0);
  if (h === -1) return -1;
  let result = -2;
  const rd = (n) => d.read(h, n);
  const u32 = (b) => (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  const finish = (r) => { d.close(h); return r; };
  d.seek(h, -4, 2);
  if (u32(rd(4)) !== 0x32504d4a) return finish(result);
  d.seek(h, -8, 2);
  let count = u32(rd(4));
  result = -3;
  d.seek(h, (Math.imul(count, -0x18) - 8) | 0, 2);
  if (nameAddr >>> 0 < count) {
    g.unsupported(0x6cf4c, 'JMP2 entry selected by index');
    return finish(result);
  }
  let found = false;
  while (!found) {
    const ent = rd(16);
    let match = false;
    for (let i = 0; i < 16; i++) {
      const a = upper(m.u8(nameAddr + i));
      const b = upper(ent[i] ?? 0);
      if (a !== b) break;
      if (a === 0) { match = true; break; }
    }
    if (match) { found = true; break; }
    rd(8);
    count = (count - 1) >>> 0;
    if (count === 0) return finish(result);
  }
  const offset = u32(rd(4));
  const size = u32(rd(4));
  if (dest === 0) return finish(size);
  // lseek with CX:DX built from the two words of the offset
  d.seek(h, offset, 0);
  refill(g, h); // CF of the first refill is not checked by the original
  let esi = g.d(0x139908);
  let edi = dest;
  let edx = 1;
  const ring = S(RING);
  const fail = () => { d.close(h); return -4; };
  const next = () => {
    if (esi >= g.d(0x13990c) >>> 0) {
      if (!refill(g, h)) return null;
      esi = g.d(0x139908);
    }
    return m.u8(esi++);
  };
  let ah = next();
  if (ah === null) return fail();
  let cf = ah >> 7;
  ah = ((ah << 1) | 1) & 0xff; // STC; ADC AH,AH
  for (;;) {
    if (cf) {
      const bl = next();
      if (bl === null) return fail();
      m.w8(edi++, bl);
      m.w8(ring + edx, bl);
      edx = (edx + 1) & 0xfff;
    } else {
      const bl = next();
      if (bl === null) return fail();
      const bh = next();
      if (bh === null) return fail();
      const w = bl | (bh << 8);
      let pos = w >> 4;
      if (pos === 0) break;
      let n = (w & 0xf) + 2;
      while (n--) {
        const al = m.u8(ring + pos);
        pos = (pos + 1) & 0xfff;
        m.w8(edi++, al);
        m.w8(ring + edx, al);
        edx = (edx + 1) & 0xfff;
      }
    }
    // 0x6d070: ADD AH,AH; reload the flag byte when it runs empty
    cf = ah >> 7;
    ah = (ah << 1) & 0xff;
    if (ah === 0) {
      const f = next();
      if (f === null) return fail();
      cf = f >> 7;
      ah = ((f << 1) | 1) & 0xff;
    }
  }
  return finish((edi - dest) >>> 0);
}

// --- the generic loader ------------------------------------------------------------------

// FUN_00043bea: load file `nameAddr` to `dest`; `dir` is the directory index the original
// passes in EBP. Returns true on success (CLC); failure paths that end in the fatal error
// handler stop via g.unsupported.
export function loadFile(g, nameAddr, dest, dir) {
  g.setd(0xf4054, nameAddr);
  g.setd(0x13304b, dir);
  if (g.b(0xff31e) !== 0 && (fileExists(g, nameAddr, dir) & 0xffff) !== 0xffff) {
    return loadLoose(g, dest);
  }
  for (const pac of [S(0x1dc9c6), wardataName(g)]) {
    const r = pacLoad(g, pac, 3, nameAddr, dest);
    g.setb(0x1c542d, 3);
    if (r === -4) { g.unsupported(0x43c57, 'archive read error (fatal error handler)'); return false; }
    g.setb(0x1c542d, 0);
    if (r >= 0) { g.setd(0xf3ff0, r >>> 0); return true; }
  }
  return loadLoose(g, dest);
}

// language-specific second archive (0x43c5d)
function wardataName(g) {
  const lang = g.b(0x10d44b);
  const t = { 1: 0x107bbe, 2: 0x107bca, 3: 0x107bd7, 4: 0x107be4, 5: 0x107bf1 };
  if (!t[lang]) g.unsupported(0x43ca3, `language ${lang}: EAX keeps the value of the last compare`);
  return S(t[lang] || 0x107bf1);
}

// 0x43cd5: the loose file
function loadLoose(g, dest) {
  const name = g.d(0xf4054);
  const dir = g.d(0x13304b);
  if ((fileExists(g, name, dir) & 0xffff) === 0xffff) {
    if (g.b(0xff366) === 0) { g.setb(0x1c542d, 6); g.unsupported(0x43d2b, `file not found: ${cstr(g.m, name)}`); return false; }
    g.setb(0x1c542d, 0);
    return false;
  }
  return readWhole(g, name, dir, dest);
}

// FUN_0006e70b: open, read the whole file to `dest`, close
export function readWhole(g, nameAddr, dir, dest) {
  const h = openFile(g, nameAddr, dir);
  g.setw(0xf3d8f, h & 0xffff);
  if (h & 0x8000 || h === -1) { g.unsupported(0x6e722, 'open failed (fatal error handler)'); return false; }
  const d = dos(g);
  const bytes = d.read(h, d.length(h)); // FUN_00011c0f: filelength + read
  g.m.set(dest, bytes);
  g.setd(0xf3ff0, bytes.length);
  closeSprites(g);
  return true;
}

// FUN_0006e77c: close the handle in [0xf3d8f]
export function closeSprites(g) {
  const h = g.w(0xf3d8f);
  if (h !== 0) {
    dos(g).close(h);
    g.setw(0xf3d8f, 0);
  }
}

// FUN_00043a4b: select the sprite file handle
export function selectSpriteFile(g) { g.setw(0xf3d8f, g.w(0xf3d93)); }
// FUN_00043a3b: lseek the handle in [0xf3d8f] to CX:DX
export function seekSprites(g, offset) { dos(g).seek(g.w(0xf3d8f), offset, 0); }
// FUN_0006e746: read `n` bytes from [0xf3d8f] to `dest`, count to [0xf3ff0]
export function readSprites(g, dest, n) {
  const bytes = dos(g).read(g.w(0xf3d8f), n);
  g.m.set(dest, bytes);
  g.setd(0xf3ff0, bytes.length);
}
