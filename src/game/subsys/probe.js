// Map probes of the pointer decision tree (a leaf module: it imports only the memory layout, so it can
// be used from anywhere in the import graph without cycles) [static: local/le/zed.asm].
import { S } from '../memory.js';

const s16 = (v) => (v << 16) >> 16;

// FUN_00028baf: a building of type 0 (alive, +0x22 = 0) whose door box holds the map point: { cl: its
// owner & 7, ax, bx: the door position } or null. Memory: 0xf3e93/5 = the point, 0xf3e97 = the +0x38
// byte of the last record examined (the owner on a hit), 0xf4154 = the record on a hit.
export function buildingDoorAt(g, px, py) {
  const m = g.m;
  g.setw(0xf3e93, px);
  g.setw(0xf3e95, py);
  for (let i = 0; i < 0x23; i++) {
    const a = S(0x17c0d8) + i * 0x50;
    if (m.u8(a + 4) !== 0) continue;
    if (m.u16(a + 0x1c) === 0) continue;
    if (m.u32(a + 0x22) !== 0) continue;
    g.setw(0xf3e97, m.u8(a + 0x38));
    const si = m.u16(a);
    if (s16(si) > s16(g.w(0xf3e93))) continue;
    const di = (m.u16(a + 2) + g.w(0xf3e97)) & 0xffff;
    if (s16(di) > s16(g.w(0xf3e95))) continue;
    const ax = ((m.u8(S(0xd6120) + 0x30) << 4) + si) & 0xffff;
    const bx = (g.w(0xf3e97) + 0x20 + m.u16(a + 2)) & 0xffff;
    if (s16(ax) < s16(g.w(0xf3e93))) continue;
    if (s16(bx) < s16(g.w(0xf3e95))) continue;
    g.setd(0xf4154, a);
    const cl = m.u8(m.u32(a + 0x1e) + 8) & 7;
    g.setw(0xf3e97, cl);
    const te = S(0xd6120) + ((0x4a * m.u8(a + 4)) & 0xffff);
    const x = (((m.u8(te + 0x30) << 3) - 8) + m.u16(a)) & 0xffff;
    const y = (((m.u8(te + 0x31) << 3) - 8) + m.u16(a + 2)) & 0xffff;
    return { cl, ax: x, bx: y };
  }
  return null;
}

// FUN_00069141 (with 0x10cc47 = 1: FUN_00045481 is not called): the cell class at the point; a fort
// entrance class (0x14 / 0x15 / 0x3c / 0x3d) stores it in 0x1396e0 and gives CF, else 0x1396e0 = 0xff
export function fortEntranceAt(g, ax, bx) {
  const esi = S(0xf6910) + ((ax & 0xffff) >>> 4) + (bx & 0xfff0) * 8; // FUN_0005f36d
  const bl = g.m.u8(esi + 0x4000) & 0x7f;
  if (bl === 0x14 || bl === 0x15 || bl === 0x3c || bl === 0x3d) {
    g.setb(0x1396e0, bl);
    if (bl === 0x15 && g.b(0x10cc47) === 0) g.unsupported(0x691b9, 'fort entrance 0x15 with 0x10cc47 = 0 (FUN_00045481)');
    return true;
  }
  g.setb(0x1396e0, 0xff);
  return false;
}

// FUN_0001258c (single player): CF = the point (ax, bx) is inside a fort rectangle (0xa0 square at
// 0xf3d1b: [0x10d43e] = 0, or at 0xf3d1f: [0x10d43d] = 0). Both rectangles read BX from the x word
// (the original loads 0xf3d1b / 0xf3d1f twice) [static].
export function fortRectBlocks(g, ax, bx) {
  const inside = (c) => {
    const x = g.w(c), y = g.w(c);
    return ax >= x && ax <= x + 0xa0 && bx >= y && bx <= y + 0xa0;
  };
  if (inside(0xf3d1b)) return g.b(0x10d43e) === 0;
  if (inside(0xf3d1f)) return g.b(0x10d43d) === 0;
  if (g.b(0xfe91e) !== 0) g.unsupported(0x125fc, 'multiplayer fort rectangles (FUN_0001258c)');
  return false;
}

// FUN_0002acb0: the record (12 of 0x1a bytes at 0xff3d4, +0xf bit 1 set) whose box holds the point
export function boxRecordAt(g, ax, bx) {
  const m = g.m;
  for (let n = 0, esi = S(0xff3d4); n < 0xc; n++, esi += 0x1a) {
    if (m.u16(esi) === 0xffff) continue;
    if (!(m.u8(esi + 0xf) & 2)) continue;
    let dx = m.u16(esi);
    if (s16(ax) < s16(dx)) continue;
    dx = (dx + m.u16(esi + 4)) & 0xffff;
    if (s16(ax) > s16(dx)) continue;
    dx = m.u16(esi + 2);
    if (s16(bx) < s16(dx)) continue;
    dx = (dx + m.u16(esi + 6)) & 0xffff;
    if (s16(bx) > s16(dx)) continue;
    return esi;
  }
  return null;
}

// FUN_0005885a (CF = out of range): the point (0xf3e93, 0xf3e95) farther from the unit than its weapon
// range: (dx^2 + dy^2) against (range * 8)^2, range = byte +5 of the record [+8] for vehicles and guns
// (+1 unless a kind 0x20 with a range), else +0x71 [static]
export function outOfRange(g, ebp) {
  const m = g.m;
  const tx = g.w(0xf3e93), ty = g.w(0xf3e95);
  const sq = (v) => Math.imul(s16(v), s16(v)) >>> 0;
  const ecx = (sq((m.u16(ebp + 0x2c) + 0xc - tx) & 0xffff) + sq((m.u16(ebp + 0x2e) + 8 - ty) & 0xffff)) >>> 0;
  let al = m.u8(ebp + 0x71);
  const cls = m.u8(ebp + 0x79);
  if (cls === 1 || cls === 2) {
    al = m.u8(m.u32(ebp + 8) + 5);
    if (!(m.u8(ebp + 0x30) === 0x20 && al !== 0)) al = (al + 1) & 0xff;
  }
  const r = (al << 3) & 0xffff;
  return ecx > Math.imul(s16(r), s16(r)) >>> 0;
}

// FUN_000754da (PUSHAD / POPAD; CF = a hit, then [0xf4134] = the record): the first of the object records (200 of 0x28 bytes at
// 0x1b188c, word +0 not 0xffff) whose type is one of the seven object types of the table below (static type-record addresses)
// and whose box (the record's position .. + 0x10 both ways, signed compares, inclusive) holds one of five sample points of the
// square [(ax, bx), (ax + size, bx + size)] (FUN_00029011: the four corners, then the middle); size = [0x1078be], 0x10 without it.
// The probe is kept in 0x11f0b0 / 0x11f0b4 / 0x11f0b8 / 0x11f0bc [static]
const NEAR_TYPES = [0xd607c, 0xd6095, 0xd60e0, 0xd60f9, 0xd6063, 0xd60ae, 0xd60c7];
export function objectNear(g, ax, bx) {
  const m = g.m;
  ax &= 0xffff;
  bx &= 0xffff;
  g.setd(0x11f0b0, ax);
  g.setd(0x11f0b4, bx);
  const size = g.b(0x1078be) !== 0 ? g.b(0x1078be) : 0x10;
  g.setd(0x11f0b8, size);
  g.setd(0x11f0bc, size);
  const pts = [[ax, bx], [ax + size, bx], [ax, bx + size], [ax + size, bx + size], [(size >>> 1) + ax, (size >>> 1) + bx]];
  for (let n = 0, esi = S(0x1b188c); n < 0xc8; n++, esi += 0x28) {
    if (m.u16(esi) === 0xffff) continue;
    if (!NEAR_TYPES.some((t) => m.u32(esi + 4) === S(t))) continue;
    const x0 = m.u16(esi), y0 = m.u16(esi + 2);
    if (pts.some(([px, py]) => px >= x0 && px <= x0 + 0x10 && py >= y0 && py <= y0 + 0x10)) {
      g.setd(0xf4134, esi);
      return esi;
    }
  }
  return null;
}
