// Idle animations of soldiers: the starters of table 0x1395eb (picked by FUN_0005fa8e in
// robots.js, row = group +0x41, column = rand & 3) and the unit states they lead to (via state
// 0x2a, which turns to +0x86 and then continues in state +0x85). Static addresses in comments.
import { S } from '../memory.js';
import { rand } from '../core.js';
import { cover } from '../cover.js';
import { randRange, CODE_CALLBACKS } from './fxcommon.js';
import { spawnParticles, spawnSmoke } from './particles.js';
import { findEnemyUnit } from './targeting.js';
import { stopUnit } from './orders.js';
import { startMove } from './movement.js';

// FUN_000622c6: CF when the plane-1 cell under the unit's feet (+5, +0xb) is water or bridge
// (classes 9, 0x26, 0x27, 0x2a)
// The terrain byte under the unit's feet that FUN_000622c6 leaves in AL (& 0x7f).
export function feetTerrain(g, ebp) {
  const m = g.m;
  const ax = (m.u16(ebp + 0x2c) + 5) & 0xffff;
  const bx = (m.u16(ebp + 0x2e) + 0xb) & 0xffff;
  const esi = S(0xf6910) + (ax >>> 4) + (bx & 0xfff0) * 8; // FUN_0005f36d
  return m.u8(esi + 0x4000) & 0x7f;
}
export function feetOnWater(g, ebp) {
  const al = feetTerrain(g, ebp);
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
export function idle62979(g, ebp) {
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

// 0x7951e: a gathering walk (+0x36 = -1) ended: state 0x19, +0x7d = 2, +0x5b = 0, +0x7b bit 3
// cleared, frame +0x32 = the low byte of the place's word in table 0x1395e3 (also in [0xf3e99])
export function gatherArrived(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x7d, 2);
  m.w8(ebp + 0x35, 0x19);
  if (m.u32(ebp + 0x24) === 0x87654321) {
    // JMP 0x646b7: the fatal error "Status panel value out of range!" entry (code 0xe) [static; the registers are not tracked]
    return g.crash({ entry: 0x646b7, where: 'gathering unit without a ring partner (JMP 0x646b7 at 0x7952f)', regs: { eax: null, ebx: null, ecx: null, edx: null, esi: null, edi: null, ebp: ebp, esp: null } });
  }
  m.w8(ebp + 0x5b, 0);
  m.w8(ebp + 0x7b, m.u8(ebp + 0x7b) & 0xf7);
  const ax = g.w(0x1395e3 + m.u16(ebp + 0x7f) * 2);
  g.setw(0xf3e99, ax);
  m.w8(ebp + 0x32, ax & 0xff);
}

// 0x7955b: the walk to a gathering (+0x36 = -2) ended: +0x5b = 0, then FUN_000629ac (off
// water: state 0x2a turning to facing 4, then state 0x2c; +0x7f = 0xff, +0x7b = 5,
// +0x7d = FUN_0006f2ec with BX = 0x28 and the caller's CX)
export function joinArrived(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x5b, 0);
  if (feetOnWater(g, ebp)) return;
  m.w8(ebp + 0x35, 0x2a);
  m.w8(ebp + 0x85, 0x2c);
  m.w8(ebp + 0x86, 4);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7f, 0xff);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7b, 5);
  // MOV AX,0x14 is overwritten by the RNG inside FUN_0006f2ec: the range is BX = 0x28 .. CX, CX
  // as the walk step (0x790a6 / 0x73ba5) left it: [0xf3dbb] after the step (MOV CX at 0x79044),
  // 0 after FUN_000793b9 (a leader); FUN_0005f36d / FUN_00078d78 / FUN_0007a255 and the walk end
  // code keep it; g.walkCx = null: the step's head code left it (not modelled)
  if (g.walkCx === null || g.walkCx === undefined) {
    g.unsupported(0x629dd, "FUN_000629ac: random range with the caller's CX (FUN_0006f2ec; walk step without a CX load)");
    return;
  }
  cover('joinWalkEnd');
  m.w8(ebp + 0x7d, randRange(g, 0x28, g.walkCx) & 0xff);
}

// ---- state 0x19 (FUN_000619a9): the gathering ----------------------------------------------
// The units of a gathering form a ring through +0x24 (0x87654321 = open end). The ring helpers
// walk it from a unit ([0xf4154] = the start) for at most CX = 4 (LOOP) or ECX = 4 steps.
const RING_END = 0x87654321;

// the bounded ring walks below count with CX = 4 for LOOP (ECX's high word is the caller's): an
// exhausted count is gated
function loopExhausted(g, site) {
  g.unsupported(site, 'gathering ring longer than the LOOP count (ECX high word not modelled)');
}

// FUN_00061de7 / FUN_00061e26: write the byte / word v at +off of unit ebp and of the ring
// after it (at most 5 more, ECX = 4 down to 0); an open end is closed to the start unit
function ringSet(g, ebp, off, v, word) {
  const m = g.m;
  const put = (u) => (word ? m.w16(u + off, v) : m.w8(u + off, v));
  put(ebp);
  const start = ebp;
  g.setd(0xf4154, start);
  for (let ecx = 4; ecx !== -1; ecx--) {
    let esi = m.u32(ebp + 0x24);
    if (esi === RING_END) { esi = start; m.w32(ebp + 0x24, esi); }
    if (esi === start) return;
    put(esi);
    ebp = esi;
  }
}

// FUN_00061cc6: CF (true) when a ring unit (or ebp) has +0x7b bit 3; a ring with an open end
// is dissolved (FUN_00061d2c over it) and also gives CF
function ringBusy(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x7b) & 8) return true;
  const start = ebp;
  g.setd(0xf4154, start);
  for (let cx = 4; ; ) {
    const esi = m.u32(ebp + 0x24);
    if (esi === RING_END) break;
    if (esi === 0 || esi === start) return false;
    if (m.u8(esi + 0x7b) & 8) return true;
    ebp = esi;
    cx = (cx - 1) & 0xffff;
    if (cx === 0) { loopExhausted(g, 0x61cfa); return true; }
  }
  // 0x61d04: dissolve from the start
  ebp = start;
  let esi;
  for (let ecx = 4; ; ) {
    esi = m.u32(ebp + 0x24);
    if (leaveRing(g, ebp, esi)) break;
    if (esi === RING_END) break;
    ebp = esi;
    ecx--;
    if (ecx === 0) break;
  }
  leaveRing(g, ebp, esi); // 0x61d23: once more with the same registers
  return true;
}

// FUN_00061d2c: unit ebp leaves the ring (+0x24 = 0, state 1); unless esi is the start unit
// it also stands idle (+0x32 = 0, +0x3d = 8, +0x3c = 2, +0x7a = rand, +0x39, +0x41, +0x36 = 0).
// Returns CF (true when esi is the start unit).
function leaveRing(g, ebp, esi) {
  const m = g.m;
  m.w32(ebp + 0x24, 0);
  m.w8(ebp + 0x35, 1);
  if (g.d(0xf4154) === esi) return true;
  m.w16(ebp + 0x32, 0);
  m.w8(ebp + 0x3d, 8);
  m.w8(ebp + 0x3c, 2);
  m.w8(ebp + 0x7a, rand(g, 0x61d57) & 0xff);
  m.w8(ebp + 0x39, 0);
  m.w8(ebp + 0x41, 0);
  m.w16(ebp + 0x36, 0);
  return false;
}

// FUN_00061d72: CF (true) unless ebp and its whole ring are in state 0x19 (an open end is
// closed to the start)
function ringNotGathered(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x35) !== 0x19) return true;
  const start = ebp;
  g.setd(0xf4154, start);
  for (let cx = 4; ; ) {
    let esi = m.u32(ebp + 0x24);
    if (esi === RING_END) { esi = start; m.w32(ebp + 0x24, esi); }
    if (esi === start) return false;
    if (m.u8(esi + 0x35) !== 0x19) return true;
    ebp = esi;
    cx = (cx - 1) & 0xffff;
    if (cx === 0) { loopExhausted(g, 0x61da8); return true; }
  }
}

// FUN_00061db2: frame +0x32 of ebp and of every ring unit = its place's byte of table 0x1395e3
function ringFrames(g, ebp) {
  const m = g.m;
  const frame = (u) => m.w8(u + 0x32, g.w(0x1395e3 + m.u16(u + 0x7f) * 2) & 0xff);
  frame(ebp);
  const start = ebp;
  g.setd(0xf4154, start);
  for (let n = 0; ; n++) {
    const esi = m.u32(ebp + 0x24);
    if (esi === start) return;
    if (esi === RING_END || n >= 0xf0) {
      g.unsupported(0x61dd5, 'gathering ring not closed (FUN_00061db2 follows +0x24 without a bound)');
      return;
    }
    frame(esi);
    ebp = esi;
  }
}

// FUN_00061c98: CX += 8 - (+0x84 mod 9); +0x84 bit 7 set when that is 8
function shadeOffset(g, ebp, cx) {
  const m = g.m;
  const add = (8 - (m.u8(ebp + 0x84) % 9)) & 0xff;
  if (add === 8) m.w8(ebp + 0x84, m.u8(ebp + 0x84) | 0x80);
  return (cx + add) & 0xffff;
}

// FUN_00061bf1: unless +0x84 bit 6, a sprite-list entry (x, y, image, 0) at the unit's place
// offset (table 0x1395cb) in view coordinates, image 0x9b7 + 8 (+0x84 bit 7) or + the shade
function gatherSprite(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x84) & 0x40) return;
  const k = m.u16(ebp + 0x7f);
  const ax = (m.u16(ebp + 0x2c) - g.w(0xf3f60) + g.w(0x1395cb + k * 4)) & 0xffff;
  const bx = (m.u16(ebp + 0x2e) - g.w(0xf3f64) + g.w(0x1395cd + k * 4)) & 0xffff;
  let cx = 0x9b7;
  if (m.u8(ebp + 0x84) & 0x80) cx += 8;
  else cx = shadeOffset(g, ebp, cx);
  const edi = g.d(0xf4010);
  if (g.b(0x1c4c6c) !== 0 || (edi | 0) >= S(0xf55f8) || !((g.d(0xf401c) | 0) < S(0xf68ba))) {
    g.setb(0x1c4c6c, 1);
    return;
  }
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  m.w16(edi + 4, cx);
  m.w16(edi + 6, 0);
  g.setd(0xf4010, edi + 8);
}

// FUN_00061b42: unless +0x84 bit 6, particles (FUN_000834bb) at the unit: ECX = 9 with +0x84
// bit 7, else the shade offset (FUN_00061c98 from 0)
function gatherParticles(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x84) & 0x40) return;
  let ecx = 9;
  if (!(m.u8(ebp + 0x84) & 0x80)) ecx = shadeOffset(g, ebp, 0);
  particles834bb(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), ecx);
}

// FUN_000834bb: ECX & 0xf (0: 1) particles of kind 0x6bdf4 (FUN_0006bdd1, also while particles
// are switched off) at (ax - 0xa0, bx - 0x5c), image 0xa1a, set 0xc
function particles834bb(g, ax, bx, ecx) {
  ecx &= 0xf;
  if (ecx === 0) ecx = 1;
  g.setw(0xf3d47, ax - 0xa0);
  g.setw(0xf3d49, bx - 0x5c);
  g.setw(0xf3ebf, 0xa1a);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, 0);
  g.setb(0xff342, 0);
  // FUN_0006bdd1
  const saved = g.b(0xff33a);
  g.setb(0xff33a, 0);
  g.setd(0xf409c, S(0x6bdf4));
  spawnParticles(g, ecx); // FUN_0006beaf
  g.setb(0xff33a, saved);
}

// 0x6bdf4: the particle's init: motion (2 (r & 3) - 1, 2 (r >> 8 & 3) - 1, -max(r' & 7 - 3, 3)),
// steps 1 / 3, life 0xfa, expiry 0x6be52, +0x20 = (r'' & 0x3f) - 0x20
CODE_CALLBACKS.set(0x6bdf4, (g, { ebp }) => {
  const m = g.m;
  m.w8(ebp + 0x19, 0);
  const r = rand(g, 0x6bdfd);
  m.w8(ebp + 0xa, (((r & 3) * 2) - 1) & 0xff);
  m.w8(ebp + 0xb, ((((r >> 8) & 3) * 2) - 1) & 0xff);
  let al = ((rand(g, 0x6be18) & 7) - 3) << 24 >> 24;
  if (al < 3) al = 3;
  m.w8(ebp + 0xc, -al & 0xff);
  m.w8(ebp + 0xd, 1);
  m.w8(ebp + 0xe, 3);
  m.w32(ebp + 0x14, S(0x6be52));
  m.w16(ebp + 0x12, 0xfa);
  m.w16(ebp + 0x20, (rand(g, 0x6be41) & 0x3f) - 0x20);
  m.w16(ebp + 0x1e, 0);
});

// 0x6be52: expiry: smoke (FUN_0006bf68) at the particle (+6/+8 plus [0x1398c0]/[0x1398c2],
// view offsets -0xa0 / -0x5c), then the particle is free
CODE_CALLBACKS.set(0x6be52, (g, { ebp }) => {
  const m = g.m;
  g.setw(0xf3d47, m.u16(ebp + 6) + g.w(0x1398c0) - 0xa0);
  g.setw(0xf3d49, m.u16(ebp + 8) + g.w(0x1398c2) - 0x5c);
  g.setb(0xff32f, 0x80);
  g.setb(0xff32d, 0x80);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0);
  g.setb(0xff32c, 0);
  spawnSmoke(g);
  m.w16(ebp, 0xfc18);
});

// FUN_00061b73: ebp and its ring stand (state 1, +0x32 word 0, +0x3d = 8, +0x3c = rand & 3,
// +0x7a = rand, +0x39 / +0x41 / +0x5b = 0, +0x36 word 0); the ring values are written in this
// order, each over the whole ring
function ringStand(g, ebp) {
  ringSet(g, ebp, 0x35, 1, false);
  ringSet(g, ebp, 0x32, 0, true);
  ringSet(g, ebp, 0x3d, 8, false);
  ringSet(g, ebp, 0x3c, rand(g, 0x61ba0) & 3, false);
  ringSet(g, ebp, 0x7a, rand(g, 0x61bb1) & 0xff, false);
  ringSet(g, ebp, 0x39, 0, false);
  ringSet(g, ebp, 0x41, 0, false);
  ringSet(g, ebp, 0x5b, 0, false);
  ringSet(g, ebp, 0x36, 0, true);
}

// FUN_00062ad5: group members (slots +0x13..+0x22) in state 0x2c stand (state 1)
function endJoiners(g, ebp) {
  const m = g.m;
  const edi = S(0x1857b7) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  for (let i = 0; i < 0x10; i++) {
    const al = m.u8(edi + i);
    if (al === 0xff) continue;
    const esi = S(UNITS) + ((al * 0xb8) & 0xffff);
    if (m.u8(esi + 0x35) === 0x2c) m.w8(esi + 0x35, 1);
  }
}

// FUN_000623ab: off water and of kind 0 or 3: state 0x2a, then 0x21 (rand & 1 = 0) or 0x24
function idle623ab(g, ebp) {
  const m = g.m;
  if (feetOnWater(g, ebp)) return;
  const k = m.u8(ebp + 0x79);
  if (k !== 0 && k !== 3) return;
  if (rand(g, 0x623c6) & 1) {
    // 0x62424
    if (feetOnWater(g, ebp)) return;
    m.w8(ebp + 0x85, 0x24);
    m.w8(ebp + 0x86, 0xff);
    m.w8(ebp + 0x35, 0x2a);
    m.w8(ebp + 0x39, 4);
    const al = m.u8(ebp + 0x39) & 0xe;
    m.w8(ebp + 0x32, (al + al + (al >> 1)) & 0xff);
    m.w8(ebp + 0x7b, 5);
    m.w8(ebp + 0x7c, 0);
    m.w8(ebp + 0x7d, 3);
    return;
  }
  if (feetOnWater(g, ebp)) return;
  turnThen(g, ebp, 0x21);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7b, 7);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7d, 3);
}

// FUN_000624b8: off water: state 0x2a, then 0x20
function idle624b8(g, ebp) {
  const m = g.m;
  if (feetOnWater(g, ebp)) return;
  m.w8(ebp + 0x85, 0x20);
  m.w8(ebp + 0x35, 0x2a);
  m.w8(ebp + 0x86, 4);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7b, 7);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7d, 3);
}

// 0x61afe: the gathering ends: the ring stands (FUN_00061b73), the unit may start an idle
// animation (FUN_000623ab: AX is 0 after FUN_00061b73), its ring partner one time in five
// (FUN_0006f2ec(0, 4) = 4: FUN_000624b8); joiners stand (FUN_00062ad5)
function gatherEnd(g, ebp) {
  const m = g.m;
  ringStand(g, ebp);
  idle623ab(g, ebp);
  if ((randRange(g, 0, 4) & 0xffff) === 4) {
    const p = m.u32(ebp + 0x24);
    if (p < S(UNITS) || p >= S(UNITS) + 0xf0 * 0xb8) {
      g.unsupported(0x61b2d, 'gathering partner +0x24 is not a unit (FUN_000624b8 on it)');
      return;
    }
    idle624b8(g, p);
  }
  endJoiners(g, ebp);
}

// FUN_000619a9: state 0x19
export function stateGather(g, ebp) {
  const m = g.m;
  if (idleBlocked(g, ebp)) {
    gatherParticles(g, ebp); // FUN_00061b42
    ringStand(g, ebp); // FUN_00061b73
    endJoiners(g, ebp);
    return;
  }
  if (m.u8(ebp + 0x7b) & 0x80) { gatherEnd(g, ebp); return; }
  if (ebp === m.u32(ebp + 0x24)) { gatherEnd(g, ebp); return; }
  const cell = S(0xf6910) + (m.u16(ebp + 0x2c) >>> 4) + (m.u16(ebp + 0x2e) & 0xfff0) * 8; // FUN_0005f36d
  const c = m.u8(cell + 0x4000) & 0x7f;
  if (c === 9 || c === 0x26 || c === 0x27 || c === 0x2a) { gatherEnd(g, ebp); return; } // FUN_000622f9 CF clear
  if (!(m.u8(ebp + 0x7b) & 0x40)) {
    if (ringBusy(g, ebp)) return; // FUN_00061cc6
    ringSet(g, ebp, 0x7b, 0x40, false);
    ringSet(g, ebp, 0x32, 0, false);
    ringFrames(g, ebp); // FUN_00061db2
    m.w8(ebp + 0x7b, m.u8(ebp + 0x7b) | 0x10);
    m.w8(ebp + 0x7d, 2);
    return;
  }
  if (ringNotGathered(g, ebp)) { gatherEnd(g, ebp); return; } // FUN_00061d72
  if (!(m.u8(ebp + 0x7b) & 0x40)) return;
  if (!(m.u8(ebp + 0x7b) & 0x10)) return;
  gatherSprite(g, ebp); // FUN_00061bf1
  if (m.u8(ebp + 0x84) === 0) { gatherEnd(g, ebp); return; }
  if (g.b(0xfe91b) !== 0) return;
  if (m.u8(ebp + 0x7d) !== 0) { m.w8(ebp + 0x7d, m.u8(ebp + 0x7d) - 1); return; }
  m.w8(ebp + 0x32, (m.u8(ebp + 0x32) + 1) & 0xff);
  const ax = g.w(0x1395e3 + m.u16(ebp + 0x7f) * 2);
  g.setw(0xf3e99, ax);
  if (m.u8(ebp + 0x32) !== ((ax + 5) & 0xff)) return;
  let al = m.u8(ebp + 0x84);
  const bl = al & 0x80;
  al = ((al & 0x3f) - 1) & 0xff;
  if (al === 0) { gatherEnd(g, ebp); return; }
  al |= bl;
  m.w8(ebp + 0x84, al);
  ringSet(g, ebp, 0x84, m.u8(ebp + 0x84), false);
  m.w8(ebp + 0x7b, m.u8(ebp + 0x7b) & 0xef);
  m.w8(ebp + 0x32, g.w(0xf3e99) & 0xff);
  let esi = m.u32(ebp + 0x24);
  if (esi === RING_END) { esi = g.d(0xf4154); m.w32(ebp + 0x24, esi); }
  m.w8(esi + 0x7b, m.u8(esi + 0x7b) | 0x10);
  m.w8(esi + 0x7d, ((rand(g, 0x61af1) & 0x3f) + 2) & 0xff);
}
