// Unit state 8 (FUN_000735f3): the unit carries out an attack order (+0x5a = 5 / 0xfb): it
// walks towards the target (the walk step FUN_00073af4) until it is in weapon range and sees
// the target, then engages (FUN_00073e07), or (position target 0xd80) it checks the point and
// starts the fire state of its kind. Started by the attack order handler (attackorder.js).
// Static addresses in comments; untranslated branches stop with g.unsupported. [static]
import { S } from '../memory.js';
import { rand } from '../core.js';
import { dropChains, directionTo, startMove } from './movement.js';
import { orderTarget } from './cpuorders.js';
import { engage, enemyInRange, accuracyBoost, nearestMember, distanceByteCF, aim } from './engage.js';
import { aimSpread } from './combat.js';
import { createMissile } from './projectiles.js';
import { orderDone, callStepper, updateSector, animate, countWaiting, walkEnded, ignoreObject, useObject } from './walk.js';
import { stopUnit } from './orders.js';
import { stateIdle } from './states.js';
import { salute } from './flags.js';
import { buildingAt } from './unitsprites.js';
import { boxRecordPlain, objectBox, terrainClass } from './ordercheck.js';
import { groupSum78d2a } from './control.js';
import { losPoints, losUnitUnit, findEnemyObject, findEnemyUnit } from './targeting.js';
import { isLiveEnemy } from './vehicles.js';
import { goSpeech, inRangeSeen } from './attackorder.js';

const UNITS = S(0x162e54);
const GROUPS = S(0x1857a4);
const s16 = (v) => (v << 16) >> 16;
const unitAt = (i) => UNITS + ((0xb8 * i) & 0xffff);
const groupOf = (g, ebp) => GROUPS + ((0x48 * g.m.u8(ebp + 0x5d)) & 0xffff);

// 0x736c5..0x736fc: states the walk step may leave the unit in (vehicle driving states, 4, 9)
const KEEP_STATES = [0x36, 0x37, 0x38, 9, 0x35, 0x3a, 0x3f, 0x3b, 0x3c, 0x33, 0x34, 4];

export function stateAttack(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x5a) === 0) {
    // no order left: the unit stands and salutes
    goSpeech(g, ebp); // FUN_000461d8
    dropChains(g, ebp);
    stopUnit(g, ebp);
    stateIdle(g, ebp); // FUN_00076eaf
    salute(g, ebp);
    orderDone(g, ebp);
    return;
  }
  if (m.u16(ebp + 0x50) === 0xd80) { positionTarget(g, ebp); return; }
  if (targetCheck(g, ebp)) return; // FUN_00073d64
  if (targetDead(g, ebp)) { // FUN_00073c10
    scatterMembers(g, ebp); // FUN_00075d30
    return;
  }
  continueWalk(g, ebp);
}

// 0x7363d
function continueWalk(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x6f) & 0x80) m.w8(ebp + 0x35, 2);
  if (m.u16(ebp + 0x50) !== 0xd80 && inRangeSeen(g, ebp)) { // FUN_00073c4e CF
    const esi = orderTarget(g, ebp); // ESI as FUN_00073324 left it
    dropChains(g, ebp);
    m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) | 0x20);
    const near = nearestMember(g, ebp, GROUPS + ((0x48 * m.u8(esi + 0x5d)) & 0xffff)); // FUN_000636af
    if (near !== null) {
      m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) & 0x7f);
      const dh = Math.floor(((near - UNITS) & 0xffff) / 0xb8) & 0xff;
      const grp = g.d(0xf3f84);
      m.w8(grp + 0x3b, dh);
      m.w8(grp + 0x44, dh);
      m.w8(grp + 0x3d, 0);
      engage(g, ebp, dh); // FUN_00073e07
      return;
    }
  }
  walkStep(g, ebp);
}

// 0x736a1: one walk step with the state forced to 2, then what became of it
function walkStep(g, ebp) {
  const m = g.m;
  const x = m.u16(ebp + 0x2c), y = m.u16(ebp + 0x2e);
  const old = m.u8(ebp + 0x35);
  m.w8(ebp + 0x35, 2);
  g.setb(0xff379, 0);
  attackStep(g, ebp); // FUN_00073af4
  const cl = m.u8(ebp + 0x35);
  m.w8(ebp + 0x35, old);
  if (KEEP_STATES.includes(cl)) { m.w8(ebp + 0x35, cl); return; }
  if (m.u8(ebp + 0x60) !== 0 && g.b(0xff379) === 0 && x === m.u16(ebp + 0x2c) && y === m.u16(ebp + 0x2e) &&
      !(m.u8(ebp + 0x31) & 0x20) && !(m.u8(ebp + 0x31) & 0x40)) {
    // FUN_00075860 (a no-op unless +0x79 = 2: FUN_00075882 is a NOP)
    m.w8(ebp + 0x5a, 5);
    return;
  }
  if (m.u8(ebp + 0x31) & 0x40) { m.w8(ebp + 0x62, m.u8(ebp + 0x62) | 8); return; }
  if (m.u8(ebp + 0x5a) === 0xc || cl === 5 || cl === 0x39 || cl === 0x41 || cl === 0x13) return;
  m.w8(ebp + 0x35, 8);
  if (m.u8(ebp + 0x31) & 0x20) return;
  const v = (m.u8(ebp + 0x66) - 1) & 0xff;
  m.w8(ebp + 0x66, v);
  if (!(v & 0x80)) return;
  m.w8(ebp + 0x66, 0);
  m.w8(ebp + 0x5a, 0xfb);
}

// FUN_00073af4: the walk step of state 8 (as state 2, FUN_00078f98, with its own head and tail)
function attackStep(g, ebp) {
  const m = g.m;
  let skip = false;
  let cx = null; // CX at 0x73ba5 (see walk.js stateWalk)
  if (m.u8(ebp + 0x5c) === 0xff) {
    const grp = g.d(0xf3f84);
    cx = 0; // FUN_000793b9 leaves ECX = 0 (LOOP) [static]
    if (countWaiting(g, grp) !== 0) { // FUN_000793b9: members still to come
      m.w8(grp + 9, m.u8(grp + 9) & 0xfe);
      skip = true;
    }
  }
  if (!skip) {
    if (!(m.u8(ebp + 0x67) & 8)) {
      g.setw(0xf3dbb, m.u16(ebp + 0x2c));
      g.setw(0xf3dbd, m.u16(ebp + 0x2e));
      if (!(m.u8(ebp + 0x7e) & 1)) {
        g.setd(0xf3fd8, S(0x63517));
        callStepper(g, ebp);
      }
      m.w16(ebp + 0x2c, g.w(0xf3dbb));
      m.w16(ebp + 0x2e, g.w(0xf3dbd));
      cx = g.w(0xf3dbb); // MOV CX,[0xf3dbb] at 0x73b49
      if (m.u8(ebp + 0x5c) & 0x80) {
        const ebx = g.d(0xf3f84);
        m.w8(ebx + 0x11, m.u8(ebp + 0x39));
        if (m.u8(ebx + 0x3f) === 0) m.w8(ebx + 9, m.u8(ebx + 9) | 1);
      }
    } else if (m.u8(ebp + 0x5c) & 0x80) {
      m.w8(g.d(0xf3f84) + 0x11, m.u8(ebp + 0x39));
    }
    updateSector(g, ebp); // FUN_00078d78
    animate(g, ebp); // DEC +0x3c, FUN_0007a255, +0x32
  }
  // 0x73ba5
  const st = m.u8(ebp + 0x35);
  g.setd(0x11d530, 2);
  g.walkCx = cx;
  if (st !== 2) { walkEnded(g, ebp); return; } // 0x793f8
  if (g.b(0xfe91b) !== 0) {
    const r = findEnemyObject(g, ebp, 0); // FUN_000775a1
    if (r.dh === 0xff) return;
    if (((r.dl * 2) & 0xff) > m.u8(ebp + 4)) return;
    if (ignoreObject(g, ebp, r.dh)) return; // FUN_000771af
    useObject(g, ebp, r.dh); // FUN_00060508
    return;
  }
  const r = findEnemyUnit(g, ebp, 0); // FUN_00077515
  if (r.dh === 0xff) return;
  if (r.dh === m.u8(g.d(0xf3f84) + 0x3b)) return;
  if (((r.dl * 2) & 0xff) > m.u8(ebp + 4)) return; // CALL FUN_0009a349 only
  enemyInRange(g, ebp, r.dh); // FUN_0006304b
}

// FUN_00073d64: CF = the attacking unit (+0x67 bit 7) loses its target: not an active enemy,
// out of reach (distance byte * 4 above 0x7f or above the sight +4) or out of sight
// (FUN_0006ca27); then the order ends
function targetCheck(g, ebp) {
  const m = g.m;
  if (!(m.u8(ebp + 0x67) & 0x80) || m.u16(ebp + 0x50) === 0xd80) return false;
  let lost = true;
  const esi = orderTarget(g, ebp);
  if (esi !== null) {
    const al = distanceByteCF(g, ebp, m.u16(esi + 0x2c), m.u16(esi + 0x2e)); // FUN_00060098
    if (al !== null) {
      const v = al * 4;
      if (!(v > 0x7f) && !((v & 0xff) > m.u8(ebp + 4))) {
        const idx = Math.floor(((esi - UNITS) & 0xffff) / 0xb8) & 0xff;
        lost = losUnitUnit(g, idx, g.b(0xfe980)); // AL = the target, AH = [0xfe980]
      }
    }
  }
  if (!lost) return false;
  m.w8(ebp + 0x5a, 0);
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
  orderDone(g, ebp);
  dropChains(g, ebp);
  stopUnit(g, ebp);
  return true;
}

// FUN_00073c10: CF = the target no longer qualifies (FUN_00073324); the group's accuracy
// boost (FUN_00075810, twice when +0x67 bit 7 was set), the order ends, the unit idles
function targetDead(g, ebp) {
  const m = g.m;
  if (m.u16(ebp + 0x50) === 0xd80 || m.u8(ebp + 0x5a) === 0xc) return false;
  if (orderTarget(g, ebp) !== null) return false;
  accuracyBoost(g, ebp);
  if (m.u8(ebp + 0x67) & 0x80) {
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
    accuracyBoost(g, ebp);
  }
  orderDone(g, ebp);
  dropChains(g, ebp);
  stopUnit(g, ebp);
  stateIdle(g, ebp);
  return true;
}

// FUN_00075d30: a leader's members (list +0x14.., 20 entries) stand up and step to a random
// neighbour point (+-1 pixel in x and y: rand & 2, minus 1; FUN_0007a04e)
function scatterMembers(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x5c) !== 0xff) return;
  const grp = g.d(0xf3f84);
  for (let i = 0; i < 0x14; i++) {
    const idx = m.u8(grp + 0x14 + i);
    if (idx === 0xff) continue;
    const e = unitAt(idx);
    stopUnit(g, e); // FUN_000775fd
    const dy = (rand(g, 0x75d60) & 2) - 1;
    const bx = (dy + m.u16(e + 0x2e)) & 0xffff;
    const dx = (rand(g, 0x75d6f) & 2) - 1;
    const ax = (dx + m.u16(e + 0x2c)) & 0xffff;
    startMove(g, e, ax, bx); // FUN_0007a04e
  }
}

// 0x7377d: the order's target is a point (+0x52 / +0x54)
function positionTarget(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x5c) === 0xff) {
    const ebx = g.d(0xf3f84);
    m.w8(ebx + 9, m.u8(ebx + 9) & 0xfe);
  }
  const cx = m.u16(ebp + 0x52), dx = m.u16(ebp + 0x54);
  if (g.b(0xfe91e) === 0 && (m.u8(ebp + 0x31) & 3) === 1) {
    if (buildingAt(g, cx, dx, false)) { // FUN_00028e6e
      const fort = m.u32(g.d(0xf4154) + 0x1e);
      if ((m.u8(fort + 8) & 3) === 1) { // 0x739d0
        dropChains(g, ebp);
        stopUnit(g, ebp);
        m.w8(ebp + 0x5a, 0);
        return;
      }
    }
  }
  // 0x737d4: the point's class (a plain box record counts 1)
  let skipClass = false;
  if (boxRecordPlain(g, cx, dx)) g.setb(0x1f2193, 1);
  else if (objectBox(g, cx, dx)) skipClass = true; // 0x73822 without storing
  else g.setb(0x1f2193, terrainClass(g, ebp, cx, dx));
  if (!skipClass && g.b(0x1f2193) === 0) {
    goSpeech(g, ebp);
    dropChains(g, ebp);
    orderDone(g, ebp);
    stopUnit(g, ebp);
    salute(g, ebp);
    return;
  }
  // 0x73822
  const al = distanceByteCF(g, ebp, cx, dx);
  if (al === null || ((al * 4) & 0xff) >= m.u8(ebp + 4)) { continueWalk(g, ebp); return; }
  const k = m.u8(ebp + 0x79);
  if (k === 0xf) {
    if (g.b(0x1f2193) !== 2) {
      g.setb(0x13ad0c, 1);
      const hit = buildingAt(g, cx, dx, false);
      g.setb(0x13ad0c, 0);
      if (hit) g.setd(0x139904, S(0x10718e));
      const blocked = losPoints(g, (m.u16(ebp + 0x2c) + 8) & 0xffff, (m.u16(ebp + 0x2e) + 8) & 0xffff, (cx + 8) & 0xffff, (dx + 8) & 0xffff);
      g.setd(0x139904, S(0x10714b));
      if (blocked) { continueWalk(g, ebp); return; }
    }
    // 0x73911
    if (terrainClass(g, ebp, cx, dx) !== 2) {
      dropChains(g, ebp);
      m.w8(ebp + 0x35, 0x41);
      m.w8(ebp + 0x32, 0);
      m.w8(ebp + 0x3c, 1);
      m.w8(ebp + 0x5a, 0xfb);
      m.w8(ebp + 0x39, directionTo(m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), cx, dx)); // FUN_00059cd8
      propagateOrder(g, ebp); // FUN_00073a9b
      return;
    }
    gunnerFire(g, ebp);
    return;
  }
  if (k === 0x10 || k === 0) { gunnerFire(g, ebp); return; }
  if (k === 2) { return g.crash({ entry: 0x646f2, where: 'attack walk of a gun (JMP 0x646f2 at 0x73864)', regs: { eax: null, ebx: null, ecx: null, edx: null, esi: null, edi: null, ebp: ebp, esp: null } }); } // [static] the registers are not tracked
  // 0x73869: the other kinds (rocket soldiers, vehicles) stand and fire
  dropChains(g, ebp);
  m.w8(ebp + 0x35, 0x13);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x3c, g.b(0xf3ec7));
  m.w8(ebp + 0x5a, 0xfb);
  m.w8(ebp + 0x39, directionTo(m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), cx, dx));
  propagateOrder(g, ebp);
}

// 0x73968: a soldier with +0x95 units fires its own; else a member of the group that has some
// (state 7 / 1) gets the order, or the unit waits (FUN_000739be); none in the group: the order ends
function gunnerFire(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x95) !== 0) { fireState31(g, ebp); return; }
  if (groupSum78d2a(g, ebp) === 0) { // 0x739d0
    dropChains(g, ebp);
    stopUnit(g, ebp);
    m.w8(ebp + 0x5a, 0);
    return;
  }
  let esi = null;
  const grp = groupOf(g, ebp);
  for (let i = 0; i < 0x15; i++) { // FUN_00073a09
    const idx = m.u8(grp + 0x13 + i);
    if (idx === 0xff) continue;
    const e = unitAt(idx);
    if (m.u8(e + 0x95) === 0) continue;
    if (m.u8(e + 0x35) === 7 || m.u8(e + 0x35) === 1) { esi = e; break; }
  }
  if (esi === null) { wait(g, ebp); return; }
  for (const o of [0x50, 0x52, 0x54, 0x42, 0x44]) m.w16(esi + o, m.u16(ebp + o));
  fireState31(g, esi);
  if (esi !== ebp) wait(g, ebp);
}

// FUN_000739be
function wait(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x66, 0xa);
  m.w8(ebp + 0x32, 0);
  dropChains(g, ebp);
  m.w8(ebp + 0x35, 8);
}

// FUN_000739df: state 0x31 (grenade throw) facing the point
function fireState31(g, e) {
  const m = g.m;
  m.w8(e + 0x35, 0x31);
  m.w8(e + 0x32, 0);
  m.w8(e + 0x3c, 3);
  m.w8(e + 0x39, directionTo(m.u16(e + 0x2c), m.u16(e + 0x2e), m.u16(e + 0x52), m.u16(e + 0x54)));
}

// FUN_00073a9b: a leader gives every member that is not out of play (+0x31 bits 3 / 5) the
// group's order words (+0x2c.. to +0x50.., +0x30.. to +0x54..)
function propagateOrder(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x5c) !== 0xff) return;
  const grp = groupOf(g, ebp);
  for (let i = 0; i < 0x14; i++) {
    const idx = m.u8(grp + 0x14 + i);
    if (idx === 0xff) continue;
    const e = unitAt(idx);
    if (m.u8(e + 0x31) & 8) continue;
    if (m.u8(e + 0x31) & 0x20) continue;
    // FUN_0007586c: a no-op unless +0x79 = 2 (FUN_00075882 is a NOP)
    m.w8(e + 0x5a, m.u8(grp + 0x3a));
    m.w32(e + 0x50, m.u32(grp + 0x2c));
    m.w32(e + 0x54, m.u32(grp + 0x30));
  }
}

// FUN_00060110, state 0x13 (a rocket soldier at the order's point: set by 0x73869): +0x3c counts
// down, the frame +0x32 runs 0 / 1 (fire when reloaded: FUN_00060183, else the frame is held),
// 2 (+0x3c = 2) and beyond: frame 0, a pending attack (+0x5a = 0xfb) becomes order 5 again, else
// the unit engages an enemy it sees or stands up
export function stateRocketAim(g, ebp) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (!(c & 0x80)) return;
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  if (f === 2) { m.w8(ebp + 0x3c, 2); return; }
  if (((f << 24) >> 24) > 2) {
    m.w8(ebp + 0x32, 0);
    if (m.u8(ebp + 0x5a) === 0xfb) { m.w8(ebp + 0x5a, 5); return; }
    const r = findEnemyUnit(g, ebp, 0); // FUN_00077515
    if (r.dh === 0xff || ((r.dl * 2) & 0xff) > m.u8(ebp + 4) || !isLiveEnemy(g, ebp, r.dh)) {
      stopUnit(g, ebp);
      return;
    }
    engage(g, ebp, r.dh); // FUN_00073e07
    return;
  }
  if (m.u8(ebp + 0x78) !== 0) { m.w8(ebp + 0x32, (m.u8(ebp + 0x32) - 1) & 0xff); return; }
  m.w8(ebp + 0x3c, 0);
  rocketAtTarget(g, ebp); // FUN_00060183
  m.w8(ebp + 0x78, (0x64 - m.u8(ebp + 0x75)) & 0xff);
}

// FUN_00060183: a missile (kind 0, sample 0x1d, size +0x76) from the launcher offset to the target:
// the aimed unit (+0x46 holds its index until FUN_0007426e re-aims, restored afterwards) or the
// point of a position order spread by the accuracy (FUN_00063764)
function rocketAtTarget(g, ebp) {
  const m = g.m;
  g.setb(0xff302, m.u8(ebp + 0x76));
  const f = m.u8(ebp + 0x39);
  const ax = (m.u16(ebp + 0x2c) + m.u16(S(0x13ad10) + f * 4)) & 0xffff;
  const bx = (m.u16(ebp + 0x2e) + m.u16(S(0x13ad12) + f * 4)) & 0xffff;
  let cx, dx;
  if (m.u16(ebp + 0x50) !== 0xd80) {
    if (!(m.u8(ebp + 0x47) & 0x80)) {
      const w46 = m.u16(ebp + 0x46);
      aim(g, ebp, UNITS + ((0xb8 * (w46 & 0xff)) & 0xffff)); // FUN_0007426e
      m.w16(ebp + 0x46, w46);
    }
    cx = m.u16(ebp + 0x42);
    dx = (m.u16(ebp + 0x44) + 0xc) & 0xffff;
  } else {
    let al = m.u8(ebp + 2);
    if (!(m.u8(ebp + 0x67) & 0x80)) {
      al = ((al >> 2) + al) & 0xff;
      if (al & 0x80) al = 0x7f;
    }
    const di = ((0x80 - al) & 0xffff) >> 1;
    [cx, dx] = aimSpread(g, ebp, ax, bx, m.u16(ebp + 0x52), m.u16(ebp + 0x54), di); // FUN_00063764
  }
  g.setw(0xf3e93, 0);
  g.setb(0x138d9f, 0x1d);
  createMissile(g, ebp, ax, bx, cx, dx, g.b(0xff302)); // FUN_00059561
}

void s16;
