// Level initialisation: ZED.EXE FUN_0005637a (start a level: load its files) and the code from
// 0x56018 to the main-loop head 0x14741 (set up the level state, spawn the starting forces).
// Static addresses in comments; see docs/evidence/level-init.md for the call classification.
import { S } from './memory.js';
import { loadFile, levelDir, fileExists, allocTemp, freeTemp } from './files.js';
import { EXT as X } from './level-ext.js';
import { drive } from './flow.js';
export { startLevel, startLevelFrames } from './levelstart.js';

const b8 = (v) => v & 0xff;
// MOVSB from static to static
const copyS = (g, dst, src, n) => g.m.copy(S(dst), S(src), n);
// MUL byte ptr [0xf3d63] with EAX = 0xf0: 16-bit product, the level's LEVELS.DAT record offset
const levelRec = (g) => (0xf0 * g.b(0xf3d63)) & 0xffff;

// FUN_0005637a, single-player path. Returns at the point where the original jumps to 0x56018.
// Frame-stepped (src/game/flow.js): the loading screen yields per retrace of its fades; loadLevel drives it.
export function* loadLevelFrames(g) {
  copyLevelNames(g);
  g.setb(0xff31e, 1);
  if (g.b(0xfe91e) !== 0) {
    g.unsupported(0x5638f, 'multiplayer level start (FUN_00054810)');
    return;
  }
  g.setb(0x13d771, 1);
  yield* loadLevelFiles(g);
  g.setb(0x13d771, 0);
  rosterInit(g, 0xfe98b);
  // CALL 0x56448 is a bare RET in single player
  fortPositions(g);
  cpuPlayersInit(g);
  rosterClasses(g);
  freeTemp(g);
}

export const loadLevel = (g) => drive(loadLevelFrames(g));

// FUN_0004ec28: copy the level's file names from its LEVELS.DAT record (13 bytes each)
function copyLevelNames(g) {
  const rec = 0xd2394 + levelRec(g);
  for (const [off, dst] of [[0x14, 0x107c14], [0x21, 0x107c2c], [0x2e, 0x107d35], [0x3b, 0x107d4f],
    [0x48, 0x107d42], [0x61, 0x107d5c], [0x6f, 0x107d69], [0x84, 0x107d76], [0x91, 0x107d8f]]) {
    copyS(g, dst, rec + off, 0xd);
  }
  // FUN_0004ecd6: the level's 26-byte entry of the table at 0x1352ca
  const k = (0x1a * g.b(0xd2402 + levelRec(g))) & 0xffff;
  copyS(g, 0x1d59d0, 0x1352ca + k, 0x1a);
}

// FUN_0004e93b
function* loadLevelFiles(g) {
  levelDir(g);
  yield* X.loadingScreenFrames(g); // FUN_00088eb2
  loadCpuPlayers(g);
  loadRobots(g);
  loadMap(g);
  g.setd(0x1c4bf2, 0); // FUN_0004e987
  g.setd(0x1c4bf2, checksum(g, 0xf6910, 0x4000));
  g.setd(0x1c4bf2, g.d(0x1c4bf2) + checksum(g, 0xfa910, 0x4000));
  levelDir(g); loadFile(g, S(0x107d5c), S(0xd5364), 4); // FUN_0004ebe1 objects
  g.setd(0x1c4bfa, 0); g.setd(0x1c4bfa, checksum(g, 0xd5364, 0x5dc)); // FUN_0004e9c8
  loadFile(g, S(0x107d69), S(0x143418), 3); // FUN_0004eb7c multiply
  g.setd(0x1c4c0e, 0); g.setd(0x1c4c0e, checksum(g, 0x143418, 0x14368c - 0x143418)); // FUN_0004e9ee
  g.m.fill(S(0x17c0d8), 0x578 * 2, 0xff); // FUN_0004eb9a: FUN_0004e749, then buildings
  levelDir(g); loadFile(g, S(0x107d76), S(0x17c0d8), 4);
  g.setd(0x1c4bf6, 0); g.setd(0x1c4bf6, checksum(g, 0x17c0d8, 0xaf0)); // FUN_0004ea16
  levelDir(g); loadFile(g, S(0x107d8f), S(0xff3d4), 4); // FUN_0004ebc0 bridges
  g.setd(0x1c4c0a, 0); g.setd(0x1c4c0a, checksum(g, 0xff3d4, 0x138)); // FUN_0004ea3c
  loadShadowTables(g);
}

// FUN_0004903f: CRC-16 with the table at 0x13499c (network sync checksums); returns DX
export function checksum(g, a, n) { return checksumLive(g, S(a), n); }
export function checksumLive(g, p, n) {
  let dx = 0;
  const m = g.m;
  n &= 0xffff;
  do {
    const al = (m.u8(p++) ^ dx) & 0xff;
    dx = ((dx >> 8) ^ g.w(0x13499c + al * 2)) & 0xffff;
    n = (n - 1) & 0xffff;
  } while (n !== 0);
  return dx;
}

// FUN_0004e8f2
function loadCpuPlayers(g) {
  copyLevelNames(g);
  levelDir(g);
  if ((fileExists(g, S(0x107d35), 4) & 0xffff) === 0xffff) return false;
  g.setb(0x17e730, 0x32);
  g.setb(0xff31e, 1);
  loadFile(g, S(0x107d35), S(0x17de88), 4);
  return true;
}

// FUN_00056622: ROBOTS.DAT into the heap block at [0xf3f94]
function loadRobots(g) {
  const base = g.d(0xf3f94);
  g.m.fill(base, 0x186a * 4, 0);
  loadFile(g, S(0x107c2c), base, 3);
  g.setb(0xff36c, 1);
  g.setd(0x1c4c02, checksumLive(g, base, 0x61a8)); // FUN_00046a3d
  languagePatch(g);
}

// FUN_00094148: in-memory text patches for languages 2..5 (none for language 1)
function languagePatch(g) {
  const lang = g.b(0x10d44b);
  if (lang !== 1 && lang >= 2 && lang <= 5) g.unsupported(0x94151, `language ${lang} text patch`);
}

// FUN_0007257c: the level map (LEVELnn.MAP) through a temporary buffer
export function loadMap(g) {
  const buf = allocTemp(g, 0x1052);
  levelDir(g);
  loadFile(g, S(0x107c14), buf, 4);
  const m = g.m;
  let esi = buf + 1;
  const ver = m.s8(buf);
  if (ver !== -9) {
    g.unsupported(0x725b4, `map version byte 0x${(ver & 0xff).toString(16)}`);
    return;
  }
  // 0x725df: version <= 0xfd (signed): FUN_0004e791
  m.fill(S(0xd09cc), 0x154 * 2, 0xff);
  // version <= 0xfc: 0x7260f; version <= 0xfb: FUN_00072651
  //   version <= 0xfa: FUN_00072696 (0x1a00 bytes to [0xf40a8])
  m.copy(g.d(0xf40a8), esi, 0x1a00); esi += 0x1a00;
  //   version <= 0xf9: 0xac8 bytes to 0x17aa58
  m.copy(S(0x17aa58), esi, 0xac8); esi += 0xac8;
  // 0x2a8 bytes to 0xd09cc
  m.copy(S(0xd09cc), esi, 0x2a8); esi += 0x2a8;
  // 0x725b9: FUN_000726a6 (MOVSD up to 0xfe910), skip 0x1e0, FUN_0007262f
  m.copy(S(0xf68f0), esi, 0xfe910 - 0xf68f0); esi += 0xfe910 - 0xf68f0;
  esi += 0x1e0;
  m.copy(g.d(0xf40a8), esi, 0x3300); // version <= 0xf7
  freeTemp(g);
  fortPositions(g);
  levelCallback(g);
}

// CALL dword ptr [0xf430c]: the radar image builder of the current video mode
export function levelCallback(g) {
  const target = g.d(0xf430c) - 0x20f000;
  if (target === 0x5b809) return radarImage(g);
  g.unsupported(0x725d8, `CALL [0xf430c] -> 0x${target.toString(16)}`);
}

// FUN_0005b809: 4 radar images (one per 2-cell x phase) from map plane 1 at [0xf4098]
function radarImage(g) {
  const m = g.m;
  let edi = g.d(0xf4098);
  for (let ebp = 0; ebp < 4; ebp++) {
    let esi = S(0xfa910) + ebp * 2;
    const w = g.w(0xf690c) & 0xfff0;
    let bl = w & 0xff;
    let cx = ((w * g.w(0xf690e)) & 0xffff) >> 4;
    bl >>= 3;
    let dh = bl;
    const dl = bl;
    do {
      const ah = m.u8(esi) & 0x7f;
      let al = m.u8(esi + 1) & 0x7f;
      esi += 2;
      const b0 = m.u8(esi + 0x7e) & 0x7f; // BL
      const b1 = m.u8(esi + 0x7f) & 0x7f; // BH
      const is = (v, a, b) => v === a || v === b;
      let pick; // 'al' | 'ah' | 'bl' | 'bh'
      if (is(al, 0x18, 0x19)) pick = 'al';
      else if (is(ah, 0x18, 0x19)) pick = 'ah';
      else if (is(b0, 0x18, 0x19)) pick = 'bl';
      else if (is(b1, 0x18, 0x19)) pick = 'bh';
      else if (al === 0xb) pick = 'al';
      else if (ah === 0xb) pick = 'ah';
      else if (b0 === 0xb) pick = 'bl';
      else if (al === ah || al === b0 || al === b1) pick = 'al';
      else if (ah === b0 || ah === b1) pick = 'ah';
      else if (b0 === b1) pick = 'bl';
      else pick = 'ah';
      al = pick === 'al' ? al : pick === 'ah' ? ah : pick === 'bl' ? b0 : b1;
      m.w8(edi++, g.b(0x1073a6 + al));
      dh = (dh - 1) & 0xff;
      if (dh === 0) {
        esi = (esi - dl * 8 + 0x100) >>> 0;
        dh = dl;
      }
      esi += 6;
      cx = (cx - 1) & 0xffff;
    } while (cx !== 0);
  }
}

// FUN_0004ea62: shadow tables vshwing0..3.dat and hshwing0..3.dat (0x500 bytes each)
function loadShadowTables(g) {
  g.setb(0x1352b7, 0x30);
  for (const [i, dst] of [0x107fd8, 0x1084d8, 0x1089d8, 0x108ed8].entries()) {
    if (i) g.setb(0x1352b7, g.b(0x1352b7) + 1);
    loadFile(g, S(0x1352b0), S(dst), 3);
  }
  g.setb(0x1352c4, 0x30);
  for (const [i, dst] of [0x1093d8, 0x1098d8, 0x109dd8, 0x10a2d8].entries()) {
    if (i) g.setb(0x1352c4, g.b(0x1352c4) + 1);
    loadFile(g, S(0x1352bd), S(dst), 3);
  }
}

// FUN_00056423: roster at EDI = 0xff * 0x78, then the level's 12 starting entries
function rosterInit(g, edi) {
  g.m.fill(S(edi), 0x78, 0xff);
  copyS(g, edi, 0xd23e9 + levelRec(g), 0xc);
}

// FUN_0004e104: fort (start) positions: the first marker cell 0xee (with plane-1 bit 7) in
// the first 0x4000 map bytes is team 1's fort, the first one from 0xf8910 team 0's; also the
// level's 9-aligned values from its LEVELS.DAT record (+0x7c, +0x80).
export function fortPositions(g) {
  const m = g.m;
  g.setw(0xf3d1b, 0x230);
  g.setw(0xf3d1d, 0x80);
  g.setw(0xf3d1f, 0x230);
  g.setw(0xf3d21, 0x4e0);
  const div9 = (v) => { // XOR EDX,EDX; DIV BX(9); MUL BX: AX only
    const q = Math.floor((v & 0xffff) / 9);
    return (q * 9) & 0xffff;
  };
  let ax = div9(g.d(0xd2410 + levelRec(g)));
  for (const a of [0xf3d2b, 0xf3d2d, 0xf3d33, 0xf3d35, 0xf3d37, 0xf3d39]) g.setw(a, ax);
  ax = div9(g.d(0xd2414 + levelRec(g)));
  g.setw(0xf3d2f, ax);
  g.setw(0xf3d31, ax);
  if (g.b(0xfe91e) !== 0 && g.b(0x13c97c) >= 2 && g.sb(0xf3d7f) > 2) {
    g.unsupported(0x4e268, 'multiplayer fort positions (3-4 players)');
    return;
  }
  const cellXY = (esi) => { // FUN_0004e48e: ESI is one past the cell
    const ofs = (esi - 0xf6911) & 0xffff;
    return [((ofs % 0x80) << 4) & 0xffff, ((Math.floor(ofs / 0x80) & 0xff) << 4) & 0xffff];
  };
  const marker = (esi) => g.b(esi - 1) === 0xee && (g.b(esi + 0x3fff) & 0x80) !== 0;
  let esi = 0xf6910;
  let ecx = 0x4000;
  let second = false;
  for (; ecx !== 0; ecx--) {
    esi++;
    if (!marker(esi)) continue;
    if (g.b(esi + 0x4204) === 0x15) {
      g.setb(esi + 0x4384, 0x15); g.setb(esi + 0x4383, 0x15);
      g.setb(esi + 0x4483, 0x3f); g.setb(esi + 0x4484, 0x3f);
    }
    const [x, y] = cellXY(esi);
    g.setw(0xf3d1b, x);
    g.setw(0xf3d1d, y);
    esi += 0x680;
    ecx = (ecx - 0x680) | 0;
    if (ecx < 0) return;
    second = true;
    break;
  }
  if (!second) { esi = 0xf8910; ecx = 0x2000; }
  for (; ecx !== 0; ecx--) {
    esi++;
    if (!marker(esi)) continue;
    if (g.b(esi + 0x4204) === 0x14) { g.setb(esi + 0x4083, 0x3e); g.setb(esi + 0x4084, 0x3e); }
    const [x, y] = cellXY(esi);
    g.setw(0xf3d1f, x);
    g.setw(0xf3d21, y);
    return;
  }
}

const cpuPlayersInit = (g) => X.cpuPlayersInitLoad(g); // FUN_0009bd3a

// FUN_00056518: per roster entry (240) the class byte at 0xfea7b (highest class-descriptor
// byte +1 among the entry's 21 type slots), clear +0x78/+0xf0, the 5-byte stat record at
// 0xfed4b and, for class 2, the member count at 0xfec5b
export function rosterClasses(g) {
  let esi = 0xfe98b;
  let edi = 0xfea7b;
  for (let ecx = 0xf0; ecx > 0; ecx--) {
    let al = g.b(esi++);
    if (al !== 0xff) {
      g.setw(0x139f80, (al * 0x52) & 0xffff);
      const r = bestClass(g);
      if (!r) return;
      // FUN_00056560
      const rec = 0xfed4b + (edi - 0xfea7b) * 5;
      const ebp = r.ebp;
      g.setb(rec, r.bl);
      g.setb(rec + 1, (g.m.u16(ebp + 2) >> 3) & 0xff);
      g.setb(rec + 2, g.m.u8(ebp + 4));
      g.setb(rec + 3, g.m.u8(ebp + 5));
      g.setb(rec + 4, g.m.u8(ebp + 0x20));
      al = r.bl;
    }
    g.setb(edi++, al);
    g.setb(edi + 0x77, 0);
    g.setb(edi + 0xef, 0);
    if (al === 2) memberCount(g, edi);
  }
}

// FUN_000565c3: BL = highest descriptor byte +1 (signed compare) over the type record's 21
// slots, EBP = that descriptor (ROBOTS.DAT: types at +0x4650 (0x52 bytes), entries of 0x2c,
// class descriptors of 0x2a at +0x55f0)
function bestClass(g) {
  const base = g.d(0xf3f94);
  let esi = (g.w(0x139f80) + base + 0x466c) >>> 0;
  let bl = 0xff;
  let ebp = null;
  if (g.m.u8(esi - 0x1c) === 0) {
    g.unsupported(0x565e1, 'roster type with empty name: EBP keeps a stale value');
    return null;
  }
  for (let ecx = 0x15; ecx > 0; ecx--, esi += 2) {
    const t = g.m.u16(esi);
    if (t === 0xffff) continue;
    const e = (((0x2c * t) & 0xffff) + base) >>> 0;
    const c = g.m.u8(e + 0x22);
    if (c === 0xff) continue;
    const d = ((((c * 0x2a) & 0xffff) + 0x55f0) & 0xffff) + base;
    const al = g.m.u8(d + 1);
    if (((bl << 24) >> 24) > ((al << 24) >> 24)) continue;
    bl = al;
    ebp = d >>> 0;
  }
  if (ebp === null) {
    g.unsupported(0x56621, 'no class descriptor found: EBP keeps a stale value');
    return null;
  }
  return { bl, ebp };
}

// FUN_00056588: number of used type slots (of 21) for a class-2 entry
function memberCount(g, edi) {
  let esi = (g.w(0x139f80) + g.d(0xf3f94) + 0x466c) >>> 0;
  let bl = 0;
  for (let i = 0; i < 0x15; i++, esi += 2) if (g.m.u16(esi) !== 0xffff) bl = (bl + 1) & 0xff;
  g.setb(edi - 0xfea7c + 0xfec5b, bl);
}

