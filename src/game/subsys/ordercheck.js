// Is the target of an attack / position order (+0x5a = 2, 5; group +0x3a = 2, 5, 0xc) still
// valid? FUN_0007b492 (the unit's own order words +0x50 / +0x52 / +0x54) and FUN_0007b546 (the
// group's words +0x2c / +0x2e / +0x30), called from FUN_0007b3b5 (walk.js orderDone).
// Static addresses in comments; untranslated branches stop with g.unsupported.
import { S } from '../memory.js';
import { setGroupOrderWord } from '../spawn.js';
import { groupSum78d2a } from './control.js';
import { aimPointSearch } from './turretpos.js';
import { cover } from '../cover.js';

const UNITS = S(0x162e54);
const GROUPS = S(0x1857a4);
const s16 = (v) => (v << 16) >> 16;

// FUN_0002ac6c: CF when (ax, bx) lies in a box record of 0xff3d4 whose +0xf bit 1 is CLEAR
// (FUN_0002acb0 wants it set); signed 16-bit compares, inclusive
export function boxRecordPlain(g, ax, bx) {
  return boxRecordPlainAt(g, ax, bx) !== null;
}

// the same with the record (ESI at the STC return of FUN_0002ac6c) or null
export function boxRecordPlainAt(g, ax, bx) {
  const m = g.m;
  for (let n = 0, esi = S(0xff3d4); n < 0xc; n++, esi += 0x1a) {
    if (m.u16(esi) === 0xffff) continue;
    if (m.u8(esi + 0xf) & 2) continue;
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

// FUN_00049557 (PUSHAD; [0x11d6e4] = the record on a hit): CF when (ax, bx) is within an object
// record of 0x1b188c (200 of 0x28 bytes, word +0 >= 0) whose type record (+4) has +0x12 bit 4,
// at or beyond its top-left corner and within the corner shifted by -(((+0x12 + 1) & 3) << 3)
export function objectBox(g, ax, bx) {
  const m = g.m;
  for (let n = 0, esi = S(0x1b188c); n < 0xc8; n++, esi += 0x28) {
    if (s16(m.u16(esi)) < 0) continue;
    const edi = m.u32(esi + 4);
    if (!(m.u8(edi + 0x12) & 0x10)) continue;
    if (s16(ax) < s16(m.u16(esi))) continue;
    if (s16(bx) < s16(m.u16(esi + 2))) continue;
    const dx = -(((m.u8(edi + 0x12) + 1) & 3) << 3);
    if (s16((dx + ax) & 0xffff) > s16(m.u16(esi))) continue;
    if (s16((dx + bx) & 0xffff) > s16(m.u16(esi + 2))) continue;
    g.setd(0x11d6e4, esi);
    return true;
  }
  return false;
}

// FUN_00019e97 (EBP = the unit): the movement class byte AL of the map point (ax, bx); stores
// the plane-0 / plane-1 cells and the class in 0x11d6ba / 0x1d59c5 / 0x11d64c
export function terrainClass(g, ebp, ax, bx) {
  const m = g.m;
  const esi = S(0xf6910) + ((ax & 0xffff) >>> 4) + (bx & 0xfff0) * 8;
  g.setb(0x11d6ba, m.u8(esi));
  const c1 = m.u8(esi + 0x4000);
  g.setb(0x1d59c5, c1);
  const eax = c1 & 0x7f;
  g.setd(0x11d64c, eax);
  if (m.u8(ebp + 0x79) === 0xf) return m.u8(S(groupSum78d2a(g, ebp) !== 0 ? 0x10729a : 0x107214) + eax);
  if (m.u8(ebp + 0x30) === 0x26) return m.u8(S(0x107257) + eax);
  if (m.u8(ebp + 0x30) === 0x20 && m.u8(ebp + 0x8b) === 0xf) return m.u8(S(0x107214) + eax);
  return m.u8(S(0x1071d1) + eax);
}

// FUN_00073324 for units other than robots: the unit the order words (+0x50 / +0x52) aim at.
// Returns {cf, esi} (esi as the original leaves it: the group record when its leader is gone)
export function targetUnit(g, ebp) {
  const m = g.m;
  let ax = m.u16(ebp + 0x50);
  let esi;
  if (ax & 0x8000) {
    ax = (-ax) & 0xffff;
    esi = GROUPS + ((((ax & 0xff) - 1) & 0xff) * 0x48 & 0xffff);
    const al = m.u8(esi + 0x13);
    if (al === 0xff) return { cf: true, esi };
    esi = UNITS + ((al * 0xb8) & 0xffff);
  } else {
    if (ax === 0xd80) return { cf: true, esi: null };
    esi = UNITS + (((ax & 0xff) * 0xb8) & 0xffff);
  }
  if (!(m.u8(esi + 0x31) & 4)) return { cf: true, esi };
  if ((m.u8(esi + 0x31) & 3) === (m.u8(ebp + 0x31) & 3)) return { cf: true, esi };
  if (m.u8(esi + 0xa5) !== 0) return { cf: true, esi };
  return { cf: false, esi };
}

const team = (g, u) => g.m.u8(u + 0x31) & 3;

// FUN_0007b492: CF = the order stays (target valid); CLC otherwise, the order word +0x5a
// cleared on the 0x7b53e exits
export function attackOrderStays(g, ebp) {
  const m = g.m;
  const clear = () => { m.w16(ebp + 0x5a, 0); return false; };
  const k = m.u8(ebp + 0x79);
  const w50 = m.u16(ebp + 0x50);
  const w52 = m.u16(ebp + 0x52);
  const w54 = m.u16(ebp + 0x54);
  if (k === 1 || k === 2) {
    if (w50 === 0xfb2e) { // a group: alive (+0x12) and of another team than its leader
      const grp = GROUPS + w52;
      if (m.u8(grp + 0x12) === 0) return clear();
      const ld = UNITS + ((0xb8 * m.u8(grp + 0x13)) & 0xffff);
      return team(g, ebp) === team(g, ld) ? clear() : true;
    }
    if (w50 === 0xef1f) { // a unit
      const u = UNITS + w52;
      if (!(m.u8(u + 0x31) & 4)) return clear();
      return team(g, ebp) === team(g, u) ? clear() : true;
    }
    return terrainClass(g, ebp, w52, w54) === 0 ? clear() : false;
  }
  if (w50 !== 0xd80) {
    const t = targetUnit(g, ebp);
    if (t.esi === null) { g.unsupported(0x7b4a7, 'FUN_00073324 without a target: ESI is the caller\'s'); return false; }
    g.setd(0xf4134, t.esi);
    return t.cf ? clear() : true;
  }
  // 0x7b4bb: a position
  if (boxRecordPlain(g, w52, w54)) return true;
  if (objectBox(g, w52, w54)) return true;
  return terrainClass(g, ebp, w52, w54) === 0 ? clear() : true;
}

// FUN_0007b546 (EBX = the group [0xf3f84]): CF = the group's order stays; else the group's
// order is complete: +0xb1 bit 0 cleared, the order word (FUN_00069da3), group +0x3a = 0
export function groupOrderStays(g, ebp) {
  const m = g.m;
  const ebx = g.d(0xf3f84);
  const complete = () => {
    m.w8(ebp + 0xb1, m.u8(ebp + 0xb1) & 0xfe);
    setGroupOrderWord(g, ebp);
    m.w8(ebx + 0x3a, 0);
    return false;
  };
  const k = m.u8(ebp + 0x79);
  const w50 = m.u16(ebx + 0x2c);
  const w52 = m.u16(ebx + 0x2e);
  const w54 = m.u16(ebx + 0x30);
  if (k === 1 || k === 2) {
    if (w50 === 0xfb2e) {
      const grp = GROUPS + w52;
      if (m.u8(grp + 0x12) === 0) return complete();
      const ld = UNITS + ((0xb8 * m.u8(grp + 0x13)) & 0xffff);
      return team(g, ebp) === team(g, ld) ? complete() : true;
    }
    if (w50 === 0xef1f) {
      const u = UNITS + w52;
      if (!(m.u8(u + 0x31) & 4)) return complete();
      return team(g, ebp) === team(g, u) ? complete() : true;
    }
    // 0x7b602: FUN_0007509f for the position (AX, BX) = the group order's words +0x2e / +0x30 (EBX pushed and restored): CF = an aim point was found: the order stays
    cover('ordercheck:groupPosition');
    return aimPointSearch(g, ebp, w52, w54) ? true : complete();
  }
  if (w50 !== 0xd80) {
    const o50 = m.u32(ebp + 0x50); // the unit's words are replaced for the call and restored
    m.w16(ebp + 0x50, w50);
    m.w16(ebp + 0x52, w52);
    const t = targetUnit(g, ebp);
    m.w32(ebp + 0x50, o50);
    if (t.esi === null) { g.unsupported(0x7b57b, 'FUN_00073324 without a target: ESI is the caller\'s'); return false; }
    g.setd(0xf4134, t.esi);
    if (t.cf) return complete();
    return team(g, ebp) === team(g, t.esi) ? complete() : true;
  }
  // 0x7b59e: a position
  if (boxRecordPlain(g, w52, w54)) return true;
  if (objectBox(g, w52, w54)) return true;
  const cell = S(0xf6910) + (w52 >>> 4) + (w54 & 0xfff0) * 8;
  const cls = m.u8(cell + 0x4000) & 0x7f;
  let al;
  if (cls === 0x17) al = 1;
  else if (k === 0xf) al = m.u8(S(0x107214) + cls);
  else al = m.u8(S(0x1071d1) + cls);
  return al === 0 ? complete() : true;
}
