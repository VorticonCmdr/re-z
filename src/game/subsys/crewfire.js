// Vehicle type 0x20 (the transport with four gun ports): its state 0x38 (FUN_0001f590) = the vehicle update FUN_00057466 in state 9
// plus the crew's fire FUN_0001f5c1: the members of the vehicle's group shoot out of the ports (FUN_0001f7c7, the shot FUN_0001fb44),
// the burst of the vehicle's own fire (FUN_0001f6b8, called by the turret and order-point fire), the port targets FUN_0001fd68.
// Static addresses in comments [static: local/le/zed.asm].
import { S } from '../memory.js';
import { rand } from '../core.js';
import { cover } from '../cover.js';
import { nearView, playSample } from './sound.js';
import { vehicleUpdate, isLiveEnemy } from './vehicles.js';
import { findEnemyUnit } from './targeting.js';
import { aim, beyondRange, cpuHold, muzzle, muzzleOffset } from './engage.js';
import { createMissile, createShot, createBeam } from './projectiles.js';
import { orderAtOwnPlace } from './walk.js';
import { createBullet } from './combat.js';
import { directionTo } from './movement.js';

const UNITS = S(0x162e54);
const GROUPS = S(0x1857a4);

// the four ports: [crew index mod 4] -> [target byte, position table]
const PORT = { 1: [0x11db65, 0x11dbca], 3: [0x11db66, 0x11db6a], 0: [0x11db67, 0x11dc2a], 2: [0x11db68, 0x11dc8a] };

// FUN_0001f590 (entry 0x38): state 9 for the update, +0x42 / +0x46 kept across the crew's fire, the flag [0x11db64] = 1
export function stateTank38(g, ebp) {
  const m = g.m;
  cover('state38');
  m.w8(ebp + 0x35, 9);
  g.setb(0x11db64, 1);
  vehicleUpdate(g, ebp); // FUN_00057466
  const w42 = m.u32(ebp + 0x42);
  const w46 = m.u16(ebp + 0x46);
  crewFire(g, ebp); // FUN_0001f5c1
  m.w16(ebp + 0x46, w46);
  m.w32(ebp + 0x42, w42);
  g.setb(0x11db64, 0);
  m.w8(ebp + 0x35, 0x38);
}

// FUN_000258a8: state 0x3c (the table entry 0x3f is the same routine) of the type 0x26 vehicle: the vehicle update in state 9, then the state is 0x3c
// again; with +0x87 bit 1 set (a burst running) the turret facing +1 (& 7) gives the point muzzle + table 0x11deb8 [facing] (words x, y) and two beams
// leave the muzzle (FUN_0005968b, size +0x76) for it, +0x8e counts the burst down (below zero: bit 1 cleared); then a target that is a building
// record (+0x28 != 0x2084) whose +0x1a equals +0x1c ends the group's order (FUN_00057379 with EAX = [0xf3f84], +0x31 bit 4 cleared) [static: the
// listing; the state is only stored for +0x30 = 0x26 (0x7ad5d, 0x7b349, 0x73526), a kind no level, object record or production creates:
// docs/re/NOTES.md "States 0x3c / 0x3f / 0x48 / 0x4b"; oracle: poke state3c-*]
export function stateBeam3c(g, ebp) {
  const m = g.m;
  cover('state3c');
  m.w8(ebp + 0x35, 9);
  vehicleUpdate(g, ebp); // FUN_00057466
  m.w8(ebp + 0x35, 0x3c);
  if (m.u8(ebp + 0x87) & 2) {
    cover('state3c:burst');
    const edi = m.u32(ebp + 8);
    m.w8(edi + 0x15, (m.u8(edi + 0x15) + 1) & 7);
    const f = m.u8(edi + 0x15);
    const p = muzzleOffset(g, ebp, edi, muzzle(g, ebp, edi)); // FUN_0005872b, FUN_000587ef
    const cx = (m.u16(S(0x11deb8) + f * 4) + p.ax) & 0xffff;
    const dx = (m.u16(S(0x11deba) + f * 4) + p.bx) & 0xffff;
    const size = m.u8(ebp + 0x76);
    createBeam(g, ebp, p.ax, p.bx, cx, dx, size); // FUN_0005968b (PUSHAD / POPAD around both calls)
    createBeam(g, ebp, p.ax, p.bx, cx, dx, size);
    if (m.u8(ebp + 0x8e) & 0x80) m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xfd);
    else m.w8(ebp + 0x8e, (m.u8(ebp + 0x8e) - 1) & 0xff);
  }
  const rec = m.u32(ebp + 0x28);
  if (rec === 0x2084) return;
  if (rec < S(0x17c0d8)) { g.unsupported(0x2593b, 'state 0x3c with a target that is no building record'); return; }
  if (m.u16(rec + 0x1a) === m.u16(rec + 0x1c)) {
    cover('state3c:orderEnd');
    orderAtOwnPlace(g, ebp, g.d(0xf3f84)); // FUN_00057379
    m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
  }
}

// FUN_0001fd68 (AL = the direction offset): the nearest enemy unit in that direction (FUN_00077515) that is in range of the vehicle
// (the point + (0xc, 8), FUN_0005885a), a live enemy (FUN_0009a349) and not held by the computer player (FUN_0009c35e): its index, else 0xff
function portTarget(g, ebp, al) {
  const m = g.m;
  const r = findEnemyUnit(g, ebp, al);
  if (r.dh === 0xff) return 0xff;
  const e = UNITS + ((0xb8 * r.dh) & 0xffff);
  const sx = g.w(0xf3e93), sy = g.w(0xf3e95);
  g.setw(0xf3e93, (m.u16(e + 0x2c) + 0xc) & 0xffff);
  g.setw(0xf3e95, (m.u16(e + 0x2e) + 8) & 0xffff);
  const out = beyondRange(g, ebp);
  g.setw(0xf3e95, sy);
  g.setw(0xf3e93, sx);
  if (out) return 0xff;
  if (!isLiveEnemy(g, ebp, r.dh)) return 0xff;
  if (cpuHold(g, ebp)) return 0xff;
  return r.dh;
}

// FUN_0001f5c1 (EBP = the vehicle): when reloaded (+0x78 = 0) the four ports look for targets (AL = 2, -2, 0, 4: 0x1fd0c .. 0x1fd51); if
// any has one, the reload is (0x64 - +0x75) * 1.5 and each crew member in turn tries the ports (12 tries at most) until one fires
function crewFire(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x78) !== 0) return;
  g.setb(0x11db65, portTarget(g, ebp, 2));
  g.setb(0x11db66, portTarget(g, ebp, 0xfe));
  g.setb(0x11db67, portTarget(g, ebp, 0));
  g.setb(0x11db68, portTarget(g, ebp, 4));
  if ((g.b(0x11db65) & g.b(0x11db66) & g.b(0x11db67) & g.b(0x11db68)) === 0xff) return;
  cover('crewFire');
  const dl = (0x64 - m.u8(ebp + 0x75)) & 0xff;
  m.w8(ebp + 0x78, dl);
  const half = dl >> 1;
  const sum = (m.u8(ebp + 0x78) + half) & 0xff;
  m.w8(ebp + 0x78, sum & 0x80 ? half : sum); // ADD; JNS keeps the sum, else the half
  const grp = GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  let left = m.u8(grp + 0x12);
  g.setb(0x1c544b, 0);
  let ch = 0;
  for (let cl = 0; cl < 0x15; cl++) {
    const slot = m.u8(grp + 0x13 + cl);
    if (slot === 0xff) continue;
    const member = UNITS + ((0xb8 * slot) & 0xffff);
    m.w8(member + 0xb0, (m.u8(member + 0xb0) + 1) & 0xf);
    // the crew member's gun-port rotation counter: the 0xf variant (+0x8b) stops after ten
    if (!(m.u8(ebp + 0x8b) === 0xf && m.s8(member + 0xb0) >= 0xa)) {
      for (;;) {
        const before = ch;
        if (crewShot(g, ebp, g.b(0x1c544b))) ch = (ch + 1) & 0xff;
        g.setb(0x1c544b, (g.b(0x1c544b) + 1) & 0xff);
        if (g.b(0x1c544b) === 0xc) break;
        if (before !== ch) break;
      }
    }
    if (g.b(0x1c544b) === 0xc) return;
    left = (left - 1) & 0xff;
    if (left === 0) return;
  }
}

// FUN_0001f7c7 (CL = the port try 0..11, port = CL mod 4): returns true when a shot was fired through FUN_0001fb44 (the original's INC CH).
// In the burst (the vehicle's own fire, [0x11de37]) the ports are not asked for targets: variants 3 and 0xf shoot from the vehicle's
// position at the burst target ([0x11dd2e] / [0x11dd32]), others as the crew
// `ebxHigh`: the high word of EBX at the shot (FUN_0005a611 stores the whole EBX in [0x1ee5a0]): after the crew's target search
// the group pointer's, in the burst (FUN_0001f6b8 entered with EBX = MOVZX DX at 0x57720) 0
function crewShot(g, ebp, cl, ebxHigh = (g.d(0xf3f84) & 0xffff0000) >>> 0) {
  const m = g.m;
  const p = PORT[cl & 3];
  if (!p) return false;
  const [byteAddr, table] = p;
  const burst = g.b(0x11de37) !== 0;
  if (!burst && g.b(byteAddr) === 0xff) return false;
  const facing = m.u8(ebp + 0x39);
  const base = table + facing * 12 + (cl >> 2) * 4;
  const ax = (g.w(base) - 6 + m.u16(ebp + 0x2c)) & 0xffff;
  const bx = (g.w(base + 2) - 6 + m.u16(ebp + 0x2e)) & 0xffff;
  if (burst) {
    const k = m.u8(ebp + 0x8b);
    if (k === 3) { burstMissile(g, ebp); return false; }
    if (k === 0xf) { burstShot(g, ebp); return false; }
  }
  const esi = UNITS + ((0xb8 * g.b(byteAddr)) & 0xffff); // MUL byte: 16-bit
  crewBullet(g, ebp, ax, bx, esi, ebxHigh);
  return true;
}

// 0x1fa68 (burst, variant 3): the sample 0x1b once per pass near the view, the missile (FUN_00059561, sample 0x1d) from the vehicle's
// position to the burst target
function burstMissile(g, ebp) {
  const m = g.m;
  const ax = m.u16(ebp + 0x2c), bx = m.u16(ebp + 0x2e);
  g.setb(0x11db69, m.u8(ebp + 0x39));
  if (nearView(g, ax, bx) && g.b(0x107dc9) === 0) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x1b));
    g.setb(0x107dc9, 1);
  }
  const edi = m.u32(ebp + 8);
  m.w8(edi + 6, m.u8(ebp + 0x63));
  m.w8(edi + 5, m.u8(edi + 0x27));
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  g.setb(0x138d9f, 0x1d);
  createMissile(g, ebp, ax, bx, g.d(0x11dd2e), g.d(0x11dd32), m.u8(ebp + 0x76));
}

// 0x1fafe (burst, variant 0xf): the shot (FUN_00059729) from the vehicle's position to the burst target
function burstShot(g, ebp) {
  const m = g.m;
  const ax = m.u16(ebp + 0x2c), bx = m.u16(ebp + 0x2e);
  g.setb(0x11db69, m.u8(ebp + 0x39));
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  createShot(g, ebp, ax, bx, g.d(0x11dd2e), g.d(0x11dd32), m.u8(ebp + 0x76));
}

// FUN_0001fb44 (AX / BX = the muzzle, ESI = the target unit): the sound (variant 0x10: sample 0x2b; others the rifle sample 0x1b once
// per pass), the aim at the target (FUN_0007426e, +0x46 kept), the stat record's +6 / +5 = +0x63 / +0x27, then by variant 3 a missile
// (sample 0x1d), 0xf a shot offset by the table 0x11dd0a [facing], others a bullet (variant 0x10: [0x138d9d] = 1, the point
// 7 pixels up left); the facing is put back
function crewBullet(g, ebp, ax, bx, esi, ebxHigh) {
  const m = g.m;
  g.setb(0x11db69, m.u8(ebp + 0x39));
  if (nearView(g, ax, bx)) {
    if (m.u8(ebp + 0x8b) === 0x10) {
      g.setb(0x134471, 0xff);
      if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x2b));
    } else if (g.b(0x107dc9) === 0) {
      g.setb(0x134471, 0xff);
      if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x1b));
      g.setb(0x107dc9, 1);
    }
  }
  const w46 = m.u16(ebp + 0x46);
  aim(g, ebp, esi); // FUN_0007426e
  m.w16(ebp + 0x46, w46);
  const cx = (m.u16(ebp + 0x42) + 8), dx = (m.u16(ebp + 0x44) + 8);
  const dmg = m.u8(ebp + 0x76);
  const edi = m.u32(ebp + 8);
  m.w8(edi + 6, m.u8(ebp + 0x63));
  m.w8(edi + 5, m.u8(edi + 0x27));
  const k = m.u8(ebp + 0x8b);
  if (k === 3) {
    g.setw(0xf3e93, ax);
    g.setw(0xf3e95, bx);
    g.setb(0x138d9f, 0x1d);
    createMissile(g, ebp, ax, bx, cx, dx, dmg);
  } else if (k === 0xf) {
    const f = g.b(0x11db69);
    g.setw(0xf3e93, ax);
    g.setw(0xf3e95, bx);
    g.setw(0xf3e93, (g.w(0xf3e93) + g.w(0x11dd0a + f * 4)) & 0xffff);
    g.setw(0xf3e95, (g.w(0xf3e95) + g.w(0x11dd0c + f * 4)) & 0xffff);
    createShot(g, ebp, g.w(0xf3e93), g.w(0xf3e95), cx, dx, dmg);
  } else {
    let x = ax, y = bx;
    if (k === 0x10) { g.setb(0x138d9d, 1); x = (x - 7) & 0xffff; y = (y - 7) & 0xffff; }
    g.setd(0x138d44, 0);
    // EBX keeps the high word the port search left in it (FUN_00077515 loads the group pointer [0xf3f84]): FUN_0005a611 stores the whole EBX in [0x1ee5a0]
    createBullet(g, ebp, x, (ebxHigh | y) >>> 0, cx, dx, dmg); // FUN_0005a611
    g.setb(0x138d9d, 0);
    const rec = g.d(0x138d44);
    if (rec !== 0) m.w8(rec + 0xb, (m.u8(rec + 0xb) + 1) & 0xff);
  }
  m.w8(ebp + 0x39, g.b(0x11db69));
}

// FUN_0001f6b8 (EAX / EBX = the target point): the vehicle's own fire as a burst of its crew: the facing offset to the target (0..4 quarter
// turns, [0x11de36]), then every listed member of the group once at a random point of 16 x 16 around the target (not variant 0xf members
// with the counter +0xb0 >= 4); the reload is 0x64 - the stat record's +0x20
export function tankBurst(g, ebp, ax, bx) {
  const m = g.m;
  cover('tankBurst');
  if (m.u8(ebp + 0x78) !== 0) return;
  g.setd(0x11dd2e, ax >>> 0);
  g.setd(0x11dd32, bx >>> 0);
  let al = directionTo((m.u16(ebp + 0x2c) + 0x10) & 0xffff, (m.u16(ebp + 0x2e) + 0x10) & 0xffff, ax & 0xffff, bx & 0xffff);
  let cl = 4;
  g.setb(0x11de36, 0);
  let ah = m.u8(ebp + 0x39);
  for (;;) {
    if (al === ah) break;
    ah = (ah - 1) & 7;
    if (al === ah) break;
    ah = (ah + 2) & 7;
    if (al === ah) break;
    ah = (ah + 2) & 7;
    g.setb(0x11de36, (g.b(0x11de36) + 1) & 0xff);
    if (--cl === 0) break;
  }
  g.setb(0x11de37, 1);
  cl = g.b(0x11de36);
  const grp = GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  let n = m.u8(grp + 0x12);
  for (let slot = grp + 0x13; ; slot++) {
    const member = UNITS + ((0xb8 * m.u8(slot)) & 0xffff);
    m.w8(member + 0xb0, (m.u8(member + 0xb0) + 1) & 0xf);
    if (!(m.u8(ebp + 0x8b) === 0xf && m.s8(member + 0xb0) >= 4)) {
      const x0 = g.d(0x11dd2e), y0 = g.d(0x11dd32);
      g.setd(0x11dd2e, (x0 + ((rand(g, 0x1f77a) & 0xf) - 8)) >>> 0);
      g.setd(0x11dd32, (y0 + ((rand(g, 0x1f78b) & 0xf) - 8)) >>> 0);
      crewShot(g, ebp, 0, 0);
      g.setd(0x11dd32, y0);
      g.setd(0x11dd2e, x0);
    }
    n = (n - 1) & 0xff;
    if (n === 0) break;
  }
  g.setb(0x11de37, 0);
  m.w8(ebp + 0x78, (0x64 - m.u8(m.u32(ebp + 8) + 0x20)) & 0xff);
}
