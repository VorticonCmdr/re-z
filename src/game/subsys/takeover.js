// A group leader takes over an object of type word 0x1435 at its group target (FUN_00079145 from 0x791a0: the squad's members are
// sent to the cells around the object, FUN_000792ed), a member that is already on such a job leaves the group (FUN_00075c99), and the
// undo of the job (FUN_00063cf0 via FUN_00063cbd, FUN_00063c82). Static addresses in comments [static; oracle: levels 11, 17].
import { S } from '../memory.js';
import { cover } from '../cover.js';
import { dropChains, followPath, leaveSlot } from './movement.js';
import { orderAtOwnPlace, objectAtGroupTarget, updateSector } from './walk.js';
import { splitMember, becomeVehicle } from './board.js';
import { unlock, groupDropsFromList } from './orders.js';
import { unitDies } from './damage.js';
import { newPathTo } from './engage.js';
import { startMove } from './movement.js';
import { rand } from '../core.js';
import { calcMapPosAndSpeed } from '../units.js';
import { setAnimTables } from '../spawn.js';

const UNITS = S(0x162e54);
const GROUPS = S(0x1857a4);

// FUN_00079749: CF = another group has a unit that reserved the object +0x36 of EBP (+0xaf)
function reservedByOther(g, ebp) {
  const m = g.m;
  const al = m.u8(ebp + 0x36), dl = m.u8(ebp + 0x5d);
  for (let i = 0, u = UNITS; i < 0xf0; i++, u += 0xb8) {
    if (!(m.u8(u + 0x31) & 4)) continue;
    if (m.u8(u + 0xaf) !== al) continue;
    if (m.u8(u + 0x5d) === dl) continue;
    return true;
  }
  return false;
}

// FUN_00063f27 (ESI = the map cell, plane 0; BL = the direction): CF = one of the 2 x 2 plane-1 cells (the 2 x 3 for odd BL) is
// blocked (table 0x106391)
export function cellsBlocked(g, esi, bl) {
  const m = g.m;
  const p = esi + 0x4000;
  const blocked = (o) => m.u8(S(0x106391) + (m.u8(p + o) & 0x7f)) !== 0;
  if (blocked(0) || blocked(1) || blocked(0x80) || blocked(0x81)) return true;
  if (bl & 1) return blocked(2) || blocked(0x82);
  return false;
}

// FUN_00079145 from 0x791a0 (EBP = the leader, ESI = the object record [+0x36]): CF (true) when the job was started
export function takeObject(g, ebp, esi) {
  const m = g.m;
  const sq = (a, b) => { const d = ((a - b) << 16) >> 16; return d * d; };
  const ox = (m.u16(esi) + 8) & 0xffff, oy = (m.u16(esi + 2) + 8) & 0xffff;
  g.setw(0x1f21a9, ox);
  const dx2 = sq(ox, m.u16(ebp + 0x2c));
  g.setw(0x1f21ab, oy);
  const dy2 = sq(oy, m.u16(ebp + 0x2e));
  if (((dx2 + dy2) >>> 0) > 0x900) return false;
  if (m.u8(esi + 0x22) === 0xff) return false;
  if (reservedByOther(g, ebp)) { // 0x791f6: the leader does not wait: it stands at its place, the members undo their jobs
    cover('takeover:reserved');
    leaveSlot(g, ebp); // FUN_000612c6
    orderAtOwnPlace(g, ebp, GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff)); // FUN_00057379
    membersUndo(g, ebp); // FUN_00063cbd
    m.w8(ebp + 0x35, 1);
    return false;
  }
  m.w8(ebp + 0xaf, m.u8(ebp + 0x36));
  m.w8(ebp + 0x87, m.u8(ebp + 0x87) | 0x10);
  const face = m.u8(ebp + 0x39);
  const cell = S(0xf6910) + (ox >>> 4) + (oy & 0xfff0) * 8; // FUN_0005f36d
  let bl = face & 7, cl = 8;
  for (;;) {
    const at = (cell + m.u32(S(0x1391d4) + bl * 4)) >>> 0;
    if (!cellsBlocked(g, at, bl)) break;
    bl = (bl + 1) & 7;
    if (--cl === 0) { cover('takeover:nospot'); return false; }
  }
  cover('takeover:go');
  let al = bl;
  const typeRec = m.u32(esi + 4);
  if (typeRec !== S(0xd5f1e)) al = ((al << 2) + bl) & 0xff;
  m.w8(esi + 0x21, al);
  // PUSHAD: the selected unit is released (FUN_00077f20), the leader's group leaves its selection list (FUN_0006dae1 / FUN_0006db89)
  if (g.w(0xf3ce1) !== 0 && UNITS + ((((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) & 0xffff) === ebp) {
    unlock(g); // FUN_00067945
    g.setw(0xf3deb, 0);
  }
  groupDropsFromList(g, m.u8(ebp + 0x5d));
  if (typeRec !== S(0xd5f1e) && m.u8(esi + 0x12) !== 4 && (bl === 0 || bl === 1 || bl === 7)) m.w8(esi + 0x22, 1);
  orderAtOwnPlace(g, ebp, g.d(0xf3f84)); // FUN_00057379 (EAX = the leader's group)
  sendMembers(g, m.u16(esi), m.u16(esi + 2), bl, m.u8(ebp + 0x36)); // FUN_000792ed
  return true;
}

// FUN_000792ed (AX / BX = the object's position, CL = the direction, DL = the object): the group's members (+0x13..) walk to the
// cell beside the object (table 0x13b6a0 by direction, + 8); a member already on another job leaves the group (FUN_00075c99)
function sendMembers(g, ax, bx, cl, dl) {
  const m = g.m;
  g.setb(0xf4144, dl);
  const x = (ax + m.u16(S(0x13b6a0) + cl * 4) + 8) & 0xffff;
  const y = (bx + m.u16(S(0x13b6a2) + cl * 4) + 8) & 0xffff;
  const grp = g.d(0xf3f84);
  m.w16(grp + 0x32, (x - 8) & 0xffff);
  m.w16(grp + 0x38, (y - 8) & 0xffff);
  for (let i = 0; i < 0x15; i++) {
    const idx = m.u8(grp + 0x13 + i);
    if (idx === 0xff) continue;
    const e = UNITS + ((0xb8 * idx) & 0xffff);
    if ((m.u8(e + 0x31) & 8) && m.u8(e + 0x36) !== g.b(0x1c51a5)) {
      splitMember(g, GROUPS + ((0x48 * m.u8(e + 0x5d)) & 0xffff), e); // FUN_00075c99
      continue;
    }
    m.w8(e + 0x36, g.b(0xf4144));
    newPathTo(g, e, x, y); // FUN_000607b9
    followPath(g, e); // FUN_0007a2d3
    m.w8(e + 0x87, m.u8(e + 0x87) | 0x18);
  }
}

// FUN_000796df (EBP = a member that reached its spot beside the object): the selection is released when it is this unit, the unit
// enters state 0x3d facing the object (+0x39 = the object's side +0x21 / 5, frame 0, +0x3c = 2) and reserves it (+0xaf); CF (true)
// when another group has reserved it or the object is gone (state 1)
export function enterReserved(g, ebp) {
  const m = g.m;
  if (g.w(0xf3ce1) !== 0 && UNITS + ((((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) & 0xffff) === ebp) unlock(g); // FUN_000676b2, FUN_00067945
  g.setw(0xf3deb, 0);
  m.w8(ebp + 0x35, 0x3d);
  if (reservedByOther(g, ebp)) { cover('enterReserved:other'); m.w8(ebp + 0x35, 1); return true; }
  const esi = S(0x1b188c) + ((0x28 * m.u8(ebp + 0x36)) & 0xffff);
  const side = m.u8(esi + 0x21);
  if (m.u16(esi) === 0xffff) { cover('enterReserved:gone'); m.w8(ebp + 0x35, 1); return true; }
  cover('enterReserved:go');
  m.w8(ebp + 0xaf, m.u8(ebp + 0x36));
  m.w8(ebp + 0x39, Math.floor(side / 5) & 0xff); // DIV BL (5)
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x3c, 2);
  return false;
}

// 0x794d0 (the walk of a unit with +0x87 bit 4 ended, [0xf3f84] = its group): at the group's spot (+0x32 / +0x38) it enters the
// object (FUN_000796df; a refusal undoes the group's jobs: FUN_00063cbd, FUN_00063c82); elsewhere only when the object has gone
export function walkEndedAtJob(g, ebp) {
  const m = g.m;
  const grp = g.d(0xf3f84);
  if (m.u16(grp + 0x32) === m.u16(ebp + 0x2c) && m.u16(grp + 0x38) === m.u16(ebp + 0x2e)) {
    if (enterReserved(g, ebp)) { membersUndo(g, ebp); membersDie(g, ebp); }
    return;
  }
  const esi = S(0x1b188c) + ((0x28 * m.u8(ebp + 0x36)) & 0xffff);
  if (m.u16(esi) === 0xffff) { membersUndo(g, ebp); membersDie(g, ebp); }
}

// FUN_00063cbd: FUN_00063cf0 for every member of EBP's group
export function membersUndo(g, ebp) {
  const m = g.m;
  const esi = S(0x1857b7) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  for (let i = 0; i < 0x15; i++) {
    const u = m.u8(esi + i);
    if (u === 0xff) continue;
    memberUndo(g, UNITS + ((0xb8 * u) & 0xffff));
  }
}

// FUN_00063cf0: a unit on a boarding job (+0x87 bit 4) gives it up: a leader whose group target still is its 0x1435 object frees
// the object's reservation (FUN_00049b4a: +0x22 = 0xff for the type record 0xd5c7b with +0x12 set), chains dropped, bits 3 / 4 cleared
export function memberUndo(g, ebp) {
  const m = g.m;
  if (!(m.u8(ebp + 0x87) & 0x10)) return;
  if (m.s8(ebp + 0x5c) < 0) {
    const dh = m.u8(ebp + 0x36);
    const r = objectAtGroupTarget(g, ebp, dh);
    if (r.cf && m.u8(ebp + 0x5b) !== 0 && (r.eax & 0xff) === dh) {
      const esi = S(0x1b188c) + ((0x28 * dh) & 0xffff);
      if (m.u16(m.u32(esi + 4)) === 0x1435 && m.u32(esi + 4) === S(0xd5c7b) && m.u8(esi + 0x12) !== 0) m.w8(esi + 0x22, 0xff);
    }
  }
  dropChains(g, ebp); // FUN_0007a326
  m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xe7);
}

// FUN_00063c82 (EBP = a unit of the group): the members with +0x87 bit 5 die (FUN_000604cc)
export function membersDie(g, ebp) {
  const m = g.m;
  const esi = S(0x1857b7) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  for (let i = 0; i < 0x15; i++) {
    const u = m.u8(esi + i);
    if (u === 0xff) continue;
    const e = UNITS + ((0xb8 * u) & 0xffff);
    if (m.u8(e + 0x87) & 0x20) unitDies(g, e);
  }
}

// ---- the states of a squad entering an object (entries 0x3d, 0x3e, 0x40 of table 0x1391f4) ----------------------------------

// FUN_00063a2b, state 0x3d (stepping into the object, frames counted in +0x32 up to the table byte 0x139183 [+0x39]): then the unit
// is inside (+0x87 bit 5, state 0x3e, off the map at x = 0x2710)
export function stateEntering(g, ebp) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (!(c & 0x80)) return;
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  m.w8(ebp + 0x3c, 1);
  if (m.u8(S(0x139183) + m.u8(ebp + 0x39)) !== f) return;
  m.w8(ebp + 0x87, m.u8(ebp + 0x87) | 0x20);
  m.w8(ebp + 0x35, 0x3e);
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0xfb);
  m.w16(ebp + 0x2c, 0x2710);
}

// FUN_00063c5f (ESI = the group): CF = every listed member is inside (+0x87 bit 5)
function allInside(g, grp) {
  const m = g.m;
  for (let i = 0; i < 0x15; i++) {
    const u = m.u8(grp + 0x13 + i);
    if (u === 0xff) continue;
    if (!(m.u8(UNITS + ((0xb8 * u) & 0xffff) + 0x87) & 0x20)) return false;
  }
  return true;
}

// FUN_00063c0d (ESI = the group): CF = no listed member is inside
function noneInside(g, grp) {
  const m = g.m;
  for (let i = 0; i < 0x15; i++) {
    const u = m.u8(grp + 0x13 + i);
    if (u === 0xff) continue;
    if (m.u8(UNITS + ((0xb8 * u) & 0xffff) + 0x87) & 0x20) return false;
  }
  return true;
}

// FUN_00063b25, state 0x3e (inside the object): another group's reservation ends it (state 1); when every member of the group is
// inside, the group's leader becomes the vehicle (FUN_00063b70) unless it is in state 0x38
export function stateInside(g, ebp) {
  const m = g.m;
  if (reservedByOther(g, ebp)) { m.w8(ebp + 0x35, 1); return; }
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0xfb);
  const grp = g.d(0xf3f84);
  const leader = UNITS + ((0xb8 * m.u8(grp + 0x13)) & 0xffff);
  if (m.u8(leader + 0x35) === 0x38) return;
  if (!allInside(g, grp)) return;
  cover('stateInside:board');
  leaderBoards(g, leader);
}

// FUN_00063b70 (EBP = the group's leader): the leader takes the object's place (its type index becomes the unit's type, the old type
// goes to +0x8a, the object record is freed: +0 = 0xffff), becomes the vehicle (FUN_0007979d) facing the object's side (+0x21 / 5), and
// every member's job is over (FUN_00063c30: +0x87 bits 3 / 4, +0xaf = 0xff, +0x36 = 0)
function leaderBoards(g, ebp) {
  const m = g.m;
  const esi = S(0x1b188c) + ((0x28 * m.u8(ebp + 0x36)) & 0xffff);
  const ax = (m.u32(esi + 4) - S(0xd5974)) & 0xffff;
  const q0 = Math.floor(ax / 0x19);
  if (q0 > 0xff) return g.divideError(0x63b89, 'object type index (DIV BL 0x19)');
  const word = ((ax % 0x19) << 8) | q0;
  g.setw(0xf3e93, word);
  if (m.u16(esi) === 0xffff) return;
  m.w16(ebp + 0x2c, (m.u16(esi) + g.w(0x13b6c0 + word * 4)) & 0xffff);
  m.w16(ebp + 0x2e, (m.u16(esi + 2) + g.w(0x13b6c2 + word * 4)) & 0xffff);
  updateSector(g, ebp); // FUN_00078d78
  calcMapPosAndSpeed(g, ebp); // FUN_00077c48
  m.w16(esi, 0xffff);
  m.w8(ebp + 0x8a, m.u8(ebp + 0x30));
  const ax2 = (m.u32(esi + 4) - S(0xd5974)) & 0xffff;
  const q = Math.floor(ax2 / 0x19);
  if (q > 0xff) return g.divideError(0x63be4, 'object type index (DIV BL 0x19)');
  m.w8(ebp + 0x30, q);
  const face = Math.floor(m.u8(esi + 0x21) / 5) & 0xff; // DIV BL (5)
  becomeVehicle(g, ebp, esi); // FUN_0007979d
  m.w8(ebp + 0x39, face);
  const grp = g.d(0xf3f84);
  for (let i = 0; i < 0x15; i++) {
    const u = m.u8(grp + 0x13 + i);
    if (u === 0xff) continue;
    const e = UNITS + ((0xb8 * u) & 0xffff);
    m.w8(e + 0x87, m.u8(e + 0x87) & 0xe7);
    m.w8(e + 0xaf, 0xff);
    m.w16(e + 0x36, 0);
  }
}

// FUN_00063a5d, state 0x40 (stepping out of the object, frames up to the table byte 0x13918b + 1): the unit stands beside it, takes a
// random offset of -8..7 in both directions from its side (table 0x139194), walks there; the last one out frees the object's
// reservation (FUN_00049b4a on the group's +0x34)
export function stateLeaving(g, ebp) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (!(c & 0x80)) return;
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  m.w8(ebp + 0x3c, 1);
  if (((m.u8(S(0x13918b) + m.u8(ebp + 0x39)) + 1) & 0xff) !== f) return;
  dropChains(g, ebp); // FUN_0007a326
  m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xdf);
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) | 4);
  const cl = m.u8(ebp + 0x39);
  let bx = ((rand(g, 0x63aa1) & 0xf) - 8) | 0;
  let ax = ((rand(g, 0x63aae) & 0xf) - 8) | 0;
  m.w8(ebp + 0x3c, 1);
  m.w16(ebp + 0x32, 0);
  setAnimTables(g, ebp); // FUN_000640e0
  const grp0 = g.d(0xf3f84);
  if (m.u32(grp0 + 4) !== 0) { m.w32(grp0, m.u32(grp0 + 4)); m.w32(grp0 + 4, 0); }
  ax = (ax + m.u16(ebp + 0x2c) + g.w(0x139194 + cl * 4)) & 0xffff;
  bx = (bx + m.u16(ebp + 0x2e) + g.w(0x139196 + cl * 4)) & 0xffff;
  startMove(g, ebp, ax, bx); // FUN_0007a04e
  m.w8(ebp + 0x6, m.u8(ebp + 0x7));
  const grp = GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  if (!noneInside(g, grp)) return;
  const o = m.u32(grp + 0x34);
  if (m.u32(o + 4) === S(0xd5c7b) && m.u8(o + 0x12) !== 0) m.w8(o + 0x22, 0xff); // FUN_00049b4a
}
