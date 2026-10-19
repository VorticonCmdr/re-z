// The game's main (static 0x137b8) up to the start-level function 0x5637a: initialisation, the
// new-game loop head 0x13ae4 with the intro, and the front end (menus) from 0x5130d.
// Static addresses in comments. Environment (DOS/4GW, DOSBox, Miles AIL, mouse driver, the
// user's input) comes through g.env as in the level code; see docs/evidence/boot.md.
import { S } from './memory.js';
import { cstr } from './crt.js';
import { dos } from './dos.js';
import { pacLoad, loadFile, openFile, fileExists, readWhole, closeSprites, selectDir } from './files.js';
import { checksum } from './level.js';
import { resetSpriteCache } from './sprites.js';
import { DOS4GW_REFERENCE } from './dos4gw.js';
import * as screen from './screen.js';
import * as vesa from './screen-vesa.js';
import * as snd from './sound.js';
import * as sys from './boot-sys.js';
import * as sprites from './sprites.js';
import * as levelstate from './levelstate.js';
import * as jv from './jv.js';
import { drive } from './flow.js';

const benv = (g) => g.env.boot || DOS4GW_REFERENCE;
const s16 = (v) => (v << 16) >> 16;

// fatal error exits (FUN_0006f11c, FUN_00069542 with [0x1e02c1] = code): not part of the port
function fatal(g, where, what) { g.unsupported(where, `fatal exit: ${what}`); }

// --- command line options ----------------------------------------------------------------

// The option scanners FUN_0001aca7 .. FUN_0001ad65 compare the dword at [key] with every
// position of the 0xfc-byte command line copy; returns the position after the match or -1.
function findDword(g, key) {
  const k = g.d(key);
  for (let edi = S(0x1a4608), ecx = 0xfc; --ecx >= 0; edi++) {
    if (g.m.u32(edi) === k) return edi + 4;
  }
  return -1;
}

// FUN_0001ace5
function optAce5(g) { if (findDword(g, 0x1c516c) >= 0) g.setb(0x1c5428, 1); }

// FUN_0001aca7: home directory override (copies up to 64 characters, stops after NUL/blank)
function optHome(g) {
  let esi = findDword(g, 0x1c514e);
  if (esi < 0) return;
  let edi = S(0x1dea9c);
  for (let ecx = 0x40; ;) {
    const al = g.m.u8(esi++);
    g.m.w8(edi++, al);
    if (al === 0 || al === 0x20) return;
    if (--ecx === 0) return;
  }
}

// FUN_0001ac6e: the CD drive letter ("/CD:D")
function optCd(g) {
  const esi = findDword(g, 0x1c5153);
  if (esi < 0) return;
  g.setb(0x1dec63, 1);
  const al = g.m.u8(esi);
  g.setb(0x115eb8, al);
  g.setb(0x1402b3, al);
}

// FUN_0001ad2b
function optAd2b(g) {
  g.setb(0x1c5176, 0);
  const esi = findDword(g, 0x1c515d);
  if (esi < 0) return;
  g.setb(0xff36d, (g.m.u8(esi) - 0x31) & 3);
  g.setb(0x1c5176, 1);
}

// FUN_0001ad08
function optAd08(g) { if (findDword(g, 0x1c5162) >= 0) g.setb(0x1402ac, 0); }

// FUN_0001ad65
function optAd65(g) {
  const esi = findDword(g, 0x1c5167);
  if (esi >= 0) g.setb(0x1c5187, (g.m.u8(esi) - 0x30) & 7);
}

// FUN_0001ac34
function optAc34(g) {
  if (findDword(g, 0x1c5171) < 0) return;
  g.setb(0x10d40e, 1);
  g.setb(0x1cd2f6, 1);
  g.setw(0x10d3f3, 0);
  g.setb(0x1402ac, 1);
}

// --- tables ---------------------------------------------------------------------------------

// FUN_0001c454
export function fn1c454(g) {
  g.setb(0x11587b, 0);
  g.setd(0x11587d, 0);
  g.m.fill(S(0x115881), 0x3d, 0);
  g.setw(0x1c48a1 + 0xa, 0);
  g.setw(0x1c48a1, 0xffff);
}

// FUN_00036f76: two entries of the language archive into 0x12f060 and 0x1d634c
function fn36f76(g) {
  const letter = g.b(0x12f051 + g.b(0x10d44b));
  g.setb(0x12f03c, letter);
  if (pacLoad(g, S(0x12f057), 8, S(0x12f03c), S(0x12f060)) < 0) return fatal(g, 0x36fa1, 'language archive');
  g.setb(0x12f046, letter);
  if (pacLoad(g, S(0x12f057), 8, S(0x12f046), S(0x1d634c)) < 0) return fatal(g, 0x36fd2, 'language archive');
}

// FUN_0009406c: copy a NUL-terminated string (at most ECX bytes; ECX = 0 means no limit as in
// the original's DEC/JNZ, the callers pass large values)
function strcopy(g, src, dst, ecx = 0) {
  for (;;) {
    const al = g.m.u8(src++);
    g.m.w8(dst++, al);
    if (al === 0) return;
    ecx = (ecx - 1) >>> 0;
    if (ecx === 0) return;
  }
}

// FUN_0009430c: keyboard translation table of the keyboard layout [0x1c5187] into obj2
function fn9430c(g) {
  const t = { 2: 0x1c4e81, 3: 0x1c4f33, 4: 0x1c5097, 5: 0x1c4fe5 };
  const esi = t[g.b(0x1c5187)] || 0x1c4dcf;
  const edi = (S(0xc00f2) + g.d(0xf4158)) >>> 0;
  g.m.copy(edi, S(esi), 0x1c4e81 - 0x1c4dcf);
}

// FUN_000942ef: dword table at ESI (-1 terminated, at most 300) to 0x140fbc
function fn942ef(g, esi) {
  for (let edi = S(0x140fbc), ecx = 0x12c; ecx > 0; ecx--) {
    const v = g.m.u32(esi);
    if (v === 0xffffffff) return;
    g.m.w32(edi, v);
    esi += 4; edi += 4;
  }
}

// FUN_0009407a: up to 16 strings (pointer table at ESI) into the slots listed at 0x1da34c
function fn9407a(g, esi) {
  for (let edi = S(0x1da34c), n = 0x10; n > 0; n--, esi += 4, edi += 4) {
    const dst = g.m.u32(edi);
    if (dst === 0xffffffff) return;
    strcopy(g, g.m.u32(esi), dst, 0x10);
  }
}

// FUN_00093e24: language texts
function fn93e24(g) {
  fn9430c(g);
  const lang = g.b(0x10d44b);
  const T = {
    1: [0x1c4c99, 0x1c4cd0, 0x1c4d0c, 0x1c4d4d, 0x1c4d8e, 0x1413cc, 0],
    2: [0x1c4ca4, 0x1c4cdc, 0x1c4d19, 0x1c4d5a, 0x1c4d9a, 0x1417e0, 0x1da384],
    3: [0x1c4caf, 0x1c4ce8, 0x1c4d26, 0x1c4d67, 0x1c4da6, 0x141bf4, 0x1da3bc],
    4: [0x1c4cba, 0x1c4cf4, 0x1c4d33, 0x1c4d74, 0x1c4db2, 0x142008, 0x1da3f4],
    5: [0x1c4cc5, 0x1c4d00, 0x1c4d40, 0x1c4d81, 0x1c4dbe, 0x14241c, 0x1da42c],
  }[lang];
  if (!T) return;
  const dst = [0x11f904, 0x11f95f, 0x129ed3, 0x129ec6, 0x129eeb];
  for (let i = 0; i < 5; i++) strcopy(g, S(T[i]), S(dst[i]));
  fn942ef(g, S(T[5]));
  if (T[6]) fn9407a(g, S(T[6]));
  if (lang === 2 || lang === 4) {
    g.setb(0x1171e0, 0x4e);
    g.setb(0x11727e, 0x4e);
  }
}

// FUN_00046708: defaults
function fn46708(g) {
  g.setw(0xf3d75, 1); g.setw(0x135282, 1); g.setb(0xff381, 1); g.setb(0x134469, 1);
  g.setb(0x13446b, 1); g.setb(0x13446d, 0x7f); g.setb(0x13446f, 0x28); g.setd(0x10cc12, 0);
  g.setw(0xf3f03, 0); g.setb(0x134f57, 0x14); g.setw(0xf3f1d, 0x1f4); g.setb(0xff382, 8);
  g.setd(0xff383, 0x30303030); g.setd(0xff387, 0x30303030); g.setb(0xff38b, 0);
  g.setw(0x1c51b2, 1); g.setd(0xf4128, 0x1b); g.setb(0xf3d63, 1);
  for (const a of [0xf3f17, 0xf3f37, 0xf3f39, 0xf3f41, 0xff374, 0xf3f1b, 0xf3f19]) g.setw(a, 1);
  g.setd(0xf412c, 0x190); g.setb(0x11d954, 1); g.setb(0x10d4cd, 0x18); g.setb(0x1402ac, 1);
  const w = [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 5, 4, 5, 4, 5, 3, 4, 4, 5, 5, 5, 5,
    3, 3, 4, 5, 5, 4, 5, 3, 2, 3, 4, 5, 5, 5, 5, 2, 2, 3];
  for (let i = 0; i < w.length; i++) g.setw(0x11d897 + 2 * i, w[i]);
}

// FUN_0001efea: OPTIONS.CFG, one read per global (version byte '2' first)
const OPTIONS_FIELDS = [[0x115737, 0x34], [0x13c97c, 1], [0x13c97d, 1], [0xf3d7f, 1], [0x13639e, 2],
  [0x1363c7, 1], [0xf3e81, 1], [0x134bfd, 1], [0x13446d, 1], [0x13446f, 1], [0x134469, 1], [0x13446b, 1],
  [0x1402ac, 1], [0x140f1d, 1], [0x135281, 1], [0x1363a0, 1], [0x1363cf, 0xc], [0x107acd, 0x23],
  [0x13c98a, 7], [0xff383, 0xc], [0x1363cf, 0x14], [0x10d374, 0x10], [0x134e8a, 2], [0x115eaa, 4],
  [0xff36d, 1], [0x107fc8, 0x10], [0x1d5b21, 1], [0x1d5b22, 1], [0xff352, 1], [0x1d5b8c, 1],
  [0x1d5b8d, 1], [0x12e9f4, 1], [0x12e9f6, 1], [0x12e9f5, 1]];
export { OPTIONS_FIELDS };

function readField(g, h, dest, n) {
  const bytes = dos(g).read(h, n);
  g.m.set(S(dest), bytes);
  g.setd(0xf3ff0, bytes.length);
  return bytes.length === n;
}

function fn1efea(g) {
  screen.fn6ec4c(g);
  g.setb(0x1d59c4, 0);
  if (g.b(0x11d954) === 0) return true;
  const name = S(0x11d956);
  if ((fileExists(g, name, 0) & 0xffff) === 0xffff) return optionsMissing(g);
  g.setd(0x11d94c, 0xffffffff);
  const h = openFile(g, name, 0);
  g.setw(0xf3d8f, h & 0xffff);
  if (h & 0x8000) return optionsError(g);
  g.setd(0x11d94c, h & 0xffff);
  if (!readField(g, h, 0x11d962, 1)) return optionsError(g);
  if (g.b(0x11d962) !== 0x32) { sys.closeWatcom(g, h); return optionsMissing(g, true); }
  for (const [a, n] of OPTIONS_FIELDS) if (!readField(g, h, a, n)) return optionsError(g);
  g.setd(0xf4128, 0x1b);
  g.setb(0xff36d, g.b(0x1d5b21));
  if (g.b(0xff352) !== 0) g.setb(0xff36d, g.b(0x1d5b22));
  optionsTail(g);
  sys.closeWatcom(g, g.d(0x11d94c)); // FUN_00011e06
  if (g.b(0x10d52e + (g.b(0x1363c7) & 0xf)) === 0xff) sys.serialMouse(g); // FUN_0005091e
  return true;
}
function optionsTail(g) {
  g.setb(0x13446d, g.b(0x13446d) & 0x7f);
  g.setb(0x13446f, g.b(0x13446f) & 0x7f);
}
function optionsMissing(g, opened) {
  void opened;
  g.setb(0x1d59c4, 1);
  if (g.env.console) g.env.console.write('[options file missing or old: message]\n'); // INT 21h/09h [0x141078]
  optionsTail(g);
  return true;
}
function optionsError(g) {
  if (g.d(0x11d94c) !== 0xffffffff) sys.closeWatcom(g, g.d(0x11d94c));
  return false;
}

// FUN_000469e3: checksum of the network-relevant globals listed at 0x134868
function fn469e3(g) {
  g.setd(0x1c4c06, 0);
  let ebp = S(0x1a4208);
  let n = 0;
  for (let esi = S(0x134868); ; esi += 8) {
    const edi = g.m.u32(esi);
    if (edi === 0xffffffff) break;
    g.m.w32(ebp, g.m.u32(esi + 4) === 2 ? g.m.u16(edi) : g.m.u8(edi));
    ebp += 4;
    n++;
  }
  // ECX = number of entries (the CRC length in bytes counts entries, as the original passes ECX)
  if (n !== 0) g.setd(0x1c4c06, sys.crc16(g, S(0x1a4208), n) & 0xffff);
}

// FUN_00056b23: the language's front-end text block into 0x13825c, then FUN_00050d44
function fn56b23(g) {
  const T = { 1: [0x1363ee, 0x136a04], 2: [0x136a04, 0x13701a], 3: [0x13701a, 0x137630],
    4: [0x137630, 0x137c46], 5: [0x137c46, 0x13825c] }[g.b(0x10d44b)];
  if (T) {
    let esi = S(T[0]);
    const ebp = S(T[1]);
    for (let edi = S(0x13825c); edi !== S(0x138872);) {
      g.m.w8(edi++, g.m.u8(esi++));
      if (esi === ebp) break;
    }
  }
  // FUN_00050d44: move the five button rectangles by (0xc1, 0x5a)
  for (let k = 0; k < 5; k++) {
    const b = 0x1382c0 + k * 0x14;
    for (const [o, d] of [[0, 0xc1], [2, 0x5a], [4, 0xc1], [6, 0x5a]]) g.setw(b + o, g.w(b + o) + d);
  }
}

// FUN_00044201
function fn44201(g) { g.m.fill(g.d(0xf40a8), 0x3300, 0); }

// FUN_00043a6b: open SPRITES.RSC of the language, read the sprite count
function fn43a6b(g) {
  const t = { 1: 0x107b7e, 2: 0x107b8a, 3: 0x107b97, 4: 0x107ba4, 5: 0x107bb1 };
  const name = S(t[g.b(0x10d44b)] || 0x107bb1);
  const h = openFile(g, name, 8);
  g.setw(0xf3d8f, h & 0xffff);
  g.setb(0x1c542d, 1);
  if (h & 0x8000) return fatal(g, 0x43ad5, 'SPRITES.RSC');
  g.setb(0x1c542d, 0);
  g.setw(0xf3d93, h & 0xffff);
  g.setw(0xf3db1, 0);
  g.setw(0xf3d8f, g.w(0xf3d93)); // FUN_00043a4b
  dos(g).seek(g.w(0xf3d8f), 0, 0); // FUN_00043a3b
  const b = dos(g).read(g.w(0xf3d8f), 2); // FUN_0006e746
  g.m.set(S(0xf3db9), b);
  g.setd(0xf3ff0, b.length);
  g.setw(0x19cd66, g.w(0xf3db9));
}

// FUN_0004ec02: LEVELS.DAT
function fn4ec02(g) {
  loadFile(g, S(0x107d2a), S(0xd2394), 3);
  sys.copyLevelNames(g); // FUN_0004ec28
  g.setd(0x1c4bfe, 0); // FUN_000469bd
  g.setd(0x1c4bfe, checksum(g, 0xd2394, 0x2fd0) & 0xffff);
  fn940b4(g);
}

// FUN_00094117: 20 level names (pointer table ESI) into the LEVELS.DAT records (+0xf0 each)
function fn94117(g, esi) {
  for (let edi = S(0xd2484), n = 0x14; n > 0; n--, esi += 4, edi += 0xf0) strcopy(g, g.m.u32(esi), edi, 0x14);
}

// FUN_000940b4 / FUN_0009422c: level names of the other languages
function fn940b4(g) {
  const t = { 2: 0x1cd68d, 3: 0x1cd6dd, 4: 0x1cd77d, 5: 0x1cd72d };
  const lang = g.b(0x10d44b);
  if (t[lang]) fn94117(g, S(t[lang]));
  if (lang !== 1) g.unsupported(0x94239, 'level set names of other languages (FUN_0009422c)');
}

// FUN_0006f0d3 / FUN_0006f0eb
function fn6f0d3(g) { loadFile(g, S(0x107c08), g.d(0xf4028), 3); }
function fn6f0eb(g) {
  loadFile(g, S(0x107c21), g.d(0xf4038), 3);
  for (let p = g.d(0xf4038), n = 0x280; n > 0; n--, p += 2) {
    const v = g.m.u16(p);
    const sw = ((v & 0xff) << 8) | (v >> 8);
    g.m.w16(p, s16(sw) >> 5);
  }
}

// FUN_0006a5aa: the group byte of every sprite (SPRITES.RSC after the offset table)
function fn6a5aa(g) {
  g.setw(0xf3d8f, g.w(0xf3d93));
  const n = g.w(0xf3db9);
  dos(g).seek(g.w(0xf3d8f), ((n << 2) + 2) & 0xffff, 0);
  const b = dos(g).read(g.w(0xf3d8f), n);
  g.m.set(g.d(0xf4058), b);
  g.setd(0xf3ff0, b.length);
}

// FUN_0008a4ef: the high-score file (created with defaults when missing)
function fn8a4ef(g) {
  selectDir(g, 2); // FUN_00011579 -> FUN_000115ef("\hiscore")
  if ((fileExists(g, S(0x14007b), 2) & 0xffff) === 0xffff) {
    g.unsupported(0x8a50b, 'high-score file missing: defaults written (FUN_0008a598/0008a57c)');
    return;
  }
  const h = openFile(g, S(0x14007b), 2);
  g.setw(0xf3d8f, h & 0xffff);
  if (h & 0x8000) return;
  closeSprites(g); // FUN_0006e77c
  readWhole(g, S(0x14007b), 2, S(0x14008b)); // FUN_0006e70b (EAX = 2)
}

// FUN_0008f931: the ten save slots' names (FUN_0001decf; invalid -> FUN_0001de13 default)
function fn8f931(g) {
  for (let i = 0; i < 0xa; i++) {
    const esi = g.d(0x141134 + i * 4);
    if (!sys.readSaveName(g, i, esi)) sys.writeSaveName(g, i, g.d(0x1413c4));
  }
}

// --- main ---------------------------------------------------------------------------------

// 0x137b8 .. 0x13ae4: initialisation
export function mainInit(g) {
  fn1c454(g);
  // PUSHAD; the stack top for the error/restart paths, SS and DS (code object 0x6564c)
  g.setd(0xf4034, benv(g).mainEsp - 0x20);
  g.setw(0xf3f01, 0x168);
  g.setd(0xf3fe4, (benv(g).pspEbxHigh << 16 | 0x28) >>> 0); // INT 21h/62h: PSP selector
  g.setd(0xf3f98, S(0xd0004) < S(0x149648) ? S(0xd0004) : S(0x149648));
  g.setb(0x115c5d, 0);
  g.setb(0x12e9f4, 1); g.setb(0x12e9f6, 1); g.setb(0x12e9f5, 1);
  g.setb(0x12e9f0, 0); g.setb(0x12e9f2, 0); g.setb(0x12e9f1, 0);
  g.setb(0x1d62fb, 0);
  g.setb(0x10cdd5, 0xff);
  g.setd(0xf4024, 0xffffffff);
  g.setw(0xf3ee7, 0xffff);
  g.setd(0x1a4200, S(0xf485e));
  // RNG seed: clock() (FUN_0001185d), 0 -> 1
  const dx = benv(g).clockAtMain & 0xffff;
  g.setw(0xf3cdf, dx === 0 ? 1 : dx);
  fn36f76(g);
  optAce5(g);
  if (g.b(0x1c5428) !== 0) return fatal(g, 0x1387f, 'command line mode [0x1c5428] (JMP 0x426f8)');
  fn93e24(g);
  // FUN_00082257: BIOS video mode, once (already saved by C main)
  if (g.b(0xfe969) === 0) g.setb(0xfe969, benv(g).biosVideoMode);
  sys.saveInt24(g); // FUN_0006f360
  optHome(g);
  optCd(g);
  fn46708(g);
  optAd2b(g);
  optAd08(g);
  optAd65(g);
  fn1efea(g);
  optAc34(g);
  fn469e3(g);
  sys.gammaTable(g, g.d(0x115eaa)); // FUN_00024856
  g.setb(0xf3d65, g.b(0xf3d63));
  fn56b23(g);
  vesa.svgaProbe(g); // FUN_00081890
  sys.memorySetup(g); // FUN_0006e319
  // INT 31h/0204h BL = 0Bh: result unused
  sys.mouseSetup64(g); // FUN_0006497f
  if (g.b(0xfe978) === 0) return fatal(g, 0x138fc, 'no mouse driver ([0x1e02c1] = 3)');
  g.setd(0x1d5a6c, 0x73746573); // 'sets' progress tag
  sys.cpuDetect(g); // CALLF 0xbea80 / 0xbeaf8
  if (g.b(0x134bfd) === 0xff) sys.serialProbe(g);
  g.setd(0x1d5a6c, 0x706d6f63); // 'comp'
  fn44201(g);
  fn43a6b(g);
  g.setd(0x1d5a6c, 0x20637372); // 'rsc '
  if ((fileExists(g, S(0x1dc9c6), 3) & 0xffff) === 0xffff) return fatal(g, 0x139a9, 'main.pac missing');
  const war = { 1: 0x107bbe, 2: 0x107bca, 3: 0x107bd7, 4: 0x107be4, 5: 0x107bf1 }[g.b(0x10d44b)];
  if (!war) g.unsupported(0x139fe, 'language without archive (EAX keeps the last compare)');
  if ((fileExists(g, S(war || 0x107bf1), 3) & 0xffff) === 0xffff) return fatal(g, 0x13a10, 'wardata.pac missing');
  g.setd(0x1e02c1, 0);
  fn4ec02(g);
  g.setd(0x1d5a6c, 0x6976656c); // 'levi'
  copyNamesAgain(g);
  g.setd(0x1d5a6c, 0x6d6e666c); // 'lfnm'
  if (!sys.soundInit(g)) return fatal(g, 0x13a50, 'sound initialisation ([0x1e02c1] = 1)'); // FUN_0004572d
  screen.fn6ec4c(g);
  if (g.b(0x1d59c4) !== 0) g.unsupported(0x13a6d, 'defaults after a missing options file (FUN_00042614)');
  fn6f0d3(g);
  fn6f0eb(g);
  fn6a5aa(g);
  fn8a4ef(g);
  fn8f931(g);
  g.setb(0xfe96c, 3);
  if (g.w(0xf3d3f) !== 0) {
    g.setb(0xfe96c, 1);
    g.setw(0xf3d43, 6);
    g.setw(0xf3d45, 2);
  }
  g.setb(0xd6877, 0);
}

// CALL 0x4ec28 at 0x13a39 (again, after FUN_0004ec02)
function copyNamesAgain(g) { sys.copyLevelNames(g); }

// --- keyboard ------------------------------------------------------------------------------

const keyWord = (g) => (g.d(0xf4158) + S(0xc00f0)) >>> 0;

// FUN_0006ea2c: hot keys with Ctrl (Ctrl+W toggles, Ctrl+H/Q end the game); true = CF
function hotKeys(g) {
  if (g.b(0xd6877) !== 0 || g.b(0x10d430) !== 0 || g.b(0x10d431) !== 0) return false;
  const base = g.d(0xf4158);
  if (g.m.u8((base + S(0xc00eb)) >>> 0) === 0) return false;
  const k = g.m.u8(keyWord(g));
  if (k === 0x77) {
    g.setb(0x1c4c13, 1);
    for (const a of [0xfe96e, 0x10d372, 0x115e67]) g.setb(a, ~g.b(a));
    return false;
  }
  if (k === 0x68) {
    if (g.b(0xfe91e) === 0) return false;
    g.setb(0xd6877, 1);
    return true;
  }
  if (g.b(0x1d5f4c) !== 0 && g.b(0xfe91e) === 0) return false;
  if (k === 0x71) { g.setb(0x10d430, 1); return true; }
  return false;
}

// FUN_0006eb1d inkey: the last key (AL = character), consumed; null when none (CLC)
export function inkey(g) {
  if (g.b(0x11566d) === 0) {
    const cf = hotKeys(g);
    g.setd(0x11598d, 0x20);
    if (cf) { g.unsupported(0x6eb35, 'hot key: back to the new-game loop 0x13ae4'); return null; }
  }
  g.setb(0x11566d, 0);
  const ax = g.m.u16(keyWord(g));
  g.m.w16(keyWord(g), 0);
  return ax === 0 ? null : ax;
}

// --- the new-game loop head 0x13ae4 .. 0x13dbf (JMP 0x5130d) ---------------------------------

// frame-stepped (src/game/flow.js): the publisher picture's wait and the films yield per frame
export function* mainLoopHeadFrames(g) {
  g.setb(0x1d5f4c, 0); g.setb(0x10d431, 0); g.setb(0x10d41b, 0); g.setb(0x10d40e, 0);
  fn1c454(g);
  if (g.b(0xfe91e) !== 0 && g.b(0xd6877) === 0) return g.unsupported(0x13b17, 'multiplayer (FUN_00047a70)');
  g.setb(0x1d633e, 0);
  g.setb(0x1d5f4c, 0);
  fn1c454(g);
  g.setb(0x10d41b, 0);
  g.setb(0x10d40d, 1);
  if (g.b(0xfe91e) === 0) g.setb(0x115737 + g.b(0xf3d63), 0);
  writeOptions(g); // FUN_0001eae4
  if (g.b(0xfe91e) !== 0) return g.unsupported(0x13b78, 'multiplayer set-up');
  g.setb(0x10d430, 0);
  g.setb(0xd6877, 0);
  snd.stopSequence(g, 0); // FUN_0002329b(0)
  snd.fn229b5(g);
  // ESP = [0xf4034] (stack reset)
  g.setb(0x10d41b, 0);
  g.setb(0x13d771, 0);
  g.setb(0xff311, 0);
  for (let al = 1; al <= 0xfa; al++) if (g.b(0x10d360) !== 1) g.setb(0x162d54 + al, 0); // FUN_0006a302
  g.setb(0xfe974, 0);
  g.setd(0xf400c, g.d(0xf4014));
  resetSpriteCache(g);
  sprites.loadGroupList(g, S(0xd5940)); // FUN_0006a2f3
  levelstate.fn76631(g);
  g.setb(0xff20b, 0);
  if (g.b(0x1cd2f6) !== 0) return g.unsupported(0x13c74, 'intro with virgin.lbm ([0x1cd2f6] != 0)');
  if (g.b(0x1e02b7) === 0) {
    yield* screen.fn825e4Frames(g, 0x300);
    screen.callPtr(g, 0xf434c);
    g.setb(0xfe974, 0);
    screen.fn485ad(g, 3);
    screen.callPtr(g, 0xf433c);
    g.setb(0xfe976, 0);
    g.setb(0x1d632e, 1);
    screen.fn55c08(g, S(0x1dccd0)); // publish.lbm
    g.setb(0x1d632e, 0);
    screen.callPtr(g, 0xf4348, 0x100);
    yield* screen.fn82505Frames(g, S(0x1b3af0), 0x100);
    for (let ecx = 0x12c; ecx > 0; ecx--) { // up to 300 frames, Esc ends the wait
      const k = inkey(g);
      if (k !== null && (k & 0xff) === 0x1b) break;
      yield 'retrace';
      screen.callPtr(g, 0xf4350);
    }
    yield* screen.fn825e4Frames(g, 0x300);
    yield* jv.playCutsceneFrames(g, 2, 0, 3); // FUN_0008a630: E_logo.jv
    yield* jv.playCutsceneFrames(g, 3, 0, 3); // E_intro.jv
  }
  g.setb(0x1e02b7, 1);
  g.setb(0x10cdd5, 0xff);
}
export const mainLoopHead = (g) => drive(mainLoopHeadFrames(g));

// FUN_0001eae4: write OPTIONS.CFG (the same fields as the reader, except 12 bytes of 0x134c5f
// where the reader puts them into 0x1363cf)
const WRITE_FIELDS = OPTIONS_FIELDS.map(([a, n], i) => (i === 16 ? [0x134c5f, 0xc] : [a, n]));
export function writeOptions(g) {
  if (g.b(0x11d954) === 0) return true;
  g.setd(0x11d948, 0xffffffff);
  selectDir(g, 0); // FUN_00011d70 -> FUN_00011cb3(0), open(O_RDWR|O_CREAT|O_TRUNC|O_BINARY)
  const h = sys.createFile(g, S(0x11d956));
  if (h < 0) return false;
  g.setd(0x11d948, h);
  g.setw(0xf3d91, h);
  g.setb(0x11d962, 0x32);
  const wr = (a, n) => { // FUN_0006e75e
    const r = dos(g).write(g.w(0xf3d91), g.m.get(S(a), n));
    g.setd(0x1d5afe, r); // EAX after INT 21h/40h: AX = count (the caller's EAX had a 16-bit handle)
    return n === g.d(0x1d5afe);
  };
  if (!wr(0x11d962, 1)) return writeFail(g);
  for (const [a, n] of WRITE_FIELDS) if (!wr(a, n)) return writeFail(g);
  if (sys.closeWatcom(g, g.d(0x11d948)) !== 0) return writeFail(g);
  return true;
}
function writeFail(g) {
  if (g.d(0x11d948) !== 0xffffffff) sys.closeWatcom(g, g.d(0x11d948));
  return false;
}
