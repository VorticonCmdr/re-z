// Fire of the soldier kinds +0x79 = 0xf and 0x10: their fire states 0x49 (FUN_00075a2e) and
// 0x4a (FUN_00075a76), the shots FUN_00075980 (0xf: sample 0x1b, FUN_000603bb) and
// FUN_00075abe (0x10: sample 0x2b, a rifle bullet with its angle), also called by state 0x14
// (combat.js stateFire). Static addresses in comments; untranslated branches stop with
// g.unsupported. [static]
import { S } from '../memory.js';
import { stopUnit } from './orders.js';
import { takeGroupOrder } from './states.js';
import { playSample, nearView } from './sound.js';
import { aim, fireContinue, missStreak, walkToUnit, memberEngage, nearestMember, inWeaponRange } from './engage.js';
import { losUnitUnit } from './targeting.js';
import { cover } from '../cover.js';
import { aimSpread, createBullet } from './combat.js';
import { createShot } from './projectiles.js';

const UNITS = S(0x162e54);

// FUN_00075a2e (state 0x49, kind 0xf) / FUN_00075a76 (state 0x4a, kind 0x10): +0x3c counts down;
// frame +0x32 0 / 1 shoots when reloaded (+0x78 = 0; +0x46 = 0xffff first), else the frame is
// held; frame 2 waits 2 passes; beyond it the unit takes the group's order and stands
function soldierFire(g, ebp, shot) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (!(c & 0x80)) return;
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  if (f === 2) { m.w8(ebp + 0x3c, 2); return; }
  if (((f << 24) >> 24) > 2) {
    takeGroupOrder(g, ebp); // FUN_0007b659
    stopUnit(g, ebp); // FUN_000775fd
    return;
  }
  m.w8(ebp + 0x3c, 0);
  if (m.u8(ebp + 0x78) !== 0) { m.w8(ebp + 0x32, (f - 1) & 0xff); return; }
  m.w16(ebp + 0x46, 0xffff);
  m.w8(ebp + 0x3c, 0);
  shot(g, ebp);
  m.w8(ebp + 0x78, (0x64 - m.u8(ebp + 0x75)) & 0xff);
}

export const stateFire49 = (g, ebp) => soldierFire(g, ebp, shotKind0xf);
export const stateFire4a = (g, ebp) => soldierFire(g, ebp, shotKind0x10);

// FUN_00075980: the sample 0x1b once per pass near the view (no pan), the target spread
// (+0x42 / +0x44 = the aim point), then FUN_000603bb
export function shotKind0xf(g, ebp) {
  const m = g.m;
  const x = m.u16(ebp + 0x2c), y = m.u16(ebp + 0x2e);
  if (nearView(g, x, y) && g.b(0x107dc9) === 0) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x1b));
    g.setb(0x107dc9, 1);
  }
  const cx0 = m.u16(ebp + 0x68), dx0 = m.u16(ebp + 0x6a);
  m.w16(ebp + 0x42, cx0);
  m.w16(ebp + 0x44, dx0);
  aimSpread(g, ebp, x, y, cx0, dx0, 1); // FUN_00063764 (its result is not used: the two RNG calls)
  launcherShot(g, ebp); // PUSHAD ... CALL FUN_000603bb
}

// FUN_00075abe: the sample 0x2b near the view (no pan, no once-per-pass gate), the target spread,
// a bullet from (x + 2, y + 2) with its angle ([0x138d9d] = 1, [0x1396b5] = 1)
export function shotKind0x10(g, ebp) {
  const m = g.m;
  const x = m.u16(ebp + 0x2c), y = m.u16(ebp + 0x2e);
  if (nearView(g, x, y)) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x2b));
  }
  const [cx, dx] = aimSpread(g, ebp, x, y, m.u16(ebp + 0x68), m.u16(ebp + 0x6a), 1);
  g.setd(0x138d44, 0);
  g.setb(0x138d9d, 1);
  g.setb(0x1396b5, 1);
  createBullet(g, ebp, x + 2, y + 2, cx, dx, m.u8(ebp + 0x76)); // FUN_0005a611
  g.setb(0x1396b5, 0);
  g.setb(0x138d9d, 0);
}

// FUN_000603bb: a shot (FUN_00059729) from the muzzle offset (table 0x139370 by facing, minus 8)
// at the aimed unit (+0x46 holds its index, FUN_0007426e re-aims; +0x42 / +0x44 the point) or,
// for a position order, a point FUN_000751eb picks (not translated)
function launcherShot(g, ebp) {
  const m = g.m;
  g.setb(0xff302, m.u8(ebp + 0x76));
  const f = m.u8(ebp + 0x39);
  const ax = (m.u16(ebp + 0x2c) + m.u16(S(0x139370) + f * 4) - 8) & 0xffff;
  const bx = (m.u16(ebp + 0x2e) + m.u16(S(0x139372) + f * 4) - 8) & 0xffff;
  if (m.u16(ebp + 0x50) === 0xd80) { g.unsupported(0x60431, 'shot at a position (FUN_000751eb)'); return; }
  if (!(m.u8(ebp + 0x47) & 0x80)) {
    const w46 = m.u16(ebp + 0x46);
    aim(g, ebp, UNITS + ((0xb8 * (w46 & 0xff)) & 0xffff)); // FUN_0007426e
    m.w16(ebp + 0x46, w46);
  }
  const cx = m.u16(ebp + 0x42);
  const dx = (m.u16(ebp + 0x44) + 0xc) & 0xffff;
  g.setw(0xf3e93, 0);
  createShot(g, ebp, ax, bx, cx, dx, g.b(0xff302)); // FUN_00059729
}

const GROUPS = S(0x1857a4);
const unitAt = (i) => UNITS + ((0xb8 * (i & 0xff)) & 0xffff);
const indexOf = (u) => Math.floor(((u - UNITS) >>> 0) / 0xb8);

// FUN_00060307 (state 0x47's shot, kind 0x10): the sample 0x2b near the view (FUN_00082d00: no pan, no once-per-pass gate), the aim
// point re-taken at unit +0x46's low byte unless its high byte is negative (+0x46 kept), a bullet from (x + 8, y + 8) to the aim
// point +0x42 / +0x44 + 8 (damage +0x76, [0x138d9d] = [0x1396b5] = 1) whose +0xb counts up
function shotKind0x10b(g, ebp) {
  const m = g.m;
  const x = m.u16(ebp + 0x2c), y = m.u16(ebp + 0x2e);
  if (nearView(g, x, y)) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x2b));
  }
  const w46 = m.u16(ebp + 0x46);
  if (!(w46 & 0x8000)) {
    aim(g, ebp, unitAt(w46 & 0xff)); // FUN_0007426e
    m.w16(ebp + 0x46, w46);
  }
  g.setd(0x138d44, 0);
  g.setb(0x138d9d, 1);
  g.setb(0x1396b5, 1);
  createBullet(g, ebp, x + 8, y + 8, m.u16(ebp + 0x42) + 8, m.u16(ebp + 0x44) + 8, m.u8(ebp + 0x76)); // FUN_0005a611
  g.setb(0x1396b5, 0);
  g.setb(0x138d9d, 0);
  const rec = g.d(0x138d44);
  if (rec !== 0) m.w8(rec + 0xb, (m.u8(rec + 0xb) + 1) & 0xff);
}

// FUN_0007455d, state 0x47 (the kind 0x10 soldier engaged by FUN_00073e07): 3 passes per frame; frame 2 is the continuation (the same
// code as state 5's 0x74480: fireContinue); frame 1 is the shot when reloaded (reload 0x64 - +0x75), else the frame waits one pass
export function stateFire47(g, ebp) {
  cover('state47');
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (c !== 0) return;
  m.w8(ebp + 0x3c, 3);
  if (m.u8(ebp + 0x32) === 2) { fireContinue(g, ebp); return; }
  if (m.u8(ebp + 0x78) !== 0) { m.w8(ebp + 0x3c, 1); return; }
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  if (f !== 2) return;
  shotKind0x10b(g, ebp);
  m.w8(ebp + 0x78, (0x64 - m.u8(ebp + 0x75)) & 0xff);
}

// FUN_00074645, state 0x41 (the kind 0xf soldier engaged): one pass per frame; frame 2 is the shot (FUN_000603bb, reload 0x64 - +0x75,
// held while reloading); after it the frame cycle restarts at 1, every fourth cycle with a pause of (0x64 - +0x75) * 8 passes
// (0x7f at most); frame 0 then checks the order (a group order 0xfb becomes the attack order 5) and the target (0x746ee)
export function stateFlame41(g, ebp) {
  cover('state41');
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (!(c & 0x80)) return;
  m.w8(ebp + 0x3c, 1);
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  if (f < 2) return;
  if (f === 2) {
    if (m.u8(ebp + 0x78) !== 0) { m.w8(ebp + 0x32, (f - 1) & 0xff); return; } // 0x746ea
    m.w8(ebp + 0x3c, 0);
    launcherShot(g, ebp); // FUN_000603bb
    m.w8(ebp + 0x78, (0x64 - m.u8(ebp + 0x75)) & 0xff);
    m.w8(ebp + 0x3c, 1);
    return;
  }
  // 0x7467a
  m.w8(ebp + 0x3c, 1);
  m.w8(ebp + 0x32, 1);
  const k = (m.u8(ebp + 0x9c) + 1) & 3;
  m.w8(ebp + 0x9c, (m.u8(ebp + 0x9c) + 1) & 0xff & 3);
  if (k === 0) {
    let al = ((0x64 - m.u8(ebp + 0x75)) << 3) & 0xff;
    if (al & 0x80) al = 0x7f;
    m.w8(ebp + 0x3c, al);
  }
  m.w8(ebp + 0x32, 0);
  if (m.u8(ebp + 0x5a) === 0xfb) {
    if (m.u16(ebp + 0x50) === 0xd80) {
      // 0x746b8: FUN_000751eb at the position (+0x52 / +0x54): CF = it cannot shoot there
      g.unsupported(0x746b8, 'state 0x41 at a position target (FUN_000751eb)');
      return;
    }
    m.w8(ebp + 0x5a, (-m.u8(ebp + 0x5a)) & 0xff); // NEG: 0xfb -> 5
    return;
  }
  flameTarget(g, ebp);
}

// 0x746ee: the group's target: as fireContinue (0x74480) but a lost target, no nearest member or a target out of range only stands the unit
// (no regroup, no accuracy boost); the walk to a blocked target keeps +0x32 = 1
function flameTarget(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x32, 1);
  const ebx = g.d(0xf3f84);
  const stand = () => stopUnit(g, ebp); // 0x747a5: FUN_000775fd
  if (m.u8(ebx + 0x3b) === 0xff || m.u8(ebx + 0x3d) !== 0) { stand(); return; }
  let esi = unitAt(m.u8(ebx + 0x3b));
  if ((m.u8(ebp + 0x31) & 3) === (m.u8(esi + 0x31) & 3)) { stand(); return; }
  if (m.u8(ebp + 0x5c) !== 0) {
    const t = nearestMember(g, ebp, GROUPS + ((0x48 * m.u8(esi + 0x5d)) & 0xffff)); // FUN_000636af
    if (t === null) { stand(); return; }
    esi = t;
    if (!inWeaponRange(g, ebp, esi)) { stand(); return; } // FUN_00028938 CF
    if (losUnitUnit(g, indexOf(esi), indexOf(ebp))) { // FUN_0006ca27 CF: blocked
      walkToUnit(g, ebp, esi); // FUN_000747ab
      return;
    }
  }
  if (missStreak(g, ebp, esi)) return; // FUN_0007453b
  if (m.u8(ebp + 0x9c) & 3) { m.w8(ebp + 0x32, 1); return; }
  const cl = m.u8(ebp + 0x3c);
  memberEngage(g, ebp, g.d(0xf3f84)); // FUN_000747ca
  m.w8(ebp + 0x3c, cl);
}
