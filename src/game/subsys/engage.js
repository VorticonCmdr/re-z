// Units engaging enemy units: an enemy seen in range (FUN_0006304b), the engagement
// FUN_00073e07 (face, approach FUN_00073457 when out of weapon range, aim FUN_0007426e, the
// fire states), the target reaction FUN_00074020 (the attacked group turns on the attacker),
// the call for help of computer-player groups FUN_0009b513 and the CPU target list
// FUN_0009c181. Static addresses in comments; untranslated branches stop with g.unsupported.
import { S } from '../memory.js';
import { rand } from '../core.js';
import { isLiveEnemy, recoilStart } from './vehicles.js';
import { findTerritory, TERR_END, cpuRecord } from '../territory.js';
import { directionTo, dropChains, leaveSlot, followPath, startMove, regroup } from './movement.js';
import { aimSpread, createBullet } from './combat.js';
import { nearView, playSample } from './sound.js';
import { planRoute } from './route.js';
import { groupAlarm } from './damage.js';
import { selectedUnit, randomUnusedBit, stopUnit } from './orders.js';
import { losUnitUnit } from './targeting.js';
import { orderTarget, attack } from './cpuorders.js';
import { speechRequest } from './speech.js';
import { createProjectile, createMissile, createBeam } from './projectiles.js';
import { orderDone, orderAtOwnPlace } from './walk.js';
import { stateIdle } from './states.js';
import { turretPosition } from './turretpos.js';
import { tankBurst } from './crewfire.js';
import { cover } from '../cover.js';

const UNITS = S(0x162e54);
const GROUPS = S(0x1857a4);
const CPUGRP = S(0x17e734);
const s8 = (v) => (v << 24) >> 24;
const s16 = (v) => (v << 16) >> 16;

const unitAt = (dh) => UNITS + ((0xb8 * (dh & 0xff)) & 0xffff);
const groupOf = (g, ebp) => GROUPS + ((0x48 * g.m.u8(ebp + 0x5d)) & 0xffff);
const indexOf = (ebp) => {
  const q = Math.floor(((ebp - UNITS) >>> 0) / 0xb8);
  if (q > 0xff) throw new Error('internal: unit index above 0xff (a unit pointer outside the unit table: the original has no DIV address here)');
  return q;
};
// 32-bit square of a 16-bit difference (IMUL AX; DX:AX joined)
const sq16 = (a, b) => {
  const d = s16((a - b) & 0xffff);
  return (d * d) | 0;
};

// FUN_0006304b (tail-jumped from 0x79111, walking unit EBP, enemy DH in range)
export function enemyInRange(g, ebp, dh) {
  const m = g.m;
  if (g.b(0xfe91e) === 0) {
    if (!isLiveEnemy(g, ebp, dh)) return; // FUN_0009a349
    if (cpuHold(g, ebp)) return; // FUN_0009c35e
  }
  const k = m.u8(ebp + 0x79);
  if (k === 3 || k === 0xf || k === 0x10 || k === 0) {
    engage(g, ebp, dh);
    return;
  }
  // 0x630a4: a vehicle / gun heads for the enemy: the CPU target list, +0x34 = 0xff
  chaseEnemy(g, ebp, dh, true);
}

// 0x630a4 / 0x77162: FUN_0009c181, (+0x34 = 0xff,) leave the slot, +0x89 = 2 (FUN_00079fe6), move to the enemy
// (FUN_0007a04e)
export function chaseEnemy(g, ebp, dh, early) {
  const m = g.m;
  cpuTargetList(g, ebp, dh); // FUN_0009c181
  if (early) m.w8(ebp + 0x34, 0xff);
  const esi = unitAt(dh);
  const ax = m.u16(esi + 0x2c), bx = m.u16(esi + 0x2e);
  leaveSlot(g, ebp); // FUN_000612c6
  m.w8(ebp + 0x89, 2);
  startMove(g, ebp, ax, bx);
}

// FUN_0009c35e: CF = a computer-player group holding its territory ignores the enemy. The
// first test reads the byte at linear 0x15 + group * 0x16 (the CPU record base 0x17e734 is
// missing in the original): DOSBox's low memory, from the environment.
export function cpuHold(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91e) !== 0) return false;
  const eax = (0x16 * m.u8(ebp + 0x5d)) & 0xffff;
  const lm = g.env.lowMemory;
  if (!lm || typeof lm.u8 !== 'function') {
    g.unsupported(0x9c370, `byte at linear 0x${(eax + 0x15).toString(16)} needs env.lowMemory`);
    return false;
  }
  if (lm.u8(eax + 0x15) === 0) return false;
  if (!(m.u8(S(0x17e744) + eax) & 8)) return false;
  const t = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
  if (t === TERR_END) return false;
  if (!(m.u8(t + 0x18) & 2)) return false;
  return m.u8(g.d(0xf3f84) + 0x3d) !== 0;
}

// FUN_00073e07: unit EBP engages enemy unit DH
export function engage(g, ebp, dh) {
  const m = g.m;
  if (m.u8(groupOf(g, unitAt(dh)) + 9) & 0x20) return;
  let ebx = g.d(0xf3f84);
  if (m.u8(ebp + 0x5c) !== 0xff) {
    m.w8(ebp + 0x5a, 0);
    m.w16(ebp + 0x50, 0);
  }
  if (m.u8(ebx + 0x3b) === 0xff && m.u8(ebp + 0x5c) === 0xff) {
    m.w8(ebx + 0x3b, dh);
    m.w8(ebx + 0x44, dh);
  }
  cpuTargetList(g, ebp, dh); // FUN_0009c181
  faceEnemy(g, ebp, dh); // FUN_00073dcf
  if (m.u8(ebp + 0x62) & 0x20) return;
  if (!(m.u8(ebp + 0x62) & 0x10)) return;
  const esi = unitAt(dh);
  if (outOfRange(g, ebp, esi)) return; // FUN_00073fb7 (approaches)
  m.w16(ebp + 0x32, 0);
  m.w8(ebp + 0x3c, 3);
  if (m.u8(ebp + 0x35) === 5) {
    m.w8(ebp + 0x32, 3);
    m.w8(ebp + 0x3c, 1);
  }
  targetReaction(g, ebp, esi); // the enemy reacts to the attacker
  const saved = g.b(0xfe980);
  g.setb(0xfe980, indexOf(esi));
  targetReaction(g, esi, ebp); // and the attacker's group to the enemy
  g.setb(0xfe980, saved);
  const k = m.u8(ebp + 0x79);
  if (k === 0xf) {
    m.w8(ebp + 0x35, 0x41);
    m.w8(ebp + 0x32, 0);
    m.w8(ebp + 0x3c, 1);
  } else {
    m.w8(ebp + 0x35, 5);
    if (s8(m.u8(ebp + 0x75)) >= 0x5c) {
      m.w8(ebp + 0x35, 0x39);
      m.w8(ebp + 0x32, 0);
      m.w8(ebp + 0x3c, 1);
    }
    if (k === 3) {
      m.w8(ebp + 0x35, 0x13);
      m.w8(ebp + 0x32, 0);
      m.w8(ebp + 0x3c, g.b(0xf3ec7));
    } else if (k === 0x10) {
      m.w8(ebp + 0x35, 0x47);
      m.w16(ebp + 0x32, 0);
      m.w8(ebp + 0x3c, 1);
    } else if (m.u8(ebp + 0x95) !== 0) {
      const ek = m.u8(esi + 0x79);
      if (ek === 1 || ek === 2 || g.b(0x10d2bf) !== 0) {
        m.w8(ebp + 0x35, 0x31);
        m.w8(ebp + 0x32, 0);
        m.w8(ebp + 0x3c, 5);
      }
    }
  }
  // 0x73f54
  ebx = g.d(0xf3f84);
  m.w8(ebx + 0x3b, dh);
  m.w8(ebx + 0x44, dh);
  m.w8(ebx + 0x10, 0x4b);
  // FUN_00074250 with ESI = the enemy: a member's group is alarmed, and EBX is then that group
  if (m.u8(esi + 0x5c) !== 0) {
    groupAlarm(g, esi);
    const eg = groupOf(g, esi);
    if (m.u8(eg + 0x3b) === 0xff) {
      m.w8(eg + 0x3e, m.u8(esi + 0x77));
      m.w8(eg + 0x3b, g.b(0xfe980));
      m.w8(eg + 0x44, g.b(0xfe980));
      m.w8(eg + 0x10, 0x4b);
    }
  }
  let dx;
  if (aimRoll(g, ebp)) { // FUN_00063613 CF
    aim(g, ebp, esi); // FUN_0007426e
    dx = (-(dh & 0xff)) & 0xffff;
  } else {
    dx = 0x5500 | (dh & 0xff);
  }
  m.w16(ebp + 0x46, dx);
  if (s8(m.u8(ebp + 0x5c)) < 0) {
    const grp = g.d(0xf3f84);
    m.w8(grp + 9, m.u8(grp + 9) & 0xfe);
  }
}

// FUN_0009c181: a computer-player leader (+0x6f bit 4) adds enemy DH to the target list
// 0x1fb3b0 (count [0x1fb134], 0xff terminated) unless its CPU record has +0x10 bit 4
export function cpuTargetList(g, ebp, dh) {
  const m = g.m;
  if (!(m.u8(ebp + 0x6f) & 0x10)) return;
  const rec = cpuRecord(g, ebp); // FUN_0009a641
  if (rec === 0xffffffff) return;
  if (m.u8(rec + 0x10) & 0x10) return;
  const list = S(0x1fb3b0);
  const n = g.d(0x1fb134);
  if (m.u8(list) !== 0xff && n !== 0) {
    for (let i = 0; i < n; i++) if (m.u8(list + i) === dh) return; // REPNE SCASB
  }
  m.w8(list + n, dh);
  g.setd(0x1fb134, n + 1);
  m.w8(list + n + 1, 0xff);
}

// FUN_00073dcf: the enemy's side may call for help (FUN_0009b513 with EBP = the enemy), then
// the unit faces the enemy
function faceEnemy(g, ebp, dh) {
  const m = g.m;
  const esi = unitAt(dh);
  callForHelp(g, ebp, esi); // XCHG EBP,ESI; FUN_0009b513 swaps back
  m.w8(ebp + 0x39, directionTo(m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), m.u16(esi + 0x2c), m.u16(esi + 0x2e)));
  // FUN_0007331c: no effect
}

// FUN_00073fb7: CF = the enemy ESI lies beyond the weapon range +0x71 * 8 (32-bit squares):
// then [0x13aa40] = distance^2, [0x13aa3c] = range^2 - (range^2 >> 3) + 1 and the unit
// approaches the enemy (FUN_00073457)
function outOfRange(g, ebp, esi) {
  const m = g.m;
  const ecx = (sq16(m.u16(esi + 0x2c), m.u16(ebp + 0x2c)) + sq16(m.u16(esi + 0x2e), m.u16(ebp + 0x2e))) | 0;
  const r = (m.u8(ebp + 0x71) << 3) & 0xffff;
  const edx = (s16(r) * s16(r)) | 0;
  if (edx >= ecx) return false;
  g.setd(0x13aa40, ecx);
  g.setd(0x13aa3c, (edx - (edx >>> 3) + 1) >>> 0);
  approach(g, ebp, esi, m.u16(esi + 0x2c), m.u16(esi + 0x2e));
  return true;
}

// FUN_00073457: move towards (ax, bx) (ESI = the enemy): leaders route there through a new
// waypoint (FUN_0004b9a2), members walk straight (FUN_0007a04e); +0x5f = 1, +0x6f bit 7
export function approach(g, ebp, esi, ax, bx) {
  const m = g.m;
  if (s8(m.u8(ebp + 0x5c)) < 0 && !(m.u8(ebp + 0x67) & 0x80) && m.u8(ebp + 0x66) !== 0) return;
  reactionDelay(g, ebp, esi); // FUN_0007b224
  const leader = s8(m.u8(ebp + 0x5c)) < 0 && ((m.u8(ebp + 0x6f) & 0x10) || !(m.u8(ebp + 0x67) & 0x80));
  if (leader) {
    dropChains(g, ebp); // FUN_0007a326
    let edi = S(0xd7adb);
    let n = 0x12c0;
    for (; n > 0; n--, edi += 8) if (m.u32(edi + 4) === 0xffffffff) break;
    if (n === 0) return;
    m.w16(edi, ax);
    m.w16(edi + 2, bx);
    m.w32(edi + 4, 0);
    m.w32(ebp + 0x14, edi); // FUN_0001b130 (its duplicate check only executes a NOP)
    planRoute(g, ebp, edi); // FUN_0004b9a2 (EBX = rec + 4, ECX = 0x13)
    followPath(g, ebp); // FUN_0007a2d3
    m.w8(ebp + 0x5f, 1);
    m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) | 0x80);
    if (m.u8(ebp + 0x79) === 1) driveState(g, ebp, true); // 0x734e2
    return;
  }
  // 0x73540
  startMove(g, ebp, ax, bx); // FUN_0007a04e
  let w = m.u16(ebp + 0x48) >>> 4;
  if (w === 0) w = 1;
  m.w16(ebp + 0x48, w);
  m.w8(ebp + 0x5f, 1);
  m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) | 0x80);
  if (m.u8(ebp + 0x79) === 1) driveState(g, ebp, false); // 0x7355e
}

// 0x734e2 (leader, routed) / 0x7355e (member, straight): a vehicle takes its driving state
// by type (0x18 0x35, 0x19 0x36, 0x1e 0x37, 0x20 0x38, 0x22 0x3a, 0x24 0x3b; 0x26: 0x3c as
// leader, 9 as member; others 9) and its stat record +0x17 = (| 1) & ~2
function driveState(g, ebp, leader) {
  const m = g.m;
  const T = { 0x18: 0x35, 0x19: 0x36, 0x1e: 0x37, 0x20: 0x38, 0x22: 0x3a, 0x24: 0x3b };
  if (leader) T[0x26] = 0x3c;
  const s = T[m.u8(ebp + 0x30)];
  m.w8(ebp + 0x35, s === undefined ? 9 : s);
  const edi = m.u32(ebp + 8);
  m.w8(edi + 0x17, (m.u8(edi + 0x17) | 1) & 0xfd);
}

// FUN_0007b224: reaction delay +0x66 (ESI = the target): 0x7f for target word 0xd80 or a
// gun; far targets (distance^2 >= 0xc350) distance^2 / 0x1388 + 0xa (max 0x7f); else, and for
// FUN_00073324 / inactive units, (0x7f - +0x2) >> 1 (at least 0xf)
export function reactionDelay(g, ebp, esi) {
  const m = g.m;
  if (m.u16(ebp + 0x50) === 0xd80) { m.w8(ebp + 0x66, 0x7f); return; }
  const near = () => {
    let al = s8((0x7f - m.u8(ebp + 2)) & 0xff) >> 1;
    if (al < 0xf) al = 0xf;
    m.w8(ebp + 0x66, al & 0xff);
  };
  // ESI below is FUN_00073324's target (CALL 0x73324 sets it), not the caller's
  const t = orderTarget(g, ebp);
  if (t === null) { near(); return; }
  esi = t;
  if (!(m.u8(ebp + 0x31) & 4)) { near(); return; }
  if (m.u8(esi + 0x79) === 2) { m.w8(ebp + 0x66, 0x7f); return; }
  const ebx = (sq16(m.u16(esi + 0x2c), m.u16(ebp + 0x2c)) + sq16(m.u16(esi + 0x2e), m.u16(ebp + 0x2e))) | 0;
  if (ebx < 0xc350) { near(); return; }
  let eax = Math.floor((ebx >>> 0) / 0x1388) + 0xa;
  if (eax > 0x7f) eax = 0x7f;
  m.w8(ebp + 0x66, eax);
}


// FUN_00063613: CF = the aim roll fails (rand & 0x7f above the accuracy +0x2 (+ +0x2 / 4
// without +0x67 bit 7); a sum with bit 7 set never fails)
function aimRoll(g, ebp) {
  const m = g.m;
  if (!(m.u8(ebp + 0x67) & 0x80)) {
    const a = m.u8(ebp + 2);
    const al = ((a >> 2) + a) & 0xff;
    if (al & 0x80) return false;
    return al < (rand(g, 0x63630) & 0x7f);
  }
  return m.u8(ebp + 2) < (rand(g, 0x6363b) & 0x7f);
}

// FUN_00060098: distance byte of (cx, dx) from the unit (cells of 16 px, signed byte squares
// in 16 bits); beyond the table (CF) AL is the low byte of the y square
function distanceByte16(g, ebp, cx, dx) {
  const m = g.m;
  const sqb = (a, b) => {
    const v = s8((s16((a - b) & 0xffff) >> 4) & 0xff);
    return (v * v) & 0xffff;
  };
  const bx0 = sqb(m.u16(ebp + 0x2c), cx);
  const ay = sqb(m.u16(ebp + 0x2e), dx);
  const bx = (bx0 + ay) & 0xffff;
  if (s16(bx) >= 0x400) return ay & 0xff;
  return m.u8((g.d(0xf4028) + bx) >>> 0);
}

// FUN_0007426e: aim at the enemy ESI with a spread DI (FUN_00063764), face the aim point,
// +0x42/+0x44 = aim point, +0x46 = 0xffff. States 5 / 0x39: spread from the distance against
// +0x4 and the accuracy; others (0x80 - accuracy) >> 2; doubled with +0x93
export function aim(g, ebp, esi) {
  const m = g.m;
  const ax = m.u16(ebp + 0x2c), bx = m.u16(ebp + 0x2e);
  let cx = m.u16(esi + 0x2c);
  const dx = m.u16(esi + 0x2e);
  if (m.u8(esi + 0x79) === 2) cx = (cx + 8) & 0xffff;
  let di = 0;
  const acc = () => {
    let a = m.u8(ebp + 2);
    if (!(m.u8(ebp + 0x67) & 0x80)) {
      a = ((a >> 2) + a) & 0xff;
      if (a & 0x80) a = 0x7f;
    }
    return a;
  };
  const st = m.u8(ebp + 0x35);
  if (st === 5 || st === 0x39) {
    let al = (distanceByte16(g, ebp, cx, dx) * 2) & 0xff;
    al = (al + (al >> 2)) & 0xff;
    if (al > m.u8(ebp + 4)) {
      di = ((0x7f - acc()) & 0xff) >> 3;
      if (m.u8(ebp + 0x79) === 0xf) di >>>= 2;
    }
  } else {
    di = ((0x80 - acc()) & 0xffff) >> 2;
  }
  if (m.u8(ebp + 0x93) !== 0) di = (di << 1) & 0xffff;
  const [tx, ty] = aimSpread(g, ebp, ax, bx, cx, dx, di);
  m.w8(ebp + 0x39, directionTo(ax, bx, tx, ty));
  m.w16(ebp + 0x42, tx);
  m.w16(ebp + 0x44, ty);
  m.w16(ebp + 0x46, 0xffff);
}

// FUN_00074020: EBP attacked ESI ([0xfe980] = the attacker's index): the leader of ESI's group
// (unless busy, selected by the player or a vehicle) drops its chains and takes the attack
// order +0x5a = -5 on the attacker (+0x50), +0x67 bit 7; then the call for help
export function targetReaction(g, ebp, esi) {
  const m = g.m;
  const done = () => callForHelp(g, esi, ebp); // FUN_0009b513 (it swaps EBP / ESI)
  if (esi === 0xffffffff) return;
  if ((m.u8(esi + 0x31) & 3) === (m.u8(ebp + 0x31) & 3)) return;
  if (m.u8(esi + 0x87) & 8) return;
  const t = m.u8(esi + 0x30);
  if (t === 0x24 || t === 0x26) return;
  if (m.u8(esi + 0x79) === 2) { // 0x741a2: an attacked gun turns its turret on the attacker
    vehicleTarget(g, esi, ebp); // XCHG EBP,ESI; FUN_00075635
    m.w8(esi + 0x3c, 0);
    done();
    return;
  }
  if (!isLiveEnemy(g, esi, indexOf(ebp))) return; // FUN_0009a349 (EBP, ESI swapped)
  if (m.u8(esi + 0x79) === 1) { // 0x74194: an attacked vehicle turns its turret on the attacker
    vehicleTarget(g, esi, ebp);
    done();
    return;
  }
  const gi = m.u8(esi + 0x5d);
  if (gi === 0xff) return;
  const grp = GROUPS + ((gi * 0x48) & 0xffff);
  let leader = esi;
  if (m.u8(esi + 0x5c) !== 0xff) leader = unitAt(m.u8(grp + 0x13));
  if (!(g.b(0xfe91e) === 0 && (m.u8(leader + 0x31) & 3) === 1)) {
    if (m.u8(grp + 0x3d) !== 0) return;
  }
  if (m.u8(leader + 0x67) & 0x80) return;
  if (g.b(0xfe91e) === 0) {
    if (g.w(0xf3ce1) !== 0 && selectedUnit(g) === leader) return;
  } else {
    g.unsupported(0x7410e, 'target reaction in multiplayer');
    return;
  }
  dropChains(g, leader); // FUN_0007a326
  if (m.u8(leader + 0x79) === 2) { g.unsupported(0x74127, 'attacked gun leader (FUN_00075882)'); return; }
  m.w8(leader + 0x5a, 0xfb);
  m.w8(leader + 0x66, 0);
  m.w16(leader + 0x50, g.b(0xfe980));
  m.w8(leader + 0x67, m.u8(leader + 0x67) | 0x80);
  if ((m.u8(leader + 0x31) & 3) === g.b(0xfe91d)) {
    // FUN_0001bd7c: CF unless the group's byte at 0x1e01c1 is set
    const gl = m.u8(leader + 0x5d);
    if (gl !== 0xff && m.u8(S(0x1e01c1) + gl) !== 0) g.setb(0x11d5d3, 1);
  }
  leaveSlot(g, leader); // FUN_000612c6 (EDI = the leader)
  if (!nearView(g, m.u16(leader + 0x2c), m.u16(leader + 0x2e))) {
    const at = m.u8(ebp + 0x30);
    if (at !== 0x24 && at !== 0x26) underAttackSpeech(g, leader); // FUN_000460cf
  }
  done();
}

// FUN_000460cf: "under attack" speech for the player's group of ESI out of view (once per
// group: +0x40 = 0x44)
function underAttackSpeech(g, esi) {
  const m = g.m;
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  const grp = groupOf(g, esi);
  if (m.u8(grp + 0x40) !== 0) return;
  if (m.u8(esi + 0x5d) === 0xff) return;
  if ((m.u8(esi + 0x31) & 3) !== g.b(0xfe91d)) return;
  const [eax, ebx] = randomUnusedBit(g, 0x1f, g.w(0x10d2b7)); // FUN_00046086
  g.setw(0x10d2b7, ebx);
  const phrase = m.u16(S(0x11581b) + ((eax * 2) >>> 0));
  g.setd(0xf4174, esi);
  speechRequest(g, 4, phrase); // FUN_00043e70
  m.w8(groupOf(g, esi) + 0x40, 0x44);
}

// FUN_0009b513 (EBP = the attacked unit, ESI = the attacker after its XCHG): a computer-player
// unit (+0x6f bit 4) calls the idle leaders of its team in the same territory: command 5
// (attack) on the attacker (FUN_0009b5e0)
export function callForHelp(g, ebp, esi) {
  const m = g.m;
  if (g.w(0xf3f39) === 0) return;
  if (!(m.u8(ebp + 0x6f) & 0x10)) return;
  g.setd(0xf4154, ebp);
  const terr = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
  g.setd(0xf4134, terr);
  const team = m.u8(ebp + 0x31) & 3;
  for (let n = 0, u = UNITS; n < 0xf0; n++, u += 0xb8) {
    if (s8(m.u8(u + 0x5c)) >= 0) continue;
    if (!(m.u8(u + 0x31) & 4)) continue;
    if ((m.u8(u + 0x31) & 3) !== team) continue;
    if (m.u8(u + 0x79) === 2) continue;
    if (u === g.d(0xf4154)) continue;
    if (findTerritory(g, m.u16(u + 0x2c), m.u16(u + 0x2e)) !== g.d(0xf4134)) continue;
    if (m.u8(u + 0x5a) !== 0) continue;
    if (m.u8(u + 0x31) & 0x40) continue;
    if (m.u8(u + 0x62) & 8) continue;
    if (m.u8(u + 0x31) & 0x10) continue;
    if (m.u8(u + 0x67) & 0x40) continue;
    if (m.u8(u + 0x6f) & 1) continue;
    if (m.u8(u + 0x35) === 0x12) continue;
    if (m.u8(u + 0x30) === 0x24) continue;
    attack(g, u, esi, 0); // FUN_0009b5e0 with EAX = 0
  }
}

// ---- firing at units -------------------------------------------------------------------

// FUN_00060256: the shot of a unit in state 5 / 0x39: the rifle sound (sample 0x1b, once per
// pass; not with [0x1396b5]) near the view; with an accurate roll (+0x46 high byte not
// negative) the aim point is taken again at unit +0x46 low byte (+0x46 kept); the bullet goes
// from (x + 8, y + 8) to the aim point +0x42/+0x44 + 8 with damage +0x76; its +0xb counts up
export function fireAtUnit(g, ebp) {
  const m = g.m;
  const ax = m.u16(ebp + 0x2c), bx = m.u16(ebp + 0x2e);
  if (g.b(0x1396b5) === 0 && g.b(0x107dc9) === 0 && nearView(g, ax, bx)) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x1b));
    g.setb(0x107dc9, 1);
  }
  const w46 = m.u16(ebp + 0x46);
  if (!(w46 & 0x8000)) {
    aim(g, ebp, unitAt(w46 & 0xff)); // FUN_0007426e (+0x46 pushed and popped)
    m.w16(ebp + 0x46, w46);
  }
  g.setd(0x138d44, 0);
  createBullet(g, ebp, ax + 8, bx + 8, m.u16(ebp + 0x42) + 8, m.u16(ebp + 0x44) + 8, m.u8(ebp + 0x76));
  const rec = g.d(0x138d44);
  if (rec !== 0) m.w8(rec + 0xb, m.u8(rec + 0xb) + 1);
}

// FUN_0007444c, state 5 (aimed rifle fire): 3 passes per frame; frame 4 is the shot (held at
// 3 while the reload +0x78 runs; reload 0x64 - +0x75, state 0x39 when it is 5 or less); after
// frame 4 the fire continues at the group target (0x74480)
export function stateAimedFire(g, ebp) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (c !== 0) return;
  m.w8(ebp + 0x3c, 3);
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  if (f > 4) { fireContinue(g, ebp); return; }
  if (f !== 4) return;
  if (m.u8(ebp + 0x78) !== 0) {
    m.w8(ebp + 0x32, f - 1);
    m.w8(ebp + 0x3c, 1);
    return;
  }
  fireAtUnit(g, ebp);
  const al = (0x64 - m.u8(ebp + 0x75)) & 0xff;
  m.w8(ebp + 0x78, al);
  if (s8(al) > 5) return;
  m.w8(ebp + 0x35, 0x39);
}

// FUN_0007432f, state 0x39 (rapid fire): 1 pass per frame; frame 1 is the shot, with the
// engine-sound pan [0x11d736] / [0x11d734] near the view instead of the rifle sound
export function stateRapidFire(g, ebp) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (c !== 0) return;
  m.w8(ebp + 0x3c, 1);
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  if (f > 1) {
    m.w8(ebp + 0x32, 0);
    fireContinue(g, ebp);
    return;
  }
  if (f !== 1) return;
  if (m.u8(ebp + 0x78) !== 0) {
    m.w8(ebp + 0x32, f - 1);
    m.w8(ebp + 0x3c, 1);
    return;
  }
  if (nearView(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e))) {
    g.setb(0x11d736, 1);
    g.setw(0x11d734, g.w(0x13c96e));
  }
  g.setb(0x1396b5, 1);
  fireAtUnit(g, ebp);
  g.setb(0x1396b5, 0);
  m.w8(ebp + 0x78, (0x64 - m.u8(ebp + 0x75)) & 0xff);
}

// 0x74480 / 0x7438f: after a shot: with a live enemy group target (group +0x3b, no +0x3d) the
// unit keeps firing: a group member takes the nearest live member of the target's group
// (FUN_000636af; none: the group's accuracy boost FUN_00075810 and stop) when in range
// (FUN_00028938); a blocked line of sight (FUN_0006ca27) walks it to that unit
// (FUN_000747ab); else every second miss streak walks it (FUN_0007453b) or it engages a
// member of the target group (FUN_000747ca). Without a target: stand, members regroup.
export function fireContinue(g, ebp) {
  const m = g.m;
  const ebx = g.d(0xf3f84);
  const stop = () => {
    stopUnit(g, ebp); // FUN_000775fd
    if (s8(m.u8(ebp + 0x5c)) > 0) regroup(g, ebp); // FUN_00077331
  };
  if (m.u8(ebx + 0x3b) === 0xff || m.u8(ebx + 0x3d) !== 0) { stop(); return; }
  let esi = unitAt(m.u8(ebx + 0x3b));
  if ((m.u8(ebp + 0x31) & 3) === (m.u8(esi + 0x31) & 3)) { stop(); return; }
  if (m.u8(ebp + 0x5c) !== 0) {
    const t = nearestMember(g, ebp, groupOf(g, esi)); // FUN_000636af
    if (t === null) {
      accuracyBoost(g, ebp); // FUN_00075810
      stop();
      return;
    }
    esi = t;
    if (!inWeaponRange(g, ebp, esi)) { stop(); return; } // FUN_00028938 CF
    if (losUnitUnit(g, indexOf(esi), indexOf(ebp))) { // FUN_0006ca27 CF: blocked
      walkToUnit(g, ebp, esi); // FUN_000747ab
      return;
    }
  }
  // 0x74509
  if (missStreak(g, ebp, esi)) return; // FUN_0007453b
  memberEngage(g, ebp, g.d(0xf3f84)); // FUN_000747ca
}

// FUN_000636af: the nearest live member of group ESI other than EBP (32-bit squares; the later
// one on a tie), or null (CF)
export function nearestMember(g, ebp, grp) {
  const m = g.m;
  g.setd(0x1390b8, 0x7fffffff);
  for (let i = 0; i < 0x15; i++) {
    const al = m.u8(grp + 0x13 + i);
    if (al === 0xff) continue;
    const edi = unitAt(al);
    if (edi === ebp) continue;
    if (!(m.u8(edi + 0x31) & 4)) continue;
    const d = (sq16(m.u16(edi + 0x2c), m.u16(ebp + 0x2c)) + sq16(m.u16(edi + 0x2e), m.u16(ebp + 0x2e))) | 0;
    if (d > (g.d(0x1390b8) | 0)) continue;
    g.setd(0x1390b8, d);
    g.setd(0x1390b4, edi);
  }
  if (g.d(0x1390b8) === 0x7fffffff) return null;
  return g.d(0x1390b4);
}

// FUN_00028938 (EAX = unit, EBX = target): CF clear = within the weapon range (+0x71, or the
// stat record's +5 for units other than soldiers, * 8) between the centres (+8, or +0xc for
// x of non-soldiers), 16-bit IMULs, unsigned compare
export function inWeaponRange(g, ebp, esi) {
  const m = g.m;
  const soldier = (u) => m.u8(u + 0x79) === 0 || m.u8(u + 0x79) === 3;
  g.setd(0x1e58a8, soldier(ebp) ? 8 : 0xc);
  g.setd(0x1e58ac, 8);
  g.setd(0x1e58b0, soldier(esi) ? 8 : 0xc);
  g.setd(0x1e58b4, 8);
  let al = m.u8(ebp + 0x71);
  if (!soldier(ebp)) {
    // the stat record's +5; the soldier kinds 0xf / 0x10 have no record ([+8] = -1): the byte at linear 4 (real-mode IVT, DOSBox's
    // low memory from the environment) [oracle: level 13]
    const p = m.u32(ebp + 8);
    if (p === 0xffffffff) {
      const lm = g.env.lowMemory;
      if (!lm || typeof lm.u8 !== 'function') { g.unsupported(0x289a5, 'weapon range of a soldier kind without a stat record: the byte at linear 4 needs env.lowMemory'); return false; }
      al = lm.u8(4);
    } else al = m.u8(p + 5);
  }
  const r = s16((al << 3) & 0xffff);
  const ecx = (r * r) >>> 0;
  const part = (a, b, o1, o2) => {
    const e = (s16((a - b) & 0xffff) + g.d(o1) - g.d(o2)) | 0;
    const v = s16(e & 0xffff);
    return (v * v) | 0;
  };
  const edx = (part(m.u16(ebp + 0x2c), m.u16(esi + 0x2c), 0x1e58a8, 0x1e58b0) +
    part(m.u16(ebp + 0x2e), m.u16(esi + 0x2e), 0x1e58ac, 0x1e58b4)) >>> 0;
  return ecx >= edx;
}

// FUN_00075810: the group's accuracy boost (once per +0x42 cycle, at most twice): every
// member's +0x2 += +0x2 >> 2 (0x7f when the sum has bit 7); +0x42 = 0xaa
export function accuracyBoost(g, ebp) {
  const m = g.m;
  const ebx = groupOf(g, ebp);
  if (m.u8(ebx + 0x42) !== 0) return;
  if (m.u8(ebx + 0x43) >= 2) return;
  m.w8(ebx + 0x43, m.u8(ebx + 0x43) + 1);
  for (let i = 0; i < 0x15; i++) {
    const idx = m.u8(ebx + 0x13 + i);
    if (idx === 0xff) continue;
    const u = unitAt(idx);
    let al = ((m.u8(u + 2) >> 2) + m.u8(u + 2)) & 0xff;
    if (al & 0x80) al = 0x7f;
    m.w8(u + 2, al);
  }
  m.w8(ebx + 0x42, 0xaa);
}

// FUN_0007453b: CF after the second missed shot (+0x9a >= 2, reset): walk to the target
// (FUN_000747ab), +0x9b = 6
export function missStreak(g, ebp, esi) {
  const m = g.m;
  if (m.u8(ebp + 0x9a) < 2) return false;
  m.w8(ebp + 0x9a, 0);
  walkToUnit(g, ebp, esi);
  m.w8(ebp + 0x9b, 6);
  return true;
}

// FUN_000747ab: walk to unit ESI: a new path of one waypoint at its position (FUN_000607b9),
// follow it (FUN_0007a2d3), +0x89 = 4 (FUN_00079fde), +0x87 bit 3
export function walkToUnit(g, ebp, esi) {
  const m = g.m;
  newPathTo(g, ebp, m.u16(esi + 0x2c), m.u16(esi + 0x2e)); // FUN_000607b9
  followPath(g, ebp);
  m.w8(ebp + 0x89, 4);
  m.w8(ebp + 0x87, m.u8(ebp + 0x87) | 8);
}

// FUN_000607b9 ([0x1396ad] = 1): drop the chains, the path +0x14 = a free waypoint at (ax, bx),
// +0x31 bit 5 cleared. Returns CF (no free waypoint).
export function newPathTo(g, ebp, ax, bx) {
  const m = g.m;
  g.setb(0x1396ad, 1);
  let edi = S(0xd7adb);
  let n = 0x12c0;
  for (; n > 0; n--, edi += 8) if (m.u32(edi + 4) === 0xffffffff) break;
  if (n === 0) return true;
  dropChains(g, ebp);
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  m.w32(edi + 4, 0);
  m.w32(ebp + 0x14, edi); // FUN_0001b130 (its duplicate check only executes a NOP)
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xdf);
  return false;
}

// FUN_000747ca (EBX = the group): the group target unit +0x3b reacts (FUN_00074020); a member
// of a group then engages a random member of that group (rand * count >> 16, counted over the
// listed slots; FUN_0006304b); a target outside a group (or type 0x20) is engaged itself
// while active, else the group target is dropped
export function memberEngage(g, ebp, ebx) {
  const m = g.m;
  const esi = unitAt(m.u8(ebx + 0x3b));
  targetReaction(g, ebp, esi);
  if (m.u8(esi + 0x30) === 0x20 || m.u8(esi + 0x5c) === 0) {
    if (m.u8(esi + 0x31) & 4) { enemyInRange(g, ebp, m.u8(ebx + 0x3b)); return; }
    m.w8(g.d(0xf3f84) + 0x3b, 0xff);
    return;
  }
  const grp = groupOf(g, esi);
  const r = rand(g, 0x747fb);
  const dl = ((r * m.u8(grp + 0x12)) >>> 16) & 0xff; // MUL CX: DX
  let dh = 0;
  for (let i = 0; i < 0x15; i++) {
    const al = m.u8(grp + 0x13 + i);
    if (al === 0xff) continue;
    if (dl === dh) { enemyInRange(g, ebp, al); return; }
    dh = (dh + 1) & 0xff;
  }
}


// ---- vehicles ----------------------------------------------------------------------------

// FUN_0005885a: CF = (x + 0xc, y + 8) of unit EBP is farther from ([0xf3e93], [0xf3e95])
// than its range * 8 (+0x71; vehicles and guns: the stat record's +5, plus 1 except for a
// type 0x20 with a non-zero range); 16-bit IMULs, unsigned compare
export function beyondRange(g, ebp) {
  const m = g.m;
  const ecx = (sq16((m.u16(ebp + 0x2c) + 0xc) & 0xffff, g.w(0xf3e93)) + sq16((m.u16(ebp + 0x2e) + 8) & 0xffff, g.w(0xf3e95))) >>> 0;
  let al = m.u8(ebp + 0x71);
  const k = m.u8(ebp + 0x79);
  if (k === 1 || k === 2) {
    al = m.u8(m.u32(ebp + 8) + 5);
    if (!(m.u8(ebp + 0x30) === 0x20 && al !== 0)) al = (al + 1) & 0xff;
  }
  const r = s16((al << 3) & 0xffff);
  return ecx > ((r * r) >>> 0);
}

// FUN_00075635 (EBP = a vehicle or gun, ESI = an enemy unit): the vehicle's turret target
// (stat record +0xe/+0x10: 0xfb2e + the enemy's group offset, or 0xef1f + its unit offset)
// and the enemy group's target (+0x3b/+0x44 = the vehicle) are set when the enemy is in range
// (FUN_0005885a; skipped for group order 1 with [0x1d6321]) and, for types 0x20/0x22, in
// sight (FUN_0006ca22); then the speech out of view (FUN_000460cf), +0x62 bit 3, +0x67 bit 7
export function vehicleTarget(g, ebp, esi) {
  const m = g.m;
  if ((m.u8(ebp + 0x31) & 3) === (m.u8(esi + 0x31) & 3)) return;
  if (m.u8(ebp + 0x30) === 0x24) return;
  const bl = m.u8(groupOf(g, ebp) + 0x3a);
  g.setb(0x1d6322, bl);
  if (bl !== 0 && !(g.b(0x1d6321) !== 0 && bl === 1)) {
    g.setw(0xf3e93, m.u16(esi + 0x2c));
    g.setw(0xf3e95, m.u16(esi + 0x2e));
    if (beyondRange(g, ebp)) return;
  }
  const k = m.u8(ebp + 0x79);
  if (k !== 2) {
    if (k !== 1) return;
    const t = m.u8(ebp + 0x30);
    if (t === 0x26 || t === 0x24) return;
    if ((t === 0x20 || t === 0x22) && losUnitUnit(g, indexOf(esi), indexOf(ebp))) return; // FUN_0006ca22
  }
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x75701, 'vehicle target in multiplayer'); return; }
  // FUN_00057a18: TEST EBP,EBP (ZF clear)
  if (m.u8(groupOf(g, ebp) + 0x3d) !== 0) return;
  const edi = m.u32(ebp + 8);
  const eg = groupOf(g, esi);
  m.w8(eg + 0x3b, indexOf(ebp));
  m.w8(eg + 0x44, indexOf(ebp));
  if (m.u8(esi + 0x5c) !== 0) {
    const ax = (0x48 * m.u8(esi + 0x5d)) & 0xffff;
    if ((m.u8(ebp + 0x67) & 8) && m.u16(edi + 0xe) === 0xfb2e && m.u16(edi + 0x10) === ax) {
      g.unsupported(0x75769, 'vehicle target unchanged: RET with EDI still pushed');
      return;
    }
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0xdf);
    m.w16(edi + 0xe, 0xfb2e);
    m.w16(edi + 0x10, ax);
  } else {
    m.w16(edi + 0xe, 0xef1f);
    m.w16(edi + 0x10, (esi - UNITS) & 0xffff);
  }
  // 0x757ba
  if (!(m.u8(ebp + 0x67) & 0x80) && !nearView(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e))) {
    const t = m.u8(esi + 0x30);
    if (t !== 0x24 && t !== 0x26) underAttackSpeech(g, ebp); // FUN_000460cf (ESI = EBP)
  }
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) | 8);
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) | 0x80);
  if ((m.u8(esi + 0x31) & 3) === g.b(0xfe91d)) {
    const gl = m.u8(ebp + 0x5d); // FUN_0001bd7c on the vehicle
    if (gl !== 0xff && m.u8(S(0x1e01c1) + gl) !== 0) g.setb(0x11d5d3, 1);
  }
  leaveSlot(g, ebp); // FUN_000612c6
}

// 0x57871 (vehicle EBP, turret scan found enemy DH in range): CPU target list, call for help,
// the targets of both sides (FUN_00075635 both ways), the hit reaction FUN_00057a42, the
// enemy group's alarm and target, the own group's +0x3e
export function vehicleFire(g, ebp, dh) {
  const m = g.m;
  cpuTargetList(g, ebp, dh); // FUN_0009c181
  const esi = UNITS + ((0xb8 * dh) & 0xffff);
  callForHelp(g, ebp, esi); // XCHG EBP,ESI; FUN_0009b513
  vehicleTarget(g, ebp, esi);
  vehicleTarget(g, esi, ebp);
  vehicleHit(g, ebp, esi); // FUN_00057a42
  if (m.u8(esi + 0x5c) !== 0) { // FUN_00074250, EBX = the enemy's group
    groupAlarm(g, esi);
    const eg = groupOf(g, esi);
    if (m.u8(eg + 0x3b) === 0xff) {
      m.w8(eg + 0x3e, m.u8(esi + 0x77));
      m.w8(eg + 0x3b, g.b(0xfe980));
      m.w8(eg + 0x44, g.b(0xfe980));
      m.w8(eg + 0x10, 0x4b);
    }
  }
  m.w8(g.d(0xf3f84) + 0x3e, m.u8(ebp + 0x77));
}

// FUN_00057a42 (EBP = the vehicle, ESI = the target): soldiers (and types 0x22 / 0x16) are
// hit-tested once per +0x97 cycle (0x88): the vehicle's aim roll (FUN_00063613) and the
// target's roll with its accuracy - 0x1e decide between the miss (FUN_00057ae4: the turret
// recoils forward) and the recoil cycle FUN_00057b13; vehicles and guns always recoil
function vehicleHit(g, ebp, esi) {
  const m = g.m;
  const t = m.u8(esi + 0x30), k = m.u8(esi + 0x79);
  const soft = t === 0x22 || t === 0x16;
  if (!soft) {
    if (k === 2 || k === 1) { recoilStart(g, ebp); return; }
    if (k !== 0) { recoilForward(g, ebp); return; }
  }
  if (m.u8(esi + 0x97) !== 0) return;
  m.w8(esi + 0x97, 0x88);
  if (aimRoll(g, ebp)) { recoilForward(g, ebp); return; }
  const a = m.u8(esi + 2);
  let al = (a - 0x1e) & 0xff;
  if (al & 0x80) al = 0; // SUB AL,0x1e; JNS
  m.w8(esi + 2, al);
  const miss = aimRoll(g, esi);
  m.w8(esi + 2, a);
  if (!miss) { recoilStart(g, ebp); return; }
  recoilForward(g, ebp);
}

// FUN_00057ae4: +0x22 = 0x66; unless the turret runs forward already (+0x1a > 0) or +0x19 >= 3
// (signed): +0x1a = 1, +0x1b = 5, the speed nibble 1 (FUN_00057aaa)
function recoilForward(g, ebp) {
  const m = g.m;
  const edi = m.u32(ebp + 8);
  m.w8(edi + 0x22, 0x66);
  if (s8(m.u8(edi + 0x1a)) > 0) return;
  if (s8(m.u8(edi + 0x19)) >= 3) return;
  m.w8(edi + 0x1a, 1);
  m.w8(edi + 0x1b, 5);
  m.w8(edi + 4, (m.u8(edi + 4) & 0xf) | 0x10); // FUN_00057aaa: speed nibble 1
}

// ---- vehicle turret on a unit target -----------------------------------------------------

// FUN_0007506b: the attack order is over: with +0x67 bit 7 that bit goes, chains are dropped
// and the unit stands first (0x7508f, then again); +0x31 bit 4 and +0x62 bit 3 cleared, the
// order may be complete (FUN_0007b3b5), chains dropped, the unit stands and idles
function attackOver(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x67) & 0x80) {
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
    dropChains(g, ebp);
    stopUnit(g, ebp);
  }
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xf7);
  orderDone(g, ebp); // FUN_0007b3b5
  dropChains(g, ebp);
  stopUnit(g, ebp);
  stateIdle(g, ebp); // FUN_00076eaf
}

// 0x74db0 / 0x7503c: the target is lost
function targetLost(g, ebp, full) {
  const m = g.m;
  if (full && (m.u8(ebp + 0x67) & 0x80)) {
    const edi = m.u32(ebp + 8);
    m.w8(edi + 0x17, m.u8(edi + 0x17) & 0xfe);
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xbf);
    dropChains(g, ebp);
  }
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
  m.w8(ebp + 0x5f, 2);
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xf7);
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
  if (!full) return;
  if (m.u8(ebp + 0x79) === 2) { orderAtOwnPlace(g, ebp, groupOf(g, ebp)); return; } // 0x74de8: FUN_00057379
  orderDone(g, ebp); // FUN_0007b3b5
}

// FUN_00074a95 for the unit targets of a vehicle's turret (CX = 0xfb2e: the group at offset
// DX, its nearest live member; CX = 0xef1f: the unit at offset DX). Returns null (CF) or
// { cx, dx } = the aim point (target + (0xc, 8)); [0x1f2180] = the target unit. Position targets: turretpos.js turretPosition (AX / BX = the
// caller's registers, which the building-door probe at 0x74bfa uses) [oracle: poke gun-pos-*, veh-pos*, veh-aim-*, input attack15].
export function turretTarget(g, ebp, cx, dx, ax, bx) {
  const m = g.m;
  g.setb(0x13ad0e, 0);
  g.setb(0x1f2192, 0);
  let esi;
  if (cx === 0xfb2e) {
    const grp = GROUPS + (dx & 0xffff);
    if (m.u8(grp + 0x13) === 0xff) {
      cover('turretGroupGone');
      accuracyBoost(g, ebp); // FUN_00075810
      attackOver(g, ebp);
      return null;
    }
    m.w8(grp + 0x3b, indexOf(ebp));
    m.w8(grp + 0x44, indexOf(ebp));
    const leader = unitAt(m.u8(grp + 0x13));
    if (m.u8(leader + 0x67) & 0x40) { attackOver(g, ebp); return null; }
    if ((m.u8(leader + 0x31) & 3) === (m.u8(ebp + 0x31) & 3)) {
      // FUN_000826f9 (AL = 0) returns at once unless [0x6593e] is set (debug); then as a vanished leader: 0x74d85
      if (g.b(0x6593e) !== 0) { g.unsupported(0x74d7f, 'turret target group of the own team (FUN_000826f9 with [0x6593e] set)'); return null; }
      cover('turretOwnGroup');
      accuracyBoost(g, ebp); // FUN_00075810
      attackOver(g, ebp); // FUN_0007506b
      return null;
    }
    esi = nearestMember(g, ebp, grp); // FUN_000636af
    if (esi === null || (m.u8(ebp + 0x79) === 2 && losUnitUnit(g, indexOf(esi), indexOf(ebp)))) {
      targetLost(g, ebp, true);
      return null;
    }
  } else if (cx === 0xef1f) {
    esi = UNITS + (dx & 0xffff);
    const eg = groupOf(g, esi);
    m.w8(eg + 0x3b, indexOf(ebp));
    m.w8(eg + 0x44, indexOf(ebp));
    const live = (m.u8(esi + 0x31) & 4) !== 0;
    if (live && (m.u8(ebp + 0x31) & 3) === (m.u8(esi + 0x31) & 3)) {
      if (g.b(0x6593e) !== 0) { g.unsupported(0x74fc2, 'turret target unit of the own team (FUN_000826f9 with [0x6593e] set)'); return null; }
      cover('turretOwnUnit');
      attackOver(g, ebp); // 0x74fc8: FUN_0007506b
      return null;
    }
    if (!live) {
      cover('turretUnitDead');
      accuracyBoost(g, ebp);
      targetLost(g, ebp, false);
      return null;
    }
  } else {
    // 0x74ab9: a map position (FUN_00074a95 returns the aim point or ends the order)
    const r = turretPosition(g, ebp, cx, dx, ax, bx);
    if (r.r === 'lost') { targetLost(g, ebp, true); return null; } // 0x74db0
    if (r.r === 'stc') return null;
    return { cx: r.cx, dx: r.dx, esi: null };
  }
  // 0x74df6
  let tx = (m.u16(esi + 0x2c) + 0xc) & 0xffff;
  let ty = (m.u16(esi + 0x2e) + 8) & 0xffff;
  g.setd(0x1f2180, esi);
  if (!(m.u8(esi + 0x31) & 4)) {
    const edi = m.u32(ebp + 8);
    m.w16(edi + 0xe, tx);
    m.w16(edi + 0x10, ty);
    targetLost(g, ebp, false);
    return null;
  }
  if (m.u8(ebp + 0x79) !== 1) {
    // 0x74fe8: a gun aims at the target's centre: ([0xf3e93], [0xf3e95]) = (x + 8 (+ 4 unless a
    // soldier kind), y + 8), [0xf4134] = the target
    const k = m.u8(esi + 0x79);
    let px = (m.u16(esi + 0x2c) + 8) & 0xffff;
    if (k !== 0 && k !== 3 && k !== 0xf && k !== 0x10) px = (px + 4) & 0xffff;
    g.setw(0xf3e93, px);
    g.setw(0xf3e95, (m.u16(esi + 0x2e) + 8) & 0xffff);
    g.setd(0xf4134, esi);
    return { cx: tx, dx: ty, esi };
  }
  g.setw(0xf3e93, tx);
  g.setw(0xf3e95, ty);
  if (turretKeep(g, ebp, esi)) return null; // FUN_000755de CF
  const t = m.u8(ebp + 0x30);
  if (beyondRange(g, ebp)) { // FUN_0005885a
    let approachIt = true;
    if (t === 0x22 || (t === 0x20 && m.u8(ebp + 0x8b) !== 3)) {
      if (losUnitUnit(g, indexOf(esi), indexOf(ebp))) approachIt = true; // FUN_0006ca22 CF
      else approachIt = false;
    } else approachIt = false;
    if (!approachIt && (m.u8(ebp + 0x67) & 0x80) && m.u8(g.d(0xf3f84) + 0x3a) !== 0 && g.b(0x1f2192) === 0) {
      attackOver(g, ebp);
      return null;
    }
    cover('turretApproach');
    approach(g, ebp, esi, m.u16(esi + 0x2c), m.u16(esi + 0x2e)); // FUN_00073457
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) | 8);
    return null;
  }
  // 0x74e9b: FUN_0005885a again (the same point)
  let fire = true; // to 0x74f5d
  if (!beyondRange(g, ebp)) {
    let los = false;
    if (t === 0x22 || (t === 0x20 && m.u8(ebp + 0x8b) !== 3)) los = true;
    if (!los) {
      fire = !!(m.u8(ebp + 0x62) & 0x40);
      if (!fire) standStill(g, ebp);
    } else if (losUnitUnit(g, indexOf(esi), indexOf(ebp))) { // blocked
      m.w8(ebp + 0x9a, 0);
      if (m.u8(ebp + 0x67) & 0x80) { targetLost(g, ebp, true); return null; }
      // 0x74ef8: a moving target (stat record +0x17 bit 0) gets the lead (FUN_0007483c): its carry (the aim roll failed) ends
      // the call with CLC, the old aim point; else the vehicle approaches the target and gives STC
      if (m.u8(m.u32(esi + 8) + 0x17) & 1) {
        const lead = leadTarget(g, ebp, esi, ax, bx, tx, ty);
        if (leadState.cf) return { cx: lead[0], dx: lead[1], esi }; // 0x74f0f: CLC with the led aim point (CX / DX)
      }
      approach(g, ebp, esi, m.u16(esi + 0x2c), m.u16(esi + 0x2e)); // FUN_00073457 (PUSHAD)
      m.w8(ebp + 0x62, m.u8(ebp + 0x62) | 8);
      return null;
    } else if (m.u8(ebp + 0x9a) >= 2) {
      m.w8(ebp + 0x9a, 0);
    } else {
      standStill(g, ebp);
    }
  }
  // 0x74f5d
  vehicleHit(g, ebp, esi); // FUN_00057a42
  [tx, ty] = leadTarget(g, ebp, esi, ax, bx, tx, ty); // FUN_0007483c (AX, BX of the caller)
  return { cx: tx, dx: ty, esi };
}

// 0x74f30: in range: unless the group has an order and +0x67 bit 7, the vehicle stops
// (stat record +0x17 bit 0, +0x62 bit 6, chains); [0x138b00] = 0
function standStill(g, ebp) {
  const m = g.m;
  if (m.u8(g.d(0xf3f84) + 0x3a) === 0 || !(m.u8(ebp + 0x67) & 0x80)) {
    const ebx = m.u32(ebp + 8);
    m.w8(ebx + 0x17, m.u8(ebx + 0x17) & 0xfe);
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xbf);
    dropChains(g, ebp);
  }
  g.setb(0x138b00, 0);
}

// FUN_000755de: CF = an attacking vehicle (+0x67 bit 7) gives up a target that is not in
// range (distance byte, FUN_00060098) while the group has no order, unless the target's
// group targets this unit ([0x1f2192] = 1)
function turretKeep(g, ebp, esi) {
  const m = g.m;
  if (!(m.u8(ebp + 0x67) & 0x80)) return false;
  const quit = () => {
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xf7);
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
    return true;
  };
  const al = distanceByteCF(g, ebp, m.u16(esi + 0x2c), m.u16(esi + 0x2e));
  if (al === null) return quit();
  if (((al * 2) & 0xff) <= m.u8(ebp + 4)) return false;
  if (m.u8(g.d(0xf3f84) + 0x3a) !== 0) return quit();
  if (m.u8(groupOf(g, esi) + 0x3b) !== g.b(0xfe980)) return quit();
  g.setb(0x1f2192, 1);
  return false;
}

// FUN_00060098 with its CF: null beyond the table
export function distanceByteCF(g, ebp, cx, dx) {
  const m = g.m;
  const sqb = (a, b) => {
    const v = s8((s16((a - b) & 0xffff) >> 4) & 0xff);
    return (v * v) & 0xffff;
  };
  const bx = (sqb(m.u16(ebp + 0x2c), cx) + sqb(m.u16(ebp + 0x2e), dx)) & 0xffff;
  if (s16(bx) >= 0x400) return null;
  return m.u8((g.d(0xf4028) + bx) >>> 0);
}

// 0x7485a (FUN_0007483c for the shell types): a target that walks (states 2 / 7), drives
// (stat record +0x17 bit 0) or is in state 8 and passes the aim roll (FUN_00063613) is led
// along its facing: n = ((distance byte from (ax, bx) << 4) / [0xff302] (8 when 0)) & 0x3f
// steps (at least one), each of the first word of the next node of its chain +0x20
// ([0xf3e97]); [0xf3e93] = +0x88, [0x115e64] = 1
function shellLead(g, ebp, esi, ax, bx, cx, dx) {
  const m = g.m;
  if (esi === 0xffffffff) return [cx, dx];
  g.setb(0xf3e93, m.u8(esi + 0x88));
  const st = m.u8(esi + 0x35);
  if (st !== 2 && st !== 7) {
    if (m.u8(esi + 0x79) === 1) {
      if (!(m.u8(m.u32(esi + 8) + 0x17) & 1)) return [cx, dx];
    } else if (st !== 8) return [cx, dx];
  }
  leadState.cf = true; // 0x74992: STC whether the aim roll failed or the lead was applied (CLC only at the early exits 0x74996)
  if (aimRoll(g, ebp)) return [cx, dx]; // FUN_00063613 CF
  const sqb = (a, b) => {
    const v = s8((s16((a - b) & 0xffff) >> 4) & 0xff);
    return (v * v) & 0xffff;
  };
  let d = (sqb(ax, cx) + sqb(bx, dx)) & 0xffff;
  if (d > 0x3ff) d = 0x3ff;
  let div = g.b(0xff302);
  if (div === 0) { g.setb(0xff302, 8); div = 8; }
  const q = Math.floor((m.u8((g.d(0xf4028) + d) >>> 0) << 4) / div);
  if (q > 0xff) return g.divideError(0x748f3, 'shell lead (DIV byte [0xff302])');
  g.setb(0x115e64, 1);
  let n = q & 0x3f;
  let edi = m.u32(esi + 0x20);
  const f = m.u8(esi + 0x39);
  if (f > 7) return g.crash({ wild: { landing: g.d(0x13aa44 + f * 4), why: `Shell lead: JMP [EBX * 4 + 0x13aa44] (0x7491b) with the facing ${f} beyond the 8-entry table.` }, where: 'shell lead, facing beyond the jump table (0x7491b)', regs: { eax: null, ebx: null, ecx: null, edx: null, esi: null, edi: null, ebp: null, esp: null } });
  const DX = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]][f & 7];
  for (;;) {
    const w = m.u16(edi);
    edi = m.u32(edi + 4);
    g.setw(0xf3e97, w);
    cx = (cx + DX[0] * w) & 0xffff;
    dx = (dx + DX[1] * w) & 0xffff;
    if (n === 0) break;
    if (--n === 0) break;
  }
  return [cx, dx];
}

// FUN_0007483c: aim ahead of a moving target. Types 0x16 / 0x21 / 0x22 (0x7499a): when the
// target walks (states 2 / 7), drives (stat record +0x17 bit 0) or is in state 8 and the aim
// roll succeeds (FUN_00063613), the aim point moves along the target's facing by
// (distance byte from (ax, bx) << 4) / [0xff302] (8 when 0) * speed / 8, the speed being
// +0x6 >> 2 (vehicles: the record's +7 >> 2). Other types: shell prediction, not translated.
// leadState.cf = the carry FUN_0007483c returns (STC at 0x74a8d / 0x74992: the aim roll failed or the lead was applied; CLC: no
// lead, the target does not move)
export const leadState = { cf: false };
export function leadTarget(g, ebp, esi, ax, bx, cx, dx) {
  const m = g.m;
  const t = m.u8(ebp + 0x30);
  leadState.cf = false;
  if (t !== 0x16 && t !== 0x21 && t !== 0x22) return shellLead(g, ebp, esi, ax, bx, cx, dx);
  if (esi === 0xffffffff) return [cx, dx];
  g.setb(0xf3e93, m.u8(esi + 6) >> 2);
  const st = m.u8(esi + 0x35);
  if (st !== 2 && st !== 7) {
    if (m.u8(esi + 0x79) === 1) {
      const rec = m.u32(esi + 8);
      g.setb(0xf3e93, m.u8(rec + 7) >> 2);
      if (!(m.u8(rec + 0x17) & 1)) return [cx, dx];
    } else if (st !== 8) return [cx, dx];
  }
  leadState.cf = true; // 0x74a8d: STC whether the aim roll failed or the lead was applied (CLC only at the early exits 0x74a91)
  if (aimRoll(g, ebp)) return [cx, dx]; // FUN_00063613 CF
  const sqb = (a, b) => {
    const v = s8((s16((a - b) & 0xffff) >> 4) & 0xff);
    return (v * v) & 0xffff;
  };
  let d = (sqb(ax, cx) + sqb(bx, dx)) & 0xffff;
  if (d > 0x3ff) d = 0x3ff;
  let div = g.b(0xff302);
  if (div === 0) { g.setb(0xff302, 8); div = 8; }
  const q = Math.floor((m.u8((g.d(0xf4028) + d) >>> 0) << 4) / div);
  if (q > 0xff) return g.divideError(0x74a3e, 'turret lead (DIV byte [0xff302])');
  const a = (((q & 0xff) * g.b(0xf3e93)) & 0xffff) >>> 3;
  const DX = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]][m.u8(esi + 0x39) & 7];
  if ((m.u8(esi + 0x39) & 0xf8) !== 0) { const f = m.u8(esi + 0x39); return g.crash({ wild: { landing: g.d(0x13aa64 + f * 4), why: `Turret lead: the jump table at 0x74a54 with the facing ${f} beyond its 8 entries.` }, where: 'turret lead, facing beyond the jump table (0x74a54)', regs: { eax: null, ebx: null, ecx: null, edx: null, esi: null, edi: null, ebp: null, esp: null } }); }
  return [(cx + DX[0] * a) & 0xffff, (dx + DX[1] * a) & 0xffff];
}

// 0x5815b (vehicle EBP with a turret target, +0x31 bit 4 or +0x62 bit 3 with +0x67 bit 7):
// a group holding (+0x3d) drops the attack; else every +0x3c passes the turret turns one
// step towards the target (FUN_00074a95) on [0xfe91b] passes and fires when it points at it
// (FUN_00058255; reload +0x78 = 0x64 - the stat record's +0x20, type 0x20: - +0x75)
export function turretAttack(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x58164, 'vehicle attack in multiplayer'); return; }
  const grp = g.d(0xf3f84);
  if (m.u8(grp + 0x3d) !== 0) {
    m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xf7);
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
    orderDone(g, ebp); // FUN_0007b3b5
    return;
  }
  const edi = m.u32(ebp + 8);
  let v = (m.u8(edi + 0x14) - 1) & 0xff;
  if (v & 0x80) v = 0;
  m.w8(edi + 0x14, v);
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (!(c & 0x80)) return;
  m.w8(ebp + 0x3c, 0);
  g.setb(0xff302, m.u8(ebp + 0x76));
  g.setd(0x1f2180, 0xffffffff);
  const t = turretTarget(g, ebp, m.u16(edi + 0xe), m.u16(edi + 0x10), m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
  if (t === null) return;
  const ax = (m.u16(ebp + 0x2c) + 0xe) & 0xffff;
  const bx = (m.u16(ebp + 0x2e) + 0xc) & 0xffff;
  if (g.d(0x1f2180) !== 0xffffffff) vehicleTarget(g, g.d(0x1f2180), ebp); // XCHG EBP,ESI; FUN_00075635
  const al = directionTo(ax, bx, t.cx, t.dx);
  if (al !== m.u8(edi + 0x15)) {
    if (g.b(0xfe91b) === 0) return;
    const d = (al - m.u8(edi + 0x15)) & 0xff;
    m.w8(edi + 0x15, ((m.u8(edi + 0x15) + (d & 4 ? -1 : 1)) & 7));
    m.w8(ebp + 0x3c, 2);
    return;
  }
  // 0x58222
  if (m.u8(ebp + 0x78) !== 0) return;
  if (fireShell(g, ebp)) { // FUN_00058255 CLC
    const dl = m.u8(ebp + 0x30) === 0x20 ? (0x64 - m.u8(ebp + 0x75)) & 0xff : (0x64 - m.u8(m.u32(ebp + 8) + 0x20)) & 0xff;
    m.w8(ebp + 0x78, dl);
  }
  m.w8(ebp + 0x3c, 0);
}

// FUN_00058255 for type 0x22 (the jeep's machine gun, 0x583b0): muzzle at the position +
// the body table 0x13bd90 [+0x39] + the turret table 0x138d1c [stat +0x15]; aim at the
// turret target again (FUN_00074a95); a second miss streak (+0x9a >= 2) only resets; the
// target reacts (FUN_0005849f); spread DI = (0x80 - accuracy) >> 2 (FUN_00063764); engine pan
// near the view; the bullet (range +0x71 = stat +5, +0x63 = stat +6, damage +0x76 via
// [0xff302]); +0x98 bit 0. Returns true (CLC) when it fired.
export function fireShell(g, ebp) {
  const m = g.m;
  g.setb(0x138afc, 0);
  const t = m.u8(ebp + 0x30);
  if (t === 0x18) return fireMissiles(g, ebp); // 0x584bf
  if (t === 0x20) {
    cover('fireShell20');
    // 0x58310: the burst of the crew (FUN_0001f6b8) at the turret target; a variant other than 3 fires at position targets only
    const edi20 = m.u32(ebp + 8);
    if (m.u8(ebp + 0x8b) !== 3 && (m.u16(edi20 + 0xe) === 0xfb2e || m.u16(edi20 + 0xe) === 0xef1f)) return false;
    const p = muzzleOffset(g, ebp, edi20, muzzle(g, ebp, edi20)); // FUN_0005872b, FUN_000587ef
    g.setb(0xff302, m.u8(ebp + 0x76));
    const r = turretTarget(g, ebp, p.cx, p.dx, p.ax, p.bx);
    if (r === null) return false;
    tankBurst(g, ebp, r.cx & 0xffff, r.dx & 0xffff);
    return true;
  }
  if (t === 0x24) return false; // 0x5830e: STC
  if (t !== 0x22) return fireGeneric(g, ebp);
  const edi = m.u32(ebp + 8);
  // FUN_0005872b (0x587a6)
  const f = m.u8(ebp + 0x39), tu = m.u8(edi + 0x15);
  const ax = (m.u16(ebp + 0x2c) + s8(m.u8(S(0x13bd90) + f * 2)) + m.u16(S(0x138d1c) + tu * 4)) & 0xffff;
  const bx = (m.u16(ebp + 0x2e) + s8(m.u8(S(0x13bd91) + f * 2)) + m.u16(S(0x138d1e) + tu * 4)) & 0xffff;
  // FUN_000587ef: no offset for type 0x22
  g.setb(0xff302, m.u8(ebp + 0x76));
  const r = turretTarget(g, ebp, m.u16(edi + 0xe), m.u16(edi + 0x10), ax, bx);
  if (r === null) return false;
  if (m.u8(ebp + 0x9a) >= 2) {
    m.w8(ebp + 0x9a, 0);
    m.w8(ebp + 0x9b, 6);
    return false;
  }
  // FUN_0005849f: the order target is the turret target for the check; the target reacts
  const w50 = m.u32(ebp + 0x50);
  m.w32(ebp + 0x50, m.u32(edi + 0xe));
  const tgt = orderTarget(g, ebp); // FUN_00073324
  if (tgt !== null) {
    m.w32(ebp + 0x50, w50);
    targetReaction(g, ebp, tgt); // FUN_00074020
  }
  let a = m.u8(ebp + 2);
  if (!(m.u8(ebp + 0x67) & 0x80)) {
    a = ((a >> 2) + a) & 0xff;
    if (a & 0x80) a = 0x7f;
  }
  const di = ((0x80 - a) & 0xffff) >> 2;
  const [cx, dx] = aimSpread(g, ebp, ax, bx, r.cx, r.dx, di);
  // FUN_00059cd8: the direction is computed and dropped
  const esi = g.b(0xff302);
  g.setd(0x138d44, 0);
  if (nearView(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e))) {
    g.setb(0x11d736, 3);
    g.setb(0x1396b5, 1);
    g.setw(0x11d734, g.w(0x13c96e));
  }
  m.w8(ebp + 0x71, m.u8(edi + 5));
  m.w8(ebp + 0x63, m.u8(edi + 6));
  createBullet(g, ebp, ax, bx, cx, dx, esi);
  g.setb(0x1396b5, 0);
  const rec = g.d(0x138d44);
  if (rec !== 0) m.w8(rec + 0xb, m.u8(rec + 0xb) + 1);
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) | 1);
  return true;
}

// FUN_00058255 for the shell types (0x284..): muzzle (FUN_0005872b + FUN_000587ef), the turret
// target (FUN_00074a95, [0xff302] = +0x76), the spread (0x80 - accuracy, boosted without +0x67
// bit 7) >> 2 (FUN_00063764; not for 0x26), the direction computed and dropped, then (0x26:
// FUN_0005968b, not translated) the shell sample and the shell FUN_00059895 of size [0xff302]
// (the new record's +0x1f + 1); CLC also when no record was free
function fireGeneric(g, ebp) {
  const m = g.m;
  const t = m.u8(ebp + 0x30);
  const edi = m.u32(ebp + 8);
  const p = muzzleOffset(g, ebp, edi, muzzle(g, ebp, edi));
  g.setb(0xff302, m.u8(ebp + 0x76));
  const r = turretTarget(g, ebp, p.cx, p.dx, p.ax, p.bx);
  if (r === null) return false;
  let a = m.u8(ebp + 2);
  if (!(m.u8(ebp + 0x67) & 0x80)) {
    a = ((a >> 2) + a) & 0xff;
    if (a & 0x80) a = 0x7f;
  }
  let cx = r.cx, dx = r.dx;
  if (t !== 0x26) [cx, dx] = aimSpread(g, ebp, p.ax, p.bx, cx, dx, ((0x80 - a) & 0xffff) >> 2);
  if (t === 0x26) { // 0x582f0: FUN_00058362 (the shell sample) is not called for the type 0x26
    const rec26 = createBeam(g, ebp, p.ax, p.bx, cx, dx, g.b(0xff302)); // FUN_0005968b
    if (rec26 !== null) m.w8(rec26 + 0x1f, (m.u8(rec26 + 0x1f) + 1) & 0xff);
    return true;
  }
  shellSample(g, ebp);
  const rec = createProjectile(g, ebp, p.ax, p.bx, cx, dx, g.b(0xff302));
  if (rec !== null) m.w8(rec + 0x1f, (m.u8(rec + 0x1f) + 1) & 0xff);
  return true;
}

// FUN_000586e3: missile EDX (0..2) of a launcher: the body table 0x138b84 [+0x39] (dwords) +
// the tube table 0x138c04 [EDX * 8 + turret] (dwords) - (0, 8) + the position; [0xf3e99] = the
// turret facing; CX/DX the record target
function missileMuzzle(g, ebp, edi, n) {
  const m = g.m;
  const f = m.u8(ebp + 0x39);
  const tu = m.u8(edi + 0x15);
  g.setw(0xf3e99, tu);
  const k = ((n << 3) + tu) & 0xff;
  const ax = (m.u32(S(0x138b84) + f * 8) + m.u32(S(0x138c04) + k * 8) + m.u16(ebp + 0x2c)) & 0xffff;
  const bx = (m.u32(S(0x138b88) + f * 8) + m.u32(S(0x138c08) + k * 8) - 8 + m.u16(ebp + 0x2e)) & 0xffff;
  return { ax, bx, cx: m.u16(edi + 0xe), dx: m.u16(edi + 0x10) };
}

// FUN_000584bf (type 0x18, three missiles): each from its tube (FUN_000586e3) re-aims the turret
// target (FUN_00074a95, skipped with [0x138afc]; CF ends the volley), then a missile
// (FUN_00059561, kind [0xf3e93] = 0x29; the first with sample 0x20 and its muzzle/target kept
// in 0x138d3c..0x138d42, the others from there moved by the tables 0x138cc4 / 0x138ce4
// [[0xf3e99]] without sample); each new record +0x1f + 1. Returns true (CLC) after the third.
export function fireMissiles(g, ebp) {
  const m = g.m;
  let edi = m.u32(ebp + 8);
  for (let n = 0; n < 3; n++) {
    if (n) edi = m.u32(ebp + 8);
    let p = missileMuzzle(g, ebp, edi, n);
    g.setb(0xff302, m.u8(ebp + 0x76));
    if (g.b(0x138afc) === 0) {
      const r = turretTarget(g, ebp, p.cx, p.dx, p.ax, p.bx);
      if (r === null) return false;
      p = { ...p, cx: r.cx, dx: r.dx };
    }
    const esi = g.b(0xff302);
    if (n === 0) {
      g.setw(0xf3e93, 0x29);
      g.setb(0x138d9f, 0x20);
      g.setw(0x138d3c, p.ax);
      g.setw(0x138d3e, p.bx);
      g.setw(0x138d40, p.cx);
      g.setw(0x138d42, p.dx);
    } else {
      const o = S(n === 1 ? 0x138cc4 : 0x138ce4) + g.w(0xf3e99) * 4;
      const ox = m.u16(o), oy = m.u16(o + 2);
      p = {
        ax: (g.w(0x138d3c) + ox) & 0xffff, bx: (g.w(0x138d3e) + oy) & 0xffff,
        cx: (g.w(0x138d40) + ox) & 0xffff, dx: (g.w(0x138d42) + oy) & 0xffff,
      };
      g.setw(0xf3e93, 0x29);
      g.setb(0x138d9f, 0xff);
    }
    const rec = createMissile(g, ebp, p.ax, p.bx, p.cx, p.dx, esi);
    if (rec !== null) m.w8(rec + 0x1f, (m.u8(rec + 0x1f) + 1) & 0xff);
    g.setw(0xf3e93, 0);
  }
  return true;
}

// FUN_0005872b: the muzzle (AX, BX) and the record target (CX, DX) of vehicle EBP (EDI = its
// stat record). 0x26: body table 0x13bd80 [+0x39]; 0x22: body table 0x13bd90 [+0x39] + turret
// table 0x138d1c [+0x15]; others: FUN_0006373b with the turret facing as +0x39 (table
// 0x139484) + the turret tables 0x13bb8f + 6 / 0x13bb90 - 3 (bytes, CBW), y - 6
export function muzzle(g, ebp, edi) {
  const m = g.m;
  const t = m.u8(ebp + 0x30);
  const cx = m.u16(edi + 0xe), dx = m.u16(edi + 0x10);
  if (t === 0x26) {
    const f = m.u8(ebp + 0x39);
    return { ax: (s8(m.u8(S(0x13bd80) + f * 2)) + m.u16(ebp + 0x2c)) & 0xffff, bx: (s8(m.u8(S(0x13bd81) + f * 2)) + m.u16(ebp + 0x2e)) & 0xffff, cx, dx };
  }
  if (t === 0x22) {
    const f = m.u8(ebp + 0x39), tu = m.u8(edi + 0x15);
    return {
      ax: (m.u16(ebp + 0x2c) + s8(m.u8(S(0x13bd90) + f * 2)) + m.u16(S(0x138d1c) + tu * 4)) & 0xffff,
      bx: (m.u16(ebp + 0x2e) + s8(m.u8(S(0x13bd91) + f * 2)) + m.u16(S(0x138d1e) + tu * 4)) & 0xffff,
      cx, dx,
    };
  }
  const tu = m.u8(edi + 0x15);
  const ox = s8((m.u8(S(0x13bb8f) + tu * 2) + 6) & 0xff);
  const oy = s8((m.u8(S(0x13bb90) + tu * 2) - 3) & 0xff);
  // FUN_0006373b (EDI = [EBP + 8] again, the same record)
  const ax = (m.u16(S(0x139484) + tu * 4) + m.u16(ebp + 0x2c) + ox) & 0xffff;
  const bx = (m.u16(S(0x139486) + tu * 4) + m.u16(ebp + 0x2e) + oy - 6) & 0xffff;
  const r = m.u32(ebp + 8);
  return { ax, bx, cx: m.u16(r + 0xe), dx: m.u16(r + 0x10) };
}

// FUN_000587ef: the muzzle offset of the shell types by turret facing (0x6: 0x138b02, 0x1e:
// 0x138b42, 0x19: 0x138b62, 0x26: 0x138b22; words per facing pair)
export function muzzleOffset(g, ebp, edi, p) {
  const m = g.m;
  const tbl = { 0x6: 0x138b02, 0x1e: 0x138b42, 0x19: 0x138b62, 0x26: 0x138b22 }[m.u8(ebp + 0x30)];
  if (tbl === undefined) return p;
  const tu = m.u8(edi + 0x15);
  return { ...p, ax: (p.ax + m.u16(S(tbl) + tu * 4)) & 0xffff, bx: (p.bx + m.u16(S(tbl + 2) + tu * 4)) & 0xffff };
}

// FUN_00058362: the shell sample [0x138da1] by type (0x19: 0x12, 0x1e: 0x15, 0x6: 0x16, else none)
function shellSample(g, ebp) {
  const s = { 0x19: 0x12, 0x1e: 0x15, 0x6: 0x16 }[g.m.u8(ebp + 0x30)];
  g.setb(0x138da1, s === undefined ? 0xff : s);
}

// 0x5776a: a shell from the muzzle to the record target, size +0x76 (FUN_00059895); the new
// record's +0x1f + 1 (EBP is the record after the call)
export function shellAtRecordTarget(g, ebp, edi) {
  const p = muzzleOffset(g, ebp, edi, muzzle(g, ebp, edi));
  shellSample(g, ebp);
  const rec = createProjectile(g, ebp, p.ax, p.bx, p.cx, p.dx, g.m.u8(ebp + 0x76));
  if (rec !== null) g.m.w8(rec + 0x1f, (g.m.u8(rec + 0x1f) + 1) & 0xff);
}

// ---- grenades --------------------------------------------------------------------------

// FUN_00062b22, state 0x31 (grenade throw): 3 passes per frame; frame 3 is the throw
// (reload +0x78 = (0x64 - +0x75) * 2, FUN_00062b4d), after it the unit stands
export function stateGrenade(g, ebp) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (c !== 0) return;
  m.w8(ebp + 0x3c, 3);
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  if (f < 3) return;
  if (f > 3) { stopUnit(g, ebp); return; }
  m.w8(ebp + 0x78, ((0x64 - m.u8(ebp + 0x75)) * 2) & 0xff);
  throwGrenade(g, ebp);
}

// FUN_000758d0, state 0x42 (a grenade at the order point of the group fire order 0xc,
// FUN_0007aacb): 3 passes per frame; frame 3 throws at +0x68/+0x6a (+0x42/+0x44 = it, +0x46 =
// -1: no re-aim; reload +0x78 = (0x64 - +0x75) * 2, FUN_00062b4d); after it the unit stands
export function stateGrenadeAt(g, ebp) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (c !== 0) return;
  m.w8(ebp + 0x3c, 3);
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  if (f < 3) return;
  if (f > 3) { stopUnit(g, ebp); return; }
  m.w8(ebp + 0x78, ((0x64 - m.u8(ebp + 0x75)) * 2) & 0xff);
  m.w16(ebp + 0x42, m.u16(ebp + 0x68));
  m.w16(ebp + 0x44, m.u16(ebp + 0x6a));
  m.w16(ebp + 0x46, 0xffff);
  throwGrenade(g, ebp);
}

// FUN_00062b4d: the target: with the order word 0xd80 the order point +0x52/+0x54 with a spread
// (0x80 - accuracy) >> 1 (FUN_00063764); else the aim point +0x42/+0x44 + 8, re-aimed at unit
// +0x46 when its high byte is 0x55 (an accurate roll; +0x46 high byte cleared); from the hand
// (table 0x139330 [+0x39], 8-byte entries) a projectile of size [0xff] >> 3 (at least 1, the
// unit's +0 byte), sample 0x1f; then the projectile has kind 8 and the unit one grenade less
function throwGrenade(g, ebp) {
  const m = g.m;
  nearView(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e)); // only [0x13c96e]
  let cx, dx;
  if (m.u16(ebp + 0x50) === 0xd80) {
    // 0x62bad: the order point +0x52/+0x54 with the spread (0x80 - accuracy) >> 1
    let a = m.u8(ebp + 2);
    if (!(m.u8(ebp + 0x67) & 0x80)) {
      a = ((a >> 2) + a) & 0xff;
      if (a & 0x80) a = 0x7f;
    }
    [cx, dx] = aimSpread(g, ebp, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), m.u16(ebp + 0x52), m.u16(ebp + 0x54), ((0x80 - a) & 0xffff) >> 1);
  } else {
    const w46 = m.u16(ebp + 0x46);
    if (!(w46 & 0x8000)) {
      if ((w46 >> 8) !== 0x55) return; // JNZ 0x62c25: no throw
      m.w16(ebp + 0x46, w46 & 0xff);
      aim(g, ebp, unitAt(w46 & 0xff)); // FUN_0007426e (+0x46 pushed and popped)
      m.w16(ebp + 0x46, w46 & 0xff);
    }
    cx = (m.u16(ebp + 0x42) + 8) & 0xffff;
    dx = (m.u16(ebp + 0x44) + 8) & 0xffff;
  }
  let esi = m.u8(ebp) >>> 3;
  if (esi === 0) esi = 1;
  const f = m.u8(ebp + 0x39);
  const ax = (m.u16(ebp + 0x2c) + m.u32(S(0x139330) + f * 8)) & 0xffff;
  const bx = (m.u16(ebp + 0x2e) + m.u32(S(0x139334) + f * 8)) & 0xffff;
  g.setb(0x138da1, 0x1f);
  const rec = createProjectile(g, ebp, ax, bx, cx, dx, esi); // FUN_00059895
  if (rec === null) return;
  m.w8(rec + 0x21, (m.u8(rec + 0x21) | 8) & 0xfb);
  m.w8(ebp + 0x95, m.u8(ebp + 0x95) - 1);
}
