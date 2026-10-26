// Saved games: the writer FUN_0001c5f8 and the reader FUN_0001d1a1 (SAVEn.Z). A saved game is
// a fixed list of memory blocks (the game state's tables), written in order with the DOS write
// (FUN_0006e75e) and read back in the same order (FUN_0006e746). Pointers inside the blocks are
// made relative before writing and absolute again afterwards (and after reading): data
// pointers by the data object's base [0xf3f98] (0 and -1 kept), code pointers by the offset of
// a routine (fixed-up immediates: the code object's live address), and the list 0x1857a4 by
// [0xf3f94] with an out-of-range mark (FUN_0001e21f / FUN_0001e257). The file format is the
// original's: the port's memory has the original's layout, so the blocks are the same bytes.
// Static addresses in comments and tables; live = S(static).
import { S } from '../memory.js';
import { cover } from '../cover.js';
import { shiftKeysHeld } from '../input.js';
import { dos } from '../dos.js';
import * as sys from '../boot-sys.js';
import * as snd from '../sound.js';
import { IMPL, inkey, register } from '../pass.js';
import { fn8fdca } from '../levelstate.js';
import { saveSlots, fn8f827, fn92ff0, toSvga } from '../frontend.js';
import { fn18d40 } from '../levelstate.js';
import { fn2d70e } from '../screen-hud.js';
import { fn35678, fn356a1, fn3581c, fn368b8 } from '../screen-panel.js';
import { closePanel } from './building.js';
import { levelTeardown } from './leave.js';

// FUN_00026940: the building panel closed if one is open
function closePanelIfOpen(g) {
  if (g.d(0x11eab4) !== 0) closePanel(g);
}
import { registerHotspot } from './control.js';
import { unlock } from './orders.js';
import { sprite, text, hotspots, swap, confirmQuit } from './leave.js';
import { dialogFrame } from './gamemenu.js';
import * as screen from '../screen.js';
import { openFile } from '../files.js';
import { pointerSaveUnder } from './present.js';
import { resetSpriteCache, loadSpriteGroup, loadGroupList, loadLevelSprites } from '../sprites.js';
import { fn44db3 } from '../territory.js';

// --- pointer relocation (pairs: make relative / make absolute) ----------------------------------

// a data pointer field: relative to [0xf3f98] unless 0 or -1 (the check reads the current value)
function dataField(g, a, sign) {
  const v = g.m.u32(a);
  if (v === 0 || v === 0xffffffff) return;
  g.m.w32(a, (v + sign * g.d(0xf3f98)) >>> 0);
}
// a code pointer field: relative to the routine `fn` (no check)
function codeField(g, a, fn, sign) {
  g.m.w32(a, (g.m.u32(a) + sign * S(fn)) >>> 0);
}

// [base (static, or 'f40a0' for the block that dword points to), count, stride,
//  data-pointer field offsets, code fields [offset, routine], special]
const RELOC = {
  ff3d4: [0xff3d4, 0xc, 0x1a, [0x15]], // FUN_0001e133 / FUN_0001e160
  b188c: [0x1b188c, 0xc8, 0x28, [0x4, 0x8]], // FUN_0001e18d / FUN_0001e1d6
  '82f54': [0x182f54, 0x64, 0x40, [], [[0x12, 0x85ad4]]], // FUN_0001e292 / FUN_0001e2aa
  '81334': [0x181334, 0x96, 0x30, [0x10], [[0xc, 0x2bdb4]]], // FUN_0001e2c2 / FUN_0001e2f6
  '84a48': [0x184a48, 0x20, 0x3c, [0xe], [[0xa, 0x85ad4]]], // FUN_0001e32a / FUN_0001e35e
  d6a68: [[0xd6a68, 0xd0c74], 0xf0, 0x10, [0x4]], // FUN_0001e392 / FUN_0001e3eb
  '7e734': [0x17e734, 0xf0, 0x16, [0x0, 0x4, 0xc]], // FUN_0001e444 / FUN_0001e4a6
  '7c0d8': [0x17c0d8, 0x23, 0x50, [0x16, 0x1e, 0x2e, 0x3c]], // FUN_0001e508 / FUN_0001e589
  f40a0: ['f40a0', 0x1388, 0x8, [0x0]], // FUN_0001e60a / FUN_0001e635
  '6db8c': [0x16db8c, 0x32, 0x2c, [0x10]], // FUN_0001e660 / FUN_0001e68d
  '62e54': [0x162e54, 0xf0, 0xb8, [0x8, 0xc, 0x10, 0x14, 0x18, 0x1c, 0x20, 0xa6, 0x24], [], 'f28'], // FUN_0001e6ba / FUN_0001e7fc
  '5eed4': [0x15eed4, 0x3e8, 0x10, [0x0]], // FUN_0001e93e / FUN_0001e968
  '49714': [0x149714, 0x7d0, 0x2c, [0x24, 0x28], [[0x14, 0x6a73a]]], // FUN_0001e992 / FUN_0001e9e2
  d7adb: [[0xd7adb, 0xe10db], 0x12c0, 0x8, [0x4]], // FUN_0001ea32 / FUN_0001ea8b
};

// sign -1: make relative (before writing), +1: make absolute (after writing or reading)
function reloc(g, key, sign) {
  const [base, count, stride, fields, code = [], special] = RELOC[key];
  const bases = Array.isArray(base) ? base.map(S) : [base === 'f40a0' ? g.d(0xf40a0) : S(base)];
  for (let esi of bases) {
    for (let i = 0; i < count; i++, esi += stride) {
      // the order of the original's field updates (code field first where it has one)
      for (const [off, fn] of code) codeField(g, esi + off, fn, sign);
      for (const off of fields) dataField(g, esi + off, sign);
      // FUN_0001e6ba: the field +0x28 unless it holds 0x2084
      if (special === 'f28' && g.m.u32(esi + 0x28) !== 0x2084) dataField(g, esi + 0x28, sign);
    }
  }
}

// FUN_0001e21f (sign -1) / FUN_0001e257 (+1): the 0xf0 records of 0x1857a4 (0x48 bytes): +0
// relative to [0xf3f94]; a negative result instead becomes (value - 0x189b24) | 0x80000000;
// +4 relative to [0xf3f94] when non-zero (always restored for a marked record)
function reloc1857a4(g, sign) {
  const eax = g.d(0xf3f94);
  const ebx = S(0x189b24);
  for (let i = 0, esi = S(0x1857a4); i < 0xf0; i++, esi += 0x48) {
    if (sign < 0) {
      g.m.w32(esi, (g.m.u32(esi) - eax) >>> 0);
      if (g.m.u32(esi + 4) !== 0) g.m.w32(esi + 4, (g.m.u32(esi + 4) - eax) >>> 0);
      if (g.m.s32(esi) < 0) g.m.w32(esi, (((g.m.u32(esi) + eax - ebx) >>> 0) | 0x80000000) >>> 0);
    } else if (g.m.u32(esi) & 0x80000000) {
      g.m.w32(esi, ((g.m.u32(esi) & 0x7fffffff) + ebx) >>> 0);
      g.m.w32(esi + 4, (g.m.u32(esi + 4) + eax) >>> 0);
    } else {
      g.m.w32(esi, (g.m.u32(esi) + eax) >>> 0);
      if (g.m.u32(esi + 4) !== 0) g.m.w32(esi + 4, (g.m.u32(esi + 4) + eax) >>> 0);
    }
  }
}

// inline pointer groups: [0xf3f7c], [0xf3f6c], [0xf3f80] around the block 0xf3f4c; the
// 0x1ee584 / 0x11eac4 quadruples around ff37d .. 0x11eac4
const PTRS_F3F = [0xf3f7c, 0xf3f6c, 0xf3f80];
const PTRS_EE = [0x1ee584, 0x1ee588, 0x1ee58c, 0x1ee590, 0x11eac4, 0x11eac8, 0x11eacc, 0x11ead0];
function inline(g, list, sign) { // SUB / ADD dword [..], [0xf3f98] (no check)
  for (const a of list) g.setd(a, (g.d(a) + sign * g.d(0xf3f98)) >>> 0);
}

// --- the block list -----------------------------------------------------------------------------

// each step: a block [static address or a resolver, length, the reader's own address (the
// reader puts two blocks elsewhere)], or a relocation ['pre' / 'post', what]. The writer runs
// 'pre' before and 'post' after its blocks; the reader runs only 'post' (after its blocks).
const STEPS = [
  [0x11da68, 1],
  ['name', 0x28],
  [0xf3d63, 2],
  [0x13dcf, 8, 0x11d98c],
  [0xf3cdb, 0xf3d85 - 0xf3cdb],
  ['pre', 'f3f'],
  [0xf3f4c, 0xf3f84 - 0xf3f4c],
  ['post', 'f3f'],
  [0xfe917, 0xfe958 - 0xfe917],
  [0xff352, 4, 0x1c543a],
  [0xf68ef, 0x8021], [0xff70c, 0x6000], [0x14964c, 0xc8], [0x16e424, 0xfa0], [0x16f3c4, 0x1f4],
  [0x16f5b8, 0x8214], [0x177ed4, 0xa0], [0x177f74, 0x2940], [0x17a8b4, 0x12c], [0x17a9e0, 0x78],
  [0x17b520, 0xbb8], [0x17fbd4, 0x180], [0x18e804, 0xe4c0], [0x184854, 0x1f4], [0x17fd54, 0x15e0],
  [0x189b24, 0x4ce0], [0x19ccc4, 0x50], [0x19cd14, 0x50], [0x107dd2, 0x10], [0x107625, 0x200],
  [0x10782a, 0x48], [0xd5944, 0x28], [0xd797d, 0xbe], [0xd7a3b, 0x20], [0xd7a5b, 0x80],
  [0xd09cc, 0x2a8], [0x1333fa, 0x10], [0xd6a58, 2], [0xd7969, 4], [0xd6a4c, 0xc], [0xd6a5a, 2],
  [0xd6a5c, 4], [0x115e60, 4],
  ['f40a8', 0x2630],
  ['pre', 'ee'],
  [0xff37d, 4], [0x1ee584, 0x10], [0x11eac4, 0x10],
  ['post', 'ee'],
  [0x1ba104, 0x2800], [0x1bc904, 0x2800], [0x1bf104, 0x2800], [0x1c1904, 0x2800],
  [0x143838, 4], [0x14383c, 4], [0x143840, 4], [0x143844, 4], [0x143848, 4], [0x14384c, 4],
  [0x143858, 4], [0x14385c, 4],
  ['pre', '7e734'], [0x17de88, 0x8a9], [0x17e734, 0x14a0], ['post', '7e734'],
  ['pre', 'd6a68'], [0xd6a68, 0xf00], [0xd0c74, 0xf00], ['post', 'd6a68'],
  ['pre', '7c0d8'], [0x17c0d8, 0xaf0], ['post', '7c0d8'],
  ['pre', 'f40a0'], [0x17aa58, 0xac8], ['f40a0', 0x9c40], ['post', 'f40a0'],
  ['pre', '49714'], [0x149714, 0x157c0], ['post', '49714'],
  ['pre', '5eed4'], [0x15eed4, 0x3e80], ['post', '5eed4'],
  ['pre', '62e54'], [0x162e54, 0xac80], ['post', '62e54'],
  ['pre', '6db8c'], [0x16db8c, 0x898], ['post', '6db8c'],
  ['pre', 'd7adb'], [0xd7adb, 0x12c04], ['post', 'd7adb'],
  ['pre', '82f54'], [0x182f54, 0x1900], ['post', '82f54'],
  ['pre', '84a48'], [0x184a48, 0x780], ['post', '84a48'],
  ['pre', '81334'], [0x181334, 0x1c20], ['post', '81334'],
  ['pre', '1857a4'], [0x1857a4, 0x4380], ['post', '1857a4'],
  ['pre', 'b188c'], [0x1b188c, 0x1f40], ['post', 'b188c'],
  ['pre', 'ff3d4'], [0xff3d4, 0x270], ['post', 'ff3d4'],
];

function relocate(g, what, sign) {
  if (what === 'f3f') inline(g, PTRS_F3F, sign);
  else if (what === 'ee') inline(g, PTRS_EE, sign);
  else if (what === '1857a4') reloc1857a4(g, sign);
  else reloc(g, what, sign);
}

function blockAddr(g, what, esi, reader) {
  if (what === 'name') return esi;
  if (what === 'f40a8') return g.d(0xf40a8);
  if (what === 'f40a0') return g.d(0xf40a0);
  return S(reader ?? what);
}

// the save file's name: AH = 1 the file 0x11da60 (the writer) / [0x11d9e4 + n * 4] (the reader),
// otherwise slot AL's [0x11d963 + n * 4]
const saveName = (g, al, ah, other) => (ah === 1 ? other(al & 0xff) : g.d(0x11d963 + (al & 0xff) * 4));

// FUN_0001c5f8 (AL slot, AH, ESI the 0x28-byte name): true = CF (failed)
export function writeSave(g, al, ah, esi) {
  const name = saveName(g, al, ah, () => S(0x11da60));
  g.setd(0x1dc9b1, name);
  g.setd(0x11d948, 0xffffffff);
  sys.selectDir(g, 0); // FUN_00011d70 -> FUN_00011cb3(0), open(O_RDWR|O_CREAT|O_TRUNC|O_BINARY)
  const h = sys.createFile(g, name);
  if (h < 0) return failWrite(g);
  g.setd(0x11d948, h);
  g.setw(0xf3d91, h);
  for (const st of STEPS) {
    if (st[0] === 'pre' || st[0] === 'post') { relocate(g, st[1], st[0] === 'pre' ? -1 : 1); continue; }
    const [what, n] = st;
    const r = dos(g).write(g.w(0xf3d91), g.m.get(blockAddr(g, what, esi), n)); // FUN_0006e75e
    g.setd(0x1d5afe, r);
    if (r !== n) return failWrite(g);
  }
  if (sys.closeWatcom(g, g.d(0x11d948)) !== 0) return failWrite(g);
  return false;
}
function failWrite(g) { // 0x1d190
  if (g.d(0x11d948) !== 0xffffffff) sys.closeWatcom(g, g.d(0x11d948));
  return true;
}

export const SAVE_STEPS = STEPS; // for the reader and the tests
export { relocate as saveRelocate, blockAddr as saveBlockAddr, saveName };

// --- the save dialog FUN_0008e206 ---------------------------------------------------------------

const at = (g, x, y) => [(x + g.d(0x140f72)) >>> 0, (y + g.d(0x140f76)) >>> 0];
const done = (g, a) => g.b(a) !== 0 && (g.b(a) & 0xe) === 0;

// FUN_0005ba91: one character CL of the font 0x1272 at AX, BX; returns AX advanced by its width
function char(g, eax, ebx, ecx) {
  let cx = ecx & 0xff;
  if (cx === 0x93) cx = 0x6f;
  else if (cx === 0x9a) cx = 0x75;
  else if (cx === 0x84) cx = 0x61;
  const cl = (cx - 0x20) & 0xff;
  sprite(g, eax, ebx, (cl + 0x1272) & 0xffff);
  return ((eax & 0xffff0000) | ((eax + g.b(0x138e22 + cl)) & 0xffff)) >>> 0;
}

// FUN_0008e46c: the slot list (four of the ten from [0x140edf]; the chosen one [0x140ede]
// marked unless [0x140f6c]): "n. Lnn: name", with the scroll bar and its arrows
function slotList(g) {
  text(g, ...at(g, 0x4e + g.d(0x140f3f), 0x40 + g.d(0x140f43)), g.d(0x141320), 0x130a, g.d(0x1cce9d));
  sprite(g, ...at(g, 0x4b, 0x4f), 0x18c2);
  sprite(g, ...at(g, 0xab, ((g.b(0x140edf) << 2) + 0x5e) & 0xffff), 0x18b7);
  for (const [cnt, y, base] of [[0x140f3a, 0x52, 0x18c3], [0x140f3b, 0x7d, 0x18c5]]) {
    let c = 0;
    if (g.b(cnt) !== 0) { c = 1; g.setb(cnt, g.b(cnt) - 1); }
    sprite(g, ...at(g, 0xa9, y), base + c);
  }
  g.setw(0xf3e93, 4);
  const [x0, y0] = at(g, 0x4b, 0x54);
  let ebx = y0;
  let ecx = g.b(0x140edf);
  do {
    let eax = x0;
    if (g.b(0x140f6c) === 0 && g.b(0x140ede) === (ecx & 0xff)) sprite(g, (eax + 3) >>> 0, (ebx - 2) >>> 0, 0x18c7);
    g.setw(0xf3e95, eax & 0xffff);
    eax = (eax + 5) >>> 0;
    if (ecx === 9) {
      eax = char(g, eax, ebx, 0x31);
      eax = char(g, eax, ebx, 0x30);
      eax = char(g, eax, ebx, 0x2e);
    } else {
      eax = (eax + 3) >>> 0;
      eax = char(g, eax, ebx, ecx + 0x31);
      eax = char(g, eax, ebx, 0x2e);
    }
    eax = (0x5d + g.d(0x140f72)) >>> 0;
    let c = (g.b(0x10d44b) === 2 || g.b(0x10d44b) === 4) ? 0x4e : 0x4c;
    if (g.b(0x140f3c) !== 0) c = 0x20;
    eax = char(g, eax, ebx, c);
    let dl = 0xff;
    if (g.b(0x140f3c) === 0) {
      dl = g.b(0x140ed4 + ecx);
      g.setb(0x1dc9b5, dl);
    }
    if (g.b(0x140f3c) !== 0 || dl === 0xff) {
      const q = g.b(0x140f3c) !== 0 ? 0x20 : 0x3f;
      eax = char(g, (eax - 1) >>> 0, ebx, q);
      eax = char(g, (eax - 1) >>> 0, ebx, q);
    } else {
      eax = char(g, eax, ebx, Math.floor(dl / 10) + 0x30);
      eax = char(g, eax, ebx, (dl % 10) + 0x30);
    }
    let esi;
    if (g.b(0x10cda3) !== 0) esi = g.d(0x14115c + ecx * 4);
    else {
      esi = g.d(0x141134 + ecx * 4);
      if (g.b(0x1dc9b5) === 0xff) esi = g.d(0x1413c4);
    }
    eax = (0x6b + g.d(0x140f72)) >>> 0;
    eax = char(g, eax, ebx, 0x3a);
    text(g, (eax + 1) >>> 0, ebx, esi, 0x130a, 0x80);
    ebx = (ebx + 0xd) >>> 0;
    ecx++;
    g.setw(0xf3e93, g.w(0xf3e93) - 1);
  } while (g.w(0xf3e93) !== 0);
}

// FUN_0008e1af: the name field 0x18bd and the name 0x140cc8 (the edit position 0x138de1 /
// 0x138de3 starts at 0x78 / 0x40 without the dialog's offset)
export function nameField(g) {
  sprite(g, ...at(g, 0x74, 0x3d), 0x18bd);
  g.setw(0x138de1, 0x78);
  g.setw(0x138de3, 0x40);
  text(g, ...at(g, 0x78, 0x40), S(0x140cc8), 0x130a, 0x80);
}

// FUN_0008ea19: typing into the name while [0x140f3d]: Enter ends it, Backspace removes the
// last character, a-z (A-Z with Shift), digits, '.', ' ', ',' are added while there is room
function editName(g) {
  if (g.w(0x140f3d) === 0) return;
  const al = g.b(0x140f47);
  if (al === 0x0d) { g.setw(0x140f3d, 0); return; }
  if (al === 0x08) {
    const n = g.w(0x138de5);
    if (n !== 0) g.setb(0x140cc7 + n, 0);
    return;
  }
  const room = (((g.b(0xff352) !== 0 ? 0xb2 + 0xa0 : 0xb2) - g.w(0x138de1)) << 16) >> 16;
  if (room <= 7) return;
  let bl = al;
  if (al >= 0x61 && al <= 0x7a) {
    if (shiftKeysHeld(g)) bl = (bl - 0x20) & 0xff;
  } else if (!(al === 0x2e || al === 0x20 || al === 0x2c || (al >= 0x30 && al <= 0x39))) return;
  const n = g.w(0x138de5);
  g.setb(0x140cc8 + n, bl);
  g.setb(0x140cc9 + n, 0);
  g.setb(0x140f71, 1);
  if (g.b(0x140f47) !== 0x51) g.setb(0x140f47, 0); // 'Q' stays (CMP 0x71: JZ clear; CMP 0x51: JZ keep)
}

// FUN_0008eb06: the edit cursor 0x18c8, eight frames of sixteen
function editCursor(g) {
  if (g.w(0x140f3d) === 0) return;
  g.setb(0x140f49, (g.b(0x140f49) + 1) & 0xf);
  if (g.b(0x140f49) <= 7) return;
  let x = g.w(0x138de1), y = g.w(0x138de3);
  if (g.w(0x138de5) === 0) [x, y] = at(g, x, y);
  sprite(g, x, y, 0x18c8);
}

// the confirmation box 0x18c9 with "<text> nn" and "Lnn: name ?" (FUN_0008eb57 overwrite,
// FUN_0008e0a7 load): the text [ptr] copied to buf (up to 0x16 characters), the slot number
// (01..10), the slot's level at lvl, lvl + 1; the slot's name + " ?" at nameBuf; the second
// line drawn from line2
function confirmText(g, ptr, buf, lvl, nameBuf, line2) {
  fn8fdca(g);
  sprite(g, ...at(g, 0x48, 0x47), 0x18c9);
  let esi = g.d(ptr), edi = S(buf);
  for (let n = 0x16; n > 0; n--) {
    const c = g.m.u8(esi);
    if (c === 0) break;
    g.m.w8(edi++, c);
    esi++;
  }
  const slot = g.b(0x140ede);
  if (slot >= 9) { g.m.w8(edi, 0x31); g.m.w8(edi + 1, 0x30); } else { g.m.w8(edi, 0x30); g.m.w8(edi + 1, slot + 0x31); }
  g.m.w8(edi + 2, 0);
  const lv = g.b(0x140ed4 + slot);
  g.m.w8(S(lvl), (Math.floor(lv / 10) + 0x30) & 0xff);
  g.m.w8(S(lvl) + 1, ((lv % 10) + 0x30) & 0xff);
  text(g, ...at(g, 0x58, 0x5b), S(buf), 0x130a, 0x80);
  esi = g.d(0x141134 + slot * 4);
  edi = S(nameBuf);
  for (;;) {
    const c = g.m.u8(esi++);
    if (c === 0) break;
    g.m.w8(edi++, c);
  }
  g.m.w8(edi, 0x20);
  g.m.w8(edi + 1, 0x3f);
  g.m.w8(edi + 2, 0);
  text(g, ...at(g, 0x58, 0x65), S(line2), 0x130a, 0x80);
}
const overwriteText = (g) => confirmText(g, 0x14104c, 0x117263, 0x11727f, 0x117282, 0x11727e); // FUN_0008eb57

// the confirmation's loop (FUN_0008e72d 0x8e78a, FUN_0008df19 0x8df5f): the buttons, Esc /
// Enter press them; returns true for Ok
function* confirmLoop(g, swapAt) {
  g.setb(0x140f1f, 0);
  g.setb(0x140f1e, 0);
  for (;;) {
    if (g.b(0x1c5186) === 0) {
      let c = 0;
      if (g.b(0x140f1e) !== 0) { c = 1; g.setb(0x140f1e, g.b(0x140f1e) - 1); }
      sprite(g, ...at(g, 0x50, 0x70), 0x18b2 + c);
    }
    if (g.b(0x140f6d) === 0) {
      let c = 0;
      if (g.b(0x140f1f) !== 0) { c = 1; g.setb(0x140f1f, g.b(0x140f1f) - 1); }
      sprite(g, ...at(g, 0x8a, 0x70), 0x18b0 + c);
    }
    IMPL.get(0x82629)(g); // fly_fade
    g.setb(0x10cde5, 0);
    const k = inkey(g);
    const al = k === null ? 0 : k & 0xff;
    if (al === 0x1b && g.b(0x140f1e) === 0) g.setb(0x140f1e, 5);
    if (al === 0x0d && g.b(0x140f1f) === 0) g.setb(0x140f1f, 5);
    g.setb(0x10cde5, 0);
    IMPL.get(0x69ae3)(g); // check_hotspots
    yield* swap(g, 1, g.w(0xf3cdb), swapAt, swapAt + 6);
    if (done(g, 0x140f1f)) return true;
    if (done(g, 0x140f1e)) return false;
  }
}

// FUN_0008e72d: overwrite a used slot? Returns CF (true: no)
function* confirmOverwrite(g, al) {
  al &= 0xf;
  if (g.b(0x140eca + al) === 0xff || g.b(0x140ed4 + g.b(0x140ede)) === 0xff) { hotspots(g, 0x140bbc); return false; }
  hotspots(g, 0x140c74);
  nameField(g);
  overwriteText(g);
  yield* swap(g, 0, g.w(0xf3cdb), 0x8e76c, 0x8e772);
  nameField(g);
  overwriteText(g);
  const ok = yield* confirmLoop(g, 0x8e866);
  hotspots(g, 0x140bbc);
  return !ok;
}

// FUN_0008e206: returns CF (true: back to the menu)
export function* saveDialog(g) {
  fn8fdca(g);
  g.setw(0xf3db7, 0);
  g.setb(0x10d4d3, 2);
  g.setb(0x140f3c, 0);
  g.setb(0x10cdce, 0);
  g.setb(0x1156a0, 0);
  saveSlots(g); // FUN_0008f8cd
  hotspots(g, 0x140bbc);
  g.setb(0x140f6c, 0);
  g.setb(0x140ede, 0);
  g.setb(0x140edf, 0);
  fn8f827(g, g.b(0x140ede));
  g.setb(0x140f1e, 0);
  g.setb(0x140f1f, 0);
  for (;;) {
    // 0x8e26d
    const k = inkey(g);
    g.setb(0x140f47, k === null ? 0 : k & 0xff);
    g.setb(0x140f48, k === null ? 0 : (k >> 8) & 0xff);
    g.setb(0x10cde5, 0);
    dialogFrame(g, 0x48, 0x29, 0x18ce);
    IMPL.get(0x82629)(g); // fly_fade
    slotList(g);
    nameField(g);
    editName(g);
    editCursor(g);
    const al = g.b(0x140f47);
    if (g.b(0x10d4d3) !== 0) { g.setb(0x10d4d3, g.b(0x10d4d3) - 1); continue; } // no wait
    if (al === 0x1b) return cancelDialog(g);
    let ok = al === 0x0d;
    if (!ok) {
      if (al === 0x71) {
        g.setb(0x10d4d1, 0);
        if (yield* confirmQuit(g)) { // 0x8e45f: CLC
          g.setb(0x10d4d1, 1);
          hotspots(g, 0x140850);
          return false;
        }
      }
      hotspots(g, 0x140bbc);
      if (g.b(0x140f48) === 0x48) slotUp(g); // FUN_0008f2d1
      else if (g.b(0x140f48) === 0x50) slotDown(g); // FUN_0008f2fd
      IMPL.get(0x69ae3)(g); // check_hotspots
      yield* swap(g, 0, g.w(0xf3cdb), 0x8e326, 0x8e32c);
      if (g.b(0x10cdce) !== 0) return cancelDialog(g);
      if (done(g, 0x140f1e)) return cancelDialog(g);
      ok = done(g, 0x140f1f);
    }
    if (!ok) continue;
    // 0x8e36a
    const no = yield* confirmOverwrite(g, g.b(0x140ede));
    g.m.w16((g.d(0xf4158) + S(0xc00f0)) >>> 0, 0); // the key word
    if (no) { g.setb(0x140f1f, 0); continue; }
    g.setw(0x140f3d, 0);
    let esi = S(0x140cc8);
    if (g.b(0x140f71) === 0 && g.m.u32(esi) === 0x74706d45 && g.m.u32(esi + 4) === 0x6c532079) esi = g.d(0x1410ec); // "Empty Sl"
    g.setd(0x1c5418, esi);
    if (g.b(0x134469) !== 0) snd.stopSequence(g, 0); // FUN_0002329b
    unlock(g); // FUN_00067945
    if (g.w(0xf3de9) !== 0) g.setw(0xf3de9, 0); // FUN_00067a4c -> FUN_00067a1d
    if (writeSave(g, g.b(0x140ede), 0, esi)) {
      g.unsupported(0x8e3f3, 'save failed: delete, error box FUN_0008badc, FUN_0008f931');
      return false;
    }
    if (g.b(0x134469) !== 0) {
      snd.startSequence(g, 0); // FUN_00023224
      snd.fn231a8(g, 0, 0, 0xffffffff);
      if (g.d(0xd7969) !== 0) snd.fn231a8(g, 0, 1, g.d(0xd7969));
    }
    return false; // CLC: the menu closes
  }
}

function cancelDialog(g) { // 0x8e448: STC unless [0x10cdce]
  hotspots(g, 0x140850);
  return g.b(0x10cdce) === 0;
}

const s8 = (v) => (v << 24) >> 24;

// FUN_0008f2d1 / FUN_0008f2fd: Up / Down move the choice, the list follows
function slotUp(g) {
  if (g.b(0x140ede) === 0) return;
  g.setb(0x140ede, g.b(0x140ede) - 1);
  if (s8(g.b(0x140ede)) < s8(g.b(0x140edf)) && g.b(0x140edf) !== 0) g.setb(0x140edf, g.b(0x140edf) - 1);
}
function slotDown(g) {
  if (g.b(0x140ede) === 9) return;
  g.setb(0x140ede, g.b(0x140ede) + 1);
  if (!(s8(g.b(0x140ede)) < s8(g.b(0x140edf))) && s8(g.b(0x140edf)) < 6) g.setb(0x140edf, g.b(0x140edf) + 1);
}

// the save dialog's hot spot handlers (table 0x140bbc)
registerHotspot(0x8f2a3, (g) => { // list up
  g.setb(0x140f3a, 0xa);
  if (g.b(0x140edf) !== 0) g.setb(0x140edf, g.b(0x140edf) - 1);
});
registerHotspot(0x8f2ba, (g) => { // list down
  g.setb(0x140f3b, 0xa);
  if (g.b(0x140edf) !== 6) g.setb(0x140edf, g.b(0x140edf) + 1);
});
registerHotspot(0x8f6a7, (g) => { // scroll bar: (y - 0x5b - [0x140f76]) / 4, at most 6
  const ax = ((((g.w(0xf3cdd) - 0x5b) & 0xffff) - g.d(0x140f76)) & 0xffff) >>> 2;
  let al = ax & 0xff;
  if (s8(al) > 6) al = 6;
  g.setb(0x140edf, al);
  g.setb(0xfe97d, 0);
});
registerHotspot(0x8f35b, (g) => { // a slot: chosen, its name to edit
  const ax = (((g.w(0xf3cdd) - 0x52) & 0xffff) - g.d(0x140f76)) & 0xffff;
  const q = Math.floor(ax / 0xd);
  if (q > 0xff) return g.divideError(0x8f36d, 'save list: DIV BL');
  const al = (q + g.b(0x140edf)) & 0xff;
  g.setb(0x140ede, al);
  const i = al & 0xf;
  const esi = g.b(0x1c544c) !== 0 ? g.d(0x14115c + i * 4) : g.d(0x141134 + i * 4);
  g.m.copy(S(0x140cc8), esi, 0x10);
  g.setw(0x140f3d, 1);
  g.setb(0x140f70, 1);
});
registerHotspot(0x8f8a1, (g) => { // the name field: edit
  g.setw(0x140f3d, 1);
  g.setb(0x10d431, 1);
  g.setb(0x140f71, 0);
});

// --- the reader FUN_0001d1a1 ------------------------------------------------------------------

// FUN_0001d1a1 (AL slot, AH, ESI the 0x28-byte name buffer): true = CF (failed)
export function readSave(g, al, ah, esi) {
  screen.fn93df3(g);
  g.setb(0xfe974, 0);
  screen.fn485ad(g, 3);
  if (g.b(0xfe976) !== 0) { g.unsupported(0x1d1bc, 'reader: pointer save-under with the caller\'s AX'); return true; }
  pointerSaveUnder(g, 0, 0); // CALL [0xf433c]; nothing saved ([0xfe976] = 0), [0xfe974] = 0
  g.setb(0xfe976, 0);
  g.setb(0x11d98b, 0);
  const name = saveName(g, al, ah, (n) => g.d(0x11d9e4 + n * 4));
  g.setd(0x11d94c, 0xffffffff);
  const h = openFile(g, name, 0); // FUN_000118d7 (EDX = 0)
  g.setw(0xf3d8f, h & 0xffff);
  if (h & 0x8000) return failRead(g);
  g.setd(0x11d94c, g.w(0xf3d8f));
  for (const st of STEPS) {
    if (st[0] === 'pre') continue;
    if (st[0] === 'post') { relocate(g, st[1], 1); continue; }
    const [what, n, readerAt] = st;
    const b = dos(g).read(g.w(0xf3d8f), n); // FUN_0006e746
    g.m.set(blockAddr(g, what, esi, readerAt), b);
    g.setd(0xf3ff0, b.length);
    if (b.length !== n) return failRead(g);
  }
  // 0x1dcd5: the level's names and pictures, sprites, maps, palettes
  fn4ecd6(g);
  screen.callPtr(g, 0xf4334); // the block file / tile pictures
  resetSpriteCache(g); // FUN_00043b46
  loadSpriteGroup(g, 0); // FUN_0006a0b6
  loadGroupList(g, S(0xd5944)); // FUN_0006a2f3
  fn44db3(g); // FUN_00044db3
  screen.fn814bc(g);
  g.m.copy(S(0x1b3af0), S(0x1b37f0), 0x300);
  g.setd(0x11eab8, 0);
  if (sys.closeWatcom(g, g.d(0x11d94c)) !== 0) return failRead(g);
  loadLevelSprites(g, 0); // FUN_00069ee0 with EAX = 0 (TEST EAX,EAX after the close): record 0
  g.setb(0x1f21bc, 1);
  g.setb(0x10cdd5, 0xff);
  const words = [0xf3d1b, 0xf3d1f, 0xf3d23, 0xf3d27, 0xf3d1d, 0xf3d21, 0xf3d25, 0xf3d29];
  words.forEach((a, i) => g.setw(0x1dcce0 + i * 2, g.w(a)));
  screen.fn6ec4c(g);
  return false;
}
// FUN_0004ecd6: the level's 26-byte entry of the table 0x1352ca into 0x1d59d0
function fn4ecd6(g) {
  const k = (0x1a * g.m.u8(S(0xd2402) + ((0xf0 * g.b(0xf3d63)) & 0xffff))) & 0xffff;
  g.m.copy(S(0x1d59d0), S(0x1352ca) + k, 0x1a);
}

function failRead(g) { // 0x1ddbd
  if (g.d(0x11d94c) !== 0xffffffff) sys.closeWatcom(g, g.d(0x11d94c));
  if (g.b(0x10d40e) === 0) g.unsupported(0x1ddd5, 'saved game unreadable: message FUN_00044211');
  screen.fn6ec4c(g);
  return true;
}

// --- the load dialog FUN_0008dbeb ----------------------------------------------------------------

const loadText = (g) => confirmText(g, 0x141040, 0x1171c4, 0x1171e1, 0x1171e4, 0x1171e0); // FUN_0008e0a7

// FUN_0008df19: load slot AL? (an empty slot: no). Returns CF (true: load)
function* confirmLoad(g, al) {
  al &= 0xf;
  if (g.b(0x140eca + al) === 0xff) return noLoad(g);
  hotspots(g, 0x140c74);
  nameField(g);
  loadText(g);
  yield* swap(g, 0, g.w(0xf3cdb), 0x8df41, 0x8df47);
  nameField(g);
  loadText(g);
  const ok = yield* confirmLoop(g, 0x8e03b);
  if (ok) { // 0x8e071
    g.setb(0x140f1f, 0);
    g.setb(0x140f1e, 0);
    return true;
  }
  return noLoad(g);
}
function noLoad(g) { // 0x8e081
  hotspots(g, 0x140b18);
  g.setb(0x140f1f, 0);
  g.setb(0x140f1e, 0);
  return false;
}

// FUN_0008dbeb: returns CF (true: back to the menu); a game loaded closes the menu (CLC)
export function* loadDialog(g) {
  fn8fdca(g);
  g.setb(0x10cdce, 0);
  g.setw(0xf3db7, 0);
  g.setb(0x140f3c, 0);
  g.setb(0x10d4d3, 2);
  g.setb(0x1156a0, 0);
  saveSlots(g); // FUN_0008f8cd
  hotspots(g, 0x140b18);
  const first = fn92ff0(g);
  const al = first.cf ? 0 : first.eax & 0xff;
  g.setb(0x140ede, al);
  g.setb(0x140edf, al);
  fn8f827(g, g.b(0x140ede));
  let top = g.b(0x140ede);
  if (s8(top) < 4) top = 0;
  else if (s8(top) > 6) top = 6;
  g.setb(0x140edf, top);
  g.setb(0x140f1e, 0);
  g.setb(0x140f1f, 0);
  for (;;) {
    // 0x8dc76
    const k = inkey(g);
    g.setb(0x140f47, k === null ? 0 : k & 0xff);
    g.setb(0x140f48, k === null ? 0 : (k >> 8) & 0xff);
    g.setb(0x10cde5, 0);
    dialogFrame(g, 0x48, 0x29, 0x18cd);
    IMPL.get(0x82629)(g); // fly_fade
    slotList(g);
    nameField(g); // inline at 0x8dcab, the same as FUN_0008e1af
    const ch = g.b(0x140f47);
    if (g.b(0x10d4d3) !== 0) { g.setb(0x10d4d3, g.b(0x10d4d3) - 1); continue; } // no wait
    if (ch === 0x1b) return cancelLoad(g);
    let ok = ch === 0x0d;
    if (!ok) {
      if (ch === 0x71) {
        g.setb(0x10d4d1, 0);
        if (yield* confirmQuit(g)) { // 0x8df0c: CLC
          g.setb(0x10d4d1, 1);
          hotspots(g, 0x140850);
          return false;
        }
      }
      hotspots(g, 0x140b18);
      if (g.b(0x140f48) === 0x48) usedSlotUp(g); // FUN_0008f418
      else if (g.b(0x140f48) === 0x50) usedSlotDown(g); // FUN_0008f484
      IMPL.get(0x69ae3)(g); // check_hotspots
      yield* swap(g, 0, g.w(0xf3cdb), 0x8dd79, 0x8dd7f);
      if (g.b(0x10cdce) !== 0) return cancelLoad(g);
      if (done(g, 0x140f1e)) return cancelLoad(g);
      ok = done(g, 0x140f1f);
    }
    if (!ok) continue;
    // 0x8ddbd
    g.setb(0x140f1f, 0);
    g.setb(0x13898f, g.b(0x140ede));
    if (g.b(0x13898e) === 2) return false;
    const yes = yield* confirmLoad(g, g.b(0x140ede));
    g.m.w16((g.d(0xf4158) + S(0xc00f0)) >>> 0, 0); // the key word
    if (!yes) continue;
    yield* loadInGame(g);
    return false;
  }
}

function cancelLoad(g) { // 0x8def5: STC unless [0x10cdce]
  hotspots(g, 0x140850);
  return g.b(0x10cdce) === 0;
}

// 0x8ddf7: the level is replaced by the saved game: music off, fade out, VGA, the loading
// picture (FUN_000892cf with [0x1d633c]), the reader, sound, the level's palettes, SVGA again
function* loadInGame(g) {
  snd.stopSequence(g, 0); // FUN_0002329b with EAX = 0
  yield* screen.fn825e4Frames(g, 0x300);
  const svga = g.b(0xff352);
  if (svga !== 0) screen.fn81c84(g);
  g.setb(0x1d633c, 1);
  levelTeardown(g); // FUN_000892cf
  g.setb(0x1d633c, 0);
  const slot = g.b(0x140ede);
  readSave(g, slot, 0, g.d(0x141134 + slot * 4)); // CF not tested
  snd.stopSequences(g); // FUN_000232ed
  snd.fn229b5(g);
  snd.releaseSequences(g); // FUN_0002302f
  snd.releaseSamples(g); // FUN_0002223e
  snd.loadEffects(g); // FUN_000457ab
  if (g.b(0x134469) !== 0) {
    snd.startMusic(g, 0); // FUN_000457cf
    snd.stopMusic(g); // FUN_0004587a
    if (g.d(0xd7969) !== 0) snd.fn231a8(g, 0, 1, g.d(0xd7969));
  }
  screen.fn82682(g);
  if (svga !== 0) toSvga(g); // FUN_00081dbe
  fn8a7d0(g);
  closePanelIfOpen(g); // FUN_00026940
  unlock(g); // FUN_00067945
  if (g.w(0xf3de9) !== 0) g.setw(0xf3de9, 0); // FUN_00067a4c -> FUN_00067a1d
  fn18d40(g);
  screen.fn85a18(g);
  fn2d70e(g);
  fn35678(g);
  fn356a1(g);
  fn3581c(g);
  fn368b8(g);
  screen.fn8259c(g, S(0x1b3af0), 0x100);
  screen.fn2c4d0(g, S(0x1b37f0));
  screen.fn5f74e(g);
}

// FUN_0008a7d0: the view moved by (0xa0, 0x64) when the saved game's video mode ([0x1c543a], the
// reader's copy of [0xff352]) differs from the current one: SVGA (the game was saved in VGA): minus,
// VGA: plus, then clamped by FUN_000671f0 [oracle: poke viewswitch-*, at the call]
export function fn8a7d0(g) {
  const al = g.b(0xff352);
  if (g.b(0x1c543a) === al) return;
  cover(al !== 0 ? 'save:viewToSvga' : 'save:viewToVga');
  const d = al !== 0 ? -1 : 1;
  const [ax, bx] = fn671f0(g, (g.w(0xf3f60) + d * 0xa0) & 0xffff, (g.w(0xf3f64) + d * 0x64) & 0xffff);
  g.setw(0xf3f60, ax);
  g.setw(0xf3f64, bx);
}

// FUN_000671f0: the view start (AX, BX) kept inside the map for the current mode's view size: negative values become 0, the right / bottom edge by the map's size [0xf3d17] / [0xf3d19]
// minus the view (0x220 x [0xf412c] - 0x20 in SVGA, 0x110 x 0xb8 in VGA); [0x13529b] / [0x13529d] receive the result
function fn671f0(g, ax, bx) {
  const s16 = (v) => (v << 16) >> 16;
  g.setw(0x13529b, ax);
  g.setw(0x13529d, bx);
  if (s16(ax) < 0) { ax = 0; cover('save:clampXmin'); }
  if (s16(bx) < 0) { bx = 0; cover('save:clampYmin'); }
  if (g.b(0xff352) !== 0) {
    if (!(s16((g.w(0xf3d17) - ax) & 0xffff) > 0x220)) { ax = (g.w(0xf3d17) - 0x220) & 0xffff; cover('save:clampXmax'); }
    g.setw(0x13529b, ax);
    const dx = (g.d(0xf412c) - 0x20) & 0xffff;
    if (!(s16((g.w(0xf3d19) - bx) & 0xffff) > s16(dx))) { bx = (g.w(0xf3d19) - g.d(0xf412c) - 0x20) & 0xffff; cover('save:clampYmax'); }
    g.setw(0x13529d, bx);
  } else {
    if (!(s16((g.w(0xf3d17) - ax) & 0xffff) > 0x110)) { ax = (g.w(0xf3d17) - 0x110) & 0xffff; cover('save:clampXmax'); }
    g.setw(0x13529b, ax);
    if (!(s16((g.w(0xf3d19) - bx) & 0xffff) >= 0xb8)) { bx = (g.w(0xf3d19) - 0xb8) & 0xffff; cover('save:clampYmax'); }
    g.setw(0x13529d, bx);
  }
  return [g.w(0x13529b), g.w(0x13529d)];
}

// FUN_0008f418 / FUN_0008f484: Up / Down to the previous / next used slot (none: unchanged
// choice, the list's top restored)
function usedSlotUp(g) {
  const al0 = g.b(0x140edf), bl0 = g.b(0x140ede);
  if (g.b(0x140f6c) !== 0 || g.b(0x140ede) === 0) return;
  for (;;) {
    g.setb(0x140ede, g.b(0x140ede) - 1);
    if (g.b(0x140eca + g.b(0x140ede)) !== 0xff) break;
    if (g.b(0x140ede) === 0) { g.setb(0x140edf, al0); g.setb(0x140ede, al0); return; } // 0x8f477: AL both
  }
  if (s8(g.b(0x140ede)) < s8(g.b(0x140edf)) && g.b(0x140edf) !== 0) g.setb(0x140edf, g.b(0x140edf) - 1);
  void bl0;
}
function usedSlotDown(g) {
  const al0 = g.b(0x140edf), bl0 = g.b(0x140ede);
  if (g.b(0x140f6c) !== 0 || g.b(0x140ede) === 9) return;
  for (;;) {
    g.setb(0x140ede, g.b(0x140ede) + 1);
    if (g.b(0x140eca + g.b(0x140ede)) !== 0xff) break;
    if (g.b(0x140ede) === 9) { g.setb(0x140edf, al0); g.setb(0x140ede, bl0); return; } // 0x8f4e3
  }
  if (!(s8(g.b(0x140ede)) < s8(g.b(0x140edf))) && s8(g.b(0x140edf)) < 6) g.setb(0x140edf, g.b(0x140edf) + 1);
}

// the load list's hot spot (table 0x140b18): a used slot is chosen
registerHotspot(0x8f6dc, (g) => {
  const row = () => {
    const ax = ((g.w(0xf3cdd) - g.d(0x140f76)) & 0xffff) - 0x52 & 0xffff; // SUB EAX,[..]; SUB AX,0x52
    const q = Math.floor(ax / 0xd);
    if (q > 0xff) return g.divideError(0x8f6f7, 'load list: DIV BL');
    return (q + g.b(0x140edf)) & 0x3f;
  };
  if (g.b(0x1c544c) !== 0) {
    const al = row();
    if (al === null) return;
    if (al > 9 || g.b(0x140eca + al) === 0xff) return;
    g.setb(0x140ede, al);
    g.m.copy(S(0x140cc8), g.d(0x14115c + (al & 0xf) * 4), 0x10); // FUN_0008f888
  }
  const al = row();
  if (al === null) return;
  if (al <= 9 && g.b(0x140eca + al) === 0xff) return;
  g.setb(0x140ede, al);
  fn8f827(g, al);
});

// 0x143ab (level start with [0x13898e]: Load Game in the front end): the saved game of slot
// [0x13898f] read over the level just loaded, the HUD, radar and palettes set up, the level's
// sound and music again; [0x13898e] = 0 (then 0x14462)
function savedGameStart(g) {
  const slot = g.b(0x13898f);
  readSave(g, slot, 0, g.d(0x141134 + slot * 4)); // CF not tested
  fn18d40(g);
  screen.fn85a18(g);
  fn2d70e(g);
  fn35678(g);
  fn356a1(g);
  fn3581c(g);
  fn368b8(g);
  screen.fn8259c(g, S(0x1b3af0), 0x100);
  screen.fn2c4d0(g, S(0x1b37f0));
  screen.fn5f74e(g);
  snd.stopSequence(g, 0); // FUN_0002329b
  snd.loadEffects(g); // FUN_000457ab
  snd.startMusic(g, 0); // FUN_000457cf
  if (g.b(0x134469) !== 0) {
    snd.stopMusic(g); // FUN_0004587a
    if (g.d(0xd7969) !== 0) snd.fn231a8(g, 0, 1, g.d(0xd7969));
  }
  g.setb(0x13898e, 0);
}
register(0x143ab, savedGameStart);
