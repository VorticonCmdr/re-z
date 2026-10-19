// Idle animations of soldiers: the starters of table 0x1395eb (picked by FUN_0005fa8e in
// robots.js, row = group +0x41, column = rand & 3) and the unit states they lead to (via state
// 0x2a, which turns to +0x86 and then continues in state +0x85). Static addresses in comments.
import { S } from '../memory.js';
import { rand } from '../core.js';
import { randRange } from './fxcommon.js';
import { findEnemyUnit } from './targeting.js';
import { stopUnit } from './orders.js';
import { startMove } from './movement.js';

// FUN_000622c6: CF when the plane-1 cell under the unit's feet (+5, +0xb) is water or bridge
// (classes 9, 0x26, 0x27, 0x2a)
export function feetOnWater(g, ebp) {
  const m = g.m;
  const ax = (m.u16(ebp + 0x2c) + 5) & 0xffff;
  const bx = (m.u16(ebp + 0x2e) + 0xb) & 0xffff;
  const esi = S(0xf6910) + (ax >>> 4) + (bx & 0xfff0) * 8; // FUN_0005f36d
  const al = m.u8(esi + 0x4000) & 0x7f;
  return al === 0x9 || al === 0x26 || al === 0x27 || al === 0x2a;
}

// FUN_0006149e: may a group member go on with an idle animation? CF (true) = no: leaders and
// units without a group, a group that holds (+9 bit 0), regroups (+0x3d), has an order (+0x3a,
// unless [0x115728]) or still has a running timer (+0x10) with members, or an enemy unit
// ahead within twice the range byte +4. The nearest-enemy result DX is stored at 0xf3e99.
export function idleBlocked(g, ebp) {
  const m = g.m;
  const c5c = m.u8(ebp + 0x5c);
  if (c5c === 0 || c5c === 0xff) return true;
  const grp = m.u8(ebp + 0x5d);
  if (grp === 0xff) return true;
  const esi = S(0x1857a4) + ((grp * 0x48) & 0xffff);
  if (m.u8(esi + 9) & 1) return true;
  if (m.u8(esi + 0x3d) !== 0) return true;
  if (g.b(0x115728) === 0 && m.u8(esi + 0x3a) !== 0) return true;
  if (m.u8(esi + 0x10) !== 0 && m.u8(esi + 0x12) !== 0) return true;
  const r = findEnemyUnit(g, ebp, 0); // AL = 0
  if (r.dl === null) {
    // an early exit of FUN_00077515 leaves DL as the caller had it: not modelled
    g.unsupported(0x614f1, 'DX of FUN_00077515 early exit stored to 0xf3e99 (DL unknown)');
    g.setb(0xf3e9a, r.dh);
  } else g.setw(0xf3e99, (r.dh << 8) | r.dl);
  if (r.dh === 0xff) return false;
  return !(((r.dl * 2) & 0xff) > m.u8(ebp + 4)); // ADD DL,DL; CMP DL,[EBP+4]; JA -> CLC
}

// ---- starters (table 0x1395eb); CF (true) = not started --------------------------------

// common tail of the turn-then-animate starters: state 0x2a towards facing 4, then +0x85
function turnThen(g, ebp, next) {
  const m = g.m;
  m.w8(ebp + 0x85, next);
  m.w8(ebp + 0x35, 0x2a);
  m.w8(ebp + 0x86, 4);
}

// FUN_000623f8
function idle623f8(g, ebp) {
  if (feetOnWater(g, ebp)) return true;
  const m = g.m;
  turnThen(g, ebp, 0x2d);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7b, 7);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7d, 3);
  return false;
}

// FUN_00062803
function idle62803(g, ebp) {
  if (feetOnWater(g, ebp)) return true;
  const m = g.m;
  turnThen(g, ebp, 0x1d);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7f, 0);
  m.w8(ebp + 0x7b, randRange(g, 5, 7) & 0xff); // FUN_0006f2ec
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7d, (rand(g, 0x6283d) & 7) | 2);
  return false;
}

// FUN_0006288d
function idle6288d(g, ebp) {
  if (feetOnWater(g, ebp)) return true;
  const m = g.m;
  turnThen(g, ebp, 0x22);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x32, 0);
  return false;
}

// FUN_000628dd
function idle628dd(g, ebp) {
  if (feetOnWater(g, ebp)) return true;
  const m = g.m;
  turnThen(g, ebp, 0x26);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7f, 0);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7d, randRange(g, 0x64, 0x96) & 0xff);
  return false;
}

// FUN_0006284b: state 0x1f, frame = facing & 6 times 1.5
function idle6284b(g, ebp) {
  if (feetOnWater(g, ebp)) return true;
  const m = g.m;
  m.w8(ebp + 0x35, 0x1f);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7f, 0);
  m.w8(ebp + 0x7b, (rand(g, 0x62863) & 7) | 3);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7d, 0x14);
  const al = m.u8(ebp + 0x39) & 6;
  m.w8(ebp + 0x39, al);
  m.w8(ebp + 0x32, (al + (al >> 1)) & 0xff);
  return false;
}

// FUN_00062979: state 0x2b (only when FUN_0006149e allows it; its CF is returned as is)
function idle62979(g, ebp) {
  if (feetOnWater(g, ebp)) return true;
  if (idleBlocked(g, ebp)) return true;
  const m = g.m;
  m.w8(ebp + 0x35, 0x2b);
  const al = m.u8(ebp + 0x39) & 0xe;
  m.w8(ebp + 0x32, (al + (al >> 1)) & 0xff);
  m.w8(ebp + 0x7f, 0xff);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7b, 3);
  m.w8(ebp + 0x7d, 4);
  return false;
}

// FUN_00062568. Its JS 0x625bc after AND AX,0xff is dead (SF is always clear), so the
// variant 0x625bc (+0x85 = 0x1e) never starts from here; the RNG draw remains.
function idle62568(g, ebp) {
  if (feetOnWater(g, ebp)) return true;
  const m = g.m;
  rand(g, 0x62574);
  turnThen(g, ebp, 0x1c);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7f, 0);
  m.w8(ebp + 0x7b, randRange(g, 5, 7) & 0xff);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7d, (rand(g, 0x625ad) & 0xf) | 2);
  return false;
}

// FUN_0006252c
function idle6252c(g, ebp) {
  if (feetOnWater(g, ebp)) return true;
  const m = g.m;
  turnThen(g, ebp, 0x1b);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7f, 0);
  m.w8(ebp + 0x7b, randRange(g, 5, 7) & 0xff);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7d, 0);
  return false;
}

// FUN_000624e4
function idle624e4(g, ebp) {
  if (feetOnWater(g, ebp)) return true;
  const m = g.m;
  turnThen(g, ebp, 0x1a);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7f, 0);
  m.w8(ebp + 0x7b, randRange(g, 5, 7) & 0xff);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7d, (rand(g, 0x6251e) & 0xf) | 8);
  return false;
}

// ---- group gathering (FUN_0005fb8d, state 0x19) -----------------------------------------
// List 0x139534 (5 dwords, -1 = end): the units taking part; [0x13954c] = the next free entry
// (live pointer). Member picks draw slots 0..15 of the group's +0x13 bytes without repetition
// (marks 0x1395ba, count [0x1395ca], group pointer [0xf4138]).
const LIST = 0x139534;
const UNITS = 0x162e54;
const unitIdx16 = (ebp) => Math.floor(((ebp - S(UNITS)) & 0xffff) / 0xb8); // DIV CL (AX / 0xb8)

function clearList(g) {
  for (let i = 0; i < 5; i++) g.setd(LIST + i * 4, 0xffffffff);
}

function startPicks(g) {
  g.setb(0x1395ca, 0x10);
  for (let i = 0; i < 16; i++) g.setb(0x1395ba + i, 0xff);
}

// the pick loop shared by FUN_0005fe15 (want = state 1) and FUN_000629e8 (want = 0x19):
// a group member other than ebp that is not the leader and in state `want`, or null
function pickMember(g, ebp, want, ret) {
  const m = g.m;
  g.setd(0xf4138, (S(0x1857b7) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff)) >>> 0);
  for (;;) {
    const n = g.b(0x1395ca);
    if (n === 0 || (n & 0x80)) return null;
    let ebx = rand(g, ret) & 0xf;
    while (g.b(0x1395ba + ebx) !== 0xff) ebx = (ebx + 1) & 0xf;
    g.setb(0x1395ba + ebx, 0);
    let p = g.d(0xf4138);
    g.setb(0x1395ca, n - 1);
    p = ((p & 0xffff0000) | ((p + ebx) & 0xffff)) >>> 0; // ADD BX,AX
    const al = m.u8(p);
    if (al === 0xff) continue;
    if (al === (unitIdx16(ebp) & 0xff)) continue;
    const esi = S(UNITS) + ((al * 0xb8) & 0xffff);
    if (m.u8(esi + 0x35) !== want) continue;
    if (m.u8(esi + 0x5c) === 0xff) continue;
    return esi;
  }
}

// FUN_000291d1 (CF only): an object (200 records of 0x28 at 0x1b188c) whose box holds (ax, bx);
// [0x11d769] selects the box size and is cleared
function objectHit(g, ax, bx) {
  const m = g.m;
  const s16 = (v) => (v << 16) >> 16;
  let hit = false;
  for (let n = 0, esi = S(0x1b188c); n < 0xc8; n++, esi += 0x28) {
    if (m.u16(esi) === 0xffff) continue;
    if (g.b(0x11d6f0) === 0 && !(m.u8(esi + 0xd) & 0x50)) continue;
    if (s16(ax) < m.s16(esi)) continue;
    if (s16(bx) < m.s16(esi + 2)) continue;
    const edi = m.u32(esi + 4);
    const edx = g.b(0x11d769) === 0 ? (((m.u8(edi + 0x12) + 1) & 3) << 3) : m.u8(edi + 0x14);
    if (s16(ax - edx) > m.s16(esi)) continue;
    if (s16(bx - edx) > m.s16(esi + 2)) continue;
    hit = true;
    break;
  }
  g.setb(0x11d769, 0);
  return hit;
}

// FUN_00078dfc from unit 0 with [0xf404c] = 0x13b65c: is an active unit (not state 0x12, no
// +0x87 bit 4) in the box (x-0xe..x-2, y-0xe..y-2) moved by its type's offsets (FUN_00078f25)?
function unitInBox(g, ax, bx) {
  const m = g.m;
  const s16 = (v) => (v << 16) >> 16;
  const s8 = (v) => (v << 24) >> 24;
  g.setd(0xf404c, S(0x13b65c));
  for (let n = 0, ebp = S(UNITS); n < 0xf0; n++, ebp += 0xb8) {
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    if (m.u8(ebp + 0x35) === 0x12) continue;
    if (m.u8(ebp + 0x87) & 0x10) continue;
    let a = ax - 0xe, b = bx - 0xe, si = ax - 2, di = bx - 2;
    if (m.u8(ebp + 0x30) !== 0xff) {
      const k = (g.d(0xf404c) + ((m.u8(S(0x1394e8) + m.u8(ebp + 0x30)) << 2) & 0xff)) >>> 0;
      a += s8(m.u8(k)); b += s8(m.u8(k + 1)); si += s8(m.u8(k + 2)); di += s8(m.u8(k + 3));
    }
    const ux = m.s16(ebp + 0x2c), uy = m.s16(ebp + 0x2e);
    if (s16(a) > ux || s16(si) < ux || s16(b) > uy || s16(di) < uy) continue;
    return true;
  }
  return false;
}

// FUN_0005fea9: may a unit stand at (ax, bx)? The 2x2 plane-1 cells from it are class 0 or
// 0x16, no object (FUN_000291d1) and no unit (FUN_00078dfc) there. Returns CF (true = no).
function spotBlocked(g, ax, bx) {
  const m = g.m;
  g.setw(0x1156b6, ax);
  g.setw(0x1156b8, bx);
  const esi = S(0xf6910) + ((ax & 0xffff) >>> 4) + (bx & 0xfff0) * 8 + 0x4000; // FUN_0005f36d
  for (const o of [0, 1, 0x80, 0x81]) {
    const c = m.u8(esi + o) & 0x7f;
    if (c !== 0 && c !== 0x16) return true;
  }
  if (objectHit(g, g.w(0x1156b6), g.w(0x1156b8))) return true;
  return unitInBox(g, ax, bx);
}

// the place of the gathering's member `idx` (table 0x1395aa) around [0x139552], [0x139554]
function placeOf(g, idx) {
  return [
    (g.w(0x139552) + g.w(0x1395aa + idx * 4)) & 0xffff,
    (g.w(0x139554) + g.w(0x1395aa + idx * 4 + 2)) & 0xffff,
  ];
}

// 0x5fd1e / 0x5fdb0: start the walk (FUN_0007a04e); a leader's group stops holding (+9 bit 0)
// and, in the loop, gets +0x3f = 0x7f. Returns CF.
function walkThere(g, ebp, ax, bx, inLoop) {
  const m = g.m;
  const cf = startMove(g, ebp, ax, bx);
  if (m.u8(ebp + 0x5c) === 0xff) {
    const ebx = g.d(0xf3f84);
    m.w8(ebx + 9, m.u8(ebx + 9) & 0xfe);
    if (inLoop) m.w8(ebx + 0x3f, 0x7f);
  }
  return cf;
}

// FUN_0005fb8d: one time in four the unit joins a gathering (FUN_000629e8); else, off water
// and not a leader, up to three members in state 1 walk with it to places around a random
// point near the leader (state 0x19, +0x24 = the next unit of the ring, +0x7f = place index,
// +0x84 = the shared byte, +0x5b = 1, +0x36 = -1); any failure resets the units listed so far.
function idle5fb8d(g, ebp) {
  const m = g.m;
  if ((rand(g, 0x5fb92) & 3) === 0) { joinGathering(g, ebp); return true; }
  clearList(g);
  const fail = () => {
    for (let i = 0; i < 5; i++) {
      const u = g.d(LIST + i * 4);
      if (u === 0xffffffff) break;
      m.w8(u + 0x35, 1);
      m.w16(u + 0x36, 0);
      m.w8(u + 0x5b, 0);
      m.w32(u + 0x24, 0x87654321);
      m.w8(u + 0x7b, 0);
    }
    return true;
  };
  const dl = m.u8(m.u32(ebp + 0x10)) & 0x7f;
  if (dl === 0x2a || dl === 9 || dl === 0x26 || dl === 0x27) return fail();
  if (m.u8(ebp + 0x5c) === 0xff) return fail();
  const lead = S(UNITS) + ((m.u8(S(0x1857b7) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff)) * 0xb8) & 0xffff);
  g.setw(0x139552, m.u16(lead + 0x2c) & 0xfff0);
  g.setw(0x139554, m.u16(lead + 0x2e) & 0xfff0);
  g.setw(0x139552, g.w(0x139552) + (rand(g, 0x5fc23) & 0x7f) - 0x40);
  g.setw(0x139554, g.w(0x139554) + (rand(g, 0x5fc37) & 0x7f) - 0x40);
  g.setd(0x1396b0, ebp);
  startPicks(g);
  g.setd(LIST, ebp);
  g.setd(0x13954c, S(LIST + 4));
  g.setw(0x139550, (((randRange(g, 1, 3) & 0xff) * 9) | 0x40) & 0xffff); // MUL AH: AX = AL * 9
  let cx = randRange(g, 1, 3) & 0xffff;
  g.setw(0x1396ae, cx);
  let ax = rand(g, 0x5fca7) & 3;
  for (;;) {
    const esi = pickMember(g, ebp, 1, 0x5fe3f); // FUN_0005fe15
    if (esi === null) return fail();
    m.w8(ebp + 0x35, 0x19);
    m.w8(esi + 0x35, 0x19);
    m.w32(ebp + 0x24, esi);
    const p = g.d(0x13954c);
    m.w32(p, esi);
    g.setd(0x13954c, p + 4);
    m.w8(ebp + 0x84, g.w(0x139550) & 0xff);
    const [x, y] = placeOf(g, ax);
    if (spotBlocked(g, x, y)) return fail();
    m.w8(ebp + 0x7b, 0xf);
    m.w8(ebp + 0x7c, 0);
    const cf = walkThere(g, ebp, x, y, true);
    m.w8(ebp + 0x5b, 1);
    m.w16(ebp + 0x36, 0xffff);
    if (cf) return fail();
    m.w16(ebp + 0x7f, ax);
    ebp = esi;
    ax = (ax + 1) & 0xffff;
    if (g.w(0x1396ae) === 1) ax = (ax + 1) & 0xffff;
    ax &= 3;
    cx = (cx - 1) & 0xffff;
    if (cx === 0) break;
  }
  m.w16(ebp + 0x7f, ax);
  m.w8(ebp + 0x84, g.w(0x139550) & 0xff);
  const [x, y] = placeOf(g, ax);
  if (spotBlocked(g, x, y)) return fail();
  m.w8(ebp + 0x7b, 0xf);
  if (walkThere(g, ebp, x, y, false)) return fail();
  m.w8(ebp + 0x5b, 1);
  m.w16(ebp + 0x36, 0xffff);
  const first = g.d(0x1396b0);
  m.w32(ebp + 0x24, first);
  m.w8(first + 0x7b, m.u8(first + 0x7b) | 0x10);
  return false;
}

// FUN_000629e8: a member (not a leader) walks to a unit of its group already gathering (state
// 0x19): 10 px above it (26 at place 3); +0x5b = 1, +0x36 = -2 (the walk's CF is not used)
function joinGathering(g, ebp) {
  const m = g.m;
  clearList(g);
  if (m.u8(ebp + 0x5c) === 0xff) return;
  g.setd(0xf4154, ebp);
  startPicks(g);
  const esi = pickMember(g, ebp, 0x19, 0x62a4c);
  if (esi === null) return;
  let bx = (m.u16(esi + 0x2e) - 0xa) & 0xffff;
  if (m.u16(esi + 0x7f) === 3) bx = (bx - 0x10) & 0xffff;
  startMove(g, ebp, m.u16(esi + 0x2c), bx); // FUN_0007a04e
  m.w8(ebp + 0x5b, 1);
  m.w16(ebp + 0x36, 0xfffe);
}

// static target address -> starter (the caller ignores the CF result)
export const IDLE_ANIMS = new Map([
  [0x623f8, idle623f8], [0x62803, idle62803], [0x5fb8d, idle5fb8d], [0x6288d, idle6288d],
  [0x628dd, idle628dd], [0x6284b, idle6284b], [0x62979, idle62979], [0x62568, idle62568],
  [0x6252c, idle6252c], [0x624e4, idle624e4],
]);

// ---- states --------------------------------------------------------------------------

// FUN_0006200e, state 0x22 (FUN_00062047, state 0x23, has identical bytes): on even passes
// toggle frame +0x32 between 0 and 1; each completed cycle counts +0x7b bits 0-2 down; at 0
// (or when FUN_0006149e objects) the unit stands (FUN_000775fd)
export function stateIdleToggle(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  if (idleBlocked(g, ebp)) { stopUnit(g, ebp); return; }
  const v = (m.u8(ebp + 0x32) + 1) & 1;
  m.w8(ebp + 0x32, v);
  if (v !== 0) return;
  const c = m.u8(ebp + 0x7b) & 7;
  if (c === 0) { stopUnit(g, ebp); return; }
  m.w8(ebp + 0x7b, (m.u8(ebp + 0x7b) & 0xf8) | ((c - 1) & 0xff));
  m.w8(ebp + 0x32, 0);
}

// FUN_00062116, state 0x26: on even passes advance frame +0x32 up to 3, hold it for +0x7d
// passes, then stand (also when FUN_0006149e objects)
export function stateIdleHold(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  if (idleBlocked(g, ebp)) { stopUnit(g, ebp); return; }
  if (m.u8(ebp + 0x32) === 3) {
    if (m.u8(ebp + 0x7d) === 0) { stopUnit(g, ebp); return; }
    m.w8(ebp + 0x7d, m.u8(ebp + 0x7d) - 1);
    return;
  }
  m.w8(ebp + 0x32, (m.u8(ebp + 0x32) + 1) & 0xff);
}
