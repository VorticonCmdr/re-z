// Soldiers firing: the fire state 0x14 (FUN_00075884), the rifle shot FUN_00075910 (shot
// sound, aim spread FUN_00063764, bullet creation FUN_0005a611). Static addresses in comments;
// untranslated branches stop with g.unsupported.
import { S } from '../memory.js';
import { rand } from '../core.js';
import { stopUnit } from './orders.js';
import { playSample, panToScreenX, nearView } from './sound.js';
import { targetReaction } from './engage.js';
import { takeGroupOrder } from './states.js';
import { createMissile, angleTo } from './projectiles.js';
import { shotKind0xf, shotKind0x10 } from './soldierfire.js';

const UNIT0 = 0x162e54;
const s16 = (v) => (v << 16) >> 16;
const s8 = (v) => (v << 24) >> 24;

// FUN_00075884, state 0x14 (set by the group fire order 0x7a95f): +0x3c counts the frame
// time (3 passes per frame); frame +0x32 4 is the shot, held at 3 while the reload counter
// +0x78 runs; after frame 4 the unit stands (FUN_000775fd). The shot reloads +0x78 = 0x64 -
// +0x75.
export function stateFire(g, ebp) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (c !== 0) return;
  m.w8(ebp + 0x3c, 3);
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  if (f > 4) { stopUnit(g, ebp); return; }
  if (f !== 4) return;
  if (m.u8(ebp + 0x78) !== 0) { m.w8(ebp + 0x32, f - 1); return; }
  const k = m.u8(ebp + 0x79);
  if (k === 0xf) shotKind0xf(g, ebp); // FUN_00075980 (soldierfire.js)
  else if (k === 0x10) shotKind0x10(g, ebp); // FUN_00075abe
  else rifleShot(g, ebp);
  m.w8(ebp + 0x78, (0x64 - m.u8(ebp + 0x75)) & 0xff);
}

// FUN_000759ec, state 0x15 (rocket soldiers, +0x79 = 3, set by the group fire order 0x7a8a6):
// +0x3c counts down; when it runs out the frame +0x32 advances: frame 2 waits 2 more passes,
// beyond 2 the unit takes the group order (FUN_0007b659) and stands (FUN_000775fd); frames
// below 2 fire when reloaded (+0x78 = 0: FUN_00075b38; the reload +0x78 = 0x64 - +0x75 is
// stored twice), else the frame is held
export function stateRocket(g, ebp) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (!(c & 0x80)) return;
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  if (f === 2) { m.w8(ebp + 0x3c, 2); return; }
  if (s8(f) > 2) {
    takeGroupOrder(g, ebp);
    stopUnit(g, ebp);
    return;
  }
  m.w8(ebp + 0x3c, 0);
  if (m.u8(ebp + 0x78) !== 0) { m.w8(ebp + 0x32, (f - 1) & 0xff); return; }
  rocketShot(g, ebp);
  m.w8(ebp + 0x78, (0x64 - m.u8(ebp + 0x75)) & 0xff);
}

// FUN_00075b38: a missile (FUN_00059561, kind [0xf3e93] = 0, sample 0x1d) from the position +
// the launcher table 0x13ad10 [+0x39] to +0x68/+0x6a, size +0x76
function rocketShot(g, ebp) {
  const m = g.m;
  g.setb(0xff302, m.u8(ebp + 0x76));
  const f = m.u8(ebp + 0x39);
  const ax = (m.u16(ebp + 0x2c) + m.u16(S(0x13ad10) + f * 4)) & 0xffff;
  const bx = (m.u16(ebp + 0x2e) + m.u16(S(0x13ad12) + f * 4)) & 0xffff;
  g.setw(0xf3e93, 0);
  g.setb(0x138d9f, 0x1d);
  createMissile(g, ebp, ax, bx, m.u16(ebp + 0x68), m.u16(ebp + 0x6a), g.b(0xff302));
  m.w8(ebp + 0x78, (0x64 - m.u8(ebp + 0x75)) & 0xff);
}

// FUN_00075910: shot sound (sample 0x1b, once per pass: [0x107dc9], cleared by the loop
// head) when the shooter is near the view, then a bullet from the shooter (+2, +2) to the
// target +0x68/+0x6a moved by the aim spread (EDI = 1), damage byte +0x76
function rifleShot(g, ebp) {
  const m = g.m;
  const x = m.u16(ebp + 0x2c), y = m.u16(ebp + 0x2e);
  if (nearView(g, x, y) && g.b(0x107dc9) === 0) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x1b));
    g.setb(0x107dc9, 1);
    panToScreenX(g, g.b(0x134471));
  }
  const [cx, dx] = aimSpread(g, ebp, x, y, m.u16(ebp + 0x68), m.u16(ebp + 0x6a), 1);
  createBullet(g, ebp, x + 2, y + 2, cx, dx, m.u8(ebp + 0x76));
}

// FUN_000600ce: distance byte [[0xf4028] + min(((x0-x1)>>3)^2 + ((y0-y1)>>3)^2, 0x3ff)]
// (16-bit squares of the low words, 32-bit signed sum)
export function distanceByte(g, x0, y0, x1, y1) {
  const sq = (a, b) => {
    const v = s16(((a - b) >> 3) & 0xffff);
    return (v * v) | 0;
  };
  let ecx = (sq(x0, x1) + sq(y0, y1)) | 0;
  if (!(ecx < 0x400)) ecx = 0x3ff;
  return g.m.u8((ecx + g.d(0xf4028)) >>> 0);
}

// FUN_00063764: aim spread. Within distance byte 6 the target is exact; else the offset is
// a random direction (word tables [0xf4038] + (rand & 0x3fe), +0x100) scaled by
// rand / (0xffff / DI) (16-bit DIVs; DI = 0 counts as 1), >> 10. Two RNG calls.
export function aimSpread(g, ebp, ax, bx, cx, dx, di) {
  if (distanceByte(g, ax, bx, cx, dx) <= 6) return [cx, dx];
  let c = di & 0xffff;
  if (c === 0) c = 1;
  c = Math.floor(0xffff / c);
  if (c === 0) c = 1;
  const b = Math.floor(rand(g, 0x637ba) / c) & 0xffff;
  const esi = ((rand(g, 0x637c8) & 0x3fe) + g.d(0xf4038)) >>> 0;
  const m = g.m;
  const ofs = (w) => ((s16(w) * s16(b)) >> 10) & 0xffff;
  const ddi = ofs(m.u16(esi));
  const dsi = ofs(m.u16(esi + 0x100));
  return [(cx + ddi) & 0xffff, (dx + dsi) & 0xffff];
}

// FUN_00078dfc with [0xf404c] = 0x139673: the first active unit (not in state 0x12, no +0x87
// bit 4) whose position lies in the box (x-0xe..x-2, y-0xe..y-2) moved by its type's
// offsets (FUN_00078f25); signed 16-bit compares
function unitAtPoint(g, ax, bx) {
  const m = g.m;
  g.setd(0xf404c, S(0x139673));
  const x0 = (ax - 0xe) & 0xffff, y0 = (bx - 0xe) & 0xffff;
  const x1 = (ax - 2) & 0xffff, y1 = (bx - 2) & 0xffff;
  let ebp = S(UNIT0);
  for (let n = 0xf0; n > 0; n--, ebp += 0xb8) {
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    if (m.u8(ebp + 0x35) === 0x12) continue;
    if (m.u8(ebp + 0x87) & 0x10) continue;
    let a = x0, b = y0, si = x1, di = y1;
    if (m.u8(ebp + 0x30) !== 0xff) {
      const k = (g.d(0xf404c) + ((m.u8(S(0x1394e8) + m.u8(ebp + 0x30)) << 2) & 0xff)) >>> 0;
      a = (a + s8(m.u8(k))) & 0xffff;
      b = (b + s8(m.u8(k + 1))) & 0xffff;
      si = (si + s8(m.u8(k + 2))) & 0xffff;
      di = (di + s8(m.u8(k + 3))) & 0xffff;
    }
    const ux = m.s16(ebp + 0x2c), uy = m.s16(ebp + 0x2e);
    if (s16(a) > ux || s16(si) < ux || s16(b) > uy || s16(di) < uy) continue;
    return ebp;
  }
  return null;
}

// FUN_0005a611: a bullet from (eax, ebx) to (ecx, edx) with damage/speed byte esi; none for
// a zero-length shot or esi = 0. FUN_0005a66c first warns an enemy unit standing at the
// target (FUN_00074020, src/game/subsys/engage.js). Returns the bullet record or null (CF).
export function createBullet(g, ebp, eax, ebx, ecx, edx, esi) {
  const m = g.m;
  if (eax === ecx && ebx === edx) return null;
  if (esi === 0) return null;
  g.setd(0x1ee59c, eax);
  g.setd(0x1ee5a0, ebx);
  g.setd(0x1ee5a4, ecx);
  g.setd(0x1ee5a8, edx);
  // FUN_0005a66c
  const t = unitAtPoint(g, ecx, edx);
  if (t && (m.u8(t + 0x31) & 3) !== (m.u8(ebp + 0x31) & 3)) {
    g.setb(0xfe980, Math.floor((ebp - S(UNIT0)) / 0xb8));
    targetReaction(g, ebp, t); // FUN_00074020
  }
  g.setd(0xf40c0, m.u32(ebp + 0x10));
  // FUN_0005a6e5
  g.setd(0xf4154, ebp);
  g.setb(0xf3e93, ((m.u8(ebp + 0x62) & 3) << 4) | (m.u8(ebp + 0x31) & 3));
  let rec = S(0x17fd54); // FUN_0005a6b1: first free bullet
  let n = 0xc8;
  for (; n > 0; n--, rec += 0x1c) if (m.u16(rec) === 0xffff) break;
  if (n === 0) return null;
  g.setd(0x138d44, rec);
  m.w8(rec + 0xc, esi);
  m.w16(rec, eax);
  m.w16(rec + 2, ebx);
  m.w16(rec + 6, eax);
  m.w16(rec + 8, ebx);
  m.w8(rec + 0xa, m.u8(ebp + 0x63));
  m.w8(rec + 0xb, m.u8(ebp + 0x71));
  m.w8(rec + 0x1a, 0);
  m.w8(rec + 0x19, 0);
  if (g.b(0x138d9d) !== 0) {
    // 0x5a74a: the angle of the saved shot (FUN_00012131) in 1/256 turns, +0x1a = 1 (rotated draw)
    const a = angleTo(g.d(0x1ee59c) & 0xffff, g.d(0x1ee5a0) & 0xffff, g.d(0x1ee5a4) & 0xffff, g.d(0x1ee5a8) & 0xffff);
    m.w8(rec + 0x18, Math.floor(((a << 8) >>> 0) / 0x168) & 0xff);
    m.w8(rec + 0x1a, 1);
  }
  m.w8(rec + 4, g.b(0xf3e93));
  m.w8(rec + 0xd, g.b(0xfe980));
  let ax = (ecx - eax) & 0xffff;
  const left = s16(ecx) <= s16(eax); // SUB AX,SI; JLE (signed 16-bit compare)
  if (left) ax = (-ax) & 0xffff;
  let bx = (edx - ebx) & 0xffff;
  let dl = 1;
  if (bx & 0x8000) { bx = (-bx) & 0xffff; dl = 0xff; }
  m.w8(rec + 0xe, dl);
  const kind = left ? 4 : 0;
  if (ax >= bx) {
    m.w16(rec + 0x10, ax);
    m.w16(rec + 0x12, ax);
    m.w16(rec + 0x14, s16(ax) >> 1);
    m.w16(rec + 0x16, bx);
    m.w8(rec + 0xf, kind);
  } else {
    m.w16(rec + 0x10, bx);
    m.w16(rec + 0x12, bx);
    m.w16(rec + 0x14, s16(bx) >> 1);
    m.w16(rec + 0x16, ax);
    m.w8(rec + 0xf, kind + 2);
  }
  // 0x5a655: height = table 0x10714b [class of the shooter's cell [+0x10]] + 1
  const cls = m.u8(g.d(0xf40c0)) & 0x7f;
  m.w8(rec + 5, m.u8(S(0x10714b) + cls) + 1);
  return rec;
}
