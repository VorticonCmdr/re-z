// Target finding: sector gathering, direction cones, distance and line of sight.
// ZED.EXE 0x776d3/0x77728/0x77a7d (gather), 0x778d4/0x77781/0x77ad6 (scan), the cone tests
// reached through [0xf40ac] (tables 0xf4578/0xf4598/0xf45b8), distance via SQROOT ([0xf4028]),
// line of sight FUN_0006c935/0006ca27/0006c9ad with the 3D line stepper (0x6caef + steps).
import { S } from '../memory.js';

const s16 = (v) => (v << 16) >> 16;
const neg16 = (v) => s16(-v);
const abs16 = (v) => (v < 0 ? neg16(v) : v); // NEG keeps -32768

// Cone tests (AX = dx, CX = dy, signed 16-bit). Each returns the AX the distance code at
// 0x7793d / 0x777cf / 0x77b3d goes on with (the variants NEG / take |AX| in place, and the
// distance squares (AX SAR 3) low byte, so the modified AX matters: SAR rounds toward minus
// infinity), or null when the candidate fails.
// Variant letters follow the order of the code at 0x7799a.. / 0x77829.. / 0x77b9b..
const CONES = {
  A: (ax, cx) => { const a = abs16(ax); return a > neg16(cx) ? null : a; }, // NEG CX; |AX|; CMP; JG
  B: (ax, cx) => { const a = abs16(ax); return a > cx ? null : a; }, // |AX|; CMP AX,CX; JG
  C: (ax, cx) => (ax < abs16(cx) ? null : ax), // |CX|; CMP AX,CX; JL
  D: (ax, cx) => { const a = neg16(ax); return a < abs16(cx) ? null : a; }, // NEG AX; |CX|; JL
  F: (ax, cx) => (ax >= 0 && cx < 0 ? ax : null),
  G: (ax, cx) => (ax >= 0 && cx >= 0 ? ax : null),
  E: (ax, cx) => (ax < 0 && cx < 0 ? ax : null),
  H: (ax, cx) => (ax < 0 && cx >= 0 ? ax : null),
};
// direction (0..7) -> variant, identical for the three tables (0xf4578, 0xf4598, 0xf45b8)
const DIR_CONE = ['A', 'F', 'C', 'G', 'B', 'H', 'D', 'E'];
const TABLE_BASE = { 0xf4578: [0x7799a, 0x779af, 0x779c4, 0x779d9, 0x779f1, 0x77a06, 0x77a1b, 0x77a30],
  0xf4598: [0x77829, 0x7783e, 0x77853, 0x77868, 0x77880, 0x77895, 0x778aa, 0x778bf],
  0xf45b8: [0x77b9b, 0x77bb0, 0x77bc5, 0x77bda, 0x77bf2, 0x77c07, 0x77c1c, 0x77c31] };
const VARIANT_ORDER = ['A', 'B', 'C', 'D', 'F', 'G', 'E', 'H'];

// Resolve the cone variant from the code pointer stored in [0xf40ac] (live address).
function coneFromPointer(g, ptr) {
  const st = ptr - 0x20f000;
  for (const list of Object.values(TABLE_BASE)) {
    const i = list.indexOf(st);
    if (i >= 0) return CONES[VARIANT_ORDER[i]];
  }
  g.unsupported(st, 'unknown cone test pointer');
  return () => null;
}

// Gather candidate indices from the 9 sectors of direction table entry ESI (0xf4558[dir])
// into the list at 0x1b0f95 (0xff terminated, at most 0x120 entries counted).
function gather(g, dirList, sector, counts, lists) {
  const m = g.m;
  let edi = S(0x1b0f95);
  let total = 0;
  for (let k = 0; k < 9; k++) {
    const sec = (sector + m.s16(dirList + 2 * k)) | 0;
    if (sec < 0 || sec >= 0x100) continue;
    const c = m.u8(S(counts) + sec);
    if (c === 0) continue;
    total += c;
    if (total > 0x120) continue;
    m.copy(edi, S(lists) + (sec << 5), c);
    edi += c;
  }
  m.w8(edi, 0xff);
}

// distance helper shared by the scans: AL = sqrt((dx>>3 low byte)^2 + (dy>>3 low byte)^2)
function distance(g, dx, dy) {
  const a = ((s16(dx) >> 3) << 24) >> 24; // IMUL AL: low byte, signed
  const b = ((s16(dy) >> 3) << 24) >> 24;
  const sum = a * a + b * b;
  if (sum >= 0x400) return 0x30;
  return g.m.u8((g.d(0xf4028) + sum) >>> 0);
}

// Common scan loop. `rec(i)` -> record address, `skip(edi)` filter, `pos(edi)` -> [x, y],
// `los(i)` line-of-sight check (true = blocked). Returns {dh, dl} (0xff = none).
function scan(g, ebp, rec, skip, pos, los) {
  const m = g.m;
  const cone = coneFromPointer(g, g.d(0xf40ac));
  let esi = S(0x1b0f95);
  let dh = 0xff;
  let dl = 0xff;
  for (;;) {
    const idx = m.u8(esi);
    if (idx === 0xff) break;
    esi++;
    const edi = rec(idx);
    if (skip(edi)) continue;
    const [x, y] = pos(edi);
    const ax = s16(x - m.u16(ebp + 0x2c));
    const cx = s16(y - m.u16(ebp + 0x2e));
    const dx = cone(ax, cx);
    if (dx === null) continue;
    const al = distance(g, dx, cx);
    if (al > dl) continue;
    if (los(idx)) continue;
    dl = al;
    dh = idx;
  }
  return { dh, dl };
}

// FUN_00077515: nearest enemy unit in direction (AL + facing) & 7. Returns {dh, dl}.
export function findEnemyUnit(g, ebp, al, ebx) {
  const m = g.m;
  if (m.u8(ebp + 0x67) & 0x40) return { dh: 0xff, dl: null }; // DL is left unchanged by the original (callers only test DH)
  if (m.u8(ebp + 0xa5) !== 0 || (m.u8(ebp + 0x87) & 0x10) || (m.u8(ebp + 0x62) & 0x20)) return { dh: 0xff, dl: null }; // DL is left unchanged by the original (callers only test DH)
  if (m.u8(g.d(0xf3f84) + 9) & 0x20) return { dh: 0xff, dl: null }; // DL is left unchanged by the original (callers only test DH)
  let dir;
  const k = m.u8(ebp + 0x79);
  if (k !== 1 && k !== 2) {
    m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) ^ 8);
    if (m.u8(ebp + 0x6f) & 8) {
      m.w8(ebp + 0x74, (m.u8(ebp + 0x74) + 1) & 7);
      dir = m.u8(ebp + 0x74);
    } else dir = (al + m.u8(ebp + 0x39)) & 7;
  } else dir = (al + m.u8(ebp + 0x39)) & 7;
  gather(g, g.d(0xf4558 + dir * 4), m.u8(ebp + 0x38), 0x1b5df0, 0x1b3df0);
  g.setd(0xf40ac, g.d(0xf4578 + dir * 4));
  const team = m.u8(ebp + 0x31) & 3;
  const r = scan(g, ebp, (i) => S(0x162e54) + ((i * 0xb8) & 0xffff), (edi) => {
    if ((m.u8(edi + 0x31) & 3) === team) return true;
    if (m.u8(edi + 0xa5) !== 0) return true;
    if (m.u8(edi + 0x67) & 0x40) return true;
    if (m.s8(ebp + 0x93) >= 0x10) return true; // CMP byte,0x10; JGE (signed)
    if (!(m.u8(ebp + 0x67) & 4)) return true;
    if (m.u8(edi + 0x35) === 0x12) return true;
    return false;
  }, (edi) => [m.u16(edi + 0x2c), m.u16(edi + 0x2e)], (i) => losUnitUnit(g, g.b(0xfe980), i));
  if (r.dl & 0x80) r.dl = 0x7f;
  return r;
}

// FUN_000775a1: nearest enemy shot/object record (0x1b188c) in the facing direction
export function findEnemyObject(g, ebp, al) {
  const m = g.m;
  if ((m.u8(ebp + 0x87) & 0x10) || (m.u8(ebp + 0x62) & 0x20)) return { dh: 0xff, dl: null }; // DL is left unchanged by the original (callers only test DH)
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) ^ 0x40);
  let dir;
  if (m.u8(ebp + 0x6f) & 8) {
    m.w8(ebp + 0xa0, (m.u8(ebp + 0xa0) + 1) & 7);
    dir = m.u8(ebp + 0xa0);
  } else dir = (al + m.u8(ebp + 0x39)) & 7;
  gather(g, g.d(0xf4558 + dir * 4), m.u8(ebp + 0x38), 0x1b7ef0, 0x1b5ef0);
  g.setd(0xf40ac, g.d(0xf4598 + dir * 4));
  const bit = 1 << (m.u8(ebp + 0x31) & 3);
  g.setb(0xfe92f, bit);
  return scan(g, ebp, (i) => S(0x1b188c) + ((i * 0x28) & 0xffff), (edi) => !(m.u8(edi + 0x13) & bit),
    (edi) => [m.u16(edi), m.u16(edi + 2)], (i) => losUnitShot(g, g.b(0xfe980), i));
}

// FUN_00077a45: nearest critter record (0x182f54) in the facing direction
export function findCritter(g, ebp, al) {
  const m = g.m;
  if ((m.u8(ebp + 0x87) & 0x10) || (m.u8(ebp + 0x62) & 0x20)) return { dh: 0xff, dl: null }; // DL is left unchanged by the original (callers only test DH)
  const dir = (al + m.u8(ebp + 0x39)) & 7;
  gather(g, g.d(0xf4558 + dir * 4), m.u8(ebp + 0x38), 0x1b9ff0, 0x1b7ff0);
  g.setd(0xf40ac, g.d(0xf45b8 + dir * 4));
  g.setb(0xfe92f, 1 << (m.u8(ebp + 0x31) & 3));
  return scan(g, ebp, (i) => S(0x182f54) + ((i * 0x40) & 0xffff), (edi) => {
    if (m.u8(edi + 0x35) & 0xa) return true;
    if (m.u8(edi + 0x36) & 0x34) return true;
    const s = m.u8(edi + 0x3d);
    return s === 5 || s === 6 || s === 4;
  }, (edi) => [m.u16(edi), m.u16(edi + 2)], (i) => losUnitCritter(g, g.b(0xfe980), i));
}

// ---------------------------------------------------------------- line of sight
// FUN_0006cdcc: endpoint (tile-aligned centre, +8 for robots) and terrain height
function endpoint(g, ebp, at) {
  const m = g.m;
  const c = m.u8(ebp + 0x79) === 1 ? 8 : 0;
  m.w16(S(at), (m.u16(ebp + 0x2c) + c + 8) & 0xfff0);
  m.w16(S(at) + 2, (m.u16(ebp + 0x2e) + c + 8) & 0xfff0);
  m.w16(S(at) + 4, g.b(0x10714b + (m.u8(m.u32(ebp + 0x10)) & 0x7f)));
}

// target endpoint for records with x/y at +0/+2 (shots, critters): FUN_0006c935 body
function recordEndpoint(g, edi) {
  const m = g.m;
  g.setw(0xf3e8d, (m.u16(edi) + 8) & 0xfff0);
  g.setw(0xf3e8f, (m.u16(edi + 2) + 8) & 0xfff0);
  const cell = S(0xf6910) + (g.w(0xf3e8d) >> 4) + (g.w(0xf3e8f) & 0xfff0) * 8 + 0x4000;
  const h = g.b(0x10714b + (m.u8(cell) & 0x7f));
  if (h !== 0) return true; // STC: target on raised terrain
  g.setw(0xf3e91, h);
  return false;
}

function losUnitShot(g, ui, si) { // FUN_0006c935
  const ebp = S(0x162e54) + ((ui * 0xb8) & 0xffff);
  endpoint(g, ebp, 0xf3e87);
  if (recordEndpoint(g, S(0x1b188c) + ((si * 0x28) & 0xffff))) return true;
  return traceLine(g);
}

function losUnitCritter(g, ui, ci) { // FUN_0006c9ad
  const ebp = S(0x162e54) + ((ui * 0xb8) & 0xffff);
  endpoint(g, ebp, 0xf3e87);
  if (recordEndpoint(g, S(0x182f54) + ((ci * 0x40) & 0xffff))) return true;
  return traceLine(g);
}

export function losUnitUnit(g, ui, ti) { // FUN_0006ca27
  endpoint(g, S(0x162e54) + ((ui * 0xb8) & 0xffff), 0xf3e87);
  endpoint(g, S(0x162e54) + ((ti * 0xb8) & 0xffff), 0xf3e8d);
  return traceLine(g);
}

// 0x6ca5b: set up the 3D line (FUN_0006caef) and step it, comparing terrain heights.
// Returns true (CF) when the line is blocked.
function traceLine(g) {
  const [ax, bx, cx] = setupLine(g);
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  g.setw(0xf3e97, cx);
  let n = g.w(0xf3e9f);
  if (n === 0) return false;
  for (; n > 0; n--) {
    lineStep(g);
    if (g.b(0xff356)) g.unsupported(0x6cacd, 'line-of-sight debug drawing');
    const cell = S(0xfa910) + (g.w(0xf3e89) << 7) + g.w(0xf3e87);
    const h = g.m.s8((g.d(0x139904) + (g.m.u8(cell) & 0x7f)) >>> 0);
    if (h > g.sb(0xf3e8b)) return true; // CMP AL,[0xf3e8b]; JG (signed bytes)
  }
  return false;
}

export function setupLine(g) { // FUN_0006caef; returns [AX, BX, CX] as left in the registers
  if (g.w(0xf3e8b) !== 0) g.setw(0xf3e8b, g.w(0xf3e8b) + 1);
  if (g.w(0xf3e91) !== 0) g.setw(0xf3e91, g.w(0xf3e91) + 1);
  for (const a of [0xf3e87, 0xf3e89, 0xf3e8d, 0xf3e8f]) g.setw(a, g.w(a) >> 4);
  g.setw(0xf3ea1, 1);
  g.setw(0xf3ea3, 1);
  g.setw(0xf3ea5, 1);
  let ax = g.w(0xf3e8d);
  let bx = g.w(0xf3e8f);
  let cx = g.w(0xf3e91);
  if (!(s16(ax) > s16(g.w(0xf3e87)))) { // JG skips the swap (signed)
    let t = g.w(0xf3e87); g.setw(0xf3e87, ax); ax = t; g.setw(0xf3e8d, ax);
    t = g.w(0xf3e89); g.setw(0xf3e89, bx); bx = t; g.setw(0xf3e8f, bx);
    t = g.w(0xf3e8b); g.setw(0xf3e8b, cx); cx = t; g.setw(0xf3e91, cx);
  }
  ax = (ax - g.w(0xf3e87)) & 0xffff;
  bx = (bx - g.w(0xf3e89)) & 0xffff;
  if (bx & 0x8000) { g.setw(0xf3ea3, 0xffff); bx = (-bx) & 0xffff; }
  cx = (cx - g.w(0xf3e8b)) & 0xffff;
  if (cx & 0x8000) { cx = (-cx) & 0xffff; g.setw(0xf3ea5, 0xffff); }
  const sax = s16(ax), sbx = s16(bx), scx = s16(cx);
  if (sax > sbx) {
    if (!(scx > sax)) {
      g.setw(0xf3e9f, ax);
      const dx = ax >> 1;
      g.setw(0xf3ea9, dx); g.setw(0xf3eab, dx); g.setw(0xf3ea7, 0);
      g.setd(0xf4070, S(0x6cc5e));
      return [ax, bx, cx];
    }
  } else if (!(scx > sbx)) {
    g.setw(0xf3e9f, bx);
    const dx = bx >> 1;
    g.setw(0xf3eab, dx); g.setw(0xf3ea7, dx); g.setw(0xf3ea9, 0);
    g.setd(0xf4070, S(0x6ccd8));
    return [ax, bx, cx];
  }
  g.setw(0xf3e9f, cx);
  const dx = cx >> 1;
  g.setw(0xf3eab, 0); g.setw(0xf3ea7, dx); g.setw(0xf3ea9, dx);
  g.setd(0xf4070, S(0x6cd52));
  return [ax, bx, cx];
}

// [0xf4070]: one of the three step functions 0x6cc5e / 0x6ccd8 / 0x6cd52
export function lineStep(g) {
  const f = g.d(0xf4070) - 0x20f000;
  let ax = g.w(0xf3e87), bx = g.w(0xf3e89), dx = g.w(0xf3e8b);
  const a1 = g.w(0xf3ea1), a3 = g.w(0xf3ea3), a5 = g.w(0xf3ea5);
  const e3 = g.w(0xf3e93), e5 = g.w(0xf3e95), e7 = g.w(0xf3e97);
  const w = (v) => v & 0xffff;
  if (f === 0x6cc5e) { // major axis x: SI=[ea9], DI=[eab]
    let si = g.w(0xf3ea9), di = g.w(0xf3eab);
    ax = w(ax + a1);
    si = w(si - e5); if (si & 0x8000) { si = w(si + e3); bx = w(bx + a3); }
    di = w(di - e7); if (di & 0x8000) { di = w(di + e3); dx = w(dx + a5); }
    g.setw(0xf3ea9, si); g.setw(0xf3eab, di);
  } else if (f === 0x6ccd8) { // major axis y: SI=[ea7], DI=[eab]
    let si = g.w(0xf3ea7), di = g.w(0xf3eab);
    bx = w(bx + a3);
    si = w(si - e3); if (si & 0x8000) { si = w(si + e5); ax = w(ax + a1); }
    di = w(di - e7); if (di & 0x8000) { di = w(di + e5); dx = w(dx + a5); }
    g.setw(0xf3ea7, si); g.setw(0xf3eab, di);
  } else if (f === 0x6cd52) { // major axis height: SI=[ea7], DI=[ea9]
    let si = g.w(0xf3ea7), di = g.w(0xf3ea9);
    dx = w(dx + a5);
    si = w(si - e3); if (si & 0x8000) { si = w(si + e7); ax = w(ax + a1); }
    di = w(di - e5); if (di & 0x8000) { di = w(di + e7); bx = w(bx + a3); }
    g.setw(0xf3ea7, si); g.setw(0xf3ea9, di);
  } else {
    g.unsupported(f, 'unknown line step function');
    return;
  }
  g.setw(0xf3e87, ax); g.setw(0xf3e89, bx); g.setw(0xf3e8b, dx);
}

// FUN_0006c902: line of sight between two map points (AX, BX) and (CX, DX) at height 0 (the
// words 0xf3e8b / 0xf3e91 cleared), then FUN_0006ca5b. Returns true (CF) when blocked.
export function losPoints(g, ax, bx, cx, dx) {
  g.setw(0xf3e8b, 0);
  g.setw(0xf3e91, 0);
  g.setw(0xf3e87, ax);
  g.setw(0xf3e89, bx);
  g.setw(0xf3e8d, cx);
  g.setw(0xf3e8f, dx);
  return traceLine(g);
}
