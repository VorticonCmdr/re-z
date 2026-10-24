// Vehicle / gun unit state handlers (+0x79 = 2). Static addresses in comments.
// +0x08 points to a 0x2c-byte record per gun (level 1: 0x177f74.., +0x12 = allowed facing
// mask, +0x20: the firing code sets +0x78 = 0x64 - this, +0x0e/+0x10 = a target position
// written by the order code 0x7b361).
import { tankBurst } from './crewfire.js';
import { vehicleFire, turretAttack, shellAtRecordTarget, fireMissiles, cpuTargetList, fireAtUnit, vehicleTarget, targetReaction, leadTarget, turretTarget, beyondRange } from './engage.js';
import { aimSpread, createBullet } from './combat.js';
import { createProjectile, createMissile } from './projectiles.js';
import { S } from '../memory.js';
import { cover } from '../cover.js';
import { randAlt } from '../core.js';
import { findEnemyUnit, findEnemyObject } from './targeting.js';
import { nearView } from './sound.js';
import { takeGroupOrder } from './states.js';
import { followPath, advancePath, directionTo, parkedCheck, startMove } from './movement.js';
import { unitDies } from './damage.js';
import { callStepper, updateSector, useObject } from './walk.js';
import { unitsNearSector, mapCell } from './fxcommon.js';

const CODE = 0x20f000; // live - static for obj1 (stored code pointers are live)
const s8 = (v) => (v << 24) >> 24;
const s16 = (v) => (v << 16) >> 16;

const UNITS = 0x162e54;
const UNIT = 0xb8;

// FUN_00027b24: state 0x33. Runs the state-4 guard routine as state 4, then, if the unit is
// still in state 4, puts it back into 0x33 and sets +0x32 = 1 when the countdown +0x78
// equals 0x64 - [rec+0x20] (the value the firing code stores there), else 0.
export function stateVehicleGuard33(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x35, 4);
  vehicleGuard(g, ebp);
  if (m.u8(ebp + 0x35) !== 4) return;
  m.w8(ebp + 0x35, 0x33);
  const dl = (0x64 - m.u8(m.u32(ebp + 8) + 0x20)) & 0xff;
  m.w8(ebp + 0x32, m.u8(ebp + 0x78) === dl ? 1 : 0);
}

// FUN_0009a349: CF clear (true here) when unit DH is active and of another team
export function isLiveEnemy(g, ebp, dh) {
  const m = g.m;
  const edi = S(UNITS) + ((UNIT * dh) & 0xffff);
  if (!(m.u8(edi + 0x31) & 4)) return false;
  return (m.u8(ebp + 0x31) & 3) !== (m.u8(edi + 0x31) & 3);
}

// FUN_0007674c: state 4 (also the body of state 0x33): a stationary gun turns through its
// allowed facings and scans for enemy units; a target in range starts the firing code.
export function vehicleGuard(g, ebp) {
  const m = g.m;
  if (m.u16(ebp + 0x81) !== 0xffff) {
    // 0x76757: the CMP [0xfe91b] there is dead (INC sets the flags)
    const v = (m.u16(ebp + 0x81) + 1) & 0xffff;
    m.w16(ebp + 0x81, v);
    if (v !== 7) return;
    m.w16(ebp + 0x81, 0xffff);
  }
  // 0x7677a
  if (m.u8(ebp + 0x67) & 0x20) {
    // 0x76795 (the second TEST of bit 5 is always taken)
    m.w8(ebp + 0x3d, 4);
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0xdf);
    if (m.u8(ebp + 0x78) !== 0) return;
    // 0x767bf: face the record position (FUN_00059cd8 from the position + (0xe, 0xc)), the
    // muzzle FUN_0006373b, the shot FUN_0007698b of size +0x76, reload 0x64 - stat +0x20
    const edi = m.u32(ebp + 8);
    m.w8(ebp + 0x39, directionTo((m.u16(ebp + 0x2c) + 0xe) & 0xffff, (m.u16(ebp + 0x2e) + 0xc) & 0xffff, m.u16(edi + 0xe), m.u16(edi + 0x10)));
    const p = gunMuzzle(g, ebp);
    gunShot(g, ebp, p.ax, p.bx, p.cx, p.dx, m.u8(ebp + 0x76));
    m.w8(ebp + 0x78, (0x64 - m.u8(m.u32(ebp + 8) + 0x20)) & 0xff);
    return;
  }
  // FUN_00057a18 is TEST EBP,EBP: never zero here
  if (m.u8(ebp + 0x31) & 0x10) { gunAttack(g, ebp); return; } // 0x76af4 (+0x31 bit 4, set by 0x7b361)
  // 0x767fd
  if (m.u8(ebp + 0x62) & 8) { gunAttack(g, ebp); return; } // (+0x62 bit 3, set by 0x75635/0x74a95/0x7ae1d..)
  if (m.u8(ebp + 0x67) & 0x80) { gunAttack(g, ebp); return; } // (+0x67 bit 7, set by 0x75635/0x74020)
  if (g.b(0xfe91b) === 0) { sweepScan(g, ebp); return; }
  // 0x7681e
  const edi = m.u32(ebp + 8);
  let d = (m.u8(ebp + 0x3d) - 1) & 0xff;
  if (d & 0x80) d = 0;
  m.w8(ebp + 0x3d, d);
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (c & 0x80) {
    // 0x7682f: turn to the next facing if the mask allows any other one
    const mask = m.u8(edi + 0x12);
    const bit = (cl) => ((cl & 0x1f) < 8 ? (1 << (cl & 0x1f)) & 0xff : 0); // SHL AL,CL
    if (mask & (~bit(m.u8(ebp + 0x39)) & 0xff)) {
      const dir = (m.u8(ebp + 0x39) + 1) & 7;
      m.w8(ebp + 0x39, dir);
      // a facing outside the mask: return with +0x3c still negative, so the next
      // counting pass turns again (0x7684e) [static: level-1 guns have mask 0xff]
      if (!(mask & bit(dir))) return;
    }
    m.w8(ebp + 0x3c, 0xf);
  }
  // 0x76858
  if (m.u8(ebp + 0x3d) !== 0) return;
  const r = findEnemyUnit(g, ebp, 0);
  if (r.dh === 0xff) return;
  if (((r.dl * 2) & 0xff) > m.u8(ebp + 4)) return; // ADD DL,DL; CMP DL,[EBP+4]; JA
  if (!isLiveEnemy(g, ebp, r.dh)) return;
  gunFire(g, ebp, r.dh); // 0x76888
}

// FUN_00076af4: a gun with a target (stat record +0xe / +0x10: group 0xfb2e / unit 0xef1f, see
// engage.js turretTarget): the stat byte +0x14 counts down; every +0x3c passes the target is
// looked up (FUN_00074a95); out of range an attacker (+0x67 bit 7) gives up and takes the
// group's order; else the gun turns one facing step (on [0xfe91b] passes) towards the led aim
// point and, when it points at it and is reloaded (+0x78 = 0), fires: the target group
// reacts (FUN_00074020), the spread ((0x80 - accuracy) >> 2) and the shot FUN_0007698b
function gunAttack(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91e) !== 0 && g.b(0xff20d) !== 2) return;
  const edi = m.u32(ebp + 8);
  let v = (m.u8(edi + 0x14) - 1) & 0xff;
  if (v & 0x80) v = 0;
  m.w8(edi + 0x14, v);
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (!(c & 0x80)) return;
  m.w8(ebp + 0x3c, 0);
  g.setb(0xff302, m.u8(ebp + 0x76));
  const ax = m.u16(ebp + 0x2c), bx = m.u16(ebp + 0x2e);
  g.setd(0xf4134, 0xffffffff);
  const t = turretTarget(g, ebp, m.u16(edi + 0xe), m.u16(edi + 0x10), ax, bx); // FUN_00074a95
  if (t === null) return;
  let cx = t.cx, dx = t.dx;
  if (beyondRange(g, ebp)) { // FUN_0005885a CF
    if (m.u8(ebp + 0x67) & 0x80) {
      m.w8(ebp + 0x5a, 0);
      m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
      m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xf7);
      m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
      takeGroupOrder(g, ebp); // FUN_0007b659
      return;
    }
  } else {
    g.setw(0x1f21a0, cx);
    g.setw(0x1f21a2, dx);
    [cx, dx] = leadTarget(g, ebp, g.d(0xf4134), ax, bx, cx, dx); // FUN_0007483c
  }
  if (m.u8(ebp + 0x78) !== 0) {
    cx = g.w(0x1f21a0);
    dx = g.w(0x1f21a2);
  }
  const al = directionTo((ax + 0xe) & 0xffff, (bx + 0xc) & 0xffff, cx, dx); // FUN_00059cd8
  if (al !== m.u8(ebp + 0x39)) {
    if (g.b(0xfe91b) === 0) return;
    const d = (al - m.u8(ebp + 0x39)) & 0xff;
    m.w8(ebp + 0x39, ((m.u8(ebp + 0x39) + (d & 4 ? -1 : 1)) & 7));
    m.w8(ebp + 0x3c, 2);
    return;
  }
  // 0x76be6: pointing at it
  if (m.u8(ebp + 0x78) !== 0) return;
  const p = gunMuzzle(g, ebp); // FUN_0006373b
  const t2 = turretTarget(g, ebp, p.cx, p.dx, p.ax, p.bx);
  if (t2 !== null) {
    g.setd(0x13b518, g.d(0xf4134));
    if (!beyondRange(g, ebp)) {
      let tx = t2.cx, ty = (t2.dx + 8) & 0xffff;
      [tx, ty] = leadTarget(g, ebp, g.d(0xf4134), p.ax, p.bx, tx, ty);
      let a = m.u8(ebp + 2);
      if (!(m.u8(ebp + 0x67) & 0x80)) {
        a = ((a >> 2) + a) & 0xff;
        if (a & 0x80) a = 0x7f;
      }
      targetReaction(g, ebp, g.d(0x13b518)); // FUN_00074020
      [tx, ty] = aimSpread(g, ebp, p.ax, p.bx, tx, ty, ((0x80 - a) & 0xffff) >> 2); // FUN_00063764
      gunShot(g, ebp, p.ax, p.bx, tx, ty, g.b(0xff302));
      m.w8(ebp + 0x78, (0x64 - m.u8(m.u32(ebp + 8) + 0x20)) & 0xff);
    }
  }
  m.w8(ebp + 0x3c, 0);
}

// 0x7694c: on the other passes scan the facing +0x74 (cycling 0..7) without turning
function sweepScan(g, ebp) {
  const m = g.m;
  const dir = (m.u8(ebp + 0x74) + 1) & 7;
  m.w8(ebp + 0x74, dir);
  const ah = m.u8(ebp + 0x39); // XCHG [EBP+0x39],AH
  m.w8(ebp + 0x39, dir);
  const r = findEnemyUnit(g, ebp, 0);
  m.w8(ebp + 0x39, ah);
  if (r.dh === 0xff) return;
  if (r.dl * 2 > m.u8(ebp + 4)) return; // 32-bit SHL ECX,1; CMP ECX,EAX; JA
  if (!isLiveEnemy(g, ebp, r.dh)) return;
  m.w8(ebp + 0x39, m.u8(ebp + 0x74));
  gunFire(g, ebp, r.dh); // 0x76888
}

// 0x76888 (gun EBP, enemy DH in range): the CPU target list (FUN_0009c181); [0x13b518] = the
// enemy; the gun's target (FUN_00075635); the muzzle FUN_0006373b; the aim point = the enemy +
// (0, 0xc), led (FUN_0007483c, [0xff302] = +0x76, [0x115e64] = 0) and spread ((0x80 - accuracy,
// boosted without +0x67 bit 7) >> 2, FUN_00063764); +0x34 = the direction to it; reloaded
// (+0x78 = 0): the enemy reacts (FUN_00074020), the shot FUN_0007698b of size [0xff302], reload
// 0x64 - stat +0x20
function gunFire(g, ebp, dh) {
  const m = g.m;
  cpuTargetList(g, ebp, dh);
  const esi = S(UNITS) + ((UNIT * dh) & 0xffff);
  g.setd(0x13b518, esi);
  vehicleTarget(g, ebp, esi); // FUN_00075635
  const p = gunMuzzle(g, ebp);
  let cx = m.u16(esi + 0x2c), dx = (m.u16(esi + 0x2e) + 0xc) & 0xffff;
  g.setb(0xff302, m.u8(ebp + 0x76));
  g.setb(0x115e64, 0);
  [cx, dx] = leadTarget(g, ebp, esi, p.ax, p.bx, cx, dx);
  let a = m.u8(ebp + 2);
  if (!(m.u8(ebp + 0x67) & 0x80)) {
    a = ((a >> 2) + a) & 0xff;
    if (a & 0x80) a = 0x7f;
  }
  [cx, dx] = aimSpread(g, ebp, p.ax, p.bx, cx, dx, ((0x80 - a) & 0xffff) >> 2);
  m.w8(ebp + 0x34, directionTo(p.ax, p.bx, cx, dx));
  if (m.u8(ebp + 0x78) !== 0) return;
  targetReaction(g, ebp, g.d(0x13b518)); // FUN_00074020
  gunShot(g, ebp, p.ax, p.bx, cx, dx, g.b(0xff302));
  m.w8(ebp + 0x78, (0x64 - m.u8(m.u32(ebp + 8) + 0x20)) & 0xff);
}

// FUN_0006373b: the muzzle of a gun: the position + the table 0x139484 [+0x39] (words); CX/DX
// = the stat record's target +0xe/+0x10
function gunMuzzle(g, ebp) {
  const m = g.m;
  const f = m.u8(ebp + 0x39);
  const edi = m.u32(ebp + 8);
  return {
    ax: (m.u16(S(0x139484) + f * 4) + m.u16(ebp + 0x2c)) & 0xffff,
    bx: (m.u16(S(0x139486) + f * 4) + m.u16(ebp + 0x2e)) & 0xffff,
    cx: m.u16(edi + 0xe), dx: m.u16(edi + 0x10),
  };
}

// FUN_0007698b: the shot of a gun by type: 5 a shell (sample 0x19, its volume [0x138da2] =
// 0x64), 0x16 a bullet (range / blast from the stat record +5 / +6, engine pan flags near the
// view, [0x1396b5]), 0x17 a shell (sample 0x19) drawn at double zoom (+0x21 bit 7); others two
// missiles (kind 0x2a, sample 0x20) from the tubes 0x13b51c / 0x13b55c [+0x39] (dwords) to
// the target + 0x13b59c / 0x13b5bc [+0x39] (words); every new projectile +0x1f + 1
function gunShot(g, ebp, ax, bx, cx, dx, esi) {
  const m = g.m;
  const t = m.u8(ebp + 0x30);
  const bump = (rec) => { if (rec !== null) m.w8(rec + 0x1f, (m.u8(rec + 0x1f) + 1) & 0xff); return rec; };
  if (t === 5) {
    g.setb(0x138da1, 0x19);
    g.setb(0x138da2, 0x64);
    const rec = createProjectile(g, ebp, ax, bx, cx, dx, esi);
    g.setb(0x138da2, 0xff);
    bump(rec);
    return;
  }
  if (t === 0x16) {
    const st = m.u32(ebp + 8);
    m.w8(ebp + 0x71, m.u8(st + 5));
    m.w8(ebp + 0x63, m.u8(st + 6));
    if (nearView(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e))) {
      g.setb(0x11d736, 2);
      g.setw(0x11d734, g.w(0x13c96e));
    }
    g.setb(0x1396b5, 1);
    createBullet(g, ebp, ax, bx, cx, dx, esi); // FUN_0005a611
    g.setb(0x1396b5, 0);
    return;
  }
  if (t === 0x17) {
    g.setb(0x138da1, 0x19);
    const rec = bump(createProjectile(g, ebp, ax, bx, cx, dx, esi));
    if (rec !== null) m.w8(rec + 0x21, m.u8(rec + 0x21) | 0x80);
    return;
  }
  const f = m.u8(ebp + 0x39);
  for (const [tube, aim] of [[0x13b51c, 0x13b59c], [0x13b55c, 0x13b5bc]]) {
    const x = (m.u32(S(tube) + f * 8) + m.u16(ebp + 0x2c)) & 0xffff;
    const y = (m.u32(S(tube + 4) + f * 8) + m.u16(ebp + 0x2e)) & 0xffff;
    const tx = (cx + m.u16(S(aim) + f * 4)) & 0xffff;
    const ty = (dx + m.u16(S(aim + 2) + f * 4)) & 0xffff;
    g.setw(0xf3e93, 0x2a);
    g.setb(0x138d9f, 0x20);
    g.setb(0x138da0, 0x64);
    const rec = createMissile(g, ebp, x, y, tx, ty, esi);
    g.setb(0x138da0, 0xff);
    g.setw(0xf3e93, 0);
    bump(rec);
  }
}

// ---------------------------------------------------------------------------------------
// Driving vehicles (+0x79 = 1): state 0x3a. +0x08 points to the vehicle's stat slot
// (FUN_00062f31): +0x04 a speed nibble pair, +0x08/+0x0a health / maximum, +0x12 allowed
// turret facings, +0x15 turret facing, +0x17 bit 0 moving / bit 1 path pending, +0x19..+0x1b
// a gun recoil cycle, +0x22 a countdown.

// FUN_00025124: state 0x3a. The state is set back to 0x3a after the update (also over the
// state 9 that the path-pending branch 0x574c1 sets).
export function stateVehicle3a(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xfe);
  vehicleUpdate(g, ebp);
  m.w8(ebp + 0x35, 0x3a);
}

// FUN_000570f1: a vehicle parked next to another one (+0x6f bit 0); its CF is not used by
// FUN_00057466
function parked(g, ebp) {
  parkedCheck(g, ebp);
}

// FUN_00057abe: the speed byte of the stat slot: low nibble + signed high nibble, clamped to
// 0..2, high nibble kept
function speedNibble(g, edi) {
  const m = g.m;
  const al = m.u8(edi + 4);
  const bh = al & 0xf0;
  let bl = ((al & 0xf) + (s8(al) >> 4)) & 0xff;
  if (bl & 0x80) bl = 0; // ADD BL,AL; JNS
  if (bl > 2) bl = 2;
  m.w8(edi + 4, bl | bh);
}

// FUN_00057b2e: gun recoil cycle of the stat slot EDI = [+8] (types other than 0x22/0x20/0x1b/
// 0x24/0x26): +0x97 counts down; +0x1a > 0: +0x1b counts down, then +0x19 up to 3 (then +0x1a = 0,
// +0x1b = 0x64 - +0x24); +0x1a < 0: +0x19 counts down, then +0x1a + 1 and FUN_00057aba; +0x1a = 0:
// +0x19 > 3 goes back to 3, at 3 +0x1b counts down and then the gun looks for an enemy unit in its
// facing +0x15 (within +0x05 and twice the range +0x04: fire, gated)
function recoil(g, ebp) {
  const m = g.m;
  const t = m.u8(ebp + 0x30);
  if (t === 0x22 || t === 0x20 || t === 0x1b || t === 0x24 || t === 0x26) return;
  if (m.u8(ebp + 0x97) !== 0) m.w8(ebp + 0x97, m.u8(ebp + 0x97) - 1);
  const edi = m.u32(ebp + 8);
  const dec = (o) => { const v = (m.u8(edi + o) - 1) & 0xff; m.w8(edi + o, v); return v; };
  const reload = () => m.w8(edi + 0x1b, (0x64 - m.u8(edi + 0x24)) & 0xff); // FUN_00057d00
  const al = m.u8(edi + 0x1a);
  if (al !== 0 && !(al & 0x80)) {
    if (!(dec(0x1b) & 0x80)) return;
    m.w8(edi + 0x19, m.u8(edi + 0x19) + 1);
    if (m.s8(edi + 0x19) < 3) return;
    m.w8(edi + 0x1a, 0);
    reload();
    return;
  }
  if (al & 0x80) {
    if (!(dec(0x19) & 0x80)) return;
    m.w8(edi + 0x1a, m.u8(edi + 0x1a) + 1);
    speedHigh(g, ebp, 0xf0); // FUN_00057aba
    return;
  }
  const v19 = m.s8(edi + 0x19);
  if (v19 < 3) return;
  if (v19 !== 3) { m.w8(edi + 0x19, m.u8(edi + 0x19) - 1); reload(); return; }
  if (!(dec(0x1b) & 0x80)) return;
  // 0x57bce: the scan in the gun's facing (+0x39 swapped with +0x15; FUN_0007331c is a no-op)
  const ah = m.u8(ebp + 0x39);
  m.w8(ebp + 0x39, m.u8(edi + 0x15));
  const r = findEnemyUnit(g, ebp, 0);
  m.w8(ebp + 0x39, ah);
  if (r.dh === 0xff) return;
  if (r.dl === null) { g.unsupported(0x57bf5, 'DL of an early exit of FUN_00077515 compared (unknown)'); return; }
  if (s8(r.dl) > m.s8(edi + 5)) return;
  if (((r.dl * 2) & 0xff) > m.u8(ebp + 4)) return;
  // 0x57c01: the CPU target list (FUN_0009c181), the cycle restarts (+0x19 + 1), +0x63 =
  // +0x23, the machine gun fires (FUN_00057c22), +0x22 = 0x66
  cpuTargetList(g, ebp, r.dh);
  m.w8(edi + 0x19, m.u8(edi + 0x19) + 1);
  m.w8(ebp + 0x63, m.u8(edi + 0x23));
  gunBurst(g, ebp, r.dh);
  m.w8(edi + 0x22, 0x66);
}

// FUN_00057c22: the target's group gets the alarm (FUN_00074250) and, unless it already has a
// target, this unit as its target (+0x3e = +0x77, +0x3b = +0x44 = [0xfe980]); accuracy +2 is
// quartered when FUN_000599c1 (CLC) allows; the shot FUN_00060256 at the target (+0x46 = its
// index, damage +0x76 = stat +0x25, the engine pan flags near the view); +2, +0x39, +0x42..
// +0x47 and +0x76 restored
function gunBurst(g, ebp, dh) {
  const m = g.m;
  const esi = S(UNITS) + ((0xb8 * dh) & 0xffff);
  if (m.u8(esi + 0x5c) !== 0) {
    const ebx = S(0x1857a4) + ((0x48 * m.u8(esi + 0x5d)) & 0xffff);
    m.w8(ebx + 0x10, 0x4b);
    if (m.u8(ebx + 0x3b) === 0xff) {
      m.w8(ebx + 0x3e, m.u8(ebp + 0x77));
      m.w8(ebx + 0x10, 0x4b);
      m.w8(ebx + 0x3b, g.b(0xfe980));
      m.w8(ebx + 0x44, g.b(0xfe980));
    }
  }
  const acc = m.u8(ebp + 2);
  m.w8(ebp + 2, acc >> 2); // FUN_00057ce0
  const s42 = m.u16(ebp + 0x42), s44 = m.u16(ebp + 0x44), s46 = m.u16(ebp + 0x46);
  m.w16(ebp + 0x46, dh);
  const bl = m.u8(ebp + 2), bh = m.u8(ebp + 0x39), s76 = m.u8(ebp + 0x76);
  m.w8(ebp + 0x76, m.u8(m.u32(ebp + 8) + 0x25));
  if (nearView(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e))) {
    g.setb(0x11d736, 1);
    g.setb(0x1396b5, 1);
    g.setw(0x11d734, g.w(0x13c96e));
  }
  fireAtUnit(g, ebp); // FUN_00060256
  g.setb(0x1396b5, 0);
  m.w8(ebp + 0x76, s76);
  m.w8(ebp + 2, bl);
  m.w8(ebp + 0x39, bh);
  m.w16(ebp + 0x46, s46);
  m.w16(ebp + 0x44, s44);
  m.w16(ebp + 0x42, s42);
  m.w8(ebp + 2, acc);
}

// FUN_00057aaa / FUN_00057aba (AH = 0x10 / 0xf0) -> 0x57aac: the high nibble of the stat slot's
// speed byte +4 (the speed step FUN_00057abe adds it signed)
function speedHigh(g, ebp, ah) {
  const edi = g.m.u32(ebp + 8);
  g.m.w8(edi + 4, (g.m.u8(edi + 4) & 0xf) | ah);
}

// FUN_00057b13: start the recoil cycle (+0x1a = -1, +0x1b = 0x19) unless it runs backwards
// already or +0x19 = 0xff
export function recoilStart(g, ebp) {
  const m = g.m;
  const edi = m.u32(ebp + 8);
  const a = m.u8(edi + 0x1a);
  if ((a & 0x80) && a !== 0) return;
  if (m.u8(edi + 0x19) === 0xff) return;
  m.w8(edi + 0x1a, 0xff);
  m.w8(edi + 0x1b, 0x19);
}

// FUN_00057d09 (passes with [0xfe91b] = 0): soldiers of other teams in a box around the
// vehicle are run over / pushed aside. Box (x-8, y-8)..(x+0x10, y+0x10) at 0xf3e93..; the
// wider box at 0xf3eaf.. (by 0xa / 6, and 5 more unless the map cell class [[+0x10]] & 0x7f is
// 7 or 0x33). The units come from the 3x3 sectors around +0x38 (FUN_000776ce).
function runOver(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  if (m.u8(ebp + 0x6f) & 2) return;
  unitsNearSector(g, m.u8(ebp + 0x38));
  let ax = m.u16(ebp + 0x2c);
  let bx = m.u16(ebp + 0x2e);
  let cx = (ax + 0x10) & 0xffff;
  let dx = (bx + 0x10) & 0xffff;
  ax = (ax - 8) & 0xffff;
  bx = (bx - 8) & 0xffff;
  g.setw(0xf3e93, ax); g.setw(0xf3e95, bx); g.setw(0xf3e97, cx); g.setw(0xf3e99, dx);
  ax = (ax - 0xa) & 0xffff; bx = (bx - 0xa) & 0xffff;
  cx = (cx + 0xa) & 0xffff; dx = (dx + 6) & 0xffff;
  const cls = m.u8(m.u32(ebp + 0x10)) & 0x7f;
  g.setb(0x138afe, cls);
  if (cls !== 7 && cls !== 0x33) {
    ax = (ax - 5) & 0xffff; bx = (bx - 5) & 0xffff;
    cx = (cx + 5) & 0xffff; dx = (dx + 5) & 0xffff;
  }
  g.setw(0xf3eaf, ax); g.setw(0xf3eb1, bx); g.setw(0xf3eb3, cx); g.setw(0xf3eb5, dx);
  // BH holds the vehicle's team through the loop (0x57dc2) and FUN_0007a04e of a step-aside leaves its own value there (below)
  let teamBH = m.u8(ebp + 0x31) & 3;
  g.setd(0xf4154, ebp);
  const savedGroup = g.d(0xf3f84);
  for (let esi = S(0x1b0f95); ; esi++) {
    const idx = m.u8(esi);
    if (idx === 0xff) break;
    const u = S(UNITS) + ((idx * UNIT) & 0xffff);
    if (m.u8(u + 0x79) === 1 || m.u8(u + 0x35) === 0x12 || m.u8(u + 0x79) === 2) continue;
    const st = m.u8(u + 0x35);
    if (st === 0x17 || st === 0x2e) continue;
    if ((m.u8(u + 0x31) & 3) === teamBH) continue;
    const x = s16(m.u16(u + 0x2c));
    const y = s16(m.u16(u + 0x2e));
    if (x >= g.sw(0xf3e93) && x <= g.sw(0xf3e97) && y >= g.sw(0xf3e95) && y <= g.sw(0xf3e99)) {
      // 0x57e4f: a soldier of another team inside the vehicle's box: its group's +0x10 = 0x4b; a soldier
      // with more than 10 health (+0x3a, signed) is knocked down (FUN_00057fa0), else killed
      if (m.u8(u + 0x5c) !== 0) m.w8(S(0x1857a4) + 0x48 * m.u8(u + 0x5d) + 0x10, 0x4b);
      if (m.s8(u + 0x3a) > 0xa) { knockDown(g, u); continue; }
      g.setb(0xff334, 1);
      unitDies(g, u); // FUN_000604cc
      g.setb(0xff334, 0);
      if (!(m.u8(u + 0x67) & 4)) continue;
      // FUN_000495d1: the first free squashed-robot record (6 bytes at 0x17a8b4, +0 x word = 0 free)
      let rec = S(0x17a8b4), n = 0x32;
      for (; n > 0; n--, rec += 6) if (m.u16(rec) === 0) break;
      if (n === 0) break; // CF: the whole step ends (0x57ec7)
      const cl = (m.u8(u + 0x39) + 2) & 7;
      m.w16(rec, (cl & 4) ? (-m.u16(u + 0x2c)) & 0xffff : m.u16(u + 0x2c));
      m.w16(rec + 2, m.u16(u + 0x2e));
      m.w8(rec + 4, m.u8(u + 0x62) & 3);
      continue;
    }
    if (x >= g.sw(0xf3eaf) && x <= g.sw(0xf3eb3) && y >= g.sw(0xf3eb1) && y <= g.sw(0xf3eb5)) {
      // 0x57f0b: FUN_00057fd8 for a grouped soldier returns CLC here (the vehicle's team differs from the
      // soldier's, which the loop already tested: 0x5801f JNZ), so the soldier steps to the point mirrored
      // through the middle of the wide box (+0x62 bit 6, mode +0x89 = 4, FUN_0007a04e)
      let ax = (s16(g.w(0xf3eb3) - g.w(0xf3eaf)) >> 1) + g.w(0xf3eaf);
      let bx = (s16(g.w(0xf3eb5) - g.w(0xf3eb1)) >> 1) + g.w(0xf3eb1);
      const ux = m.u16(u + 0x2c), uy = m.u16(u + 0x2e);
      ax = (-((ax - ux) & 0xffff) + ux) & 0xffff;
      bx = (-((bx - uy) & 0xffff) + uy) & 0xffff;
      m.w8(u + 0x62, m.u8(u + 0x62) | 0x40);
      m.w8(u + 0x89, 4); // FUN_00079fde
      // FUN_0007a04e returns with BX = the target's y unchanged on its early STC returns (already there, kinds 2 / 4 / 5 / 6) and
      // else with BX = |dy| or half of it (dy = the target y - the unit's y: a few pixels): so BH, the vehicle's team the loop
      // compares with, becomes the high byte of BX: soldiers of the team 0 are then skipped for the rest of this vehicle's loop
      // [oracle: allin2 pass 3539: only unit 10 stepped aside, unit 11 in the same box did not]
      const early = startMove(g, u, ax, bx);
      teamBH = early ? (bx >> 8) & 0xff : (Math.abs(s16((bx - uy) & 0xffff)) >> 8) & 0xff;
    }
  }
  g.setd(0xf3f84, savedGroup);
}

// FUN_00057fa0: a soldier hit by a vehicle but not killed: +0x3a -= 10 (floor 10), the state before it in +0x72, the
// falling state 0x17 (0x2e when the facing + 2 has bit 2), frame 0, facing 0, +0x73 = 0xe0
function knockDown(g, ebp) {
  const m = g.m;
  let v = (m.u8(ebp + 0x3a) - 0xa) & 0xff;
  if (v & 0x80) v = 0xa;
  m.w8(ebp + 0x3a, v);
  m.w8(ebp + 0x72, m.u8(ebp + 0x35));
  m.w8(ebp + 0x35, ((m.u8(ebp + 0x39) + 2) & 7 & 4) ? 0x2e : 0x17);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x39, 0);
  m.w8(ebp + 0x73, 0xe0);
}

// FUN_000579dc: +0x9f counts down (6 after [0x138aff] was set); at 0 a pending facing +0x9e
// (0xff = none) is applied
function pendingFacing(g, ebp) {
  const m = g.m;
  if (g.b(0x138aff) !== 0) { m.w8(ebp + 0x9f, 6); return; }
  const v = (m.u8(ebp + 0x9f) - 1) & 0xff;
  if (v & 0x80) { m.w8(ebp + 0x9f, 0); return; }
  m.w8(ebp + 0x9f, v);
  if (v !== 0) return;
  const al = m.u8(ebp + 0x9e);
  if (al !== 0xff) m.w8(ebp + 0x39, al);
  m.w8(ebp + 0x9e, 0xff);
}

// 0x5750c: engine sound pan and kind for a vehicle near the view (PUSHAD around it)
const ENGINE = new Map([[0x26, 5], [0x19, 3], [6, 2], [0x1e, 1], [0x22, 4], [0x18, 3], [0x20, 7], [0x24, 2]]);
function engineSound(g, ebp, x, y) {
  if (!nearView(g, x, y)) return; // FUN_00082d00
  let dx = g.sw(0x13c96e);
  if (dx < 0) dx = 0;
  if (dx >= 0x100) dx = 0xff;
  g.setw(0x11d732, dx);
  if (g.b(0xff35d) !== 0) return;
  g.setb(0xff35d, ENGINE.get(g.m.u8(ebp + 0x30)) ?? 0);
}

// 0x574e7: one driving step with the robot terrain callback 0x788d9
function drive(g, ebp) {
  const m = g.m;
  const x = m.u16(ebp + 0x2c);
  const y = m.u16(ebp + 0x2e);
  g.setw(0xf3dbb, x);
  g.setw(0xf3dbd, y);
  engineSound(g, ebp, x, y);
  g.setd(0xf3fd8, 0x788d9 + CODE);
  g.setb(0x138aff, 0);
  callStepper(g, ebp); // table 0x139320 by +0x7e
  pendingFacing(g, ebp);
  m.w8(ebp + 6, g.b(0xff343));
  const ox = m.u16(ebp + 0x2c);
  const oy = m.u16(ebp + 0x2e);
  m.w16(ebp + 0x2c, g.w(0xf3dbb));
  m.w16(ebp + 0x2e, g.w(0xf3dbd));
  updateSector(g, ebp); // FUN_00078d78
  if (((ox - g.w(0xf3dbb)) | (oy - g.w(0xf3dbd))) & 0xffff) tracks(g, ebp);
}

// 0x578d9: a vehicle that is not moving takes the group's order (FUN_0007b659)
function groupOrderIfIdle(g, ebp) {
  if (g.b(0x138b00) !== 0) takeGroupOrder(g, ebp);
}

// 0x5763c (+0x67 bit 5: fire at the order point +0x50/+0x52): stat record +0x22 = 0x66, +0x3d
// = 4; with +0x67 bit 7 the turret attack 0x5815b; reloaded (+0x78 != 0): nothing; else the
// record target +0xe/+0x10 is the order point while the turret faces it (FUN_00059cd8 from
// the position) and fires (0x18: three missiles FUN_000584bf with [0x138afc] = 1; 0x20:
// FUN_0001f6b8; others a shell FUN_00059895 from the muzzle, shots +0x1f + 1), reload +0x78 =
// 0x64 - stat +0x20, the record target restored, FUN_0007b659; then 0x578d9
function fireAtOrderPoint(g, ebp, edi) {
  const m = g.m;
  m.w8(edi + 0x22, 0x66);
  m.w8(ebp + 0x3d, 4);
  if (m.u8(ebp + 0x67) & 0x80) { turretAttack(g, ebp); return; } // 0x576d0
  if (m.u8(ebp + 0x78) !== 0) { groupOrderIfIdle(g, ebp); return; } // 0x577a9 (bit 7 is clear)
  const cx0 = m.u16(edi + 0xe), dx0 = m.u16(edi + 0x10);
  const cx = m.u16(ebp + 0x50), dx = m.u16(ebp + 0x52);
  m.w16(edi + 0xe, cx);
  m.w16(edi + 0x10, dx);
  const t = m.u8(ebp + 0x30);
  if (t === 0x20) { // 0x57713: the crew's burst at the order point (reloaded: +0x78 = 0), the record target restored, then 0x578d9
    if (m.u8(ebp + 0x78) === 0) {
      tankBurst(g, ebp, cx, dx); // FUN_0001f6b8
      g.setb(0x138b00, 1);
    }
    m.w16(edi + 0xe, cx0);
    m.w16(edi + 0x10, dx0);
    groupOrderIfIdle(g, ebp);
    return;
  }
  m.w8(edi + 0x15, directionTo(m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), cx, dx));
  if (t === 0x18) {
    // 0x5774d: the volley without re-aiming ([0x138afc] = 1); +0x67 bit 5 ends cleared
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) | 0x20);
    g.setb(0x138afc, 1);
    fireMissiles(g, ebp);
    g.setb(0x138afc, 0);
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0xdf);
  } else shellAtRecordTarget(g, ebp, edi); // 0x5776a
  m.w8(ebp + 0x78, (0x64 - m.u8(m.u32(ebp + 8) + 0x20)) & 0xff);
  m.w16(edi + 0xe, cx0);
  m.w16(edi + 0x10, dx0);
  takeGroupOrder(g, ebp); // FUN_0007b659
  groupOrderIfIdle(g, ebp);
}

// 0x578e9 (passes with [0xfe91b] = 0): scan the facing +0x74 (cycling 0..7)
function turretSweep(g, ebp) {
  const m = g.m;
  const t = (m.u8(ebp + 0x74) + 1) & 7;
  m.w8(ebp + 0x74, t);
  const ah = m.u8(ebp + 0x39);
  m.w8(ebp + 0x39, t);
  const r = findEnemyUnit(g, ebp, 0);
  m.w8(ebp + 0x39, ah);
  if (r.dh === 0xff || r.dl * 2 > m.u8(ebp + 4) || !isLiveEnemy(g, ebp, r.dh)) { // 32-bit SHL ECX,1
    groupOrderIfIdle(g, ebp);
    return;
  }
  // 0x57927: the turret takes the sweep facing (stat record +0x15), then 0x57871
  m.w8(m.u32(ebp + 8) + 0x15, m.u8(ebp + 0x74));
  vehicleFire(g, ebp, r.dh);
}

// FUN_00057466 (state 0x3a body)
export function vehicleUpdate(g, ebp) {
  const m = g.m;
  g.setb(0x138b00, 0);
  parked(g, ebp); // FUN_000573f9 is a RET
  speedNibble(g, m.u32(ebp + 8));
  recoil(g, ebp);
  runOver(g, ebp);
  let v = (m.u8(ebp + 0x66) - 1) & 0xff;
  if (v & 0x80) v = 0;
  m.w8(ebp + 0x66, v);
  let edi = m.u32(ebp + 8);
  const c5c = m.u8(ebp + 0x5c);
  if (c5c !== 0 && !(c5c & 0x80)) g.unsupported(0x5749a, 'vehicle as a group member (FUN_000573ad)');
  if (m.u8(edi + 0x17) & 2) {
    if (!(m.u8(ebp + 0x31) & 0x40)) {
      // 0x574af: take the next waypoint, then state 9 (overwritten by the caller), moving
      for (;;) {
        if (!followPath(g, ebp)) break; // FUN_0007a2d3 CF clear
        const r = advancePath(g, ebp); // FUN_0007a395
        if (r.cf || r.al !== 0) break;
      }
      m.w8(ebp + 0x35, 9);
      edi = m.u32(ebp + 8);
      m.w8(edi + 0x17, (m.u8(edi + 0x17) | 1) & 0xfd);
    }
  } else if (!(m.u8(edi + 0x17) & 1)) {
    g.setb(0x138b00, 1);
  } else if (!(m.u8(ebp + 0x67) & 8)) {
    drive(g, ebp);
  }
  // 0x5761b
  edi = m.u32(ebp + 8);
  if (m.u8(ebp + 0x67) & 0x20) { fireAtOrderPoint(g, ebp, edi); return; } // 0x5763c
  // FUN_00057a18 is TEST EBP,EBP: never zero
  if (m.u8(ebp + 0x31) & 0x10) { turretAttack(g, ebp); return; } // 0x5815b
  if ((m.u8(ebp + 0x62) & 8) && (m.u8(ebp + 0x67) & 0x80)) { turretAttack(g, ebp); return; } // 0x577b8 -> 0x5815b
  if (g.b(0xfe91b) === 0) { turretSweep(g, ebp); return; }
  if (m.u8(ebp + 0x62) & 8) {
    // 0x577de: the record's target is looked up (FUN_00074a95, [0xff302] = +0x76; its result and
    // registers are dropped: it only updates the target state), then the turret turn 0x577fb
    cover('vehAimRecord');
    const w = m.u16(edi + 0xe);
    if (w === 0xfb2e || w === 0xef1f) {
      // a unit / group word: an attack on a repair bay's door by a damaged jeep (level 15) differed from the oracle by one search after 400 passes
      // (docs/re/NOTES.md "Not closed: 0x577de"): only ground-point record targets are oracle-checked (veh-aim-record)
      g.unsupported(0x577de, 'vehicle aims at a unit / group record target (FUN_00074a95): not oracle-equal yet');
      return;
    }
    g.setb(0xff302, m.u8(ebp + 0x76));
    turretTarget(g, ebp, m.u16(edi + 0xe), m.u16(edi + 0x10), m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
  }
  // 0x577fb: the turret turns to the next allowed facing when +0x3c runs out
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (c & 0x80) {
    const bit = (cl) => ((cl & 0x1f) < 8 ? (1 << (cl & 0x1f)) & 0xff : 0); // SHL AL,CL
    const mask = m.u8(edi + 0x12);
    if (mask & (~bit(m.u8(edi + 0x15)) & 0xff)) {
      m.w8(edi + 0x15, (m.u8(edi + 0x15) + 1) & 7);
      if (!(mask & bit(m.u8(edi + 0x15)))) { groupOrderIfIdle(g, ebp); return; }
    }
    m.w8(ebp + 0x3c, 0xa);
  }
  // 0x57836: scan in the turret facing (FUN_0007331c is a no-op)
  const ah = m.u8(ebp + 0x39);
  m.w8(ebp + 0x39, m.u8(edi + 0x15));
  const r = findEnemyUnit(g, ebp, 0);
  if (r.dh === 0xff) {
    // 0x57935: objects (records 0x1b188c) in the turret facing (+0x39 is still the turret's);
    // one within 8 that is not in use (+0xd bit 0) lets a unit in state 0x12 in the next two
    // slots (+0x170, +0x2e0) take it
    const o = findEnemyObject(g, ebp, 0);
    m.w8(ebp + 0x39, ah);
    recoilStart(g, ebp);
    if (o.dh !== 0xff && o.dl <= 8 && !(m.u8(ebp + 0x31) & 8)) {
      const esi = S(0x1b188c) + ((0x28 * o.dh) & 0xffff);
      if (!(m.u8(esi + 0xd) & 1)) {
        // 0x57970 (EDI = the object's type pointer is not used)
        for (const u of [ebp + 0x170, ebp + 0x2e0]) {
          if (!(m.u8(u + 0x31) & 4) || m.u8(u + 0x35) !== 0x12) continue;
          // 0x579a8: the unit gets out at the vehicle and uses the object (FUN_00060508; CF
          // ignored), then the vehicle's speed nibble is set to 1 (FUN_00057aaa)
          m.w16(u + 0x2c, m.u16(ebp + 0x2c));
          m.w16(u + 0x2e, m.u16(ebp + 0x2e));
          m.w8(u + 0x62, m.u8(u + 0x62) | 0x20);
          useObject(g, u, o.dh);
          const rec = m.u32(ebp + 8);
          m.w8(rec + 4, (m.u8(rec + 4) & 0xf) | 0x10);
          break;
        }
      }
    }
    groupOrderIfIdle(g, ebp);
    return;
  }
  m.w8(ebp + 0x39, ah);
  if (((r.dl * 2) & 0xff) > m.u8(ebp + 4) || !isLiveEnemy(g, ebp, r.dh)) { // ADD DL,DL; CMP; JA
    groupOrderIfIdle(g, ebp);
    return;
  }
  vehicleFire(g, ebp, r.dh); // 0x57871
}

// ---------------------------------------------------------------------------------------
// Tracks (FUN_0007db23, after a vehicle moved): 500 records of 6 bytes at 0x17b520 (x word,
// -1 = free; y word; +4 age/flags; +5 sprite), aged and drawn by do_tracks 0x7d876. Tables per
// vehicle type: 10 bytes per facing (sprite byte, pad, two x/y word pairs). Uses the second
// random stream (FUN_0006f178).

// FUN_0007d85c: first free track record (x = -1), or null (CF)
function freeTrack(g) {
  const m = g.m;
  let ebp = S(0x17b520);
  for (let n = 0x1f4; n > 0; n--, ebp += 6) if (m.u16(ebp) === 0xffff) return ebp;
  return null;
}

// FUN_0007d7f0: a mark whose cell (x+4, y+4) is not of plane-1 class 0/8/0x16/0x23/0x24/0x2d/
// 0x35/0x36/0x37 is dropped (x = -1)
const TRACK_CELLS = new Set([0, 8, 0x16, 0x23, 0x24, 0x2d, 0x35, 0x36, 0x37]);
function trackCell(g, rec) {
  const m = g.m;
  const cell = mapCell(m.u16(rec) + 4, m.u16(rec + 2) + 4); // FUN_0005f36d
  if (!TRACK_CELLS.has(m.u8(cell + 0x4000) & 0x7f)) m.w16(rec, 0xffff);
}

// place one mark at the unit position + the word pair at esi
function placeTrack(g, rec, unit, esi) {
  const m = g.m;
  m.w16(rec, m.u16(esi) + m.u16(unit + 0x2c));
  m.w16(rec + 2, m.u16(esi + 2) + m.u16(unit + 0x2e));
}

// FUN_0007d6ee: up to two marks (each with chance 1/2), +4 = random bit 7, y negated after the
// cell check (NEG word [EBP+2])
function trackPair(g, unit, esi) {
  const m = g.m;
  let rec = freeTrack(g);
  if (!rec) return;
  esi += m.u8(unit + 0x39) * 10;
  const dl = m.u8(esi);
  m.w8(rec + 5, dl);
  esi += 2;
  g.setd(0xf4134, esi + 4);
  if (randAlt(g) & 1) {
    placeTrack(g, rec, unit, esi);
    m.w8(rec + 4, randAlt(g) & 0x80);
    trackCell(g, rec);
    m.w16(rec + 2, -m.u16(rec + 2));
  }
  if (!(randAlt(g) & 1)) return;
  rec = freeTrack(g);
  if (!rec) return;
  m.w8(rec + 5, dl);
  placeTrack(g, rec, unit, g.d(0xf4134));
  m.w8(rec + 4, randAlt(g) & 0x80);
  trackCell(g, rec);
  m.w16(rec + 2, -m.u16(rec + 2));
}

// FUN_0007d600: up to two marks (chance 3/4 each), sprite | 0x40, +4 = 0x32
function trackPair40(g, unit, esi, or = 0x40) {
  const m = g.m;
  let rec = freeTrack(g);
  if (!rec) return;
  esi += m.u8(unit + 0x39) * 10;
  const dl = m.u8(esi) | or;
  m.w8(rec + 5, dl);
  esi += 2;
  g.setd(0xf4134, esi + 4);
  if (randAlt(g) & 3) {
    placeTrack(g, rec, unit, esi);
    m.w8(rec + 4, 0x32);
    trackCell(g, rec);
  }
  rec = freeTrack(g);
  if (!rec) return;
  m.w8(rec + 4, 0x32);
  m.w8(rec + 5, dl);
  if (!(randAlt(g) & 3)) return;
  placeTrack(g, rec, unit, g.d(0xf4134));
  trackCell(g, rec);
}

// FUN_0007db23
const TRACKS_A = new Map([[0x18, 0x13c170], [0x1e, 0x13bff0], [0x19, 0x13c0b0], [0x20, 0x13c230],
  [0x22, 0x13c2f0], [0x24, 0x13c3b0], [0x26, 0x13c470]]);
function tracks(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x31) & 0x40) return;
  if (m.u8(ebp + 0x6f) & 1) return;
  const edi = m.u32(ebp + 8);
  const t = m.u8(ebp + 0x30);
  if (randAlt(g) & 1) {
    if (t === 8) { // 0x7db52: FUN_0007d56c with 0x13bedc, then the damage smoke
      trackPair40(g, ebp, S(0x13bedc), 0);
      damageSmoke(g, ebp, edi);
      return;
    }
    trackPair(g, ebp, S(TRACKS_A.get(t) ?? 0x13bedc));
  }
  // 0x7dbba: animation frame +0x32
  const inc3 = () => {
    const f = (m.u8(ebp + 0x32) + 1) & 0xff;
    m.w8(ebp + 0x32, f);
    if (s8(f) < 3) return false;
    m.w8(ebp + 0x32, 0);
    return true;
  };
  let next;
  if (t === 0x20) next = inc3();
  else if (t === 0x22 || t === 0x26) { m.w8(ebp + 0x32, (m.u8(ebp + 0x32) + 1) & 3); next = true; }
  else if (t === 0x24 || t === 0x18 || (m.u8(ebp + 0x39) & 4)) next = inc3();
  else {
    const f = (m.u8(ebp + 0x32) - 1) & 0xff;
    m.w8(ebp + 0x32, f);
    next = (f & 0x80) !== 0;
    if (next) m.w8(ebp + 0x32, 2);
  }
  if (!next) return;
  // 0x7dc1c
  if (t === 0x22) {
    if (m.u8(ebp + 0x32) === 0) { g.unsupported(0x7dc5d, 'type-0x22 track (FUN_0007e1fd)'); return; }
    trackPair40(g, ebp, S(0x13c2a0));
  } else if (t === 0x26) {
    trackPair40(g, ebp, S(0x13c420));
  } else {
    // FUN_0007d56c: as FUN_0007d600 without bit 6 in the mark's sprite byte; the table per type
    // (others: 0x13be8c)
    trackPair40(g, ebp, S(TRACKS_B.get(t) ?? 0x13be8c), 0);
  }
  damageSmoke(g, ebp, edi);
}
const TRACKS_B = new Map([[0x18, 0x13c120], [0x24, 0x13c360], [0x20, 0x13c1e0], [0x1e, 0x13bfa0], [0x19, 0x13c060]]);

// 0x7dcb3: smoke of a damaged vehicle: health +0x08 against fifths of the maximum +0x0a
function damageSmoke(g, ebp, edi) {
  const m = g.m;
  const q = Math.floor(m.u16(edi + 0xa) / 5);
  const hp = m.u16(edi + 8);
  if (hp <= q) smokeLevel(g, ebp, 4); // FUN_0007e03b
  else if (hp <= ((q << 1) & 0xffff)) smokeLevel(g, ebp, 3); // FUN_0007defa
  else if (hp <= ((q * 3) & 0xffff)) smokeLevel(g, ebp, 2); // FUN_0007de64
  else if (hp <= ((q << 2) & 0xffff)) smokeLevel(g, ebp, 1); // FUN_0007dd41
}

// The smoke and fire of a damaged vehicle by damage level (1 = FUN_0007dd41 .. 4 =
// FUN_0007e03b): the smoke-puff table and the fire offset ([0xf3e93] / [0xf3e95]) by type;
// level 4: a fire mark (FUN_0007d696, chance 1/16; level 3: 1/8), then 1/4 a rising puff
// (FUN_0007e2d9 / FUN_0007e312 front or back), then 3/4 (level 3: 1/4) a falling puff
// (FUN_0007e268 / FUN_0007e2a0);
// levels 1 and 2 (chance 1/4): one puff (FUN_0007e1fd / FUN_0007e232). The back variants are
// skipped for type 0x22. Random stream 2 (FUN_0006f178).
const SMOKE = new Map([[0x26, [0x13c4c0, 8, 8]], [0x24, [0x13c400, 0xa, 0xa]], [0x22, [0x13c340, 8, 8]],
  [0x18, [0x13c1c0, 0xa, 0xa]], [0x20, [0x13c280, 0xa, 0xa]], [0x1e, [0x13c040, 7, 0xc]]]);
function smokeLevel(g, ebp, level) {
  const m = g.m;
  const t = m.u8(ebp + 0x30);
  if (level <= 2 && (randAlt(g) & 3) !== 0) return;
  let [esi, fx, fy] = SMOKE.get(t) ?? [0x13bf2c, 0xc, 0xc];
  if (t === 0x19) [esi, fx, fy] = [level === 4 ? 0x13c040 : 0x13c100, 0xc, 0xc];
  if (t === 8) [esi, fx, fy] = [0x13bf2c, 0xc, 0xc];
  esi = S(esi);
  if (level === 2) {
    // FUN_0007de64 sets no offsets
    if (randAlt(g) & 1) puff(g, ebp, esi, 0, false, false); // FUN_0007e1fd
    else if (t !== 0x22) puff(g, ebp, esi, 2, false, false); // FUN_0007e232
    return;
  }
  // levels 3 / 4 set (0xc, 0xc) first; level 1 only for the listed types
  if (level >= 3 || SMOKE.has(t) || t === 0x19) {
    g.setw(0xf3e93, fx);
    g.setw(0xf3e95, fy);
  }
  if (level === 1) {
    if (randAlt(g) & 1) puff(g, ebp, esi, 0, false, false);
    else if (t !== 0x22) puff(g, ebp, esi, 2, false, false);
    return;
  }
  if ((randAlt(g) & (level === 4 ? 0xf : 7)) === 0) fireMark(g, ebp, esi); // FUN_0007d696
  if (level === 4 && (randAlt(g) & 3) === 0) {
    if (randAlt(g) & 1) puff(g, ebp, esi, 0, true, false); // FUN_0007e2d9
    else if (t !== 0x22) puff(g, ebp, esi, 2, true, false); // FUN_0007e312
  }
  if (level === 4 ? (randAlt(g) & 3) !== 0 : (randAlt(g) & 3) === 0) {
    if (randAlt(g) & 1) puff(g, ebp, esi, 0, false, true); // FUN_0007e268
    else if (t !== 0x22) puff(g, ebp, esi, 2, false, true); // FUN_0007e2a0
  }
}

// FUN_0007d795: none of the unit cell's 2x2 cells is of plane-1 class 0x1e / 0x14 / 0x15 /
// 0x3c / 0x3d (FUN_0007d7d0)
function smokeGround(g, ebp) {
  const m = g.m;
  const c = mapCell(m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
  return [0, 1, 0x80, 0x81].every((o) => ![0x1e, 0x14, 0x15, 0x3c, 0x3d].includes(m.u8(c + o + 0x4000) & 0x7f));
}

// FUN_0007e1fd / 0x7e232 / 0x7e268 / 0x7e2a0 / 0x7e2d9 / 0x7e312: a smoke puff (20 records of 6
// bytes at 0x17a9e0, FUN_0007e523) at the unit + the facing's offset pair (k = 0 / 2) of the
// table; `rising` puffs have flag 0x80 in the facing byte, `neg` ones a negated y
function puff(g, ebp, esi, k, rising, neg) {
  const m = g.m;
  if (!smokeGround(g, ebp)) return;
  let edi = S(0x17a9e0);
  let n = 0x14;
  for (; n > 0; n--, edi += 6) if (m.u16(edi) === 0xffff) break;
  if (n === 0) return;
  const f = m.u8(ebp + 0x39);
  const s8 = (v) => (v << 24) >> 24;
  m.w16(edi, m.u16(ebp + 0x2c) + s8(m.u8(esi + f * 4 + k)));
  let y = (m.u16(ebp + 0x2e) + s8(m.u8(esi + f * 4 + k + 1))) & 0xffff;
  if (neg) y = (-y) & 0xffff;
  m.w16(edi + 2, y);
  m.w8(edi + 4, 0);
  m.w8(edi + 5, rising ? f | 0x80 : f);
}

// FUN_0007d696: a fire mark (track record, FUN_0007d85c): sprite 0x80 | (0 or 2) (random stream
// 2), at the unit + ([0xf3e93], [0xf3e95]), +4 = 0x7c
function fireMark(g, ebp, esi) {
  const m = g.m;
  const rec = freeTrack(g);
  if (!rec) return;
  const al = ((((randAlt(g) & 3) | 1) - 1) | 0x80) & 0xff;
  m.w8(rec + 5, al);
  m.w16(rec, m.u16(ebp + 0x2c) + g.w(0xf3e93));
  m.w16(rec + 2, m.u16(ebp + 0x2e) + g.w(0xf3e95));
  m.w8(rec + 4, 0x7c);
}
