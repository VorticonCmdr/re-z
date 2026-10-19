// Idle animations of soldiers: the starters of table 0x1395eb (picked by FUN_0005fa8e in
// robots.js, row = group +0x41, column = rand & 3) and the unit states they lead to (via state
// 0x2a, which turns to +0x86 and then continues in state +0x85). Static addresses in comments.
import { S } from '../memory.js';
import { rand } from '../core.js';
import { randRange } from './fxcommon.js';
import { findEnemyUnit } from './targeting.js';
import { stopUnit } from './orders.js';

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

// FUN_0005fb8d: a group gathering animation (state 0x19 for up to three members around a
// point near the group leader); not translated
function idle5fb8d(g) {
  g.unsupported(0x5fb8d, 'idle group gathering (FUN_0005fb8d, state 0x19)');
  return true;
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
