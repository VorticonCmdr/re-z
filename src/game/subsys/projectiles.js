// Projectiles (grenades and shells): creation FUN_00059895 (record init FUN_00059a2e, angle
// FUN_00012131, arc table), the per-pass update do_projectiles 0x5896f -> FUN_0005898f (soldiers
// at the impact point duck FUN_00058d97, Bresenham steppers 0x59b58.., the arc height against
// the terrain, the rotated draw, units in the way dodge FUN_00058f24, the impact explosion and
// its extra blasts). Records: 50 of 0x2c bytes at 0x16db8c (+0 x, 0xffff = free, +2 y, +4
// steps left, +6/+8/+0xa Bresenham, +0xc/+0xe arc step countdown / reload, +0x10 arc table
// pointer, +0x14 sign, +0x15 stepper kind, +0x16/+0x17 speed, +0x18 angle, +0x19 blast size,
// +0x1a/+0x1c origin, +0x1e colour slot / team, +0x1f start height, +0x20 shooter, +0x21 kind
// flags, +0x22/+0x24 target, +0x26, +0x28 sector, +0x29 range, +0x2a).
// Static addresses in comments; untranslated branches stop with g.unsupported.
import { S } from '../memory.js';
import { rand } from '../core.js';
import { register } from '../pass.js';
import { unitsNearSector, mapCell, s16, s8 } from './fxcommon.js';
import { playSample, panToScreenX, nearView, setChannelVolume } from './sound.js';
import { explosion } from './blast.js';
import { Draw } from './draw.js';
import { idle62979 as duck } from './idle.js';
import { startMove } from './movement.js';
import { buildingAt } from './unitsprites.js';

const UNITS = S(0x162e54);
const GROUPS = S(0x1857a4);
const RECS = S(0x16db8c);
const w16 = (v) => v & 0xffff;
const unitAt = (i) => UNITS + ((0xb8 * (i & 0xff)) & 0xffff);
const sq16 = (a, b) => {
  const d = s16((a - b) & 0xffff);
  return (d * d) | 0;
};

// FUN_00012131: the angle of (cx, dx) seen from (ax, bx) in degrees (0 = up, 90 = right):
// float32 differences, their ratio through the C library's atan (0x9ef54), * 57.0 (the
// doubles at 0x1467ba..0x1467d2) and truncated (chop-mode FRNDINT 0x9de9e, FISTP), plus the
// quadrant base [approx: the ratio and atan in double instead of x87 extended precision]
export function angleTo(ax, bx, cx, dx) {
  const dxf = Math.fround((cx | 0) - (ax | 0));
  const dyf = Math.fround((dx | 0) - (bx | 0));
  if (dxf === 0) return (dx | 0) > (bx | 0) ? 0xb4 : 0;
  if (dyf === 0) return (cx | 0) > (ax | 0) ? 0x5a : 0x10e;
  const t = (v) => Math.trunc(Math.atan(v) * 57);
  if (dxf > 0) return dyf > 0 ? t(dyf / dxf) + 0x5a : t(-(dxf / dyf));
  return dyf > 0 ? t(-(dxf / dyf)) + 0xb4 : t(dyf / dxf) + 0x10e;
}

// FUN_00058938: the first free record (or null, CF)
function freeRecord(g) {
  let ebp = RECS;
  for (let n = 0x32; n > 0; n--, ebp += 0x2c) if (g.m.u16(ebp) === 0xffff) return ebp;
  return null;
}

// FUN_00059895 (EBP = the shooter): a projectile from (ax, bx) to (cx, dx), ESI = size;
// sample [0x138da1] (pan) near the shooter; the target's group (another group with units of
// accuracy) scatters (FUN_000597bf). Returns the record or null (CF).
export function createProjectile(g, ebp, ax, bx, cx, dx, esi) {
  const m = g.m;
  if (ax === cx && bx === dx) return null;
  if (esi === 0) return null;
  // FUN_000599c1: CLC
  scatterTarget(g, ebp, cx, dx); // FUN_000597bf
  g.setd(0xf40c0, m.u32(ebp + 0x10));
  if (nearView(g, ax, bx) && g.b(0x138da1) !== 0xff && g.b(0x13446b) !== 0) {
    const al = playSample(g, g.b(0x138da1));
    panToScreenX(g, al); // FUN_000456fe
    if (g.b(0x138da2) !== 0xff && (al & 0xff) !== 0xff) setChannelVolume(g, al, g.b(0x138da2)); // FUN_00022b87
  }
  const rec = initRecord(g, ebp, ax, bx, cx, dx, esi);
  if (rec === null) return null;
  m.w8(rec + 0x2a, 0);
  m.w8(rec + 0x21, 4);
  // the angle in 1/256 turns: (degrees << 8) / 360 (32-bit DIV)
  const a = angleTo(ax, bx, cx, dx);
  m.w8(rec + 0x18, Math.floor(((a << 8) >>> 0) / 0x168) & 0xff);
  // the arc: the distance byte of the 128-px cells picks one of 5 tables [0x138d58 + i * 4]
  const sqb = (p, q) => {
    const v = s16((s16((p - q) & 0xffff) >> 7) & 0xffff);
    return (v * v) & 0xffff;
  };
  let d = (sqb(ax, cx) + sqb(bx, dx)) & 0xffff;
  if (!(s16(d) < 0x400)) d = 0x3ff;
  let i = (m.u8((g.d(0xf4028) + d) >>> 0) - 1) | 0;
  if (i > 4) i = 4;
  let tbl = m.u32((S(0x138d58) + i * 4) >>> 0);
  const bl = m.u8(tbl);
  tbl = (tbl + 1) >>> 0;
  if (bl === 0) return g.divideError(0x59996, 'arc table divisor 0');
  const q = Math.floor(m.u16(rec + 4) / bl);
  if (q > 0xffff) return g.divideError(0x59996, 'arc DIV overflow');
  m.w16(rec + 0xc, q);
  m.w16(rec + 0xe, q);
  m.w32(rec + 0x10, tbl);
  m.w16(rec + 0x26, 0);
  m.w8(rec + 0x1f, (m.u8(S(0x10714b) + (m.u8(g.d(0xf40c0)) & 0x7f)) + 1) & 0xff);
  return rec;
}

// FUN_00059561 (EBP = the shooter): a missile from (ax, bx) to (cx, dx), ESI = size; sample
// [0x138d9f] near the shooter; kind by [0xf3e93]: 0x2a -> +0x21 = 0x15, 0x29 -> 0x25, else 3;
// +0x2a = 0, speed +0x17 = 0x10, angle FUN_00012131 into +0x18 (1/256 turns), no arc (+0xc,
// +0x10 = 0), start height from the shooter's cell. Returns the record or null (CF).
export function createMissile(g, ebp, ax, bx, cx, dx, esi) {
  const m = g.m;
  ax &= 0xffff; bx &= 0xffff; cx &= 0xffff; dx &= 0xffff;
  if (ax === cx && bx === dx) return null;
  if (esi === 0) return null;
  scatterTarget(g, ebp, cx, dx); // FUN_000597bf
  g.setd(0xf40c0, m.u32(ebp + 0x10));
  if (nearView(g, ax, bx) && g.b(0x138d9f) !== 0xff && g.b(0x13446b) !== 0) {
    const al = playSample(g, g.b(0x138d9f));
    panToScreenX(g, al); // FUN_000456fe
    if (g.b(0x138da2) !== 0xff && (al & 0xff) !== 0xff) setChannelVolume(g, al, g.b(0x138da2)); // FUN_00022b87
  }
  const rec = initRecord(g, ebp, ax, bx, cx, dx, esi);
  if (rec === null) return null;
  const k = g.w(0xf3e93);
  m.w8(rec + 0x21, k === 0x2a ? 0x15 : k === 0x29 ? 0x25 : 3);
  m.w8(rec + 0x2a, 0);
  m.w8(rec + 0x17, 0x10);
  const a = angleTo(ax, bx, cx, dx);
  m.w8(rec + 0x18, Math.floor(((a << 8) >>> 0) / 0x168) & 0xff);
  m.w16(rec + 0xc, 0);
  m.w32(rec + 0x10, 0);
  m.w16(rec + 0x26, 0);
  m.w8(rec + 0x1f, (m.u8(S(0x10714b) + (m.u8(g.d(0xf40c0)) & 0x7f)) + 1) & 0xff);
  return rec;
}

// FUN_0005968b (EBP = the shooter, type 0x26): as createShot (no launch sample, the target scatters, FUN_00082d00 for its side effect)
// with the record kind +0x21 = 0x42, +0x2a = 0, speed +0x17 = 0x10 and the angle in 1/256 turns minus 0x40 (a quarter turn) in +0x18.
// Returns the record or null (CF).
export function createBeam(g, ebp, ax, bx, cx, dx, esi) {
  const m = g.m;
  ax &= 0xffff; bx &= 0xffff; cx &= 0xffff; dx &= 0xffff;
  if (ax === cx && bx === dx) return null;
  if (esi === 0) return null;
  scatterTarget(g, ebp, cx, dx); // FUN_000597bf
  g.setd(0xf40c0, m.u32(ebp + 0x10));
  nearView(g, ax, bx); // FUN_00082d00 (CF unused)
  const rec = initRecord(g, ebp, ax, bx, cx, dx, esi);
  if (rec === null) return null;
  m.w8(rec + 0x21, 0x42);
  m.w8(rec + 0x2a, 0);
  m.w8(rec + 0x17, 0x10);
  const a = angleTo(ax, bx, cx, dx);
  m.w8(rec + 0x18, (Math.floor(((a << 8) >>> 0) / 0x168) - 0x40) & 0xff);
  m.w16(rec + 0xc, 0);
  m.w32(rec + 0x10, 0);
  m.w16(rec + 0x26, 0);
  m.w8(rec + 0x1f, (m.u8(S(0x10714b) + (m.u8(g.d(0xf40c0)) & 0x7f)) + 1) & 0xff);
  return rec;
}

// FUN_00059729 (EBP = the shooter): as createMissile without the launch sample: the shooter's
// target scatters (FUN_000597bf), FUN_00082d00 runs for its side effect (the screen x
// 0x13c96e), record kind +0x21 = 2, +0x2a = 1. Used by FUN_000603bb (state 0x14 / 0x49 shots of
// +0x79 = 0xf units). Returns the record or null (CF).
export function createShot(g, ebp, ax, bx, cx, dx, esi) {
  const m = g.m;
  ax &= 0xffff; bx &= 0xffff; cx &= 0xffff; dx &= 0xffff;
  if (ax === cx && bx === dx) return null;
  if (esi === 0) return null;
  scatterTarget(g, ebp, cx, dx); // FUN_000597bf
  g.setd(0xf40c0, m.u32(ebp + 0x10));
  nearView(g, ax, bx); // FUN_00082d00 (CF unused)
  const rec = initRecord(g, ebp, ax, bx, cx, dx, esi);
  if (rec === null) return null;
  m.w8(rec + 0x21, 2);
  m.w8(rec + 0x2a, 1);
  m.w8(rec + 0x17, 0x10);
  const a = angleTo(ax, bx, cx, dx);
  m.w8(rec + 0x18, Math.floor(((a << 8) >>> 0) / 0x168) & 0xff);
  m.w16(rec + 0xc, 0);
  m.w32(rec + 0x10, 0);
  m.w16(rec + 0x26, 0);
  m.w8(rec + 0x1f, (m.u8(S(0x10714b) + (m.u8(g.d(0xf40c0)) & 0x7f)) + 1) & 0xff);
  return rec;
}

// FUN_000597bf: the unit at the target point (FUN_00078dfc, box table 0x139673), a soldier of
// another group with accuracy and no hold: its group scatters once (FUN_00059826 while +0x3f
// is 0), +0x3f = 0x44, +9 bit 0 cleared
function scatterTarget(g, shooter, cx, dx) {
  const m = g.m;
  const u = unitAtPointBox(g, cx, dx);
  if (u === null) return;
  const k = m.u8(u + 0x79);
  if (k === 2 || k === 1) return;
  if (m.u8(u + 2) === 0) return;
  if (m.u8(u + 0x5c) === 0) return;
  if (m.u8(u + 0x5d) === m.u8(shooter + 0x5d)) return;
  const grp = GROUPS + ((0x48 * m.u8(u + 0x5d)) & 0xffff);
  if (m.u8(grp + 0x3d) !== 0) return;
  if (m.u8(grp + 0x3f) === 0) scatter(g, grp);
  m.w8(grp + 0x3f, 0x44);
  m.w8(grp + 9, m.u8(grp + 9) & 0xfe);
}

// FUN_00059826: every member walks to a random point around itself ((rand & 0x70) - 0x38) *
// accuracy >> 8 per axis, [0xf3f84] = the group meanwhile
function scatter(g, grp) {
  const m = g.m;
  const saved = g.d(0xf3f84);
  g.setd(0xf3f84, grp);
  for (let i = 0; i < 0x15; i++) {
    const idx = m.u8(grp + 0x13 + i);
    if (idx === 0xff) continue;
    const ebp = unitAt(idx);
    const cx = m.u16(ebp + 0x2c), dx = m.u16(ebp + 0x2e);
    const off = (ret) => {
      const r = ((rand(g, ret) & 0x70) - 0x38) | 0;
      const p = s16((s8(r & 0xff) * s8(m.u8(ebp + 2))) & 0xffff); // IMUL byte: AX; CWDE
      return p >> 8;
    };
    const by = (dx + off(0x5985a)) | 0;
    const ax = (cx + off(0x5986f)) | 0;
    m.w8(ebp + 0x89, 2); // FUN_00079fe6
    startMove(g, ebp, ax & 0xffff, by & 0xffff); // FUN_0007a04e
  }
  g.setd(0xf3f84, saved);
}

// FUN_00078dfc with [0xf404c] = 0x139673 (as combat.js unitAtPoint)
function unitAtPointBox(g, ax, bx) {
  const m = g.m;
  g.setd(0xf404c, S(0x139673));
  const x0 = (ax - 0xe) & 0xffff, y0 = (bx - 0xe) & 0xffff;
  const x1 = (ax - 2) & 0xffff, y1 = (bx - 2) & 0xffff;
  let ebp = UNITS;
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

// FUN_00059a2e (EBP = the shooter): a free record from (ax, bx) to (cx, dx); kind from
// [0x138d9b] = (+0x62 & 3) << 4 | team; range CL / blast CH: soldiers and type 0x20 +0x71 and
// [0xf3f47] (+0x63 for non-soldiers), others the stat record's +5 / +6; Bresenham set-up
function initRecord(g, ebp, ax, bx, cx, dx, esi) {
  const m = g.m;
  g.setb(0x138d9b, ((m.u8(ebp + 0x62) & 3) << 4) | (m.u8(ebp + 0x31) & 3));
  let cl, ch;
  const t = m.u8(ebp + 0x30);
  if (t === 0x20 || t === 4) {
    ch = m.u8(ebp + 0x79) === 0 ? g.b(0xf3f47) : m.u8(ebp + 0x63);
    cl = m.u8(ebp + 0x71);
  } else {
    const edi = m.u32(ebp + 8);
    cl = m.u8(edi + 5);
    ch = m.u8(edi + 6);
  }
  const rec = freeRecord(g); // FUN_00058938
  if (rec === null) return null;
  const dl = esi & 0xff;
  m.w16(rec + 0x22, cx);
  m.w16(rec + 0x24, dx);
  m.w8(rec + 0x10, 0);
  m.w8(rec + 0x17, dl);
  m.w8(rec + 0x16, dl);
  m.w16(rec, ax);
  m.w16(rec + 2, bx);
  m.w16(rec + 0x1a, ax);
  m.w16(rec + 0x1c, bx);
  m.w8(rec + 0x19, ch);
  m.w8(rec + 0x29, cl);
  m.w8(rec + 0x1e, g.b(0x138d9b));
  m.w8(rec + 0x20, g.b(0xfe980));
  let dxa = (cx - ax) & 0xffff;
  const right = s16(cx) > s16(ax); // SUB AX,SI; JLE
  if (!right) dxa = (-dxa) & 0xffff;
  let dy = (dx - bx) & 0xffff;
  let sign = 1;
  if (dy & 0x8000) { dy = (-dy) & 0xffff; sign = 0xff; }
  m.w8(rec + 0x14, sign);
  const kind = right ? 0 : 4;
  if (dxa >= dy) { // CMP AX,BX; JC (unsigned)
    m.w16(rec + 4, dxa);
    m.w16(rec + 6, dxa);
    m.w16(rec + 8, s16(dxa) >> 1);
    m.w16(rec + 0xa, dy);
    m.w8(rec + 0x15, kind);
  } else {
    m.w16(rec + 4, dy);
    m.w16(rec + 6, dy);
    m.w16(rec + 8, s16(dy) >> 1);
    m.w16(rec + 0xa, dxa);
    m.w8(rec + 0x15, kind + 2);
  }
  return rec;
}

// n steps of the Bresenham body (d = d - si; a negative result (bit 15) is a carry and adds w6) from the 16-bit state d: the final d and the number of carries (n up to 2^32:
// the state sequence is periodic with a period of at most 65536 steps)
export function bresenhamN(d, si, w6, n) {
  const seen = new Int32Array(65536).fill(-1);
  const cum = [];
  let carries = 0;
  for (let k = 0; k < n; k++) {
    if (seen[d] >= 0 && cum !== null) {
      const start = seen[d], len = k - start, cyc = carries - cum[start];
      const full = Math.floor((n - k) / len);
      carries += full * cyc;
      for (let r = (n - k) % len; r > 0; r--) { d = (d - si) & 0xffff; if (d & 0x8000) { d = (d + w6) & 0xffff; carries++; } }
      return { d, carries };
    }
    seen[d] = k;
    cum[k] = carries;
    d = (d - si) & 0xffff;
    if (d & 0x8000) { d = (d + w6) & 0xffff; carries++; }
  }
  return { d, carries };
}

// 0x59b58 / 0x59bb8 / 0x59c18 / 0x59c78: up to the speed (+0x16, or +0x17 >> 4 when smaller)
// Bresenham steps of the position 0xf3dbb / 0xf3dbd; returns ZF (no steps left)
function step(g, ebp) {
  const m = g.m;
  const kind = m.u8(ebp + 0x15);
  if (kind & 1 || kind > 6) g.unsupported(0x589d2, `projectile stepper kind ${kind}`);
  let bx = g.w(0xf3dbb);
  const ax = s8(m.u8(ebp + 0x14));
  let cx = m.u16(ebp + 4);
  let dl = m.u8(ebp + 0x17) >> 4;
  if (dl === 0 || !(s8(m.u8(ebp + 0x16)) > s8(dl))) dl = m.u8(ebp + 0x16);
  if (cx > dl) cx = dl;
  let d = m.u16(ebp + 8);
  const si = m.u16(ebp + 0xa);
  const xMajor = kind === 0 || kind === 4;
  const dir = kind < 4 ? 1 : -1;
  if (cx === 0) {
    // CX = 0 (no range left, +4 = 0): LOOP decrements ECX = 0 to 0xffffffff and the step body (0x59b8f, 0x59bef, 0x59c4f, 0x59caf) runs 2^32 times (the real game freezes for
    // minutes while the 70 Hz timer keeps counting, then goes on; [oracle: poke beam-flight shows the loop at 0x59cc1]). The body is periodic in the 16-bit state d: the result is
    // computed by cycle detection (tests/unit/crash.test.js checks bresenhamN against the plain loop)
    const r = bresenhamN(d, si, m.u16(ebp + 6), 4294967296);
    d = r.d;
    if (xMajor) g.setw(0xf3dbd, g.w(0xf3dbd) + ax * r.carries); // bx += dir * 2^32 = 0 (mod 2^16)
    else bx = (bx + dir * r.carries) & 0xffff; // [0xf3dbd] += ax * 2^32 = 0 (mod 2^16)
  } else {
  for (let n = cx; n > 0; n--) {
    d = (d - si) & 0xffff;
    const carry = (d & 0x8000) !== 0;
    if (carry) d = (d + m.u16(ebp + 6)) & 0xffff;
    if (xMajor) {
      if (carry) g.setw(0xf3dbd, g.w(0xf3dbd) + ax);
      bx = (bx + dir) & 0xffff;
    } else {
      if (carry) bx = (bx + dir) & 0xffff;
      g.setw(0xf3dbd, g.w(0xf3dbd) + ax);
    }
  }
  }
  m.w16(ebp + 8, d);
  g.setw(0xf3dbb, bx);
  m.w16(ebp + 0xc, (m.u16(ebp + 0xc) - cx) & 0xffff);
  const left = (m.u16(ebp + 4) - cx) & 0xffff;
  m.w16(ebp + 4, left);
  return left === 0;
}

// FUN_0005898f: one projectile
function projectile(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x28, ((m.u16(ebp) >> 7) + ((m.u16(ebp + 2) >> 7) << 4)) & 0xff);
  duckAtImpact(g, ebp); // FUN_00058d97
  g.setw(0xf3dbb, m.u16(ebp));
  g.setw(0xf3e9b, m.u16(ebp));
  g.setw(0xf3dbd, m.u16(ebp + 2));
  g.setw(0xf3e9d, m.u16(ebp + 2));
  if (step(g, ebp)) { impact(g, ebp); return; }
  // 0x58ad0: beyond the range (+0x29 * 8, squares in DX:AX words without the carry of the
  // low-word sum into the high word) -> the impact
  const r = ((m.u8(ebp + 0x29) << 3) & 0xffff);
  const rr = (r * r) >>> 0; // MUL AX: DX:AX
  const cxr = rr >>> 16, bxr = rr & 0xffff;
  const px = (s16(g.w(0xf3dbb) - m.u16(ebp + 0x1a)) * s16(g.w(0xf3dbb) - m.u16(ebp + 0x1a))) >>> 0;
  const py = (s16(g.w(0xf3dbd) - m.u16(ebp + 0x1c)) * s16(g.w(0xf3dbd) - m.u16(ebp + 0x1c))) >>> 0;
  const ax = ((px & 0xffff) + (py & 0xffff)) & 0xffff;
  const dx = ((px >>> 16) + (py >>> 16)) & 0xffff;
  if (!(cxr > dx || (cxr === dx && bxr > ax))) { impact(g, ebp); return; }
  // 0x58b1a
  const k = m.u8(ebp + 0x21);
  if (k & 1) { // 0x58c43
    if (missileFlight(g, ebp)) { impact(g, ebp); return; }
    dodge(g, ebp);
    return;
  }
  if (k & 0x40) { // 0x58c54: FUN_000591f3
    if (flameFlight(g, ebp, 4, 0x656)) { impact(g, ebp); return; }
    dodge(g, ebp);
    return;
  }
  if (m.u8(ebp + 0x2a) === 1) { // 0x58c65: FUN_000592bb
    if (flameFlight(g, ebp, 5, 0x179e)) { impact(g, ebp); return; }
    dodge(g, ebp);
    return;
  }
  if (s16(m.u16(ebp + 0xc)) < 0) {
    m.w16(ebp + 0xc, m.u16(ebp + 0xe));
    m.w32(ebp + 0x10, (m.u32(ebp + 0x10) + 1) >>> 0);
  }
  const esi = m.u32(ebp + 0x10);
  const al = m.u8(esi);
  const height = ((((0x10 - al) & 0xff) >> 1) + m.u8(ebp + 0x1f)) & 0xff;
  const cell = mapCell(g.w(0xf3dbb), g.w(0xf3dbd));
  const terrain = m.u8(S(0x10714b) + (m.u8(cell + 0x4000) & 0x7f));
  if (terrain > height) { // the terrain is higher: the projectile stops here
    m.w16(ebp, g.w(0xf3dbb));
    m.w16(ebp + 2, g.w(0xf3dbd));
    impact(g, ebp);
    return;
  }
  // 0x58ba8: drawn with the colour slot +0x1e & 3, frame al + [0xf3d07], zoom/angle 0x58e7a
  let cx = (al + g.w(0xf3d07)) & 0xffff;
  const d = new Draw(g);
  d.colour(m.u8(ebp + 0x1e) & 3);
  d.done();
  zoomAngle(g, ebp); // FUN_00058e7a
  cx = 0x662;
  if (m.u8(ebp + 0x21) & 8) {
    g.setd(0xf4130, 0);
    g.setw(0xd052c, g.w(0xd052c) << 1);
    cx = (0x538 + g.w(0xf3d07)) & 0xffff;
  }
  if (m.u8(ebp + 0x21) & 0x80) g.setw(0xd052c, g.w(0xd052c) << 1);
  m.w16(ebp, g.w(0xf3dbb));
  m.w16(ebp + 2, g.w(0xf3dbd));
  const d2 = new Draw(g);
  d2.rotozoom((g.w(0xf3dbb) - g.w(0xf3f60)) & 0xffff, (g.w(0xf3dbd) - g.w(0xf3f64)) & 0xffff, cx);
  d2.done();
  if (m.u8(ebp + 0x21) & 4) {
    m.w8(ebp + 0x21, m.u8(ebp + 0x21) & 0xfb);
    launchSmoke(g, ebp); // FUN_000599ec
  }
  dodge(g, ebp); // FUN_00058f24
}

// FUN_000592bb (+0x2a = 1, sprite 0x179e + frame, looped sample slot 5) / FUN_000591f3 (+0x21
// bit 6, sprite 0x656 + frame, slot 4): a fire jet's pass. Near the view the looped sound
// request 0x11d736 and its pan 0x11d734 are set; frame +0x10 = (+0x10 + 1) & 3, speed +0x17 + 0x10
// up to 0xff, +0x26 + 1; terrain higher than +0x1f stops it (CF, the impact); else drawn rotated
// (zoom 1, angle 0xff - +0x18) at the new position
function flameFlight(g, ebp, slot, base) {
  const m = g.m;
  if (nearView(g, m.u16(ebp), m.u16(ebp + 2))) {
    g.setb(0x11d736, slot);
    g.setw(0x11d734, g.w(0x13c96e));
  }
  m.w8(ebp + 0x10, (m.u8(ebp + 0x10) + 1) & 3);
  if (m.u8(ebp + 0x17) <= 0xef) m.w8(ebp + 0x17, m.u8(ebp + 0x17) + 0x10);
  m.w16(ebp + 0x26, m.u16(ebp + 0x26) + 1);
  const x = g.w(0xf3dbb), y = g.w(0xf3dbd);
  const terrain = m.u8(S(0x10714b) + (m.u8(mapCell(x, y) + 0x4000) & 0x7f));
  m.w16(ebp, x);
  m.w16(ebp + 2, y);
  if (terrain > m.u8(ebp + 0x1f)) return true;
  g.setw(0xd052c, 1);
  g.setd(0xf4130, (0xff - m.u8(ebp + 0x18)) >>> 0);
  const d = new Draw(g);
  d.rotozoom((x - g.w(0xf3f60)) & 0xffff, (y - g.w(0xf3f64)) & 0xffff, (m.u32(ebp + 0x10) + base) & 0xffff); // FUN_000466a8
  d.done();
  return false;
}

// FUN_000590c5: a missile's pass (+0x21 bit 0): frame +0x10 = (+0x10 + 1) & 3, speed +0x17 +
// 0x10 up to 0xff; a trail (FUN_00059383: with +0x21 bit 4 kind 0x2a for the first 5 passes
// only, else kind 0); +0x26 + 1; terrain higher than +0x1f stops it (CF, the impact); else
// drawn rotated (sprite 0x14e1 with bit 4, 0x1531 with bit 5, else 0x656 + frame; zoom 1,
// angle 0xff - +0x18, colour slot +0x1e & 3) and the launch flash of the first pass at the
// old position + (6, 4)
function missileFlight(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x10, (m.u8(ebp + 0x10) + 1) & 3);
  if (m.u8(ebp + 0x17) <= 0xef) m.w8(ebp + 0x17, m.u8(ebp + 0x17) + 0x10);
  if (m.u8(ebp + 0x21) & 0x10) {
    g.setw(0xf3e93, 0x2a);
    if (m.s16(ebp + 0x26) < 5) {
      g.setw(0xf3e95, m.u8(ebp + 0x18));
      missileTrail(g, ebp);
    }
  } else {
    g.setw(0xf3e93, 0);
    missileTrail(g, ebp);
  }
  m.w16(ebp + 0x26, m.u16(ebp + 0x26) + 1);
  const x = g.w(0xf3dbb), y = g.w(0xf3dbd);
  const terrain = m.u8(S(0x10714b) + (m.u8(mapCell(x, y) + 0x4000) & 0x7f));
  m.w16(ebp, x);
  m.w16(ebp + 2, y);
  if (terrain > m.u8(ebp + 0x1f)) return true;
  let cx = m.u32(ebp + 0x10);
  if (m.u8(ebp + 0x21) & 0x10) cx = 0x14e1;
  else if (m.u8(ebp + 0x21) & 0x20) cx = 0x1531;
  else cx = (cx + 0x656) >>> 0;
  g.setw(0xd052c, 1);
  const d = new Draw(g);
  d.colour(m.u8(ebp + 0x1e) & 3);
  d.done();
  g.setd(0xf4130, (0xff - m.u8(ebp + 0x18)) >>> 0);
  const d2 = new Draw(g);
  d2.rotozoom((x - g.w(0xf3f60)) & 0xffff, (y - g.w(0xf3f64)) & 0xffff, cx & 0xffff); // FUN_000466a8
  d2.done();
  if (m.u8(ebp + 0x21) & 4) {
    m.w8(ebp + 0x21, m.u8(ebp + 0x21) & 0xfb);
    g.setw(0xf3e9b, g.w(0xf3e9b) + 6);
    g.setw(0xf3e9d, g.w(0xf3e9d) + 4);
    launchSmoke(g, ebp);
  }
  return false;
}

// FUN_00059383: up to two trail records (FUN_0005942f: first free of 400 at 0x16e424) at the
// position + (4, 4) (+ (1, 3) for angles below 0x80): frame 0, countdown 1, delay 1, +7 = 1 for
// kind [0xf3e93] = 0x2a, +8 = [0xf3e95]; the second halfway back to the previous position
// when that lies more than 8 px away
function missileTrail(g, ebp) {
  const m = g.m;
  let ax = g.w(0xf3dbb), bx = g.w(0xf3dbd);
  for (let edi = 2; ; ) {
    let esi = S(0x16e424);
    let n = 0x190;
    for (; n > 0; n--, esi += 0xa) if (m.u16(esi) === 0xffff) break;
    if (n === 0) return;
    let x = (ax + 4) & 0xffff, y = (bx + 4) & 0xffff;
    if (m.u8(ebp + 0x18) < 0x80) { x = (x + 1) & 0xffff; y = (y + 3) & 0xffff; }
    m.w16(esi, x);
    m.w16(esi + 2, y);
    m.w8(esi + 4, 0);
    m.w8(esi + 5, 1);
    m.w8(esi + 6, 1);
    m.w8(esi + 7, g.w(0xf3e93) === 0x2a ? 1 : 0);
    m.w8(esi + 8, g.w(0xf3e95) & 0xff);
    if (--edi === 0) return;
    let cx = s16((m.u16(ebp) - g.w(0xf3dbb)) & 0xffff);
    let dx = s16((m.u16(ebp + 2) - g.w(0xf3dbd)) & 0xffff);
    for (;;) {
      if (cx > 8 || cx < -8 || dx > 8 || dx < -8) {
        cx >>= 1; // SAR CX,1
        ax = (ax + cx) & 0xffff;
        dx >>= 1;
        bx = (bx + dx) & 0xffff;
        break; // JMP 0x59396: the next record
      }
      return;
    }
  }
}

// FUN_000599ec: the muzzle flash of the first flight pass: sprite 0x161 + (rand & 3) at the
// position before the step ([0xf3e9b], [0xf3e9d]) - 6 on the screen, unless +0x21 bit 1 (the
// RNG is called only then)
function launchSmoke(g, ebp) {
  if (g.m.u8(ebp + 0x21) & 2) return;
  const ax = (g.w(0xf3e9b) - g.w(0xf3f60)) & 0xffff;
  const bx = (g.w(0xf3e9d) - g.w(0xf3f64)) & 0xffff;
  const cx = ((rand(g, 0x59a15) & 3) + 0x161) & 0xffff;
  const d = new Draw(g);
  d.sprite(0xf42f0, (ax - 6) & 0xffff, (bx - 6) & 0xffff, cx);
  d.done();
}

// 0x589df: the impact: an explosion of size +0x19 at the position (0x58a60: [0x13c942] =
// 0xff, the building owner credit FUN_00058d08); beyond size 0x32 on dry ground one or two
// more blasts around it (FUN_00059528); the record is freed
function impact(g, ebp) {
  const m = g.m;
  g.setb(0xff33a, 0);
  let ax = g.w(0xf3dbb), bx = g.w(0xf3dbd);
  if (m.u8(ebp + 0x21) & 0x40) {
    // 0x589f9: a beam (+0x21 bit 6): an explosion of half the size +0x19 at the position as it is (no -0xc / -0x18), [0x13c942] = 0xff and [0x13c966]-like silence
    // [0x13c96c] = 1 around it (the sound is skipped); beamImpact (blast.js, 0x83227) does the rest; the record is freed
    g.setb(0x13c942, 0xff);
    g.setb(0x13c96c, 1);
    // the stack words the explosion's extra POPAD (0x83227) pops: [2] = the pushed EBX (here BX), [4] = the pushed EBP (this record), [7] = the saved EBP of the projectile loop (the record)
    g.beamPopped = { ax: ebp & 0xffff, bx: ebp & 0xffff, ebp: bx };
    explosion(g, ax, bx, m.u8(ebp + 0x19) >> 1, ebp); // FUN_00082e0c
    g.beamPopped = null;
    g.setb(0x13c96c, 0);
    g.setb(0x13c942, 0);
    g.setb(0xff33a, 0);
    m.w16(ebp, 0xffff);
    return;
  }
  ax = (ax - 0xc) & 0xffff;
  bx = (bx - 0x18) & 0xffff;
  let dl = m.u8(ebp + 0x19);
  if (m.u8(ebp + 0x2a) === 1) {
    // 0x58a4b: a fire jet leaves a burning-ground object (FUN_00058c76), the building credit, and
    // no further blast (SUB DL,0x32 then JMP 0x58ac2)
    flameImpact(g, ebp, ax, bx);
    buildingCredit(g, ebp);
    g.setb(0xff33a, 0);
    m.w16(ebp, 0xffff);
    return;
  }
  g.setb(0x13c942, 0xff);
  explosion(g, ax, bx, dl, ebp); // FUN_00082e0c
  buildingCredit(g, ebp); // FUN_00058d08
  g.setb(0x13c942, 0);
  // SUB DL,0x32; JLE: signed DL <= 0x32 ends here
  if (s8(dl) > 0x32) {
    dl = (dl - 0x32) & 0xff;
    const c = m.u8(g.d(0x13c954)) & 0x7f;
    if (![9, 0x2a, 0x26, 0x28, 0x27, 0x1d].includes(c)) {
      g.setb(0xff33a, 1);
      extraBlast(g, ebp, ax, bx, dl); // FUN_00059528
      dl = (dl - 0x32) & 0xff;
      if (!(dl & 0x80)) extraBlast(g, ebp, ax, bx, dl); // JS
    }
  }
  g.setb(0xff33a, 0);
  m.w16(ebp, 0xffff);
}

// FUN_00058c76 (EAX / EBX = the impact point - (0xc, 0x18)): at the point + (9, 0x15) one burning
// object of type 0x46 + (1..7) (FUN_00058d2f, an object record of 0x1b188c: +0x22 = the
// terrain's byte of table 0x1057a7, +0x26 = the jet's +0x1e); [0xf3e99] = that byte. The two
// further RNG draws (0x58ccc, 0x58cdf) only feed offsets that the code overwrites with 0.
// The sector byte +0xc uses DX >> 7 << 4 (the terrain byte, not y) [static: a quirk of the
// original]; DH of the caller's EDX is taken as 0 [approx]
function flameImpact(g, ebp, ax, bx) {
  const m = g.m;
  ax = (ax + 9) & 0xffff;
  bx = (bx + 0x15) & 0xffff;
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  const dl = m.u8(S(0x1057a7) + (m.u8(mapCell(ax, bx) + 0x4000) & 0x7f));
  g.setw(0xf3e99, dl);
  let r = rand(g, 0x58cb8) & 7;
  if (r === 0) r = 1;
  rand(g, 0x58ccc);
  rand(g, 0x58cdf);
  // FUN_00058d2f: FUN_00049af3 (the first object record with a negative first word)
  let esi = S(0x1b188c);
  let n = 0xc8;
  for (; n > 0; n--, esi += 0x28) if (m.u16(esi) & 0x8000) break;
  if (n === 0) return;
  m.w16(esi + 0x23, 0);
  m.w32(esi + 8, 0xffffffff);
  m.w16(esi, ax);
  m.w16(esi + 2, bx);
  m.w32(esi + 4, S(0xd5974) + ((0x19 * ((r + 0x46) & 0xff)) & 0xffff));
  m.w8(esi + 0xd, 0);
  m.w8(esi + 0x1a, 0);
  m.w8(esi + 0x12, 0);
  m.w8(esi + 0x21, 0);
  m.w8(esi + 0x22, dl);
  m.w8(esi + 0xc, ((ax >> 7) + (((dl >> 7) << 4) & 0xffff)) & 0xff);
  m.w8(esi + 0x26, m.u8(ebp + 0x1e));
}

// FUN_00059528: an explosion of size DL / 2 at (ax, bx) + rand offsets (& 0x1f) - 0x10
function extraBlast(g, ebp, ax, bx, dl) {
  const x = (ax + ((rand(g, 0x59533) & 0x1f) - 0x10)) & 0xffff;
  const y = (bx + ((rand(g, 0x59543) & 0x1f) - 0x10)) & 0xffff;
  explosion(g, x, y, (dl & 0xff) >> 1, ebp);
  buildingCredit(g, ebp);
}

// FUN_00058d08: a projectile landing in a building credits its shooter to the building's owner
// record (FUN_00028e6e)
function buildingCredit(g, ebp) {
  const m = g.m;
  if (!buildingAt(g, m.u16(ebp), m.u16(ebp + 2), false)) return; // FUN_00028e6e
  const esi = g.d(0xf4154);
  m.w8(m.u32(esi + 0x1e) + 0x15, m.u8(ebp + 0x20));
}

// FUN_00058e7a: the zoom [0xd052c] from the flight (the distance byte of
// min(from-origin^2 * to-target^2 relation) >> 8; 0x2e beyond the table) and the angle
// [0xf4130] = 0xff - +0x18
function zoomAngle(g, ebp) {
  const m = g.m;
  const x = g.w(0xf3dbb), y = g.w(0xf3dbd);
  const ecx = (sq16(x, m.u16(ebp + 0x1a)) + sq16(y, m.u16(ebp + 0x1c))) | 0;
  let ebx = (sq16(m.u16(ebp + 0x22), x) + sq16(m.u16(ebp + 0x24), y)) | 0;
  const r = (m.u8(ebp + 0x29) << 3) & 0xffff;
  const edx = (r * r) >>> 0;
  const sum = (ebx + ecx) >>> 0;
  if (sum > edx) ebx = (ebx - (sum - edx)) | 0; // SUB EAX,EDX; JBE (unsigned)
  if (!(ebx < ecx)) ebx = ecx; // CMP EBX,ECX; JL (signed)
  const e = ebx >>> 8;
  const al = e >= 0x400 ? 0x2e : m.u8((g.d(0xf4028) + e) >>> 0);
  g.setw(0xd052c, al);
  g.setd(0xf4130, (0xff - m.u8(ebp + 0x18)) >>> 0);
}

// FUN_00058d97: soldiers standing (states 0 / 1) within 8 px of the projectile duck
// (FUN_00062979; state 0x2b: +0x7d = 2)
function duckAtImpact(g, ebp) {
  const m = g.m;
  unitsNearSector(g, m.u8(ebp + 0x28)); // FUN_000776ce
  for (let p = S(0x1b0f95); ; p++) {
    const u = m.u8(p);
    if (u === 0xff) return;
    const edi = unitAt(u);
    const k = m.u8(edi + 0x79);
    if (k === 1 || k === 2) continue;
    const st = m.u8(edi + 0x35);
    if (st !== 1 && st !== 0) continue;
    const d = (sq16(m.u16(ebp), m.u16(edi + 0x2c)) + sq16(m.u16(ebp + 2), m.u16(edi + 0x2e))) >>> 0;
    if (d > 0x40) continue;
    if (st === 0x2b) { m.w8(edi + 0x7d, 2); continue; }
    duck(g, edi); // FUN_00062979
  }
}

// FUN_00058f24: units of other teams near the target (within 0x20 of it, in reach of their
// accuracy estimate) step aside out of the way (FUN_0007a04e, +0x62 bit 6)
function dodge(g, ebp) {
  const m = g.m;
  unitsNearSector(g, ((m.u16(ebp + 0x22) >> 7) + ((m.u16(ebp + 0x24) >> 7) << 4)) & 0xffff);
  g.setd(0xf40c0, 0);
  g.setb(0x138d9a, m.u8(S(0x162e85) + ((0xb8 * m.u8(ebp + 0x20)) & 0xffff)) & 3);
  for (let p = S(0x1b0f95); ; p++) {
    const u = m.u8(p);
    if (u === 0xff) return;
    const edi = unitAt(u);
    if ((m.u8(edi + 0x31) & 3) === g.b(0x138d9a)) continue;
    if (m.u8(edi + 0x79) === 2) continue;
    if (m.u8(edi + 0x62) & 0x40) continue;
    if (m.u8(edi + 0x31) & 0x40) continue;
    const st = m.u8(edi + 0x35);
    if (st === 2 || st === 7 || st === 0x12) continue;
    const absd = (a) => { const v = s16(a & 0xffff); return v < 0 ? -v : v; };
    if (absd(m.u16(edi + 0x2c) + 8 - m.u16(ebp + 0x22)) > 0x20) continue;
    if (absd(m.u16(edi + 0x2e) + 8 - m.u16(ebp + 0x24)) > 0x20) continue;
    // 0x58fe0: within its reach (accuracy estimate squared; the test reads +0x67 of the
    // projectile record, i.e. a byte of the next record) the unit steps aside: a point 0x28 /
    // 0x30 beyond the target from it, rand offsets (& 0xf) - 8 (the y offset is added to the x
    // sum too, whose sign also picks the y side)
    const d = (sq16(m.u16(edi + 0x2c), m.u16(ebp)) + sq16(m.u16(edi + 0x2e), m.u16(ebp + 2))) | 0;
    let al = m.u8(edi + 2) >> 2;
    if (!(m.u8(ebp + 0x67) & 0x80)) {
      al = (al + m.u8(edi + 2)) & 0xff;
      if (al & 0x80) al = 0x7f;
      al >>= 2;
    }
    const r2 = (al * al) & 0xffff;
    if (r2 === 0 || r2 < d) continue;
    const cx = ((rand(g, 0x59036) & 0xf) - 8) | 0;
    const dxo = ((rand(g, 0x59043) & 0xf) - 8) | 0;
    let ax = (m.u16(edi + 0x2c) + 8 - m.u16(ebp + 0x22) + cx) & 0xffff;
    ax = ax & 0x8000 ? (-(ax + 0x28) + m.u16(edi + 0x2c)) & 0xffff : (-(ax - 0x28) + m.u16(edi + 0x2c)) & 0xffff;
    let bx = (m.u16(edi + 0x2e) + 8 - m.u16(ebp + 0x24)) & 0xffff;
    ax = (ax + dxo) & 0xffff;
    bx = ax & 0x8000 ? (-(bx + 0x30) + m.u16(edi + 0x2e)) & 0xffff : (-(bx - 0x30) + m.u16(edi + 0x2e)) & 0xffff;
    m.w8(edi + 0x62, m.u8(edi + 0x62) | 0x40);
    m.w8(edi + 0x89, 2); // FUN_00079fe6
    startMove(g, edi, ax, bx); // FUN_0007a04e
    if (m.u8(edi + 0x79) === 1) {
      const rec = m.u32(edi + 8);
      m.w8(rec + 0x17, m.u8(rec + 0x17) | 1);
    }
  }
}

// do_projectiles 0x5896f
export function doProjectiles(g) {
  let ebp = RECS;
  for (let n = 0x32; n > 0; n--, ebp += 0x2c) {
    if (g.m.u16(ebp) === 0xffff) continue;
    projectile(g, ebp);
  }
}

register(0x5896f, doProjectiles);
