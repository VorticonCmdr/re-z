// Weapons in flight: bullets (do_bullets) and projectiles (do_projectiles).
// Hit tests against terrain, critters and units are ported up to the point where a unit is
// hit; the damage itself is unit logic (other modules) and stops with unsupported.
import { S, D_CODE } from '../memory.js';
import { putPixel } from './control.js';
import { Draw, fxPixel } from './draw.js';
import { rand } from '../core.js';
import { register } from '../pass.js';
import { callCode, CODE_CALLBACKS, randRange, mapCell, s16, s8 } from './fxcommon.js';
import { drawBoundary, videoCall, spawnDebris } from './particles.js';
import { critterDeathAt } from './fx.js';
import { bulletHitsUnit } from './damage.js';
import { bresenhamN } from './projectiles.js';

// ---------------------------------------------------------------- bullets
// 200 records of 0x1c bytes at 0x17fd54: +0 x (0xffff = free), +2 y, +4 team (low 2 bits) /
// colour, +5 height, +6/+8 origin, +0xb range/8, +0xc step limit, +0xd shooter unit, +0xe
// minor step, +0xf movement kind (0, 2, 4, 6), +0x10 steps left, +0x12/+0x14/+0x16 line
// stepping, +0x18 angle, +0x19 frame, +0x1a bit 0 = drawn rotated. The current position
// is kept in 0xf3dbb/0xf3dbd (copy in 0xf3e9b/0xf3e9d).

// FUN_0005a836/0x5a885/0x5a8d4/0x5a923: Bresenham steps; returns ZF (steps exhausted)
function lineStep(g, ebp, xMajor, dir) {
  const m = g.m;
  let bx = g.w(0xf3dbb);
  const ax = s8(m.u8(ebp + 0xe));
  let cx = m.u16(ebp + 0x10);
  const dl = m.u8(ebp + 0xc);
  if (cx > dl) cx = dl;
  let dx = m.u16(ebp + 0x14);
  const si = m.u16(ebp + 0x16);
  if (cx === 0) {
    // CX = 0: LOOP wraps to 2^32 iterations of the pure step body (the real game freezes for minutes): the closed form of projectiles.js bresenhamN [static]
    const r = bresenhamN(dx, si, m.u16(ebp + 0x12), 4294967296);
    dx = r.d;
    if (xMajor) g.setw(0xf3dbd, g.w(0xf3dbd) + ax * r.carries); // bx += dir * 2^32 = 0 (mod 2^16)
    else bx = (bx + dir * r.carries) & 0xffff; // [0xf3dbd] += ax * 2^32 = 0 (mod 2^16)
    cx = 0;
  }
  for (let n = cx; n > 0; n--) {
    dx = (dx - si) & 0xffff;
    if (xMajor) {
      if (dx & 0x8000) {
        dx = (dx + m.u16(ebp + 0x12)) & 0xffff;
        g.setw(0xf3dbd, g.w(0xf3dbd) + ax);
      }
      bx = (bx + dir) & 0xffff;
    } else {
      if (dx & 0x8000) {
        dx = (dx + m.u16(ebp + 0x12)) & 0xffff;
        bx = (bx + dir) & 0xffff;
      }
      g.setw(0xf3dbd, g.w(0xf3dbd) + ax);
    }
  }
  m.w16(ebp + 0x14, dx);
  g.setw(0xf3dbb, bx);
  const left = (m.u16(ebp + 0x10) - cx) & 0xffff;
  m.w16(ebp + 0x10, left);
  return left === 0;
}
CODE_CALLBACKS.set(0x5a836, (g, { ebp }) => lineStep(g, ebp, true, 1));
CODE_CALLBACKS.set(0x5a885, (g, { ebp }) => lineStep(g, ebp, false, 1));
CODE_CALLBACKS.set(0x5a8d4, (g, { ebp }) => lineStep(g, ebp, true, -1));
CODE_CALLBACKS.set(0x5a923, (g, { ebp }) => lineStep(g, ebp, false, -1));

function bulletMove(g, ebp) {
  const k = g.m.u8(ebp + 0xf);
  if (k & 1 || k > 6) g.unsupported(0x59fc3, `bullet movement kind ${k} (table 0x138d48 entry not a pointer)`);
  return callCode(g, g.d(0x138d48 + k * 2), { ebp }, 0x59fc3);
}

// FUN_0005a2d4 / FUN_0005a2e5: shooter's hit-streak byte (+0x9a)
const shooterByte = (g, ebp) => S(0x162eee) + ((0xb8 * g.m.u8(ebp + 0xd)) & 0xffff);

// FUN_0005a23d: CF = the bullet hit blocking terrain (table 0x10662f == 0xff); debris
function terrainHit(g, ebp, eax, ebx) {
  const m = g.m;
  const p = S(0xfa910) + (eax >>> 4) + (ebx & 0xfff0) * 8;
  const blocks = (q) => m.u8(S(0x10662f) + (m.u8(q) & 0x7f)) === 0xff;
  if (ebx & 8 && !blocks(p + 0x80)) return false;
  if (!blocks(p)) return false;
  g.setw(0xf3d47, m.u16(ebp) - 0xa0);
  g.setw(0xf3d49, m.u16(ebp + 2) - 0x5c);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 4);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0xfa);
  spawnDebris(g, 1);
  return true;
}

// FUN_0005a35a: CF = a unit of another team in sector EAX within 8 (vehicles 0x10) of the
// bullet. A hit applies the damage (src/game/subsys/damage.js).
function unitHit(g, ebp, e) {
  const m = g.m;
  let n = m.u8(S(0x1b5df0) + e);
  if (n === 0) return false;
  let esi = S(0x1b3df0) + e * 32;
  const bl = m.u8(ebp + 4) & 3;
  const dx = (m.u16(ebp) - 8) & 0xffff;
  const bp = (m.u16(ebp + 2) - 8) & 0xffff;
  const dist = (a, b) => {
    let d = (a - b) & 0xffff;
    if (d & 0x8000) d = -d & 0xffff;
    return s16(d);
  };
  for (; n > 0; n--, esi++) {
    const unit = S(0x162e54) + ((0xb8 * m.u8(esi)) & 0xffff);
    const bh = m.u8(unit + 0x31);
    if (!(bh & 4) || (bh & 3) === bl) continue;
    const r = m.u8(unit + 0x79) === 1 ? 0x10 : 8;
    if (dist(m.u16(unit + 0x2c), dx) > r) continue;
    if (dist(m.u16(unit + 0x2e), bp) > r) continue;
    return bulletHitsUnit(g, ebp, unit); // 0x5a3f4
  }
  return false;
}

// FUN_0005a2f7: CF = the bullet at +0/+2 hit something
function bulletHit(g, ebp) {
  const m = g.m;
  const eax = m.u16(ebp), ebx = m.u16(ebp + 2);
  if (terrainHit(g, ebp, eax, ebx)) {
    m.w8(shooterByte(g, ebp), m.u8(shooterByte(g, ebp)) + 1);
    return true;
  }
  const sector = ((((eax - 8) >>> 0) >>> 7) + ((((ebx - 8) >>> 0) >>> 7) << 4)) >>> 0;
  for (let ecx = S(0xf47b8); ecx < S(0xf47ca); ecx += 2) {
    const e = (sector + m.s16(ecx)) >>> 0;
    if (e >= 0x100) continue;
    if (unitHit(g, ebp, e)) {
      m.w8(shooterByte(g, ebp), 0);
      return true;
    }
  }
  return false;
}

// FUN_00059d82 + FUN_00059db3: sand spurt (water splash on water tiles) at (AX, BX)
function sandSpurt(g, ax, bx) {
  const m = g.m;
  let edi = S(0x177ed4);
  let n = 0x14;
  for (; n > 0; n--, edi += 8) if (m.u16(edi) === 0xffff) break;
  if (n === 0) return;
  m.w8(edi + 6, 0);
  const t = m.u8(mapCell(ax, bx) + 0x4000) & 0x7f;
  if (t === 9 || t === 0x2a || t === 0x26 || t === 0x28 || t === 0x27) m.w8(edi + 6, 1);
  else if (t !== 0x16 && t > 6) return;
  m.w16(edi, ax & 0xffff);
  m.w16(edi + 2, bx & 0xffff);
  m.w16(edi + 4, 0);
}

// FUN_0006c061: CX dust particles of the colour set up by the caller
export function spawnDust(g, cx) {
  const m = g.m;
  cx &= 0xffff;
  if (s16(cx) <= 0) cx = 1;
  if (g.b(0xff33a) !== 0) return;
  for (; cx > 0; cx--) {
    let n = g.d(0x1c5414);
    if (n === 0) g.unsupported(0x6c667, 'LOOP with ECX = 0 in FUN_0006c651');
    let ebp = S(0x149714);
    for (; n > 0; n--, ebp += 0x2c) if (m.u16(ebp) === 0xfc18) break;
    if (n === 0) return;
    m.w16(ebp, 0);
    m.w16(ebp + 2, 0);
    m.w16(ebp + 4, 0xffff);
    m.w8(ebp + 0x19, rand(g, 0x6c0a3) & 3);
    m.w16(ebp + 6, g.w(0xf3d47));
    m.w16(ebp + 8, g.w(0xf3d49));
    m.w8(ebp + 0xa, (randRange(g, 1, 7) - 4) & 0xff);
    m.w8(ebp + 0xb, (randRange(g, 1, 7) - 4) & 0xff);
    m.w8(ebp + 0xc, -((rand(g, 0x6c0e5) & 3) + 1) & 0xff);
    m.w8(ebp + 0xd, 4);
    m.w8(ebp + 0xe, 4);
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w8(ebp + 0x18, g.b(0xff32d));
    m.w8(ebp + 0x1b, g.b(0xff32e));
    m.w16(ebp + 0x1c, g.w(0xf3ebf));
    m.w16(ebp + 0x12, randRange(g, 0x18, 0x38) & 0xffff);
    m.w8(ebp + 0xf, g.b(0xff32c));
    m.w8(ebp + 0x10, 0x7f);
    m.w8(ebp + 0x11, 0x7f);
  }
}

// FUN_000871d7: CF = a critter within 0x10 of (AX, BX) was hit (it dies)
function critterHit(g, ax, bx) {
  const m = g.m;
  let esi = S(0x182f54);
  for (let n = 0x64; n > 0; n--, esi += 0x40) {
    if (m.u16(esi) === 0xffff) continue;
    if (m.u8(esi + 0x27) !== 0) continue;
    if (m.u8(esi + 0x36) & 0x30) continue;
    if (m.u8(esi + 0x3d) === 6) continue;
    const f = m.u8(esi + 0x20);
    if (f === 0 || f === 0xff) continue;
    let cx = (m.u16(esi) - ax) & 0xffff;
    let dx = (m.u16(esi + 2) - bx) & 0xffff;
    if (cx & 0x8000) cx = -cx & 0xffff;
    if (dx & 0x8000) dx = -dx & 0xffff;
    if (cx > 0x10 || dx > 0x10) continue;
    critterDeathAt(g, esi);
    return true;
  }
  return false;
}

// FUN_00059f9d: one bullet
function bullet(g, ebp) {
  const m = g.m;
  g.setw(0xf3dbb, m.u16(ebp));
  g.setw(0xf3e9b, m.u16(ebp));
  g.setw(0xf3dbd, m.u16(ebp + 2));
  g.setw(0xf3e9d, m.u16(ebp + 2));
  let end = false;
  if (bulletMove(g, ebp)) {
    // arrived: test the last step and one more
    m.w16(ebp, g.w(0xf3dbb));
    m.w16(ebp + 2, g.w(0xf3dbd));
    bulletHit(g, ebp);
    m.w16(ebp + 0x10, m.u16(ebp + 0x10) + 0x10);
    bulletMove(g, ebp);
    m.w16(ebp, g.w(0xf3dbb));
    m.w16(ebp + 2, g.w(0xf3dbd));
    bulletHit(g, ebp);
    end = true;
  } else {
    if (critterHit(g, (m.u16(ebp) - 1) & 0xffff, (m.u16(ebp + 2) - 1) & 0xffff)) {
      m.w8(shooterByte(g, ebp), 0);
      m.w16(ebp, 0xffff);
      return;
    }
    // range: (+0xb * 8)^2 against the squared distance from the origin (16-bit halves, the
    // low-word carry of the sum is dropped)
    const r = ((m.u8(ebp + 0xb) << 3) & 0xffff);
    const lim = (r * r) >>> 0;
    const dx = s16(g.w(0xf3dbb) - m.u16(ebp + 6));
    const dy = s16(g.w(0xf3dbd) - m.u16(ebp + 8));
    const px = (dx * dx) >>> 0, py = (dy * dy) >>> 0;
    const lo = ((px & 0xffff) + (py & 0xffff)) & 0xffff;
    const hi = ((px >>> 16) + (py >>> 16)) & 0xffff;
    const limHi = lim >>> 16, limLo = lim & 0xffff;
    const inRange = limHi > hi || (limHi === hi && limLo > lo);
    if (!inRange) end = true;
    else {
      m.w16(ebp, g.w(0xf3dbb));
      m.w16(ebp + 2, g.w(0xf3dbd));
      if (bulletHit(g, ebp)) {
        m.w16(ebp, 0xffff);
        return;
      }
      const t = m.u8(mapCell(g.w(0xf3dbb), g.w(0xf3dbd)) + 0x4000) & 0x7f;
      if (m.u8(S(0x10714b) + t) > m.u8(ebp + 5)) return; // under cover: not drawn
      bulletDraw(g, ebp);
      return;
    }
  }
  if (end) {
    // 0x5a016: impact spurt and dust
    sandSpurt(g, (g.w(0xf3dbb) - 4) & 0xffff, (g.w(0xf3dbd) - 4) & 0xffff);
    const ax = (g.w(0xf3dbb) - 0x9c) & 0xffff;
    const bx = (g.w(0xf3dbd) - 0x60) & 0xffff;
    g.setw(0xf3d47, ax);
    g.setw(0xf3d49, bx);
    const t = m.u8(S(0xfa910) + (((ax + 0xa0) & 0xffff) >>> 4) + (((bx + 0x5c) & 0xfff0) * 8)) & 0x7f;
    const set = m.u32(S(0x105e32) + g.w(0x1078bc) * 4);
    const al = m.u8(set + t * 4 + 3);
    if (al !== 0xff) {
      g.setb(0xff32c, al);
      g.setb(0xff32f, 0);
      g.setb(0xff32d, 0);
      g.setb(0xff32e, 0);
      g.setw(0xf3ebf, 0);
      g.setb(0xff32f, 4);
      spawnDust(g, 4);
    }
    m.w16(ebp, 0xffff);
  }
}

// 0x5a179: draw the bullet (plot [0xf4378] or rotated sprite 0x466a8)
function bulletDraw(g, ebp) {
  const m = g.m;
  let ax = s16(g.w(0xf3dbb) - g.w(0xf3f60));
  let bx = s16(g.w(0xf3dbd) - g.w(0xf3f64));
  if (!(m.u8(ebp + 0x1a) & 1)) {
    if (ax < g.sw(0xf40fc) || ax > g.sw(0xf4104) || bx < g.sw(0xf4100)) return;
    if (s16(bx + 2) > g.sw(0xf4108)) return;
    // CALL [0xf4378]: SVGA 0x3d646, a 2x2 dot (colour (+4 & 0xf0) + 0x17) through
    // FUN_0003d5d9; only its bank switching is game memory
    if (g.b(0xff352) === 0) { // VGA: FUN_000800c2
      g.vgaCallPtr(0xf4378, ax & 0xffff, bx & 0xffff, 0, ((m.u8(ebp + 4) & 0xf0) + 0x17) & 0xff);
      return;
    }
    const t = (g.d(0xf4378) - D_CODE) >>> 0;
    if (t !== 0x3d646) { drawBoundary(g, 0x5a1cd, `bullet plot [0xf4378] = 0x${t.toString(16)}`); return; }
    const dl = ((m.u8(ebp + 4) & 0xf0) + 0x17) & 0xff;
    fxPixel(g, ax, bx, dl);
    fxPixel(g, ax + 1, bx, dl);
    fxPixel(g, ax + 1, bx + 1, dl);
    fxPixel(g, ax, bx + 1, dl);
    putPixel(g, ax, bx, dl);
    putPixel(g, ax + 1, bx, dl);
    putPixel(g, ax + 1, bx + 1, dl);
    putPixel(g, ax, bx + 1, dl);
    return;
  }
  ax = s16(ax - 8);
  bx = s16(bx - 8);
  if (ax > g.sw(0xf4104) || bx > g.sw(0xf4108)) return;
  if (ax < s16(g.w(0xf40fc) - 0x10) || bx < s16(g.w(0xf4100) - 0x10)) return;
  m.w8(ebp + 0x19, m.u8(ebp + 0x19) ^ 1);
  g.setw(0xd052c, 1);
  g.setd(0xf4130, (0xff - m.u8(ebp + 0x18)) >>> 0);
  // CALL 0x466a8 (the rotozoom entry itself): sprite 0x554 + frame +0x19
  const d = new Draw(g);
  d.rotozoomDirect(ax & 0xffff, bx & 0xffff, (m.u8(ebp + 0x19) + 0x554) & 0xffff);
  d.done();
}

// FUN_00059f76 do_bullets
export function doBullets(g) {
  videoCall(g, 0xf436c, 0x59f76);
  let ebp = S(0x17fd54);
  for (let n = 0xc8; n > 0; n--, ebp += 0x1c) {
    if (g.m.u16(ebp) !== 0xffff) bullet(g, ebp);
  }
}

// projectiles: src/game/subsys/projectiles.js

register(0x59f76, doBullets);
