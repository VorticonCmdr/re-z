// Unit state handlers (table 0x1391f4, indexed by +0x35). Static addresses in comments.
import { memberEngage, engage, cpuHold } from './engage.js';
import { isLiveEnemy } from './vehicles.js';
import { S } from '../memory.js';
import { rand } from '../core.js';
import { randRange } from './fxcommon.js';
import { useObject, ignoreObject } from './walk.js';
import { findEnemyObject, findCritter, findEnemyUnit } from './targeting.js';
import { newWaypoint, followPath, startMove, leaveSlot, regroup } from './movement.js';
import { issueCommand } from './orders.js';

const s8 = (v) => (v << 24) >> 24;
const w16 = (v) => v & 0xffff;

// FUN_00063608 / FUN_00063641: CF = +0x02 (resp. +0x3e) < (rand & 0x7f)
export const roll02 = (g, ebp) => g.m.u8(ebp + 2) < (rand(g, 0x6360d) & 0x7f);
const roll3e = (g, ebp) => g.m.u8(ebp + 0x3e) < (rand(g, 0x63646) & 0x7f);

// target found within twice the range byte +0x04 (ADD DL,DL; CMP DL,[EBP+4]; JA)
const inRange = (g, ebp, r) => r.dh !== 0xff && ((r.dl * 2) & 0xff) <= g.m.u8(ebp + 4);

// FUN_0007b659: a leader picks up the group's pending order (+0x3a) into +0x5a/+0x50..
// [0xf3f84] is -1 for a unit without a group: the first read is then at linear 0x39.
export function takeGroupOrder(g, ebp) {
  const m = g.m;
  const ebx = g.d(0xf3f84);
  if (m.u8((ebx + 0x3a) >>> 0) === 0 || m.u8(ebp + 0x5c) !== 0xff) return;
  if (m.u8(ebp + 0x5a) !== 0xc && (m.u8(ebp + 0x67) & 0x80)) return;
  // +0x31 bit 4: FUN_00057a18 is TEST EBP,EBP, never zero here
  const al = m.u8(ebx + 0x3a); // FUN_0007586c only executes a NOP for vehicles
  m.w8(ebp + 0x5a, al);
  m.w16(ebp + 0x50, m.u16(ebx + 0x2c));
  m.w16(ebp + 0x52, m.u16(ebx + 0x2e));
  m.w16(ebp + 0x54, m.u16(ebx + 0x30));
}

// FUN_00079fff: a leader walks halfway towards unit DH, and the group target is cleared
function approachHalfway(g, ebp, dh) {
  const m = g.m;
  if (m.u8(ebp + 0x5c) !== 0xff) return;
  const esi = S(0x162e54) + ((dh * 0xb8) & 0xffff);
  const ebx = g.d(0xf3f84);
  const x = m.u16(ebp + 0x2c);
  const y = m.u16(ebp + 0x2e);
  const ax = w16((((w16(x - m.u16(esi + 0x2c)) << 16) >> 17)) + x);
  const bx = w16((((w16(y - m.u16(esi + 0x2e)) << 16) >> 17)) + y);
  newWaypoint(g, ebp, ax, bx, true);
  m.w8(ebp + 0x89, 4); // FUN_00079fde
  followPath(g, ebp);
  m.w8(ebx + 0x3b, 0xff);
}

// FUN_00076eaf: state 1, standing / looking around
export function stateIdle(g, ebp) {
  const m = g.m;
  if (s8(m.u8(ebp + 0x5c)) > 0) { // group member
    const ebx = g.d(0xf3f84);
    if (m.u8(ebx + 0x3d) !== 0) { regroup(g, ebp); return; }
    if (m.u8(ebx + 0x3b) !== 0xff && (m.u8(ebp + 0x3f) !== 0 || (m.u8(ebp + 0x62) & 0x10)) && !roll02(g, ebp)) {
      g.setb(0x10cc45, 1);
      memberEngage(g, ebp, ebx); // FUN_000747ca
      g.setb(0x10cc45, 0);
      return;
    }
  } else {
    if (m.u8(ebp + 0x62) & 0x20) {
      if (!(m.u8(ebp + 0x31) & 8)) {
        const esi = m.u16(ebp + 0x50);
        const ax = w16(m.u16(S(0x162e80) + esi) + 8);
        const bx = w16(m.u16(S(0x162e82) + esi) + 8);
        newWaypoint(g, ebp, ax, bx, true);
        m.w8(ebp + 0x89, 4);
        followPath(g, ebp);
        return;
      }
    } else {
      takeGroupOrder(g, ebp);
      let ebx = g.d(0xf3f84);
      let toL88 = false;
      if (m.u8(ebx + 0x3b) !== 0xff && m.u8(ebx + 0x3e) === 0) {
        if (!(m.u8(ebp + 0x62) & 0x10)) toL88 = true;
        else if (!roll02(g, ebp)) {
          g.setb(0x10cc45, 1);
          memberEngage(g, ebp, g.d(0xf3f84)); // FUN_000747ca
          g.setb(0x10cc45, 0);
          return;
        }
      }
      if (toL88 || !(m.u8(ebp + 0x62) & 0x10)) {
        if (!toL88) ebx = g.d(0xf3f84);
        if (m.u8(ebx + 0x3b) !== 0xff) {
          approachHalfway(g, ebp, m.u8(ebx + 0x3b));
          return;
        }
      }
    }
  }
  lookAround(g, ebp);
}

// 0x76f9b: turn towards +0x40 one step at a time, then scan for targets
function lookAround(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x5f, 4);
  let al = m.u8(ebp + 0x39);
  if (al === m.u8(ebp + 0x40)) { idleCount(g, ebp); return; }
  if (g.b(0xfe91b) === 0) return;
  al = (al + m.u8(ebp + 0x41)) & 7;
  m.w8(ebp + 0x39, al);
  m.w8(ebp + 0x32, 0);
  if (al !== m.u8(ebp + 0x40)) { scan(g, ebp, 0); return; }
  const k = m.u8(ebp + 0x79);
  if (k !== 2 && k !== 1) {
    const r = findEnemyObject(g, ebp, 0);
    if (inRange(g, ebp, r) && !ignoreObject(g, ebp, r.dh) && !useObject(g, ebp, r.dh)) return;
  }
  const r = findCritter(g, ebp, 0);
  if (inRange(g, ebp, r)) { critterOrder(g, ebp, r.dh); return; } // 0x7702d, then 0x7707e -> 0x771ae RET
  const esi = S(0x13b5de) + al * 4;
  const ax = w16(m.u16(esi) + m.u16(ebp + 0x2c));
  const bx = w16(m.u16(esi + 2) + m.u16(ebp + 0x2e));
  leaveSlot(g, ebp);
  m.w8(ebp + 0x89, 2); // FUN_00079fe6
  startMove(g, ebp, ax, bx);
  if (m.u8(ebp + 0x5c) === 0xff) {
    const ebx = g.d(0xf3f84);
    m.w8(ebx + 9, m.u8(ebx + 9) & 0xfe);
  }
}

// FUN_00068f92: order 0xc at critter DH (record 0x182f54 + 0x40 * DH, 8-bit MUL) for this
// unit, issued at once ([0x1436c4] = [0x134e88] = 1 around FUN_00046a75), then +0x98 bit 3
function critterOrder(g, ebp, dh) {
  const m = g.m;
  const esi = S(0x182f54) + ((0x40 * dh) & 0xffff);
  g.setd(0xf4048, ebp);
  g.setw(0xf3e0f, m.u16(esi));
  g.setw(0xf3e11, m.u16(esi + 2));
  g.setw(0xf3e13, g.b(0xff357));
  g.setb(0xff210, 0xc);
  g.setb(0x1436c4, 1);
  g.setb(0x134e88, 1);
  issueCommand(g);
  g.setb(0x134e88, 0);
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) | 8);
  g.setb(0x1436c4, 0);
}

// 0x77087: facing the wanted direction: count down, sometimes pick a new direction
function idleCount(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x34, 0xff);
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (!(c & 0x80) && c !== 0) return;
  m.w8(ebp + 0x3c, 7);
  const d = (m.u8(ebp + 0x3d) - 1) & 0xff;
  m.w8(ebp + 0x3d, d);
  if (d & 0x80) {
    m.w8(ebp + 0x3d, 7);
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
    if (!roll3e(g, ebp)) {
      let dir;
      if (roll02(g, ebp) && (rand(g, 0x770ba) & 1)) dir = rand(g, 0x770c3) & 7;
      else dir = (m.u8(ebp + 0x39) + 5) & 7;
      m.w8(ebp + 0x40, dir);
      m.w8(ebp + 0x41, ((rand(g, 0x770d6) & 2) - 1) & 0xff);
    }
  }
  const r = rand(g, 0x770e2);
  const al = (r & 1) + ((r >> 8) & 1);
  m.w8(ebp + 0x32, al);
  scan(g, ebp, al);
}

// 0x770eb: target scans with direction offset AL, then regroup
function scan(g, ebp, al) {
  const m = g.m;
  const k = m.u8(ebp + 0x79);
  if (k === 2) m.w8(ebp + 0x32, 0);
  else if (k !== 1) {
    const r = findEnemyObject(g, ebp, al);
    if (inRange(g, ebp, r) && !ignoreObject(g, ebp, r.dh) && !useObject(g, ebp, r.dh)) return; // 0x77111
  }
  const r = findEnemyUnit(g, ebp, al);
  // 0x77147: an active enemy (FUN_0009a349) not held off by the CPU rule (FUN_0009c35e)
  if (inRange(g, ebp, r) && isLiveEnemy(g, ebp, r.dh) && !cpuHold(g, ebp)) {
    if (m.u8(ebp + 0x30) === 4) { engage(g, ebp, r.dh); return; } // FUN_00073e07
    g.unsupported(0x77162, 'idle vehicle / gun sees an enemy unit (FUN_0009c181, 0x77167)');
    return;
  }
  if (g.b(0xff36d) === 3) { g.unsupported(0x771a2, 'FUN_000771d0 (game mode 3)'); return; }
  regroup(g, ebp);
}

// FUN_00076e10: state 0 (just arrived / created): become idle (FUN_00076e31), or state 0xf
// while waiting for a path (+0x31 bit 6)
export function stateArrived(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x31) & 0x40) {
    m.w8(ebp + 0x35, 0xf);
    if (s8(m.u8(ebp + 0x5c)) < 0) {
      const ebx = g.d(0xf3f84);
      m.w8(ebx + 9, m.u8(ebx + 9) & 0xfe);
    }
    return;
  }
  m.w8(ebp + 0x35, 1);
  m.w16(ebp + 0x32, 1);
  m.w8(ebp + 0x3d, 8);
  m.w8(ebp + 0x3c, rand(g, 0x76e44) & 3);
  m.w8(ebp + 0x40, m.u8(ebp + 0x39));
  m.w8(ebp + 0x41, 0);
  m.w8(ebp + 0x7a, randRange(g, 0xc, 0x40) & 0xff);
}

// FUN_00076e31: the unit becomes idle (state 1) with a random look-around timer
export function becomeIdle(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x35, 1);
  m.w16(ebp + 0x32, 1);
  m.w8(ebp + 0x3d, 8);
  m.w8(ebp + 0x3c, rand(g, 0x76e44) & 3);
  m.w8(ebp + 0x40, m.u8(ebp + 0x39));
  m.w8(ebp + 0x41, 0);
  m.w8(ebp + 0x7a, randRange(g, 0xc, 0x40)); // FUN_0006f2ec
}

// FUN_00076e64: state 0xf (out of play / waiting for the pathfinder, +0x31 bit 6): the walk
// frame byte +0x32 follows the frame counter; once the path is there the unit follows it
// (+0x62 bit 3: state 8), or becomes idle when there is nothing to follow
export function stateWaitPath(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x32, g.b(0xfe92e) >> 2);
  if (m.u8(ebp + 0x31) & 0x40) return;
  if (m.u8(ebp + 0x62) & 8) {
    if (followPath(g, ebp)) { becomeIdle(g, ebp); return; }
    m.w8(ebp + 0x35, 8);
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xf7);
    return;
  }
  if (followPath(g, ebp)) {
    leaveSlot(g, ebp); // EDI = EBP
    becomeIdle(g, ebp);
    return;
  }
  if (m.u8(ebp + 0x87) & 8) m.w8(ebp + 0x89, 4); // FUN_00079fde
}
