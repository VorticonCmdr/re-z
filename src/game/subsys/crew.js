// A crew leaving its vehicle or gun (the unit order 0xd, FUN_0007b6a8), and the probes the pointer uses to tell whether it can
// (FUN_00063d3f). Static addresses in comments [static; oracle where the tests say so].
import { S } from '../memory.js';
import { cover } from '../cover.js';
import { cellsBlocked } from './takeover.js';
import { wreckUnit } from './damage.js';
import { objectAt } from './orders.js';

const OBJECTS = 0x1b188c; // 200 object records of 0x28 bytes
const TYPES = 0xd5974; // object type records of 0x19 bytes

// FUN_0005f36d: the plane-0 cell of the map point (EAX, EBX)
export const cellOf = (ax, bx) => S(0xf6910) + ((ax & 0xffff) >>> 4) + (bx & 0xfff0) * 8;

// FUN_000609e3: CF = one of the 2 x 2 plane-1 cells around ((ax + 7) & ~0xf, (bx + 7) & ~0xf) has a flag in table 0x10ceae
export function flaggedGround(g, ax, bx) {
  const m = g.m;
  const x = ((ax + 7) & 0xffff) & 0xfff0, y = ((bx + 7) & 0xffff) & 0xfff0;
  const c = cellOf(x, y) + 0x4000;
  return [0, 1, 0x80, 0x81].some((o) => m.u8(S(0x10ceae) + (m.u8(c + o) & 0x7f)) !== 0);
}

// FUN_00028a00 with EBP = -1 (the first object hit ends it): CF = an object record whose box (+0x14 / +0x15 of its type record, both
// not 0 / the width 0 skips it) holds one of the five points of the 32 x 32 square at (ax, bx) (FUN_00029011: the corners and the
// middle). The square goes to 0x11f0b0.., the hit's type index to 0x115770 (-1 without a hit) [static]
export function objectsOverSquare(g, ax, bx) {
  const m = g.m;
  g.setd(0x11f0b0, ax);
  g.setd(0x11f0b4, bx);
  g.setd(0x11f0b8, 0x20);
  g.setd(0x11f0bc, 0x20);
  g.setd(0x115770, 0xffffffff);
  const pts = [[ax, bx], [ax + 0x20, bx], [ax, bx + 0x20], [ax + 0x20, bx + 0x20], [ax + 0x10, bx + 0x10]];
  for (let n = 0, esi = S(OBJECTS); n < 0xc8; n++, esi += 0x28) {
    if (m.u16(esi) === 0xffff) continue;
    const x = m.u16(esi), y = m.u16(esi + 2);
    const rec = m.u32(esi + 4);
    const w = m.u8(rec + 0x14);
    if (w === 0) continue;
    const x2 = x + w, y2 = y + m.u8(rec + 0x15);
    if (!pts.some(([px, py]) => px >= x && px <= x2 && py >= y && py <= y2)) continue;
    g.setd(0x115770, Math.floor(((rec - S(TYPES)) & 0xffff) / 0x19) & 0xff);
    return true;
  }
  return false;
}

// FUN_00063d3f (EBP = the unit): CF = the unit cannot step out of where it is: flagged ground under it, or none of the eight
// directions (from its facing +0x39 on) has free cells (FUN_00063f27) with no object over the 32 x 32 square at its position
export function cannotLeave(g, ebp) {
  const m = g.m;
  const ax = m.u16(ebp + 0x2c), bx = m.u16(ebp + 0x2e);
  if (flaggedGround(g, ax, bx)) { cover('crew:flagged'); return true; }
  const cell = cellOf(ax, bx);
  let bl = m.u8(ebp + 0x39);
  for (let cl = 8; cl > 0; cl--) {
    const at = (cell + m.u32(S(0x1391d4) + bl * 4)) >>> 0;
    if (!cellsBlocked(g, at, bl) && !objectsOverSquare(g, ax, bx)) {
      cover('crew:canLeave');
      return false;
    }
    bl = (bl + 1) & 7;
  }
  cover('crew:cannotLeave');
  return true;
}

const UNITS = S(0x162e54);
const GROUPS = S(0x1857a4);

// FUN_00063df6 (EBP = the unit that steps out, ESI = the plane-0 cell under it): the vehicle becomes a remains object again
// (FUN_00060c5b with [0x13c941] = 1: no debris), the unit its crew soldier (type +0x8a, class +0x8b, +0x71 from the stat record's
// byte +0x27); the object's side +0x21 = 5 * the facing, and the group's members (the leader first) step out one after the other
// around the object in state 0x40, facing the other way (+0x3c = 5, 11, 17, ... the frame countdown)
function leaveObject(g, ebp, cell) {
  const m = g.m;
  const al0 = m.u8(m.u32(ebp + 8) + 0x27);
  g.setb(0x13c941, 1);
  g.setd(0x1dc964, cell);
  const r = wreckUnit(g, ebp);
  g.setb(0x13c941, 0);
  if (!r.ok) return;
  const esi = r.esi;
  m.w8(ebp + 0x71, al0);
  m.w8(ebp + 4, (al0 * 2) & 0xff);
  m.w8(ebp + 0x30, m.u8(ebp + 0x8a));
  const k = m.u8(ebp + 0x8b);
  m.w8(ebp + 0x79, k);
  m.w8(ebp + 0x9d, k);
  const face = m.u8(ebp + 0x39);
  m.w8(esi + 0x21, (face + ((face << 2) & 0xff)) & 0xff);
  const dl = ((face << 2) & 0xff) >> 2;
  if (dl === 7 || dl === 1 || dl === 0) {
    m.w8(esi + 0x12, 0);
    m.w8(esi + 0x22, 1);
  }
  const dh = dl ^ 4;
  const grp = GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  m.w32(grp + 0x34, esi);
  let ch = 5;
  for (let i = 0; i < 0x15; i++) {
    const idx = m.u8(grp + 0x13 + i);
    if (idx === 0xff) continue;
    const e = UNITS + ((0xb8 * idx) & 0xffff);
    m.w8(e + 0x3c, ch);
    ch = (ch + 6) & 0xff;
    m.w8(e + 0x35, 0x40);
    m.w8(e + 0x39, dh);
    m.w8(e + 0x32, 0);
    m.w8(e + 0x87, m.u8(e + 0x87) & 0xe7);
    m.w16(e + 0x2c, (m.u16(esi) + g.w(0x1391b4 + dh * 4)) & 0xffff);
    m.w16(e + 0x2e, (m.u16(esi + 2) + g.w(0x1391b6 + dh * 4)) & 0xffff);
  }
  cover('crew:leaveObject');
}

// FUN_00063da5 (EBP = the unit): the crew steps out towards the first of the eight directions (from the facing on) whose cells are free
// (FUN_00063f27) and with no object record at the unit's position (FUN_000291d1); CF = none
export function stepOut(g, ebp) {
  const m = g.m;
  const ax = m.u16(ebp + 0x2c), bx = m.u16(ebp + 0x2e);
  const cell = cellOf(ax, bx);
  let bl = m.u8(ebp + 0x39);
  for (let cl = 8; cl > 0; cl--) {
    const at = (cell + m.u32(S(0x1391d4) + bl * 4)) >>> 0;
    if (!cellsBlocked(g, at, bl) && objectAt(g, ax, bx, null, false) === null) {
      m.w8(ebp + 0x39, bl);
      leaveObject(g, ebp, cell);
      return false;
    }
    bl = (bl + 1) & 7;
  }
  cover('crew:noExit');
  return true;
}

// FUN_00076d7b: the first of the 32 group templates (0x52 bytes at [0xf3f94] + 0x4650) that is used (+0x4a, +0, word +0x1c not -1)
// and whose soldier class record (0x2a bytes at [0xf3f94] + 0x55f0, by the byte +0x22 of the 0x2c-byte record [+0x1c] names) has +1 = 0;
// after 32 templates the last used one counts too, a last one that is unused gives CF. Returns {cf, eax = the template, ebx = the class}
function findTemplate(g) {
  const m = g.m;
  const base = g.d(0xf3f94);
  g.setd(0xf4138, 0);
  let ecx = 0x20;
  for (;;) {
    g.setd(0xf4138, g.d(0xf4138) + 1);
    const t = (((0x52 * g.b(0xf4138)) & 0xffff) + base + 0x4650) >>> 0;
    g.setd(0xf413c, t);
    if (m.u8(t + 0x4a) !== 0 && m.u8(t) !== 0 && m.u16(t + 0x1c) !== 0xffff) {
      const rec = (((0x2c * m.u8(t + 0x1c)) & 0xffff) + base) >>> 0;
      const cls = (((0x2a * m.u8(rec + 0x22)) & 0xffff) + base + 0x55f0) >>> 0;
      if (m.u8(cls + 1) === 0 || --ecx === 0) return { cf: false, eax: t, ebx: cls };
    } else if (--ecx === 0) return { cf: true, eax: 0, ebx: 0 };
  }
}

// FUN_00076cca (EBP = a gun unit): its group gets back the template it had before the soldiers took the gun ([group + 4] copied to
// [group]; without one the first suitable template of FUN_00076d7b is stored there, the class values +0x63 / +0x71 / +0x75 / +0x76
// and the types +0x8a = 4 / +0x8b = 0 set, and the step runs again), the gun unit becomes the gun object again
// (FUN_00060c5b with [0x13c941] = 1); CF = the gun is in a state that cannot be left (the table byte 0x10) or no template
export function gunLeaves(g, ebp) {
  const m = g.m;
  for (;;) {
    const grp = GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
    if (m.u32(grp + 4) !== 0) {
      if ((m.u8(m.u32(ebp + 0x10)) & 0x7f) === 0x10) return true; // 0x76d3b
      m.w32(grp, m.u32(grp + 4));
      const rec = m.u32(ebp + 8);
      g.setd(0xf4138, rec);
      g.setb(0x13c941, 1);
      wreckUnit(g, ebp);
      g.setb(0x13c941, 0);
      const edi = m.u32(ebp + 8);
      if (edi !== 0xffffffff) m.w8(ebp + 4, (m.u8(edi + 5) << 1) & 0xff);
      const old = g.d(0xf4138);
      m.w8(ebp + 0x75, m.u8(old + 0x29));
      m.w8(ebp + 0x76, m.u8(old + 0x2a));
      m.w8(ebp + 0x78, 0);
      cover('crew:gunLeaves');
      return false;
    }
    const t = findTemplate(g); // 0x76d3d
    if (t.cf) return true;
    m.w32(grp + 4, t.eax);
    m.w8(ebp + 0x8a, 4);
    m.w8(ebp + 0x8b, 0);
    m.w8(ebp + 0x63, m.u8(t.ebx + 0x20));
    m.w8(ebp + 0x71, (m.u16(t.ebx + 2) >> 3) & 0xff);
    m.w8(ebp + 0x75, m.u8(t.ebx + 0x22));
    m.w8(ebp + 0x76, m.u8(t.ebx + 0x23));
    cover('crew:template');
  }
}

// FUN_0007ad8a (PUSHAD / POPAD): the gun crew's soldier is back: the gun lets go (FUN_00076cca) unless its table byte is 0x10, then
// the unit's position moves down 10, the type is the saved +0x8a (a soldier gets its +4 from +0x71), the class +0x8b
export function gunCrewBack(g, ebp) {
  const m = g.m;
  if ((m.u8(m.u32(ebp + 0x10)) & 0x7f) === 0x10) return;
  gunLeaves(g, ebp);
  m.w16(ebp + 0x2e, (m.u16(ebp + 0x2e) + 0xa) & 0xffff);
  m.w8(ebp + 0x30, m.u8(ebp + 0x8a));
  if (m.u8(ebp + 0x30) === 4) m.w8(ebp + 4, (m.u8(ebp + 0x71) * 2) & 0xff);
  const k = m.u8(ebp + 0x8b);
  m.w8(ebp + 0x79, k);
  m.w8(ebp + 0x9d, k);
  m.w8(ebp + 0x88, 0xff);
}
