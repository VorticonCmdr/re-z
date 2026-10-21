// Fire of the soldier kinds +0x79 = 0xf and 0x10: their fire states 0x49 (FUN_00075a2e) and
// 0x4a (FUN_00075a76), the shots FUN_00075980 (0xf: sample 0x1b, FUN_000603bb) and
// FUN_00075abe (0x10: sample 0x2b, a rifle bullet with its angle), also called by state 0x14
// (combat.js stateFire). Static addresses in comments; untranslated branches stop with
// g.unsupported. [static]
import { S } from '../memory.js';
import { stopUnit } from './orders.js';
import { takeGroupOrder } from './states.js';
import { playSample, nearView } from './sound.js';
import { aim } from './engage.js';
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
