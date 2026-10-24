// Unit state handlers 2 (walking, FUN_00078f98) and 7 (walking back to the formation spot,
// FUN_000763c7), with the line steppers (table 0x139320), the terrain check callback
// ([0xf3fd8] = 0x63517) and the arrival / blocked continuations. Static addresses in comments.
import { enemyInRange, memberEngage, nearestMember } from './engage.js';
import { orderTarget } from './cpuorders.js';
import { attackOrderStays, groupOrderStays } from './ordercheck.js';
import { isLiveEnemy } from './vehicles.js';
import { S } from '../memory.js';
import { rand } from '../core.js';
import { findEnemyObject, findEnemyUnit } from './targeting.js';
import { parkVehicle, advancePath, followPath, startMove, regroup, clearMode89, leaveSlot, formationSpot, newWaypoint, dropChains, dropSecondary } from './movement.js';
import { randRange, buildingAt } from './unitsprites.js';
import { roll02 } from './states.js';
import { enterObject, followUnit } from './board.js';
import { takeObject, walkEndedAtJob } from './takeover.js';
import { gatherArrived, joinArrived } from './idle.js';
import { setGroupOrderWord } from '../spawn.js';
import { issueCommand, stopPending, stopUnit } from './orders.js';

const s8 = (v) => (v << 24) >> 24;
const w16 = (v) => v & 0xffff;
const CODE = 0x20f000; // live - static for obj1 (stored code pointers are live)
const UNIT = 0xb8;

// ---------------------------------------------------------------------------------------
// FUN_00064174: while facing 3/4/5 (resp. 7/0/1), a unit whose terrain table +0x1c is one
// of the 15 base tables uses the variant 0x154 (resp. 0x2a8) bytes further. Every key of
// the first chain is also in the second, so the fall-through of the first chain into the
// second (0x642cf -> 0x642f9) never matches. Returns CF: set by the second chain (0x64407),
// i.e. for facings 7/0/1 and for 3/4/5 without a match; the robot callback 0x788d9 uses it.
const MASK_KEYS = [0x1066b6, 0x1066fa, 0x10673e, 0x106782, 0x1067c6, 0x105f96, 0x105fda, 0x10601e,
  0x106062, 0x1060a6, 0x106d50, 0x106d94, 0x106dd8, 0x106e1c, 0x106e60];
export function remapTerrainTable(g, ebp) {
  const m = g.m;
  const dir = m.u8(ebp + 0x39);
  let delta;
  if (dir === 4 || dir === 3 || dir === 5) delta = 0x154;
  else if (dir === 7 || dir === 0 || dir === 1) delta = 0x2a8;
  else return false;
  const t = m.u32(ebp + 0x1c);
  const hit = MASK_KEYS.some((k) => S(k) === t);
  if (hit) m.w32(ebp + 0x1c, t + delta);
  return delta === 0x2a8 || !hit;
}

// FUN_00063571 and the edge checks 0x79c92.. : test the map cells (plane 1, 0xfa910) the
// unit entered after moving (dl, dh) pixels, through the terrain table EBX (XLAT on
// cell & 0x7f; negative = blocked). Returns {cf, cl}: cl bit 0 = blocked in x, bit 1 in y;
// [0xf40d8]/[0xf40dc] = the blocking cell (live) per axis. Single-axis hits snap +0x2c /
// +0x2e to the cell edge; the diagonal variants restore both.
function cellCheck(g, ebp, dl, dh) {
  const m = g.m;
  const st = { cl: 0 };
  g.setd(0xf40d8, 0);
  g.setd(0xf40dc, 0);
  const tbl = m.u32(ebp + 0x1c);
  const x = () => g.b(0xf3dbb);
  const y = () => g.b(0xf3dbd);
  const xl = (edi) => m.u8((tbl + (m.u8(edi) & 0x7f)) >>> 0);
  const hitY = (edi) => { // 0x79cb7
    if (!(dh & 0x80)) {
      m.w16(ebp + 0x2e, m.u16(ebp + 0x2e) + 8);
      m.w8(ebp + 0x2e, m.u8(ebp + 0x2e) & 0xf0);
    } else m.w8(ebp + 0x2e, (m.u8(ebp + 0x2e) & 0xf0) | 8);
    st.cl |= 2;
    g.setd(0xf40dc, edi);
    return true;
  };
  const yNext = (edi) => { // 0x79ca4
    if (!(x() & 0xf)) return false;
    edi++;
    if (xl(edi) === 0) return false;
    return hitY(edi);
  };
  const up = (edi) => { // FUN_00079c92
    if (y() & 8) return false;
    if (xl(edi) & 0x80) return hitY(edi);
    return yNext(edi);
  };
  const down = (edi) => { // FUN_00079cdc
    if (y() & 8) return false;
    if (!(y() & 7)) return false;
    edi += 0x80;
    if (xl(edi) & 0x80) return hitY(edi);
    return yNext(edi);
  };
  const hitX = (edi) => { // 0x79d3c
    if (!(dl & 0x80)) m.w16(ebp + 0x2c, m.u16(ebp + 0x2c) + 8);
    m.w8(ebp + 0x2c, m.u8(ebp + 0x2c) & 0xf0);
    st.cl |= 1;
    g.setd(0xf40d8, edi);
    return true;
  };
  const xNext = (edi) => { // 0x79d24
    if (!(y() & 0xf)) return false;
    edi += 0x80;
    if (xl(edi) === 0) return false;
    return hitX(edi);
  };
  const right = (edi) => { // FUN_00079cff
    if (x() & 8) return false;
    if (!(x() & 7)) return false;
    edi++;
    if (!(y() & 8) && (xl(edi) & 0x80)) return hitX(edi);
    return xNext(edi);
  };
  const left = (edi) => { // FUN_00079d55
    if (!(x() & 8)) return false;
    if (!(y() & 8) && (xl(edi) & 0x80)) return hitX(edi);
    return xNext(edi);
  };
  const diag = (edi, fx, fy) => { // 0x79d76 / 0x79d9a / 0x79dbe / 0x79de2
    const sx = m.u16(ebp + 0x2c);
    const sy = m.u16(ebp + 0x2e);
    fx(edi);
    fy(edi);
    m.w16(ebp + 0x2e, sy);
    m.w16(ebp + 0x2c, sx);
    return st.cl !== 0;
  };
  const edi = S(0xfa910) + (g.w(0xf3dbb) >> 4) + (((g.w(0xf3dbd) & 0xfff0) << 3) & 0xffff);
  let cf;
  if (dl === 0) cf = dh === 0 ? false : (dh & 0x80) ? up(edi) : down(edi);
  else if (!(dl & 0x80)) cf = dh === 0 ? right(edi) : (dh & 0x80) ? diag(edi, right, up) : diag(edi, right, down);
  else cf = dh === 0 ? left(edi) : (dh & 0x80) ? diag(edi, left, up) : diag(edi, left, down);
  return { cf, cl: st.cl };
}

// 0x63517 (callback [0xf3fd8] of the steppers): terrain check with the unit's own height
// class (+0x61) and its neighbours 0x2d/0x35/0x36/0x37 temporarily passable. They are set
// back to 0xff (not to their previous values), as the original does. FUN_00056cb5 is a
// constant CLC, so its failure branch 0x635eb is unreachable.
function terrainCheck(g, ebp, dl, dh) {
  const m = g.m;
  g.setb(0xff359, 0);
  g.setb(0x138afd, 0);
  const saved = m.u32(ebp + 0x1c);
  remapTerrainTable(g, ebp);
  const ebx = (m.u8(ebp + 0x61) + m.u32(ebp + 0x1c)) >>> 0;
  const OFFS = [0, 0x2d, 0x35, 0x36, 0x37];
  for (const o of OFFS) m.w8(ebx + o, 0);
  const r = cellCheck(g, ebp, dl, dh);
  for (const o of OFFS) m.w8(ebx + o, 0xff);
  m.w32(ebp + 0x1c, saved);
  return r;
}

// FUN_000789d4: the robot variant of the cell check (a 2x2-cell footprint; the caller has
// moved the position 7/8 pixels up-left). Edge tests FUN_00078a46 (up), 0x78a98 (down),
// FUN_00078ac5 (right), 0x78b48 (left); the diagonals test x then y and restore +0x2c/+0x2e.
// Returns {cf, cl} like cellCheck.
function robotCellCheck(g, ebp, dl, dh) {
  const m = g.m;
  const st = { cl: 0 };
  g.setd(0xf40d8, 0);
  g.setd(0xf40dc, 0);
  const tbl = m.u32(ebp + 0x1c);
  const x = () => g.b(0xf3dbb);
  const y = () => g.b(0xf3dbd);
  const xl = (edi) => m.u8((tbl + (m.u8(edi) & 0x7f)) >>> 0); // XLAT (AL only)
  const hitY = (edi) => { // 0x78a75
    if (!(dh & 0x80)) {
      m.w16(ebp + 0x2e, m.u16(ebp + 0x2e) + 8);
      m.w8(ebp + 0x2e, m.u8(ebp + 0x2e) & 0xf0);
    } else m.w8(ebp + 0x2e, (m.u8(ebp + 0x2e) & 0xf0) | 8);
    st.cl |= 2;
    g.setd(0xf40dc, edi);
    return true;
  };
  const yThird = (edi) => { // 0x78a62
    if (!(x() & 0xf)) return false;
    edi++;
    if (xl(edi) === 0) return false;
    return hitY(edi);
  };
  const up = (edi) => { // FUN_00078a46
    if (y() & 8) return false;
    if (xl(edi) & 0x80) return hitY(edi);
    edi++;
    if (xl(edi) & 0x80) return hitY(edi);
    return yThird(edi);
  };
  const down = (edi) => { // 0x78a98
    if (y() & 8) return false;
    if (!(y() & 7)) return false;
    edi += 0x100;
    if (xl(edi) & 0x80) return hitY(edi);
    edi++;
    if (xl(edi) & 0x80) return hitY(edi);
    return yThird(edi);
  };
  const hitX = (edi) => { // 0x78b2c
    if (!(dl & 0x80)) m.w16(ebp + 0x2c, m.u16(ebp + 0x2c) + 8);
    m.w8(ebp + 0x2c, m.u8(ebp + 0x2c) & 0xf0);
    st.cl |= 1;
    g.setd(0xf40d8, edi);
    return true;
  };
  const xThird = (edi) => { // 0x78b0c
    if (!(y() & 0xf)) return false;
    edi += 0x80;
    if (xl(edi) === 0) return false;
    return hitX(edi);
  };
  const side = (edi) => { // common tail of 0x78ac5 / 0x78b48 (EDI = the row-1 cell)
    if (xl(edi) & 0x80) return hitX(edi);
    if (!(y() & 8)) {
      if (xl(edi - 0x80) & 0x80) return hitX(edi - 0x80);
    }
    return xThird(edi);
  };
  const right = (edi) => { // FUN_00078ac5
    if (x() & 8) return false;
    if (!(x() & 7)) return false;
    return side(edi + 0x82);
  };
  const left = (edi) => { // 0x78b48
    if (!(x() & 8)) return false;
    return side(edi + 0x80);
  };
  const diag = (edi, fx, fy) => { // 0x78b84 / 0x78ba8 / 0x78bcc / 0x78bf0
    const sx = m.u16(ebp + 0x2c);
    const sy = m.u16(ebp + 0x2e);
    fx(edi);
    fy(edi);
    m.w16(ebp + 0x2e, sy);
    m.w16(ebp + 0x2c, sx);
    return st.cl !== 0;
  };
  const edi = S(0xfa910) + (g.w(0xf3dbb) >> 4) + (((g.w(0xf3dbd) & 0xfff0) << 3) & 0xffff);
  let cf;
  if (dl === 0) cf = dh === 0 ? false : (dh & 0x80) ? up(edi) : down(edi);
  else if (!(dl & 0x80)) cf = dh === 0 ? right(edi) : (dh & 0x80) ? diag(edi, right, up) : diag(edi, right, down);
  else cf = dh === 0 ? left(edi) : (dh & 0x80) ? diag(edi, left, up) : diag(edi, left, down);
  return { cf, cl: st.cl };
}

// 0x788d9 (callback [0xf3fd8] of robots, set by FUN_00057466): FUN_00064174 remaps +0x1c;
// with its CF the byte +0x42 of the (remapped) table +0x1c and of table +0x18 becomes 0 when
// the group has a move order (+0x3a = 1) into a type-0 building (FUN_00028cce), else 0xff;
// both are restored afterwards. The own class and 0x2d/0x35/0x36/0x37 are passable during the
// check (then set to 0xff, not restored). Without a block and [0x138afd] = 0, +0x65 = 0.
function robotTerrainCheck(g, ebp, dl, dh) {
  const m = g.m;
  g.setb(0xff359, 0);
  g.setb(0x138afd, 0);
  const saved1c = m.u32(ebp + 0x1c);
  const cf = remapTerrainTable(g, ebp);
  const t1 = m.u32(ebp + 0x1c);
  const v1 = m.u8(t1 + 0x42);
  const t2 = m.u32(ebp + 0x18);
  const v2 = m.u8(t2 + 0x42);
  if (cf) {
    const grp = S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
    let v = 0xff;
    if (m.u8(grp + 0x3a) === 1) {
      const r = buildingAt(g, m.u16(grp + 0x2c), m.u16(grp + 0x2e), false); // FUN_00028cce
      if (r && m.u8(g.d(0xf4154) + 4) === 0) v = 0;
    }
    m.w8(t1 + 0x42, v);
    m.w8(t2 + 0x42, v);
  }
  const ebx = (m.u8(ebp + 0x61) + m.u32(ebp + 0x1c)) >>> 0;
  const OFFS = [0, 0x2d, 0x35, 0x36, 0x37];
  for (const o of OFFS) m.w8(ebx + o, 0);
  g.setw(0xf3dbb, g.w(0xf3dbb) - 7);
  m.w16(ebp + 0x2c, m.u16(ebp + 0x2c) - 7);
  g.setw(0xf3dbd, g.w(0xf3dbd) - 8);
  m.w16(ebp + 0x2e, m.u16(ebp + 0x2e) - 8);
  const r = robotCellCheck(g, ebp, dl, dh);
  g.setw(0xf3dbb, g.w(0xf3dbb) + 7);
  m.w16(ebp + 0x2c, m.u16(ebp + 0x2c) + 7);
  g.setw(0xf3dbd, g.w(0xf3dbd) + 8);
  m.w16(ebp + 0x2e, m.u16(ebp + 0x2e) + 8);
  for (const o of OFFS) m.w8(ebx + o, 0xff);
  m.w8(t2 + 0x42, v2);
  m.w8(t1 + 0x42, v1);
  m.w32(ebp + 0x1c, saved1c);
  if (r.cf) return r;
  if (g.b(0x138afd) === 0) m.w8(ebp + 0x65, 0);
  return r;
}

function stepCallback(g, ebp, dl, dh) {
  const fn = g.d(0xf3fd8) - CODE;
  if (fn === 0x63517) return terrainCheck(g, ebp, dl, dh);
  if (fn === 0x788d9) return robotTerrainCheck(g, ebp, dl, dh);
  g.unsupported(fn, 'stepper callback [0xf3fd8]');
  return { cf: false, cl: 0 };
}

// FUN_00079e06 / 79e7b / 79ef0 / 79f65 (table 0x139320 by +0x7e = 0, 2, 4, 6): Bresenham
// steps along the major axis (x for 79e06/79ef0, y for the others), at most +0x60 pixels
// and the remaining +0x48. x is stepped by sx, y by the sign byte +0x40. The position is
// in [0xf3dbb]/[0xf3dbd] (the caller copies it back to +0x2c/+0x2e).
const STEPPERS = new Map([[0x79e06, [true, 1]], [0x79e7b, [false, 1]], [0x79ef0, [true, -1]], [0x79f65, [false, -1]]]);
function step(g, ebp, xMajor, sx) {
  const m = g.m;
  let bx = g.w(0xf3dbb);
  let y = g.w(0xf3dbd);
  const al = m.u8(ebp + 0x40);
  const ax = s8(al);
  let ecx = m.u16(ebp + 0x48);
  const lim = m.u8(ebp + 0x60);
  if (lim === 0) return;
  if (ecx > lim) ecx = lim;
  let di = m.u16(ebp + 0x4c);
  const si = m.u16(ebp + 0x4e);
  if (ecx === 0) { arrived(g, ebp); return; }
  const count = ecx;
  let dl = 0;
  let dh = 0;
  for (; ecx > 0; ecx--) {
    di = w16(di - si);
    const carry = (di & 0x8000) !== 0; // JNS not taken
    if (carry) di = w16(di + m.u16(ebp + 0x4a));
    if (xMajor) {
      if (carry) { y = w16(y + ax); dh = (dh + al) & 0xff; }
      bx = w16(bx + sx);
      dl = (dl + sx) & 0xff;
    } else {
      if (carry) { bx = w16(bx + sx); dl = (dl + sx) & 0xff; }
      y = w16(y + ax);
      dh = (dh + al) & 0xff;
    }
  }
  g.setw(0xf3dbd, y);
  m.w16(ebp + 0x4c, di);
  g.setw(0xf3dbb, bx);
  const r = stepCallback(g, ebp, dl, dh);
  if (r.cf) { blocked(g, ebp, count, r.cl, dl, dh); return; }
  m.w8(ebp + 0x64, 0);
  m.w16(ebp + 0x48, m.u16(ebp + 0x48) - count);
  if (m.u16(ebp + 0x48) === 0) arrived(g, ebp);
}

export function callStepper(g, ebp) {
  const kind = g.m.u8(ebp + 0x7e);
  if (kind & 1) {
    g.unsupported(0x7a2a9, `stepper with odd kind ${kind} (unaligned table read)`);
    return;
  }
  const fn = g.d(0x139320 + kind * 2) - CODE;
  const s = STEPPERS.get(fn);
  if (!s) { g.unsupported(fn, 'stepper (table 0x139320)'); return; }
  step(g, ebp, s[0], s[1]);
}

// FUN_0007a255: reload the step counter +0x3c from the speed table
function reloadCounter(g, ebp) {
  g.m.w8(ebp + 0x3c, g.b(0x107e4a + g.m.u8(ebp + 0x88)));
}

// +0x3c counts down; on underflow reload it and advance the walk frame +0x32 (0..3)
export function animate(g, ebp) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (!(c & 0x80)) return;
  reloadCounter(g, ebp);
  m.w8(ebp + 0x32, ((m.u8(ebp + 0x32) + 1) & 0xff) & 3);
}

// FUN_00078d78: 128-pixel sector byte +0x38
export function updateSector(g, ebp) {
  const m = g.m;
  const ax = m.u16(ebp + 0x2c) >> 7;
  const bx = m.u16(ebp + 0x2e) >> 7;
  m.w8(ebp + 0x38, (ax + (bx << 4)) & 0xff);
}

// ---------------------------------------------------------------------------------------
// FUN_00079855: end of the line (the walk counter +0x48 reached 0)
function arrived(g, ebp) {
  const m = g.m;
  const k = m.u8(ebp + 0x79);
  if (k === 2) return;
  g.setb(0xff379, 1);
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xbf);
  if (k === 1) { robotArrived(g, ebp); return; }
  m.w8(ebp + 0x35, 0);
  m.w16(ebp + 0x32, 0);
  m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) & 0xfb);
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xfb);
  if (m.u8(ebp + 0x5c) & 0x80) {
    const eax = g.d(0xf3f84);
    m.w8(eax + 9, m.u8(eax + 9) & 0xdf);
  }
  orderDone(g, ebp);
}

// 0x79896: a robot reached the end of its line: next waypoint (FUN_0007a395 AL != 0:
// FUN_0007a2d3), else it stops (stat slot +0x17 bit 0 cleared) and the order may be complete
function robotArrived(g, ebp) {
  const m = g.m;
  m.w16(ebp + 0x2c, g.w(0xf3dbb));
  m.w16(ebp + 0x2e, g.w(0xf3dbd));
  m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) & 0xbf);
  if (!(m.u8(ebp + 0x6f) & 1)) {
    if (advancePath(g, ebp).al !== 0) { followPath(g, ebp); return; }
  }
  if (m.u8(ebp + 0x5c) & 0x80) {
    const eax = g.d(0xf3f84);
    m.w8(eax + 9, m.u8(eax + 9) & 0xdf);
  }
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xfb);
  if (ebp === S(0x16dad4)) { m.w8(ebp + 0x31, m.u8(ebp + 0x31) | 0x40); return; }
  const edi = m.u32(ebp + 8);
  m.w8(edi + 0x17, m.u8(edi + 0x17) & 0xfe);
  if (m.u8(ebp + 0x6f) & 1) { parkVehicle(g, ebp); return; } // FUN_000571ac
  orderDone(g, ebp);
}

// FUN_0007b3b5: an order (+0x5a, sign = pending/active) may be complete; a leader then
// takes over the group's order (+0x3a).
export function orderDone(g, ebp) {
  const m = g.m;
  const ebx = g.d(0xf3f84);
  let al = m.u8(ebp + 0x5a);
  if (al & 0x80) al = (-al) & 0xff;
  let check = true;
  if (al === 1) {
    if (w16(m.u16(ebp + 0x2c) + 8) !== m.u16(ebp + 0x50) || w16(m.u16(ebp + 0x2e) + 8) !== m.u16(ebp + 0x52)) return;
    m.w8(ebp + 0x5a, 0);
  } else if (al === 5 || al === 2) {
    if (attackOrderStays(g, ebp)) return; // 0x7b40a: FUN_0007b492 (CF: the order stays)
  } else if (al === 0xc) {
    m.w8(ebp + 0x5a, 0);
    check = false;
  }
  if (!check) return;
  if (m.u8(ebp + 0x5c) !== 0xff || m.u8(ebp + 0x5d) === 0xff) return;
  const ga = m.u8(ebx + 0x3a);
  if (ga === 1) {
    if (w16(m.u16(ebp + 0x2c) + 8) === m.u16(ebx + 0x2c) && w16(m.u16(ebp + 0x2e) + 8) === m.u16(ebx + 0x2e)) {
      // 0x7b44e: the group's move is complete
      m.w8(ebp + 0xb1, m.u8(ebp + 0xb1) & 0xfe);
      setGroupOrderWord(g, ebp); // FUN_00069da3
      m.w8(ebx + 0x3a, 0);
      return;
    }
  } else if (ga === 5 || ga === 2 || ga === 0xc) {
    if (!groupOrderStays(g, ebp)) return; // 0x7b460: FUN_0007b546 (CLC: complete or gone)
  } else return;
  // 0x7b467: take the group's order
  if (m.u8(ebp + 0x79) === 2 && (ga === 5 || ga === 0xfb)) { // FUN_0007586c
    g.unsupported(0x7587c, 'vehicle order setup (FUN_00075882)');
    return;
  }
  m.w8(ebp + 0x5a, ga);
  m.w16(ebp + 0x50, m.u16(ebx + 0x2c));
  m.w16(ebp + 0x52, m.u16(ebx + 0x2e));
  m.w16(ebp + 0x54, m.u16(ebx + 0x30));
}

// 0x79901: the terrain check blocked the step (count = pixels stepped, cl = blocked axes)
function blocked(g, ebp, count, cl, dl, dh) {
  const m = g.m;
  g.setb(0xff379, 1);
  m.w8(ebp + 0x7b, m.u8(ebp + 0x7b) | 0x80);
  g.setb(0x13b990, 0xff);
  if (m.u8(ebp + 0x79) === 1) { robotBlocked(g, ebp); return; }
  animate(g, ebp);
  const r = stepUpDown(g, ebp, dl, dh);
  if (r.cf) {
    m.w8(ebp + 0x64, 0);
    return;
  }
  blockedStill(g, ebp, count, r.cl ?? cl);
}

// 0x79a35: a robot's step was blocked
function robotBlocked(g, ebp) {
  const m = g.m;
  if (ebp === S(0x16dad4)) { m.w8(ebp + 0x31, m.u8(ebp + 0x31) | 0x40); return; }
  if (m.u8(ebp + 0x62) & 0x40) {
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xbf);
    restorePos(g, ebp);
    arrived(g, ebp);
    return;
  }
  if (g.b(0xff372) === 0 && g.b(0xff359) !== 0) { // 0x79ad3
    restorePos(g, ebp);
    if (g.b(0x13b658) !== 0) { // 0x79af1: back off from the vehicle that blocks ([0xf4148] = its list record)
      const o = m.u32(g.d(0xf4148));
      const ax = w16(((m.u16(ebp + 0x2c) - m.u16(o + 0x2c)) << 1) + m.u16(ebp + 0x2c));
      const bx = w16(((m.u16(ebp + 0x2e) - m.u16(o + 0x2e)) << 1) + m.u16(ebp + 0x2e));
      newWaypoint(g, ebp, ax, bx, false); // FUN_00060829
      followPath(g, ebp); // FUN_0007a2d3
      m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) | 0x40);
    }
    return;
  }
  if (playerUnitBlocked(g, ebp)) { restorePos(g, ebp); return; } // FUN_00063190
  if (!robotSlide(g, ebp)) return; // 0x79a7b: CLC = slide along the obstacle (position kept)
  // 0x79a82: stop and ask for a path around the blocking cells
  restorePos(g, ebp);
  dropSecondary(g, ebp); // FUN_0007a356
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) | 0x40);
  const off = (p) => (p === 0 ? 0 : (p - S(0xfa910)) & 0xffff);
  m.w16(ebp + 0x56, off(g.d(0xf40d8)));
  m.w16(ebp + 0x58, off(g.d(0xf40dc)));
  if (ebp === S(0x16dad4)) return;
  const edi = m.u32(ebp + 8);
  m.w8(edi + 0x17, m.u8(edi + 0x17) | 2);
}

// FUN_0006340e: the cell at `ebx` (live, plane 1) or one of its neighbours -1, -0x7f, -0x80,
// -0x81 (each only above its lower bound) or +1 (below 0xfe90f) has class 0x42
function nearClass42(g, ebx) {
  const m = g.m;
  const is42 = (a) => (m.u8(a) & 0x7f) === 0x42;
  if (is42(ebx)) return true;
  if (ebx >= S(0xfa911)) {
    if (is42(ebx - 1)) return true;
    if (ebx >= S(0xfa98f)) {
      if (is42(ebx - 0x7f)) return true;
      if (ebx >= S(0xfa990)) {
        if (is42(ebx - 0x80)) return true;
        if (ebx >= S(0xfa991) && is42(ebx - 0x81)) return true;
      }
    }
  }
  return ebx < S(0xfe90f) && is42(ebx + 1);
}

// FUN_00063367: a blocked robot slides along the obstacle: not next to a class-0x42 cell,
// while the slide budget +0x65 lasts (set to 8, 16 for type 0x22, on the first block; the
// speed +0x60 is taken off on each further block until it is used up, signed), keeping the
// snapped coordinate of each blocked axis; an enemy vehicle within 0x20 px of the new
// position (FUN_00056e82) restores the position. Returns CF (true = stop).
function robotSlide(g, ebp) {
  const m = g.m;
  const a = g.d(0xf40d8);
  if (a !== 0 && nearClass42(g, a)) return true;
  const b = g.d(0xf40dc);
  if (b !== 0 && nearClass42(g, b)) return true;
  if (m.u8(ebp + 0x65) !== 0) {
    const v = (m.u8(ebp + 0x65) - m.u8(ebp + 0x60)) & 0xff;
    m.w8(ebp + 0x65, v);
    if (v === 0 || (v & 0x80)) return true;
  } else {
    if (m.u8(ebp + 0x9e) === 0xff) m.w8(ebp + 0x9e, m.u8(ebp + 0x39));
    m.w8(ebp + 0x65, m.u8(ebp + 0x30) === 0x22 ? 0x10 : 8);
  }
  if (g.d(0xf40d8) !== 0) g.setw(0xf3dbb, m.u16(ebp + 0x2c));
  if (g.d(0xf40dc) !== 0) g.setw(0xf3dbd, m.u16(ebp + 0x2e));
  if (enemyVehicleNear(g, ebp)) { restorePos(g, ebp); return true; }
  faceMove(g, ebp); // FUN_00063477
  g.setb(0x138aff, 1);
  return false;
}

// FUN_00056e82 (with FUN_00056c8a refreshing the positions of the vehicle list 0x17cbc8,
// [0xff358] records of 0x14 bytes): a listed unit of another team (+0x31 & 3) within 0x20 px
// of [0xf3dbb]/[0xf3dbd] on both axes; its record goes to [0xf4148]
function enemyVehicleNear(g, ebp) {
  const m = g.m;
  if (ebp === S(0x16dad4)) return false;
  const n = g.b(0xff358);
  for (let i = 0, esi = S(0x17cbc8); i < n; i++, esi += 0x14) {
    const u = m.u32(esi);
    m.w32(esi + 4, m.u16(u + 0x2c));
    m.w32(esi + 8, m.u16(u + 0x2e));
  }
  const ax = g.w(0xf3dbb);
  const bx = g.w(0xf3dbd);
  const ch = m.u8(ebp + 0x31) & 3;
  for (let i = 0, esi = S(0x17cbc8); i < n; i++, esi += 0x14) {
    const u = m.u32(esi);
    if ((m.u8(u + 0x31) & 3) === ch || u === ebp) continue;
    if (Math.abs((m.u32(esi + 4) | 0) - ax) >= 0x20) continue;
    if (Math.abs((m.u32(esi + 8) | 0) - bx) >= 0x20) continue;
    g.setd(0xf4148, esi);
    return true;
  }
  return false;
}

// FUN_00063477: facing +0x39 from +0x2c/+0x2e towards [0xf3dbb]/[0xf3dbd] (signed words;
// unchanged when equal)
function faceMove(g, ebp) {
  const m = g.m;
  const sw = (v) => (v << 16) >> 16;
  const dx = Math.sign(sw(g.w(0xf3dbb)) - sw(m.u16(ebp + 0x2c)));
  const dy = Math.sign(sw(g.w(0xf3dbd)) - sw(m.u16(ebp + 0x2e)));
  const F = { '0,1': 4, '0,-1': 0, '1,-1': 1, '1,0': 2, '1,1': 3, '-1,-1': 7, '-1,0': 6, '-1,1': 5 };
  const f = F[`${dx},${dy}`];
  if (f !== undefined) m.w8(ebp + 0x39, f);
}

// [0xf3dbb]/[0xf3dbd] = +0x2c/+0x2e (the caller copies them back)
function restorePos(g, ebp) {
  g.setw(0xf3dbb, g.m.u16(ebp + 0x2c));
  g.setw(0xf3dbd, g.m.u16(ebp + 0x2e));
}

// 0x7993a: still blocked (no height change helped). cl = blocked axes (bit 0 x, bit 1 y),
// count = pixels stepped this pass (SI).
function blockedStill(g, ebp, count, cl) {
  const m = g.m;
  if (ebp === S(0x16dad4) || g.b(0xff359) !== 0) { restorePos(g, ebp); arrived(g, ebp); return; }
  if (playerUnitBlocked(g, ebp)) { restorePos(g, ebp); return; } // FUN_00063190
  if (m.u8(ebp + 0x62) & 0x40) { // 0x7996b
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xbf);
    restorePos(g, ebp);
    arrived(g, ebp);
    return;
  }
  const c5c = m.u8(ebp + 0x5c);
  if (c5c === 0 || (c5c & 0x80) || (m.u8(ebp + 0x31) & 8) || (m.u8(ebp + 0x87) & 8)) { giveUp(g, ebp); return; }
  if (m.u8(ebp + 0x64) === 8) { blockedMember(g, ebp); return; }
  // a member slides along the obstacle: keep the snapped coordinate of each blocked axis
  if (cl & 1) g.setw(0xf3dbb, m.u16(ebp + 0x2c));
  if (cl & 2) g.setw(0xf3dbd, m.u16(ebp + 0x2e));
  const rest = w16(m.u16(ebp + 0x48) - count);
  m.w16(ebp + 0x48, rest);
  if (rest === 0) { dropChains(g, ebp); arrived(g, ebp); return; }
  m.w8(ebp + 0x64, m.u8(ebp + 0x64) + 1);
}

// 0x799e7: stop walking; without a group hold (+0x3f) the unit goes out of play (+0x31 bit
// 6) with the blocking cells (plane-1 offsets) in +0x56/+0x58 and state 0xf, which the
// arrival (0x79855) then overwrites with state 0 for soldiers
function giveUp(g, ebp) {
  const m = g.m;
  if (m.u8((g.d(0xf3f84) + 0x3f) >>> 0) === 0) {
    dropSecondary(g, ebp);
    m.w8(ebp + 0x31, m.u8(ebp + 0x31) | 0x40);
    const off = (p) => (p === 0 ? 0 : (p - S(0xfa910)) & 0xffff);
    m.w16(ebp + 0x56, off(g.d(0xf40d8)));
    m.w16(ebp + 0x58, off(g.d(0xf40dc)));
    m.w8(ebp + 0x35, 0xf);
    const ebx = g.d(0xf3f84);
    if (m.u8(ebp + 0x5c) & 0x80) m.w8(ebx + 9, m.u8(ebx + 9) & 0xfe);
  }
  restorePos(g, ebp);
  arrived(g, ebp);
}

// 0x79b31: a member blocked for 8 passes: if the leader is within 0x60 pixels on both axes
// and the straight line to it is free (height table +0x18), it stops there (arrival);
// otherwise it regroups (0x79c78) and gives up
function blockedMember(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x64, 0);
  if (m.u8(ebp + 0x87) & 4) { giveUp(g, ebp); return; }
  g.setd(0xf415c, m.u32(ebp + 0x18));
  const ebx = g.d(0xf3f84);
  const edi = S(0x162e54) + ((0xb8 * m.u8(ebx + 0x13)) & 0xffff);
  const cx = m.u16(edi + 0x2c);
  const dx = m.u16(edi + 0x2e);
  const abs16 = (v) => ((v & 0x8000) ? w16(-v) : v);
  if (abs16(w16(cx - m.u16(ebp + 0x2c))) < 0x60 && abs16(w16(dx - m.u16(ebp + 0x2e))) < 0x60) {
    if (lineBlocked(g, ebp, cx, dx)) { giveUp(g, ebp); return; }
    dropChains(g, ebp);
    restorePos(g, ebp);
    arrived(g, ebp);
    return;
  }
  // 0x79c78
  if (!(m.u8(ebp + 0x5c) & 0x80)) {
    dropChains(g, ebp);
    regroup(g, ebp);
  }
  giveUp(g, ebp);
}

// FUN_0004b870 + the loop 0x79bc2: walk the line from the unit to (cx, dx) in 16-pixel steps
// (cell-aligned ends, Bresenham through the callbacks 0x4b94a / 0x4b92b) and test each cell
// (plane 1) in the table [0xf415c]; true (CF) = a non-zero class on the way. The globals the
// walker uses (0xf3e49..0xf3e4f, 0xf3dc1, 0xf3fcc) are pushed before and popped after, so
// only the stack sees them.
function lineBlocked(g, ebp, cx, dx) {
  const m = g.m;
  let ax = w16(m.u16(ebp + 0x2c) + 8);
  let bx = w16(m.u16(ebp + 0x2e) + 8);
  cx = w16(cx + 8);
  dx = w16(dx + 8);
  if (m.u8(ebp + 0x79) === 1 && m.u8(ebp + 0xae) !== 0) {
    ax = w16(ax - 0xf);
    bx = w16(bx - 0x10);
  }
  ax &= 0xfff0; bx &= 0xfff0; cx &= 0xfff0; dx &= 0xfff0;
  let x = ax;
  let y = bx;
  let sx = 1;
  if (s16(ax) > s16(cx)) { [ax, cx] = [cx, ax]; [bx, dx] = [dx, bx]; sx = 0xffff; }
  cx = w16(cx - ax);
  let si = 1;
  dx = w16(dx - bx);
  if (dx & 0x8000) { dx = w16(-dx); si = 0xffff; }
  if (sx === 0xffff) si = w16(-si);
  const xMajor = cx >= dx;
  let bp = (xMajor ? cx : dx) >> 1;
  let n = xMajor ? cx : dx;
  const tbl = g.d(0xf415c);
  for (;;) {
    const edi = (w16(x + 8) >> 4) + ((((w16(y + 8)) & 0xfff0) << 3) & 0xffff);
    if (m.u8((tbl + (m.u8(S(0xfa910) + edi) & 0x7f)) >>> 0) !== 0) return true;
    if (n === 0) return false;
    for (let i = 0; i < 0x10; i++) {
      if (xMajor) {
        x = w16(x + sx);
        bp = w16(bp - dx);
        if (bp & 0x8000) { bp = w16(bp + cx); y = w16(y + si); }
      } else {
        y = w16(y + si);
        bp = w16(bp - cx);
        if (bp & 0x8000) { x = w16(x + sx); bp = w16(bp + dx); }
      }
    }
    n = w16(n - 0x10);
  }
}

// FUN_00063190: CF = the blocked unit takes an order 0xc at the blocking cell (+-8 px of RNG
// jitter), issued at once through FUN_00046a75. Taken by leaders (+0x5c bit 7) and by every
// unit while [0x135210] is set.
export function playerUnitBlocked(g, ebp) {
  const m = g.m;
  g.setb(0x1d5f49, 0);
  if (g.b(0x135210) === 0 && !(m.u8(ebp + 0x5c) & 0x80)) return false;
  const kind = m.u8(ebp + 0x79);
  if (kind === 0xf || kind === 0x10 || kind === 0) {
    if (s8(m.u8(ebp + 0x5c)) > 0) return false;
    if (m.u8(ebp + 0x95) === 0) {
      const esi = groupMember95(g, ebp); // FUN_00073a58
      if (esi === null) return false;
      m.w8(esi + 0x95, m.u8(esi + 0x95) - 1);
      m.w8(ebp + 0x95, m.u8(ebp + 0x95) + 1);
      g.setb(0x1d5f49, 1);
    }
  }
  const st = m.u8(ebp + 0x30); // 0x631f9
  if (st === 0x22 || st === 0x26 || st === 0x24) return false;
  if (st === 0x20 && m.u8(ebp + 0x8b) !== 3) return false;
  let cell = g.d(0xf40d8);
  if (cell === 0) {
    cell = g.d(0xf40dc);
    if (cell === 0) return false;
  }
  const bl = m.u8(cell) & 0x7f;
  if (g.b(0x107320 + bl) === 0) return false;
  if (g.b(0x1d5f49) !== 0 && bl === 0x11) return false;
  // FUN_00018d26: cell centre (x * 16 + 8, y * 16 + 6), then x - 8
  const i = (cell - S(0xfa910)) >>> 0;
  const ax = ((i & 0x7f) << 4) >>> 0;
  let bx = (((i >>> 7) << 4) + 6) >>> 0;
  const direct = (m.u8(ebp + 0x6f) & 1) || (m.u8(ebp + 0x31) & 0x20)
    || (g.d(0xf3fbc) !== 0xffffffff && ebp === g.d(0xf3f90))
    || kind === 3 || g.b(0x135210) !== 0
    || st === 6 || st === 0x1e || st === 0x19 || st === 0x18 || st === 0x20
    || kind === 0xf || kind === 0x10 || kind === 0;
  if (!direct) {
    // only when the blocking cell is within 64 pixels of the unit's target point
    // (FUN_0004b57b; its CF is not tested: CX = DX = 0 without one)
    const t = unitTarget(g, ebp);
    const ddx = s16(w16(ax - t.cx));
    const ddy = s16(w16(bx - t.dx));
    if (((ddx * ddx + ddy * ddy) | 0) > 0x1000) return false;
  }
  g.setd(0xf4048, ebp); // 0x63303
  bx = w16(bx + (rand(g, 0x63314) & 0xf) - 8);
  const x = w16((rand(g, 0x63322) & 0xf) - 8 + (ax & 0xffff));
  g.setw(0xf3e0f, x);
  g.setw(0xf3e11, bx);
  g.setb(0xff210, 0xc);
  g.setb(0x1436c4, 1);
  g.setb(0x134e88, 1);
  issueCommand(g);
  g.setb(0x134e88, 0);
  g.setb(0x1436c4, 0);
  return true;
}

// FUN_00073a58: the first of the group's 0x15 member slots (group + 0x13) holding a unit with
// +0x95 set (ESI on CLC), else null (STC)
function groupMember95(g, ebp) {
  const m = g.m;
  const ebx = S(0x1857b7) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  for (let i = 0; i < 0x15; i++) {
    const u = m.u8(ebx + i);
    if (u === 0xff) continue;
    const esi = S(0x162e54) + ((0xb8 * u) & 0xffff);
    if (m.u8(esi + 0x95) !== 0) return esi;
  }
  return null;
}

// FUN_0004b57b: the unit's current target point (CX, DX; ECX/EDX upper halves 0) and EDI
// (-1, or the path node +0x14 on the node path, 0 there without a node); cf = none. EAX / EBX
// are returned (eax, ebx) on the paths that change them: the member path, the object path
// (+0x31 bit 3, FUN_000495af: the object record 0x1b188c + 0x28 * +0x36; a vanished object,
// x = 0xffff, clears +0x31 bit 3 and +0x5b) and FUN_00073324 (EAX).
export function unitTarget(g, ebp) {
  const m = g.m;
  const none = { cf: true, cx: 0, dx: 0, edi: 0xffffffff };
  const node = () => { // 0x4b5d8: the path node +0x14
    const edi = m.u32(ebp + 0x14);
    if (edi === 0) return { cf: true, cx: 0, dx: 0, edi: 0 };
    return { cf: false, cx: m.u16(edi), dx: m.u16(edi + 2), edi };
  };
  if (m.u8(ebp + 0x31) & 8) { // 0x4b5f0: MOV DL,[+0x36]; FUN_000495af
    const rec = S(0x1b188c) + 0x28 * m.u8(ebp + 0x36);
    const ebx = m.u16(rec + 2);
    const eax = m.u16(rec);
    if (eax === 0xffff) { // 0x4b600
      m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xf7);
      m.w8(ebp + 0x5b, 0);
      return { ...none, eax, ebx };
    }
    return { cf: false, cx: eax, dx: ebx, edi: 0xffffffff, eax, ebx };
  }
  if (m.u8(ebp + 0x87) & 0xc) return node();
  if (s8(m.u8(ebp + 0x5c)) > 0) { // a member: its leader's position
    const grp = S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
    const ld = S(0x162e54) + ((0xb8 * m.u8(grp + 0x13)) & 0xffff);
    return { cf: false, cx: m.u16(ld + 0x2c), dx: m.u16(ld + 0x2e), edi: 0xffffffff, eax: ld, ebx: (0x48 * m.u8(ebp + 0x5d)) & 0xffff };
  }
  if (m.u8(ebp + 0x31) & 0x10) { // 0x4b64b: an attack target (ESI pushed and popped)
    const w = m.u16(ebp + 0x50);
    let esi;
    if (w === 0xfb2e) { // a group: its nearest member (FUN_000636af), unless on a path
      if (m.u32(ebp + 0x14) !== 0) return node();
      esi = nearestMember(g, ebp, S(0x1857a4) + m.u16(ebp + 0x52));
      if (esi === null) return none;
    } else if (w === 0xef1f) esi = S(0x162e54) + m.u16(ebp + 0x52); // a unit
    else return node();
    return { cf: false, cx: m.u16(esi + 0x2c), dx: m.u16(esi + 0x2e), edi: 0xffffffff };
  }
  if (!(m.u8(ebp + 0x62) & 8)) return node();
  if ((m.u8(ebp + 0x98) & 0x80) && m.u32(ebp + 0x14) !== 0) return node();
  if (m.u16(ebp + 0x50) === 0xd80) return { cf: false, cx: m.u16(ebp + 0x52), dx: m.u16(ebp + 0x54), edi: 0xffffffff };
  if (m.u32(ebp + 0x14) !== 0) return node();
  const esi = orderTarget(g, ebp); // 0x4b636: FUN_00073324 (ESI pushed and popped)
  const a = orderTargetEax(g, ebp);
  const eax = a !== undefined ? { eax: a } : {};
  if (esi === null) return { ...none, ...eax };
  return { cf: false, cx: m.u16(esi + 0x2c), dx: m.u16(esi + 0x2e), edi: 0xffffffff, ...eax };
}

// EAX as FUN_00073324 leaves it for units other than robots (the target slot times 0xb8, or
// the values of its failure exits); robots push and pop it
function orderTargetEax(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x79) === 1) return undefined;
  let ax = m.u16(ebp + 0x50);
  if (ax & 0x8000) {
    ax = ((((-ax) & 0xff) - 1) & 0xff) * 0x48 & 0xffff; // NEG AX; DEC AL; MOV AH,0x48; MUL AH
    const ld = m.u8(S(0x1857a4) + ax + 0x13);
    if (ld === 0xff) return (ax & 0xff00) | ld;
    return (ld * 0xb8) & 0xffff;
  }
  if (ax === 0xd80) return ax;
  return ((ax & 0xff) * 0xb8) & 0xffff;
}

// FUN_000634d5: the blocking cell is one height class above or below (+0x61, table +0x18):
// re-run the terrain check (0x63517). Returns {cf, cl} (cl = null when not re-run).
function stepUpDown(g, ebp, dl, dh) {
  const m = g.m;
  const ebx = m.u32(ebp + 0x18);
  const cls = (edi) => {
    const al = m.u8((ebx + (m.u8(edi) & 0x7f)) >>> 0);
    if (al & 0x80) return null;
    return (al - m.u8(ebp + 0x61)) & 0xff;
  };
  let edi = g.d(0xf40d8);
  if (edi !== 0) {
    const d = cls(edi);
    if (d === 1 || d === 0xff) return terrainCheck(g, ebp, dl, dh);
  }
  edi = g.d(0xf40dc);
  if (edi !== 0) {
    const d = cls(edi);
    if (d === 1) return { cf: false, cl: null }; // 0x63516: RET with CF from CMP AL,1 (clear)
    if (d === 0xff) return terrainCheck(g, ebp, dl, dh);
  }
  return { cf: false, cl: null };
}

// ---------------------------------------------------------------------------------------
// FUN_0007a585: CF = the unit is within (dl * 8) pixels of (ax, bx)
function within(g, ebp, ax, bx, dl) {
  const m = g.m;
  const dx = (w16(ax - m.u16(ebp + 0x2c)) << 16) >> 16;
  const dy = (w16(bx - m.u16(ebp + 0x2e)) << 16) >> 16;
  const d2 = ((dx * dx) + (dy * dy)) >>> 0;
  const r = (dl & 0xff) << 3;
  return (r * r) >>> 0 >= d2;
}

// FUN_0007a54e: a leader with an order of kind 2 (+0x54) that is close to its target stops
function nearOrderTarget(g, ebp) {
  const m = g.m;
  if (m.u16(ebp + 0x54) !== 2) return false;
  if (!within(g, ebp, m.u16(ebp + 0x50), m.u16(ebp + 0x52), m.u8(ebp + 0x71))) return false;
  arrived(g, ebp); // 0x7a568: FUN_00079855
  const grp = g.d(0xf3f84);
  // FUN_00057379: an order 1 at its own position + 8 for the group
  m.w8(ebp + 0x5a, 1);
  m.w8(grp + 0x3a, 1);
  const bx = w16(m.u16(ebp + 0x2c) + 8);
  m.w16(ebp + 0x50, bx);
  m.w16(grp + 0x2c, bx);
  const by = w16(m.u16(ebp + 0x2e) + 8);
  m.w16(ebp + 0x52, by);
  m.w16(grp + 0x2e, by);
  g.setd(0xf3f84, grp);
  orderDone(g, ebp);
  dropChains(g, ebp); // FUN_0007a326
  stopUnit(g, ebp); // FUN_000775fd
  return true;
}

// FUN_00057379 (EAX = the group): an order 1 at the unit's own position + 8 for the group, the group
// becomes [0xf3f84], then FUN_0007b3b5
export function orderAtOwnPlace(g, ebp, grp) {
  const m = g.m;
  m.w8(ebp + 0x5a, 1);
  m.w8(grp + 0x3a, 1);
  const bx = w16(m.u16(ebp + 0x2c) + 8);
  m.w16(ebp + 0x50, bx);
  m.w16(grp + 0x2c, bx);
  const by = w16(m.u16(ebp + 0x2e) + 8);
  m.w16(ebp + 0x52, by);
  m.w16(grp + 0x2e, by);
  g.setd(0xf3f84, grp);
  orderDone(g, ebp);
}

const s16 = (v) => (v << 16) >> 16;

// FUN_00029255: is (ax, bx) inside object record dh (0x1b188c, 0x28 bytes): at or right of /
// below its position and at most a size away (the type's byte +0x14 when [0x11d769] is set,
// as FUN_00063987 sets it, else ((+0x12 + 1) & 3) * 8)? Returns the record (ESI) on CF, else
// null. [0x11d769] is cleared on both exits.
function pointInObject(g, dh, ax, bx) {
  const m = g.m;
  const esi = S(0x1b188c) + 0x28 * dh;
  const out = (r) => { g.setb(0x11d769, 0); return r; };
  if (m.u16(esi) === 0xffff) return out(null);
  if (g.b(0x11d6f0) === 0 && !(m.u8(esi + 0xd) & 0x50)) return out(null);
  if (s16(ax) < m.s16(esi) || s16(bx) < m.s16(esi + 2)) return out(null);
  const type = m.u32(esi + 4);
  const dl = g.b(0x11d769) !== 0 ? m.u8(type + 0x14) : ((m.u8(type + 0x12) + 1) & 3) << 3;
  if (s16(ax - dl) > m.s16(esi) || s16(bx - dl) > m.s16(esi + 2)) return out(null);
  return out(esi);
}

// FUN_0002b70a: the first of the 0x40 six-byte records at 0x17fbd4 (x, y, id; x = 0xffff
// unused) whose point (x + 4, y + 8) lies within 8 pixels of (ax, bx). The loop counter
// [0xf4140] is a global. Returns the id byte (and [0xd6a48] = record) or null.
export function markerNear(g, ax, bx) {
  const m = g.m;
  let ebp = S(0x17fbd4);
  g.setd(0xf4140, 0x40);
  const ecx = ax + 8;
  const edx = bx + 8;
  const eax = ax - 8;
  const ebx = bx - 8;
  for (;;) {
    if (m.u16(ebp) !== 0xffff) {
      const si = w16(m.u16(ebp) + 4);
      const di = w16(m.u16(ebp + 2) + 8);
      if (si >= eax && si <= ecx && di >= ebx && di <= edx) { // FUN_00028ffd (signed 32-bit)
        g.setd(0xd6a48, ebp);
        return m.u8(ebp + 4);
      }
    }
    ebp += 6;
    g.setd(0xf4140, g.d(0xf4140) - 1);
    if (g.d(0xf4140) === 0) return null;
  }
}

// FUN_00063987: for a leader whose group order is 1 (move): is the group target inside an
// object listed in 0x10746f (CF, EAX = record index), or near a marker (CF, EAX = -id)?
export function objectAtGroupTarget(g, ebp, dh) {
  const m = g.m;
  const none = { cf: false, eax: null };
  if (ebp === S(0x16dad4) || m.u8(ebp + 0x5c) !== 0xff) return none;
  const grp = g.d(0xf3f84);
  if (m.u8(grp + 0x3a) !== 1) return none;
  const ax = m.u16(grp + 0x2c);
  const bx = m.u16(grp + 0x2e);
  g.setb(0x11d769, 1);
  const rec = pointInObject(g, dh, ax, bx);
  g.setb(0x11d769, 0);
  let probe = grp;
  if (rec !== null) {
    const type = typeIndex(g, m.u32(rec + 4));
    if (g.b(0x10746f + type) !== 0) return { cf: true, eax: Math.floor((rec - S(0x1b188c)) / 0x28) & 0xff };
    probe = rec; // quirk (0x639d2): ESI is the object record here, so the marker probe reads rec+0x2c/+0x2e
  }
  const id = markerNear(g, m.u16(probe + 0x2c), m.u16(probe + 0x2e));
  if (id === null) return none;
  return { cf: true, eax: (-id) | 0 };
}

// (EDI - 0xd5974) / 25 with DIV BL (16-bit dividend): object type record -> type index
function typeIndex(g, p) {
  const ax = (p - S(0xd5974)) & 0xffff;
  const q = Math.floor(ax / 0x19);
  if (q > 0xff) g.unsupported(0x639dd, 'DIV overflow');
  return q & 0xff;
}

// FUN_00079145: a leader whose group order is 1 may board a vehicle (+0x5b/+0x36). Returns
// CF (true with +0x87 bit 4 set; the move order handler then does not check completion).
// The result is not used by state 2.
export function boarding(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x87) & 0x10) return true;
  if (m.u8(ebp + 0x5c) !== 0xff) return false;
  const dh = m.u8(ebp + 0x36);
  g.setb(0x1c51a5, dh);
  const r = objectAtGroupTarget(g, ebp, dh);
  if (!r.cf) return false;
  if (m.u8(ebp + 0x5b) === 0) return false;
  if ((r.eax & 0xff) !== dh) return false;
  // 0x79185: only an object of type word 0x1435 at the group target is taken over here
  const esi = S(0x1b188c) + ((0x28 * dh) & 0xffff);
  if (m.u16(m.u32(esi + 4)) !== 0x1435) return false;
  return takeObject(g, ebp, esi); // 0x791a0
}

// FUN_00078d2a: sum of the byte +0x95 over the 0x15 member slots (+0x13..) of the unit's
// group +0x5d (0xff = empty slot)
export function groupSum95(g, ebp) {
  const m = g.m;
  const ebx = S(0x1857b7) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  let esi = 0;
  for (let i = 0; i < 0x15; i++) {
    const idx = m.u8(ebx + i);
    if (idx === 0xff) continue;
    esi += m.u8(S(0x162ee9) + ((0xb8 * idx) & 0xffff));
  }
  return esi >>> 0;
}

// FUN_00060508: walk into / onto object dh (vehicle, gun, building...) found in range.
// Returns CF (true = not used; +0x34 = 0xff).
const OBJ_ENTRY = new Map([ // type word -> [dx, dy, +0x5b]
  [0x145e, [8, 0xfffc, 3]], [0x1434, [8, 0xfffc, 3]], [0x679, [0xc, 0xc, 1]], [0x669, [0xc, 0xc, 1]],
  [0x1685, [0xc, 0xc, 1]], [0x1431, [8, 0xfffc, 3]], [0x1430, [8, 0xfffc, 3]], [0x16ca, [8, 0xfffc, 3]],
  [0x145f, [8, 0xfffc, 3]], [0x160, [8, 0xfffc, 1]], [0x142d, [8, 0xfffc, 3]]]);
export function useObject(g, ebp, dh) {
  const m = g.m;
  const fail = () => { m.w8(ebp + 0x34, 0xff); return true; };
  if (m.u8(ebp + 0xa5) !== 0 || (m.u8(ebp + 0x31) & 0x68) || (m.u8(ebp + 0x62) & 8)) return fail();
  const esi = S(0x1b188c) + 0x28 * dh;
  if (m.u8(esi + 0xd) & 1) return fail();
  const t = m.u16(m.u32(esi + 4));
  let ax;
  let bx;
  if (t === 0x1e0) { // 0x60779
    if ((m.u8(esi + 0xd) & 1) || (m.u8(ebp + 0x31) & 8) || m.u8(esi + 0x1f) !== 0) return fail();
    m.w8(esi + 0xd, m.u8(esi + 0xd) | 1);
    m.w8(ebp + 0x31, m.u8(ebp + 0x31) | 8);
    m.w8(ebp + 0x5b, 5);
    m.w8(ebp + 0x36, dh);
    m.w8(ebp + 0x89, 3); // FUN_00079fe6 (2), then INC
    startMove(g, ebp, m.u16(esi), m.u16(esi + 2));
    return false;
  }
  if (OBJ_ENTRY.has(t)) {
    const e = OBJ_ENTRY.get(t);
    ax = e[0];
    bx = e[1];
    m.w8(ebp + 0x5b, e[2]);
  } else if (t === 0x1435) {
    if (m.u8(ebp + 0x5c) !== 0xff) return fail();
    const r = objectAtGroupTarget(g, ebp, dh);
    if (!r.cf || (r.eax & 0xff) !== dh) return fail();
    ax = 0xc;
    bx = 0;
    g.setb(0x10d65c, 1);
    m.w8(ebp + 0x5b, 3);
  } else if (t === 0x15e || t === 0x15f) {
    // 0x60601: only when no group member has +0x95 set, and only soldiers (+0x79 0, 0xf,
    // 0x10); +0x5b is left as it is
    if (groupSum95(g, ebp) !== 0) return fail();
    const k = m.u8(ebp + 0x79);
    if (k !== 0xf && k !== 0x10 && k !== 0) return fail();
    ax = 0;
    bx = 0;
  } else {
    if (m.u8(ebp + 0x30) !== 0xff || t !== 0x15d) return fail();
    ax = 0xfffc;
    bx = 0xffff;
    m.w8(ebp + 0x5b, 2);
  }
  // 0x60733
  if ((m.u8(esi + 0xd) & 1) || (m.u8(ebp + 0x31) & 8)) return fail();
  m.w8(esi + 0xd, m.u8(esi + 0xd) | 1);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) | 8);
  ax = w16(ax + m.u16(esi));
  bx = w16(bx + m.u16(esi + 2));
  m.w8(ebp + 0x36, dh);
  m.w8(ebp + 0x89, 3); // FUN_00079fe6 (2), then INC
  if (newWaypoint(g, ebp, ax, bx, false)) return fail(); // FUN_00060829
  followPath(g, ebp);
  return false;
}

// FUN_000771af: CF = leave object dh alone (a leader whose move order targets a marker, or
// dh is the unit's object +0x99). A leader whose order targets dh itself does use it.
export function ignoreObject(g, ebp, dh) {
  const m = g.m;
  if (!(m.u8(ebp + 0x5c) & 0x80)) return false;
  const r = objectAtGroupTarget(g, ebp, dh);
  if (r.cf) {
    if (r.eax < 0) return true;
    if ((r.eax & 0xff) === dh) return false;
  }
  return dh === m.u8(ebp + 0x99);
}

// FUN_000793b9: members (group list +0x14) that are inside a vehicle (+0x87 bit 2), or out
// of play (+0x31 bit 6, not +0x87 bit 3), and not boarding (+0x5b)
export function countWaiting(g, grp) {
  const m = g.m;
  let dl = 0;
  for (let i = 0; i < 0x14; i++) {
    const idx = m.u8(grp + 0x14 + i);
    if (idx === 0xff) continue;
    const e = S(0x162e54) + ((idx * UNIT) & 0xffff);
    if (!(m.u8(e + 0x87) & 4)) {
      if (m.u8(e + 0x87) & 8) continue;
      if (!(m.u8(e + 0x31) & 0x40)) continue;
    }
    if (m.u8(e + 0x5b) === 0) dl = (dl + 1) & 0xff;
  }
  return dl;
}

// FUN_00078f98: state 2, walking
export function stateWalk(g, ebp) {
  const m = g.m;
  let skipMove = false;
  let cx = null; // CX at 0x790a6: unknown unless one of the paths below sets it (walkEnded -> joinArrived reads it)
  if (m.u8(ebp + 0x5c) === 0xff) {
    if (m.u16(ebp + 0x32) & 0x8000) m.w16(ebp + 0x32, 0);
    const c = m.u8(ebp + 0x9b); // FUN_00079134
    if (c !== 0) m.w8(ebp + 0x9b, c - 1);
    if (nearOrderTarget(g, ebp)) return;
    boarding(g, ebp);
    const ebx = g.d(0xf3f84);
    if (!(m.u8(ebp + 0x6f) & 4)) m.w8(ebx + 8, m.u8(ebx + 0x3c));
    if ((m.u8(ebp + 0x62) & 0x80) || (m.u8(m.u32(ebp + 0x10)) & 0x7f) === 0x17) m.w8(ebx + 8, 0xff);
    cx = 0; // FUN_000793b9 leaves ECX = 0 (LOOP) [static]
    if (countWaiting(g, ebx) !== 0) {
      m.w8(ebx + 9, m.u8(ebx + 9) & 0xfe);
      m.w16(ebp + 0x32, -(m.u8(ebp + 0x39) * 3) - 8);
      skipMove = true; // wait for the members
    }
  }
  if (!skipMove) {
    if (!(m.u8(ebp + 0x67) & 8)) {
      g.setw(0xf3dbb, m.u16(ebp + 0x2c));
      g.setw(0xf3dbd, m.u16(ebp + 0x2e));
      if (!(m.u8(ebp + 0x7e) & 1)) {
        g.setd(0xf3fd8, S(0x63517));
        callStepper(g, ebp);
      }
      m.w16(ebp + 0x2c, g.w(0xf3dbb));
      m.w16(ebp + 0x2e, g.w(0xf3dbd));
      cx = g.w(0xf3dbb); // MOV CX,[0xf3dbb] at 0x79044
      if (m.u8(ebp + 0x5c) & 0x80) {
        const ebx = g.d(0xf3f84);
        m.w8(ebx + 0x11, m.u8(ebp + 0x39));
        if (m.u8(ebx + 0x3f) === 0) m.w8(ebx + 9, m.u8(ebx + 9) | 1);
      }
    } else if (m.u8(ebp + 0x5c) & 0x80) {
      m.w8(g.d(0xf3f84) + 0x11, m.u8(ebp + 0x39));
    }
    updateSector(g, ebp);
    if (!(m.u8(ebp + 0x67) & 8)) animate(g, ebp);
  }
  // 0x790a6
  const st = m.u8(ebp + 0x35);
  g.setd(0x11d530, 1);
  g.walkCx = cx;
  if (st !== 2) { walkEnded(g, ebp); return; }
  if (m.u8(ebp + 0x5b) !== 0) return;
  if (g.b(0xfe91b) !== 0) {
    const r = findEnemyObject(g, ebp, 0);
    if (r.dh === 0xff) {
      if ((m.u8(ebp + 0x31) & 8) && (m.u8(ebp + 0x98) & 0x40)) {
        leaveSlot(g, ebp);
        clearMode89(g, ebp);
      }
      return;
    }
    if (((r.dl * 2) & 0xff) > m.u8(ebp + 4)) return;
    if (ignoreObject(g, ebp, r.dh)) return;
    useObject(g, ebp, r.dh);
    return;
  }
  const eax = g.d(0xf3f84);
  if (m.u8((eax + 0x3d) >>> 0) !== 0) return;
  if (m.u8(ebp + 0x9b) !== 0) return;
  const r = findEnemyUnit(g, ebp, 0);
  if (r.dh === 0xff) return;
  if (((r.dl * 2) & 0xff) > m.u8(ebp + 4)) return;
  enemyInRange(g, ebp, r.dh); // JBE 0x6304b (tail jump)
}

// 0x79516: the walk ended while heading for object +0x36 (+0x5b = what to do there).
// Returns true when handled, false to continue with the path (0x79467: still more than
// 20 pixels away).
function boardingEnded(g, ebp) {
  const m = g.m;
  const w36 = m.u16(ebp + 0x36);
  if (w36 === 0xffff) { gatherArrived(g, ebp); return true; } // 0x7951e (idle.js)
  if (w36 === 0xfffe) { joinArrived(g, ebp); return true; } // 0x7955b (idle.js)
  const esi = S(0x1b188c) + 0x28 * m.u8(ebp + 0x36);
  if (m.u8(esi + 0x1f) !== 0) return true;
  const dx = s16(m.u16(esi) - m.u16(ebp + 0x2c));
  const dy = s16(m.u16(esi + 2) - m.u16(ebp + 0x2e));
  if ((((dx * dx) >>> 0) + ((dy * dy) >>> 0)) >>> 0 > 0x190) return false;
  const k = m.u8(ebp + 0x5b);
  if (k === 4) { // 0x79828
    if (m.u8(ebp + 0x31) & 0x60) return true;
    if (followPath(g, ebp)) {
      leaveSlot(g, ebp);
      m.w8(ebp + 0x35, 0x10);
      m.w8(ebp + 0x32, 0);
      m.w8(ebp + 0x39, 0);
      m.w8(ebp + 0x3c, 2);
    }
    return true;
  }
  if (k === 5) { releaseObject(g, ebp, esi); return true; }
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xf7);
  if (k === 2) { // 0x79788
    m.w8(ebp + 0x35, 6);
    m.w8(ebp + 0x39, 4);
    m.w8(ebp + 0x32, 0);
    m.w8(ebp + 0x3c, 3);
    m.w8(ebp + 0x5b, 0);
    return true;
  }
  enterObject(g, ebp, esi); // 0x795d0 (board.js)
  return true;
}

// FUN_0007977b: let go of object esi; it is not usable for 0x55 (+0x1f, counted elsewhere)
export function releaseObject(g, ebp, esi) {
  const m = g.m;
  m.w8(esi + 0xd, m.u8(esi + 0xd) & 0xfe);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xf7);
  m.w8(esi + 0x1f, 0x55);
}

// 0x793f8: the walk ended this pass (the state is no longer 2)
export function walkEnded(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x31) & 0x40) return;
  const st = m.s8(ebp + 0x35);
  if (st >= 0xb && st <= 0xe) return;
  if (m.u8(ebp + 0x5c) & 0x80) {
    const ebx = g.d(0xf3f84);
    m.w8(ebx + 9, m.u8(ebx + 9) & 0xfe);
  }
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xbf);
  if (m.u8(ebp + 0x87) & 0x10) { walkEndedAtJob(g, ebp); return; } // 0x794d0
  if (m.u8(ebp + 0x5b) !== 0) {
    if (boardingEnded(g, ebp)) return;
  } else if (m.u8(ebp + 0x6f) & 1) {
    parkVehicle(g, ebp); // 0x796d9: FUN_000571ac
    return;
  } else if (m.u8(ebp + 0x5a) === 0xfb) {
    if (!(m.u8(ebp + 0x31) & 0x20) && m.u32(ebp + 0x14) === 0) {
      m.w8(ebp + 0x5a, 5); // NEG 0xfb
      return;
    }
  } else if (m.u8(ebp + 0x34) !== 0xff) {
    // 0x63163: turn to the facing +0x34 (state 3, frame 0, counter 0); a leader lets go of the group flag
    m.w8(ebp + 0x39, m.u8(ebp + 0x34));
    m.w8(ebp + 0x35, 3);
    m.w16(ebp + 0x32, 0);
    m.w8(ebp + 0x3c, 0);
    if (m.u8(ebp + 0x5c) & 0x80) { const ebx = g.d(0xf3f84); m.w8(ebx + 9, m.u8(ebx + 9) & 0xfe); }
    return;
  }
  const adv = advancePath(g, ebp);
  if (adv.al !== 0) {
    followPath(g, ebp);
    return;
  }
  m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xf7);
  if (m.u8(ebp + 0x62) & 0x20) { followUnit(g, ebp); return; } // 0x794ca: FUN_00062c26
  const c5c = m.u8(ebp + 0x5c);
  if (c5c === 0 || (c5c & 0x80)) return;
  if (m.u8(ebp + 0x62) & 0x80) {
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0x7f);
    const ebx = g.d(0xf3f84);
    const old = m.u8(ebx + 9);
    if (!(old & 1)) {
      m.w8(ebx + 9, old | 1);
      const spot = formationSpot(g, ebp);
      m.w8(g.d(0xf3f84) + 9, old);
      if (spot.cf) {
        // FUN_000773d5 returned CF (the unit sits in a vehicle slot, +0x31 bit 3) with AX / BX untouched: AH from the
        // EAX FUN_0007a395 left (0 or 0xff after a reached last waypoint), AL = the group's flags (+9) before the OR,
        // BX = the low word of the group record pointer (EBX); then FUN_0007a04e walks there
        // FUN_0007a395 without a path leaves the caller's EAX (AL cleared): at 0x79467 that is what FUN_00078d78 (the step's sector update, 0x7908a /
        // 0x73b8f) left in AX, ((x >> 7) + ((y >> 7) << 4)) & 0xffff [static]
        const eaxIn = adv.eax === null || adv.eax === undefined ? (((m.u16(ebp + 0x2c) >> 7) + ((m.u16(ebp + 0x2e) >> 7) << 4)) & 0xffff) : adv.eax;
        startMove(g, ebp, (((eaxIn & 0xff00) | old) & 0xffff), g.d(0xf3f84) & 0xffff);
        return;
      }
      startMove(g, ebp, spot.ax, spot.bx);
      return;
    }
  }
  regroup(g, ebp);
}

// ---------------------------------------------------------------------------------------
// FUN_0007a269: one stepper call for state 7; the walk frame +0x32 and counter +0x3c are
// kept as they were before the step
export function walkStep(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x67) & 8) return;
  g.setw(0xf3dbb, m.u16(ebp + 0x2c));
  g.setw(0xf3dbd, m.u16(ebp + 0x2e));
  g.setd(0xf3fd8, S(m.u8(ebp + 0x79) === 1 ? 0x788d9 : 0x63517));
  const al = m.u8(ebp + 0x32);
  const ah = m.u8(ebp + 0x3c);
  callStepper(g, ebp);
  m.w8(ebp + 0x32, al);
  m.w8(ebp + 0x3c, ah);
  m.w16(ebp + 0x2c, g.w(0xf3dbb));
  m.w16(ebp + 0x2e, g.w(0xf3dbd));
  updateSector(g, ebp);
}

// FUN_000775fd: the walk back is over: soldiers stand (state 1); a pending order resumes
function walkBackDone(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xf7);
  const ebx = g.d(0xf3f84);
  if (m.u8(ebp + 0x5c) === 0xff) m.w8(ebx + 0x3b, 0xff);
  const k = m.u8(ebp + 0x79);
  if (k === 2) return;
  if (k !== 1) {
    m.w8(ebp + 0x35, 1);
    m.w16(ebp + 0x32, 1);
    m.w8(ebp + 0x3d, 8);
    m.w8(ebp + 0x3c, rand(g, 0x77637) & 3);
    m.w8(ebp + 0x40, m.u8(ebp + 0x39));
    m.w8(ebp + 0x41, 0);
    m.w8(ebp + 0x7a, randRange(g, 0xc, 0x40) & 0xff);
  }
  stopPending(g, ebp); // 0x77656
}

// FUN_000763c7: state 7, walking back to the formation spot
export function stateWalkBack(g, ebp) {
  const m = g.m;
  if (m.u16(ebp + 0x48) !== 0) {
    walkStep(g, ebp);
    animate(g, ebp);
  }
  if (g.b(0xfe91b) !== 0) {
    const r = findEnemyObject(g, ebp, 0);
    if (r.dh !== 0xff && ((r.dl * 2) & 0xff) <= m.u8(ebp + 4) && !useObject(g, ebp, r.dh)) return;
  } else if (m.u8(ebp + 0x62) & 0x10) {
    const ebx = g.d(0xf3f84);
    if (m.u8(ebx + 0x3b) !== 0xff && m.u8(ebx + 0x3d) === 0) {
      const esi = S(0x162e54) + ((m.u8(ebx + 0x13) * UNIT) & 0xffff);
      const o = m.u8(esi + 0x5a);
      if (o === 5 || o === 0xfb || !roll02(g, ebp)) {
        memberEngage(g, ebp, ebx); // 0x76457 FUN_000747ca
        return;
      }
    }
    if (m.u8(ebx + 0x3d) === 0) {
      const r = findEnemyUnit(g, ebp, 0);
      if (r.dh !== 0xff && ((r.dl * 2) & 0xff) <= m.u8(ebp + 4) && isLiveEnemy(g, ebp, r.dh)) { // 0x7647a
        enemyInRange(g, ebp, r.dh); // FUN_0006304b
        if (m.u8(ebp + 0x31) & 8) return;
      }
    }
  }
  // 0x7648c
  const al = m.u8(ebp + 0x32);
  const ah = m.u8(ebp + 0x3c);
  const bl = m.u8(ebp + 0x39);
  regroup(g, ebp);
  m.w8(ebp + 0x32, al);
  m.w8(ebp + 0x3c, ah);
  if (((bl - m.u8(ebp + 0x39)) & 7) < 2) m.w8(ebp + 0x39, bl); // FUN_0007331c: no effect
  const ebx = g.d(0xf3f84);
  if (m.u16(ebp + 0x48) === 0 && !(m.u8(ebx + 9) & 1)) {
    walkBackDone(g, ebp);
    return;
  }
  if (m.u8(ebp + 0x31) & 0x80) m.w8(ebp + 0x39, m.u8(ebx + 0x11));
}
