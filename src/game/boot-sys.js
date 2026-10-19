// System set-up code of the game's main (static addresses): memory layout and the game heap
// pool, keyboard and mouse handlers, CPU detection, the sound system start, save-slot names.
// Game code; the answers of DOS/4GW, DPMI, the mouse driver and Miles AIL are environment
// (g.env.boot = DOS4GW_REFERENCE values, g.env.ail, g.env.mouse).
import { S } from './memory.js';
import { dos } from './dos.js';
import { openFile, fileExists, watcomMode, selectDir } from './files.js';
import { checksumLive } from './level.js';
import { resetSpriteCache } from './sprites.js';
import { gammaTable as gammaValues } from '../formats/palette.js';
import { DOS4GW_REFERENCE } from './dos4gw.js';
import * as screen from './screen.js';
import * as snd from './sound.js';

const benv = (g) => g.env.boot || DOS4GW_REFERENCE;

// FUN_00011e06 -> FUN_0009e26b: Watcom close (mode entry 0x4000)
export function closeWatcom(g, h) {
  h &= 0xffff;
  dos(g).close(h);
  watcomMode(g, h, 0x4000);
  return 0;
}

// FUN_0004903f over a live range
export const crc16 = (g, p, n) => checksumLive(g, p, n);

// FUN_0004ec28: the current level's file names (also used by loadLevel)
export function copyLevelNames(g) {
  const rec = 0xd2394 + ((0xf0 * g.b(0xf3d63)) & 0xffff);
  for (const [off, dst] of [[0x14, 0x107c14], [0x21, 0x107c2c], [0x2e, 0x107d35], [0x3b, 0x107d4f],
    [0x48, 0x107d42], [0x61, 0x107d5c], [0x6f, 0x107d69], [0x84, 0x107d76], [0x91, 0x107d8f]]) {
    g.m.copy(S(dst), S(rec + off), 0xd);
  }
  const k = (0x1a * g.b(0xd2402 + ((0xf0 * g.b(0xf3d63)) & 0xffff))) & 0xffff;
  g.m.copy(S(0x1d59d0), S(0x1352ca + k), 0x1a);
}

// FUN_00024856: gamma table 0x1e509c for level `eax` (clamped to 0..4)
export function gammaTable(g, eax) {
  const t = gammaValues(eax | 0);
  for (let i = 0; i < 0x40; i++) g.setb(0x1e509c + i, t[i]);
}

// FUN_0006f360: keep DOS/4GW's INT 24h vector, install the critical-error handler 0x6f3ba
export function saveInt24(g) {
  const v = benv(g).pmVectors[0x24];
  g.setd(0x1c543f, v[1]);
  g.setw(0x1c5443, v[0]);
  g.setb(0x1c5445, 1);
}

// --- DPMI memory -------------------------------------------------------------------------

// FUN_00069c4c: largest DOS memory block (INT 31h/0100h with BX = FFFFh fails, BX = largest
// in paragraphs) in KB
function dosLargestKb(g) { return (benv(g).dosLargestBlock & 0xffff) >>> 6; }

// FUN_00069c64: DPMI 0500h into 0x10cc53, returns the largest free block in KB
function dpmiFreeKb(g) {
  const fp = g.env.dpmiFreePages ?? benv(g).freePages;
  const w = [fp * 0x1000, fp, fp, benv(g).linearPages, fp, fp + 8, benv(g).linearPages, fp + 8,
    0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff];
  for (let i = 0; i < 12; i++) g.setd(0x10cc53 + 4 * i, w[i]);
  return g.d(0x10cc53) >>> 10;
}

// FUN_0006ddbe: sizes of the pool parts for the display mode; false = not enough memory (STC)
function poolSizes(g) {
  g.setd(0x1d5b0a, 0);
  if (g.b(0xff352) !== 0) {
    if (g.d(0x1d5b06) === 0) g.setd(0x1d5b0a, 0xd9);
    g.setd(0x1d5b0a, g.d(0x1d5b0a) + 0x3ce);
  }
  g.setw(0x1d5a26, 0xffff);
  const edx = dpmiFreeKb(g);
  g.setd(0x10d362, edx);
  g.setd(0x10d366, 0x7c);
  g.setd(0x10d2c8, 0x2bc);
  let ebx = (0xa20 + g.d(0x11576c) + g.d(0x1d5b0a)) | 0;
  if (g.b(0xff352) !== 0) ebx = (ebx + 0x81) | 0;
  let eax = (edx - ebx) | 0;
  if (eax < 0) return false;
  if (eax >= 0x2ca) {
    g.setd(0x10d2c8, 0x586);
    eax = (eax - 0x2ca) | 0;
    if (eax < 0) return false;
  } else g.setd(0x10d2c8, (g.d(0x10d2c8) + eax) >>> 0);
  g.setd(0xf405c, 0x5dc);
  return true;
}

// FUN_0006e006: fixed buffers at the start of the pool `eax`; returns the end
function poolLayout(g, eax) {
  const start = eax;
  const put = (a, n) => { g.setd(a, eax); eax = (eax + n) >>> 0; };
  put(0xf4098, 0x1000); put(0xf3f94, 0x61b0); put(0xf40a0, 0x9c50); put(0xf3f8c, 0x4090);
  g.setd(0x1d6334, (eax - start) >>> 0);
  put(0xf40a8, 0x3310); put(0xf4028, 0x800); put(0xf4038, 0x500); put(0xf4058, 0x2710);
  put(0xf4068, 0); put(0xf406c, 0); put(0xf4074, 0x640); put(0x1f2408, 0x3310);
  if (g.b(0xff352) !== 0) put(0xf4188, 0x20000);
  return eax;
}

// FUN_0006e09a: display buffers (larger in SVGA mode)
function displayBuffers(g, eax) {
  const sv = g.b(0xff352) !== 0;
  const add = (n) => { eax = (eax + n) >>> 0; };
  g.setd(0x11f8b4, eax);
  if (sv) add(0x429c0);
  add(0x16340);
  g.setd(0x11f8cc, eax);
  if (sv) add(0x16340);
  g.setd(0x121388, eax);
  if (sv) add(0x87c0);
  add(0x2d40);
  g.setd(0x121380, eax);
  if (sv) add(0x2d40);
  g.setd(0x129f20, eax);
  if (sv) { add(0x32130); add(0x1e10); }
  add(0x10b10);
  g.setd(0x129f24, eax);
  for (const a of [0x129f28, 0x129f2c, 0x129f30, 0x129f34, 0x129f38, 0x129f3c, 0x129f40, 0x129f44]) {
    add(0x8c0);
    if (sv) add(0x1a40);
    g.setd(a, eax);
  }
  add(0x8c0);
  if (sv) add(0x1a40);
  g.setd(0x11f8ac, eax);
  add(0x7800);
  if (sv) add(0x16800);
  return eax;
}

// FUN_0006dfae
function poolSetup(g, eax) {
  eax = poolLayout(g, eax);
  g.setd(0xf4014, eax);
  eax = (eax + (g.d(0xf405c) << 10)) >>> 0;
  g.setd(0xf4160, eax);
  g.setd(0x10d2c4, (g.d(0x10d2c8) << 10) >>> 0);
  eax = (eax + g.d(0x10d2c4)) >>> 0;
  if (g.b(0xff352) !== 0) eax = displayBuffers(g, eax);
  else g.unsupported(0x6dfe9, 'VGA-only memory layout (FUN_0006e1fe: DOS block for the display)');
  g.setd(0xf4018, eax);
}

// FUN_0006de76: the game heap pool (DPMI 0501h) and its layout
function poolAlloc(g) {
  if (g.d(0x1deb88) !== 0) g.unsupported(0x6de81, 'extra DPMI block (/RAM option)');
  const saved = g.b(0xff352);
  g.setd(0x1d5b06, 1);
  if (((dosLargestKb(g) - 0x36682) | 0) < 0) g.setd(0x1d5b06, 0);
  let ok;
  if (g.b(0x1d6338) === 0) {
    g.setb(0x115e6a, 1);
    g.setb(0xff352, 1);
    ok = poolSizes(g);
  }
  if (g.b(0x1d6338) !== 0 || !ok) {
    g.setb(0x115e6a, 0);
    g.setb(0xff352, 0);
    if (!poolSizes(g)) { g.unsupported(0x6df9a, 'not enough memory (message and exit)'); return; }
    g.setb(0xff36d, g.b(0x1d5b21));
  }
  let ebx = g.b(0xff352) !== 0 ? 0x3ef0 : 0x1ef0;
  ebx = (ebx + (g.d(0x1d5b0a) << 6) + (g.d(0xf405c) << 6) + (g.d(0x10d2c8) << 6)) >>> 0;
  // FUN_0006e253: DPMI 0501h of ebx paragraphs
  const size = (ebx << 4) >>> 0;
  g.setd(0x1d630d, size);
  const blk = dos(g).dpmiAlloc(size);
  g.setw(0xf3eeb, blk.di);
  g.setw(0xf3eed, blk.si);
  g.setd(0xf4018, blk.addr);
  g.setd(0x1d6311, blk.addr);
  if (g.env.dpmiFreePages === undefined) g.env.dpmiFreePages = benv(g).freePages;
  g.env.dpmiFreePages -= (size + 0xfff) >>> 12;
  if (g.b(0xff341) === 0) {
    poolSetup(g, blk.addr);
    if (g.b(0xff341) === 0) {
      g.setb(0xff33f, 0);
      g.setd(0x10d36a, dpmiFreeKb(g));
    }
  }
  if (g.b(0xff341) !== 0) g.unsupported(0x6df72, 'memory error message ([0xff341])');
  g.setb(0xff352, saved);
  if (g.b(0x115e6a) === 0) g.setb(0xff352, 0);
}

// FUN_0006e490: copy obj2 (the 16-bit interrupt object) into a DOS block
function copyObj2(g) {
  const blk = benv(g).obj2Block;
  g.setw(0xf3ef3, blk.sel);
  const lin = blk.seg << 4;
  g.setd(0xf40f4, lin);
  g.setd(0x1d6319, lin);
  g.setd(0x1d6315, 0x1040);
  g.m.copy(lin, S(0xc0000), 0x1040);
  g.setd(0xf4158, (lin - S(0xc0000)) >>> 0);
}

// FUN_0006e511: keyboard handlers (PM 0x6e5c7, real mode in the obj2 copy); DOS/4GW's vectors kept
function installKeyboard(g) {
  if (g.w(0x1d5a0e) !== 0) return;
  const pm = benv(g).pmVectors[9];
  g.setw(0x1d5a08, pm[0]);
  g.setd(0x1d59f4, pm[1]);
  const rm = benv(g).rmVectors[9];
  g.setw(0x1d5a0e, rm[0]);
  g.setw(0x1d5a0c, rm[1]);
}

// FUN_0006e319
export function memorySetup(g) {
  g.setw(0x1d5a06, 0x168);
  g.setb(0xff341, 0);
  poolAlloc(g);
  copyObj2(g);
  screen.fn6ec4c(g);
  installKeyboard(g);
  resetSpriteCache(g);
  g.setb(0x13a1e1, 1);
  // FUN_0006e3c7 locks of the DOS block, the pool, the obj2 copy, the code and the video
  // memory: DPMI 0600h succeeds, [0x1dc9be] += 0
}

// FUN_0006497f: mouse driver reset and event handler (first initialisation)
export function mouseSetup64(g) {
  g.setb(0xfe97b, 0);
  const m = mouseEnv(g);
  m.call({ eax: 2 });
  if (g.b(0x67156) === 1) return mouseRanges(g);
  if (g.b(0xfe978) === 0) {
    const r = m.call({ eax: 0 });
    void r;
    g.setb(0x1d5a2a, 0);
  }
  m.call({ eax: 0xa, ebx: 0, ecx: 0xffff, edx: 0 });
  m.call({ eax: 4, ecx: 0x140, edx: 0xc8 });
  m.call({ eax: 0xf, ecx: 8, edx: 0x10 });
  m.call({ eax: 0x13, edx: 0 });
  m.call({ eax: 0xc, ecx: 0x7f, edx: S(0x11ec3) }); // event handler 0x11ec3
  g.setd(0xf41c8, 0);
  g.setw(0xf3f3d, 0);
  g.setb(0x1d5a2a, 1);
  mouseRanges(g);
}
function mouseRanges(g) {
  const m = mouseEnv(g);
  m.call({ eax: 7, ecx: 0, edx: 0x278 });
  m.call({ eax: 8, ecx: 0, edx: 0x188 });
  // FUN_00064ed9
  if (g.b(0xfe978) !== 0) {
    m.call({ eax: 2 });
    if (g.b(0xff375) === 0) {
      g.setd(0xf41c8, 0);
      g.setb(0xff375, 1);
    }
  }
  g.setb(0xff355, 1);
  g.setb(0x67156, 1);
}

// INT 33h environment: g.env.mouse.int33(r) -> r (registers in/out)
function mouseEnv(g) {
  const f = g.env.mouse && g.env.mouse.int33;
  return { call: (r) => (f ? f({ eax: 0, ebx: 0, ecx: 0, edx: 0, ...r }) : r) };
}

// CALLF 0xbea80 / 0xbeaf8: CPU family (CPUID) and the speed measurement (PIT): environment
export function cpuDetect(g) {
  const c = benv(g).cpu;
  g.setb(0x139915, c.cpuid ? 1 : 0);
  if (c.cpuid) {
    for (let i = 0; i < 12; i++) g.setb(0x11b60c + i, c.vendor.charCodeAt(i));
    g.setb(0x11b618, 0x20);
  }
  g.setb(0x139914, c.family);
  g.setw(0x139916, c.speed);
}

// FUN_000509d8 loop / FUN_000509a3 (serial ports, [0x134bfd] = 0xff)
export function serialProbe(g) { g.unsupported(0x13938, 'serial port probe ([0x134bfd] = 0xff)'); }
// FUN_0005091e
export function serialMouse(g) { if (g.b(0x1363e4) === 0) g.unsupported(0x50927, 'serial mouse set-up'); }

// --- sound ---------------------------------------------------------------------------------

// FUN_0004572d: sound start at boot (region = the pool part after the fixed buffers)
export function soundInit(g) {
  if (g.b(0x134468) !== 0) return true;
  snd.setRegion(g, g.d(0xf4160), g.d(0x10d2c4)); // FUN_00021c8e
  if ((snd.soundStartup(g, 0x2b11, 0x46, S(0x6e84c)) | 0) < 0) return false; // FUN_0002345d
  g.setb(0x134468, 1);
  snd.musicVolume(g); // FUN_0004589b
  snd.setChannels(g, 2); // FUN_00022a8c
  if (g.b(0x13446b) !== 0) g.setw(0xf3efd, 2);
  return true;
}

// --- save slots ---------------------------------------------------------------------------

// FUN_0001decf: the name of save slot `i` ([0x11d963 + i*4] file name) into `esi`
export function readSaveName(g, i, esi) {
  g.setb(0x11d98b, 0);
  const name = g.d(0x11d963 + i * 4);
  g.setd(0x11d94c, 0xffffffff);
  if ((fileExists(g, name, 0) & 0xffff) === 0xffff) return false;
  const h = openFile(g, name, 0);
  g.setw(0xf3d8f, h & 0xffff);
  if (h & 0x8000) return false;
  g.setd(0x11d94c, h & 0xffff);
  const rd = (dst, n) => {
    const b = dos(g).read(h, n);
    g.m.set(dst, b);
    g.setd(0xf3ff0, b.length);
    return b.length === n;
  };
  const ok = rd(S(0x11da6b), 1) && rd(esi, 0x28) && rd(S(0x11da6c), 2);
  closeWatcom(g, h);
  return ok;
}

// FUN_0001de13: write a default save file (not needed with a complete install)
export function writeSaveName(g, i, esi) {
  void esi;
  g.unsupported(0x1de13, `save slot ${i} unreadable: default file written`);
}

// FUN_0009eb6b open(name, O_RDWR | O_CREAT | O_TRUNC | O_BINARY) on an existing file: DOS open
// for read/write, truncation by a zero-length write, the run-time's mode entry (read, write,
// binary). The written bytes go to the DOS model's overlay (the user's files are not changed).
export function createFile(g, nameAddr) {
  const d = dos(g);
  let n = '';
  for (let a = nameAddr; g.m.u8(a); a++) n += String.fromCharCode(g.m.u8(a));
  const h = d.openWrite(n);
  if (h === -1) { g.unsupported(0x9df59, `create ${n} (file does not exist)`); return -1; }
  d.truncate(h);
  watcomMode(g, h, 0x4043);
  return h;
}

export const dosOf = (g) => dos(g);

// FUN_0009defe open(name, O_RDONLY | O_BINARY) with the run-time's mode entry; -1 = not found
export function openWatcom(g, nameAddr) {
  let n = '';
  for (let a = nameAddr; g.m.u8(a); a++) n += String.fromCharCode(g.m.u8(a));
  const h = dos(g).open(n);
  if (h !== -1) watcomMode(g, h, 0x4041);
  return h;
}

export { selectDir };
