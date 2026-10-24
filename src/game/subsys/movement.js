// Unit movement orders and waypoint chains (static addresses in comments).
// Waypoints are 8-byte records in the pool 0xd7adb (x, y, next; next = -1 marks a free
// record). A unit's current path is +0x14, a secondary chain +0xc (used while +0x31 bit 5).
import { S } from '../memory.js';
import { buildingAt } from './unitsprites.js';
import { enterReserved, membersUndo, membersDie } from './takeover.js';

const s16 = (v) => (v << 16) >> 16;
const s8 = (v) => (v << 24) >> 24;
const w16 = (v) => v & 0xffff;
const UNITS = 0x162e54;
const UNIT = 0xb8;

// FUN_0007a366: free the chain whose head pointer is at `p` (live), then clear the head
function freeChain(g, p) {
  const m = g.m;
  let ebx = m.u32(p);
  while (ebx !== 0 && ebx >= S(0xd7adb) && ebx < S(0xf3cdb)) {
    const next = m.u32(ebx + 4);
    m.w32(ebx + 4, 0xffffffff);
    ebx = next;
  }
  m.w32(p, 0);
}

// FUN_0007a326: drop both chains (the path only for members / units with +0x31 bit 2)
export function dropChains(g, ebp) {
  const m = g.m;
  if ((m.u8(ebp + 0x31) & 4) || m.u8(ebp + 0x5c) !== 0xff) {
    freeChain(g, ebp + 0x14);
    const r = m.u32(ebp + 8);
    m.w8((r + 0x17) >>> 0, m.u8((r + 0x17) >>> 0) & 0xfe);
  }
  freeChain(g, ebp + 0xc);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xdf);
}

// FUN_0007a356
export function dropSecondary(g, ebp) {
  freeChain(g, ebp + 0xc);
  g.m.w8(ebp + 0x31, g.m.u8(ebp + 0x31) & 0xdf);
}

// FUN_000607b9 (replace = true: [0x1396ad] = 1, new single-waypoint path) and
// FUN_00060829 (replace = false: push a waypoint in front of the current path).
// Returns true (CF) when the pool is full.
export function newWaypoint(g, ebp, ax, bx, replace) {
  const m = g.m;
  g.setb(0x1396ad, replace ? 1 : 0);
  let edi = S(0xd7adb);
  let n = 0x12c0;
  for (; n > 0; n--, edi += 8) if (m.u32(edi + 4) === 0xffffffff) break;
  if (n === 0) return true;
  if (replace) {
    dropChains(g, ebp);
    m.w16(edi, ax);
    m.w16(edi + 2, bx);
    m.w32(edi + 4, 0);
  } else {
    m.w16(edi, ax);
    m.w16(edi + 2, bx);
    dropSecondary(g, ebp);
    m.w32(edi + 4, m.u32(ebp + 0x14));
  }
  m.w32(ebp + 0x14, edi); // FUN_0001b130 (its duplicate check only executes a NOP)
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xdf);
  return false;
}

// FUN_0007a484: if the next waypoint lies inside a building of type 0 well below the unit,
// first walk to its door
function detourBuilding(g, ebp) {
  const m = g.m;
  const saved = g.d(0xf4154);
  const ecx = m.u32(ebp + 0x14);
  const r = buildingAt(g, m.u16(ecx), m.u16(ecx + 2), false); // FUN_00028e6e
  if (r && m.u8(g.d(0xf4154) + 4) === 0) {
    const bx = w16(r.bx + 0x40);
    if (s16(bx - m.u16(ebp + 0x2e)) > 0x40) newWaypoint(g, ebp, r.ax, bx, false);
  }
  g.setd(0xf4154, saved);
}

// FUN_0007a451: unit type 0x24 and a destroyed building at waypoint `ecx`
function detourRuin(g, ebp, ecx) {
  const m = g.m;
  if (m.u8(ebp + 0x30) !== 0x24) return;
  const r = buildingAt(g, m.u16(ecx), m.u16(ecx + 2), true); // FUN_00028f3f
  if (!r) return;
  const bx = w16(r.bx + 0x40);
  if (s16(bx - m.u16(ebp + 0x2e)) > 0x40) newWaypoint(g, ebp, r.ax, bx, false);
}

// FUN_0007a395: has the unit reached its current waypoint? Returns {al, cf}:
// al = 1 when still moving / advanced to the next waypoint, cf = no path left (or chain switch)
export function advancePath(g, ebp) {
  const m = g.m;
  let edi;
  const toPrimary = () => {
    edi = m.u32(ebp + 0x14);
    return edi !== 0;
  };
  const endSecondary = () => { // 0x7a42b
    m.w32(ebp + 0xc, 0);
    m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xdf);
    if (m.u8(ebp + 0x5c) === 0xff) {
      const ebx = g.d(0xf3f84);
      m.w8(ebx + 8, m.u8(ebx + 0x3c));
    }
  };
  // 0x7a400; eaxIn = EAX when it is known (the link dword of a reached waypoint: 0 / -1), so that EAX after the
  // XOR AL,AL (0x7a417) is known too: `eax` of the result (null = the caller's EAX, not tracked)
  const noPath = (eaxIn = null) => {
    m.w32(ebp + 0x14, 0);
    if (m.u8(ebp + 0x5c) === 0xff) {
      const ebx = g.d(0xf3f84);
      m.w8(ebx + 9, m.u8(ebx + 9) & 0xf7);
    }
    return { al: 0, cf: true, eax: eaxIn === null ? null : (eaxIn & 0xffffff00) >>> 0 };
  };
  let have;
  if (m.u8(ebp + 0x31) & 0x20) {
    edi = m.u32(ebp + 0xc);
    if (edi === 0) { endSecondary(); have = toPrimary(); } else have = true;
  } else have = toPrimary();
  for (;;) {
    if (!have) return noPath();
    if (w16(m.u16(edi) - 8) !== m.u16(ebp + 0x2c) || w16(m.u16(edi + 2) - 8) !== m.u16(ebp + 0x2e)) {
      return { al: 1, cf: false };
    }
    const eax = m.u32(edi + 4);
    m.w32(edi + 4, 0xffffffff);
    if (m.u8(ebp + 0x31) & 0x20) {
      if (eax !== 0 && eax !== 0xffffffff) {
        m.w32(ebp + 0xc, eax);
        return { al: 1, cf: true };
      }
      endSecondary();
      have = toPrimary();
      continue;
    }
    m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xfd);
    if (eax === 0xffffffff || eax === 0) return noPath(eax);
    m.w32(ebp + 0x14, eax); // FUN_0001b130
    detourBuilding(g, ebp);
    detourRuin(g, ebp, eax);
    return { al: 1, cf: false };
  }
}

// FUN_00079fee
export function clearMode89(g, ebp) {
  if (!(g.m.u8(ebp + 0x98) & 0x10)) g.m.w8(ebp + 0x89, 0);
}

// FUN_000612c6 (unit in EDI): leave the vehicle/transport slot
export function leaveSlot(g, edi) {
  const m = g.m;
  if (!(m.u8(edi + 0x31) & 8)) return;
  m.w8(edi + 0x31, m.u8(edi + 0x31) & 0xf7);
  m.w8(edi + 0x5b, 0);
  const a = S(0x1b1899) + 0x28 * m.u8(edi + 0x36);
  m.w8(a, m.u8(a) & 0xfe);
}

// FUN_0007a2d3: head for the current waypoint. Returns CF (true = nothing to do)
export function followPath(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x6f) & 1) return true;
  m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) & 0xbf);
  let esi = m.u32(ebp + 0x14);
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0x7f);
  if (m.u8(ebp + 0x31) & 0x20) {
    esi = m.u32(ebp + 0xc);
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) | 0x80);
  }
  if (esi === 0) return true;
  const ax = m.u16(esi);
  const bx = m.u16(esi + 2);
  if (!(m.u8(ebp + 0x31) & 8)) {
    clearMode89(g, ebp);
    leaveSlot(g, ebp);
  }
  const cf = startMove(g, ebp, w16(ax - 8), w16(bx - 8));
  m.w8(ebp + 0x5f, 0);
  return cf;
}

// FUN_000572af: forget the paired unit (+0x6d/+0x6e)
function unpair(g, ebp) {
  if (g.m.u8(ebp + 0x6e) !== 0xff) {
    g.m.w8(ebp + 0x6d, 0xff);
    g.m.w8(ebp + 0x6e, 0xff);
  }
}

// FUN_00057224: units flagged in +0x6f bit 0 release their parked spot first
export function releaseSpot(g, ebp) {
  const m = g.m;
  if (!(m.u8(ebp + 0x6f) & 1)) return;
  m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) & 0xfc);
  unpair(g, ebp);
  if (m.u8(ebp + 0x79) !== 1) return;
  const rec = m.u32(ebp + 8);
  if (m.u8(rec + 0x17) & 4) {
    m.w8(rec + 0x17, m.u8(rec + 0x17) & 0xfb);
    const cell = S(0xf6910) + (m.u16(ebp + 0x2c) >> 4) + (m.u16(ebp + 0x2e) & 0xfff0) * 8 + 0x4000;
    m.w16(cell, (m.u16(cell) & 0x8080) | m.u16(rec + 0x1c));
    m.w16(cell + 0x80, (m.u16(cell + 0x80) & 0x8080) | m.u16(rec + 0x1e));
  }
  for (;;) {
    if (!(m.u8(ebp + 0x31) & 4)) return;
    if (!followPath(g, ebp)) {
      const r = m.u32(ebp + 8);
      m.w8((r + 0x17) >>> 0, (m.u8((r + 0x17) >>> 0) | 1) & 0xfd);
      return;
    }
    if (advancePath(g, ebp).al === 0) return;
  }
}

// FUN_0007a234: reload the step counter +0x3c from the speed table 0x107e4a
function reloadSpeed(g, ebp) {
  const m = g.m;
  const cl = g.b(0x107e4a + m.u8(ebp + 0x88));
  const c = s8(m.u8(ebp + 0x3c));
  if (c > 0 && s8(cl) > c) return;
  m.w8(ebp + 0x3c, cl);
}

// Octant of (x1,y1) seen from (x0,y0) plus the line setup shared by FUN_00059cd8 and
// FUN_0007a04e. Returns {dir, major, half, minor, kind, sign}.
function octant(x0, y0, x1, y1) {
  let ax;
  let kindBase;
  const right = s16(x1) > s16(x0); // SUB AX; JLE (signed compare)
  ax = w16(x1 - x0);
  if (!right) ax = w16(-ax);
  let bx = w16(y1 - y0);
  let cx = bx;
  let sign = 1;
  if (bx & 0x8000) { bx = w16(-bx); sign = 0xff; }
  let dir;
  let major;
  let half;
  let minor;
  if (ax >= bx) { // CMP AX,BX; JC not taken (unsigned)
    major = ax;
    half = w16(s16(ax) >> 1);
    minor = bx;
    kindBase = 0;
    const a = s16(half);
    if (cx & 0x8000) {
      cx = s16(w16(-cx));
      dir = right ? (cx <= a ? 2 : 1) : (a > cx ? 6 : 7);
    } else {
      cx = s16(cx);
      dir = right ? (cx > a ? 3 : 2) : (a > cx ? 6 : 5);
    }
  } else {
    major = bx;
    half = w16(s16(bx) >> 1);
    minor = ax;
    kindBase = 2;
    let c = w16(s16(cx) >> 1);
    const a = s16(ax);
    if (c & 0x8000) {
      c = s16(w16(-c));
      dir = right ? (a < c ? 0 : 1) : (a < c ? 0 : 7);
    } else {
      c = s16(c);
      dir = right ? (a < c ? 4 : 3) : (a < c ? 4 : 5);
    }
  }
  return { dir, major, half, minor, kind: kindBase + (right ? 0 : 4), sign };
}

// FUN_00059cd8: direction 0..7 from (si,di) to (cx,dx)
export function directionTo(x0, y0, x1, y1) {
  return octant(x0, y0, x1, y1).dir;
}

// FUN_000613df: the group heading +0xa changed: clear bit 7 of +0x31 for every member
function setGroupHeading(g, x0, y0, x1, y1) {
  const m = g.m;
  const dx = (0x400 - (directionTo(x0, y0, x1, y1) << 7)) & 0x3ff;
  const ebx = g.d(0xf3f84);
  if (m.u16(ebx + 0xa) === dx) return;
  m.w16(ebx + 0xa, dx);
  for (let i = 0; i < 0x15; i++) {
    const idx = m.u8(ebx + 0x13 + i);
    if (idx === 0xff) continue;
    const a = S(0x162e85) + ((idx * UNIT) & 0xffff);
    m.w8(a, m.u8(a) & 0x7f);
  }
}

// FUN_0007a04e: start walking to (ax, bx). Returns CF (true = already there / cannot walk)
export function startMove(g, ebp, ax, bx) {
  const m = g.m;
  if (ax === m.u16(ebp + 0x2c) && bx === m.u16(ebp + 0x2e)) return true;
  releaseSpot(g, ebp);
  m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) & 0xfb);
  const k = m.u8(ebp + 0x79);
  if (m.u8(ebp + 0x35) === 2 || k === 1) {
    const r = m.u32(ebp + 8);
    m.w8((r + 0x17) >>> 0, m.u8((r + 0x17) >>> 0) | 1);
  } else {
    if (k === 2 || k === 4 || k === 5 || k === 6) return true;
    m.w8(ebp + 0x35, 2);
    if (m.u8(ebp + 0x32) & 0xfc) m.w8(ebp + 0x32, 0);
    reloadSpeed(g, ebp);
  }
  if ((m.u8(ebp + 0x5c) & 0x80) && !(m.u8(ebp + 0x62) & 0x40)) {
    setGroupHeading(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), ax, bx);
    const esi = g.d(0xf3f84);
    if (m.u8(esi + 0x3f) === 0) m.w8(esi + 9, m.u8(esi + 9) | 1);
  }
  const o = octant(m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), ax, bx);
  m.w8(ebp + 0x40, o.sign);
  m.w16(ebp + 0x48, o.major);
  m.w16(ebp + 0x4a, o.major);
  m.w16(ebp + 0x4c, o.half);
  m.w16(ebp + 0x4e, o.minor);
  m.w8(ebp + 0x7e, o.kind);
  m.w8(ebp + 0x39, o.dir);
  if (m.u16(ebp + 0x48) === 0) m.w16(ebp + 0x48, 1);
  m.w8(ebp + 0x9e, 0xff);
  m.w8(ebp + 0x9f, 0);
  return false;
}

// FUN_000773d5: this member's formation spot (rotated by the group heading) next to the
// leader. Returns {cf, ax, bx}
export function formationSpot(g, ebp) {
  const m = g.m;
  const none = { cf: true, ax: 0, bx: 0 };
  if (m.u8(ebp + 0x31) & 8) return none;
  let cl = m.u8(ebp + 0x5c);
  if (cl === 0 || (cl & 0x80)) return none;
  cl--;
  const ebx = g.d(0xf3f84);
  const dl = (m.u8(ebx + 8) + 1) & 0xff;
  const edx = g.d(0xd63bc + dl * 4);
  if (g.b(0x13b5dd) === 0) {
    if (m.u8(ebp + 0x87) & 0x10) {
      // 0x77413: a member on a boarding job walks to / enters at the group's spot (+0x32 / +0x38) [takeover.js]
      const ax = m.u16(ebx + 0x32), bx = m.u16(ebx + 0x38);
      if (m.u16(ebp + 0x2c) !== ax || m.u16(ebp + 0x2e) !== bx) return { cf: false, ax, bx };
      if (enterReserved(g, ebp)) { membersUndo(g, ebp); membersDie(g, ebp); }
      return { cf: true, ax, bx };
    }
    if (!(m.u8(ebx + 9) & 1)) return none;
  }
  const edi = (m.u16(ebx + 0xa) + g.d(0xf4038)) >>> 0;
  const esi = edx + cl * 2;
  const by = s8(m.u8(esi + 1));
  const bxo = s8(m.u8(esi));
  const cos = m.s16(edi + 0x100);
  const sin = m.s16(edi);
  const fx = (v) => w16((v | 0) >> 10); // IMUL word + FUN_00063800 (DX:AX >> 10)
  const rx = w16(fx(bxo * cos) + fx(by * sin));
  const ry = w16(fx(by * cos) - fx(bxo * sin));
  const leader = S(UNITS) + ((m.u8(ebx + 0x13) * UNIT) & 0xffff);
  return { cf: false, ax: w16(m.u16(leader + 0x2c) + rx), bx: w16(m.u16(leader + 0x2e) + ry) };
}

// FUN_000773a7: CF when (ax,bx) is at least 32 pixels away
function far(g, ebp, ax, bx) {
  const dx = s16(ax - g.m.u16(ebp + 0x2c));
  const dy = s16(bx - g.m.u16(ebp + 0x2e));
  return ((dx * dx + dy * dy) >>> 0) >= 0x400;
}

// FUN_00077331: idle regroup: continue a path, or walk back to the formation spot
export function regroup(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x31) & 0x40) return;
  if (advancePath(g, ebp).al !== 0) {
    followPath(g, ebp);
    return;
  }
  const ebx = g.d(0xf3f84);
  if (m.u8(ebx + 0x3f) !== 0) return;
  m.w8(ebp + 0x89, 4); // FUN_00079fde
  if (!(m.u8(ebx + 9) & 1)) clearMode89(g, ebp);
  const spot = formationSpot(g, ebp);
  if (spot.cf) return;
  if (g.b(0x13b5dd) === 0 && !far(g, ebp, spot.ax, spot.bx)) {
    const cf = startMove(g, ebp, spot.ax, spot.bx);
    m.w8(ebp + 0x35, 7);
    if (!cf && s16(m.u16(ebp + 0x48)) > 5) return;
    m.w8(ebp + 0x31, m.u8(ebp + 0x31) | 0x80);
    return;
  }
  newWaypoint(g, ebp, spot.ax, spot.bx, true);
  followPath(g, ebp);
  m.w8(ebp + 0x89, 4);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0x7f);
}

// FUN_000571ac: a vehicle that reached its parking spot (+0x6f bit 0). A robot (+0x79 = 1)
// saves the two plane-1 cell words under it in its record (+0x1c / +0x1e, masked 0x7f7f),
// flags the record (+0x17 bit 2) and itself (+0x6f bit 1) and turns its 2x2 cells into class
// 0x13 (the high bits kept); others go to state 0x16. +0x70 = 0xaf (the parking timer).
export function parkVehicle(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x79) === 1) {
    const esi = S(0xf6910) + (m.u16(ebp + 0x2c) >> 4) + (m.u16(ebp + 0x2e) & 0xfff0) * 8 + 0x4000;
    const rec = m.u32(ebp + 8);
    m.w16(rec + 0x1c, m.u16(esi) & 0x7f7f);
    m.w16(rec + 0x1e, m.u16(esi + 0x80) & 0x7f7f);
    m.w8(rec + 0x17, m.u8(rec + 0x17) | 4);
    m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) | 2);
    for (const o of [0, 1, 0x80, 0x81]) m.w8(esi + o, (m.u8(esi + o) & 0x80) | 0x13);
  } else m.w8(ebp + 0x35, 0x16);
  m.w8(ebp + 0x70, 0xaf);
}

// FUN_000570f1: a vehicle parked (+0x6f bit 0) next to the unit +0x6e: while that one is still
// within 0x30 pixels on both axes (a robot: alive and its timer +0x70 running; other units: a
// live member of its group within 0x30 / < 0x30, FUN_00057150) it stays; else it leaves the
// spot (FUN_00057224). Returns CF (true = left).
export function parkedCheck(g, ebp) {
  const m = g.m;
  if (!(m.u8(ebp + 0x6f) & 1)) return false;
  const esi = S(0x162e54) + ((0xb8 * m.u8(ebp + 0x6e)) & 0xffff);
  const near = (a, b, strict) => {
    let d = s16(w16(a - b));
    if (d < 0) d = s16(w16(-d));
    return strict ? d < 0x30 : d <= 0x30;
  };
  let stay;
  if (m.u8(esi + 0x79) === 1) {
    stay = false;
    if (m.u8(esi + 0x31) & 4) {
      m.w8(ebp + 0x70, m.u8(ebp + 0x70) - 1);
      if (m.u8(ebp + 0x70) !== 0) stay = near(m.u16(esi + 0x2c), m.u16(ebp + 0x2c)) && near(m.u16(esi + 0x2e), m.u16(ebp + 0x2e));
    }
  } else { // FUN_00057150: CF = a member within reach = stay (the caller leaves on JNC) [oracle: idle-state-16]
    const grp = S(0x1857b7) + ((0x48 * m.u8(esi + 0x5d)) & 0xffff);
    let found = false;
    for (let i = 0; i < 0x15; i++) {
      const al = m.u8(grp + i);
      if (al === 0xff) continue;
      const u = S(0x162e54) + ((al * 0xb8) & 0xffff);
      if (!(m.u8(u + 0x31) & 4)) continue;
      if (!near(m.u16(u + 0x2c), m.u16(ebp + 0x2c))) continue;
      if (near(m.u16(u + 0x2e), m.u16(ebp + 0x2e), true)) { found = true; break; }
    }
    stay = found;
  }
  if (stay) return false;
  releaseSpot(g, ebp);
  return true;
}
