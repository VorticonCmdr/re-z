// Short-lived visual effects that append to the per-pass sprite list (0xf4978.., pointer
// 0xf4010; chain records 0xf55fa.., pointer 0xf401c): explosions, exhaust fumes, sand
// spurts, missile trails; and the fort door slide.
import { damageUnit, unitKilled, unitDies, vehicleDestroyed } from './damage.js';
import { vehicleTarget, cpuTargetList, callForHelp } from './engage.js';
import { spawnBlood } from './particles.js';
import { S } from '../memory.js';
import { register } from '../pass.js';
import { spriteRoom, s16, s8 } from './fxcommon.js';
import { playSample, panToScreenX, nearView } from './sound.js';
import { spawnBurning, spawnDebris, spawnSparks } from './particles.js';
import { Draw } from './draw.js';

// ---------------------------------------------------------------- do_exhaust_fumes 0x7e34c
// 20 records of 6 bytes at 0x17a9e0: +0 x (0xffff = free), +2 y (negative = rising puff),
// +4 frame, +5 kind (bit 7 = drifting smoke, low bits = direction 0x13be4c).
export function doExhaustFumes(g) {
  const m = g.m;
  let edi = g.d(0xf4010);
  let ebp = S(0x17a9e0);
  const put = (x, y, spr) => {
    m.w16(edi, x & 0xffff);
    m.w16(edi + 2, y & 0xffff);
    m.w16(edi + 4, spr & 0xffff);
    m.w16(edi + 6, 0xff);
    edi += 8;
  };
  for (let n = 0x14; n > 0; n--, ebp += 6) {
    if (m.u16(ebp) === 0xffff) continue;
    const kind = m.u8(ebp + 5);
    if (kind & 0x80) {
      if (spriteRoom(g, edi)) {
        put(m.u16(ebp) - g.w(0xf3f60), m.u16(ebp + 2) - g.w(0xf3f64), (m.u8(ebp + 4) & 0x7f) + 0x70e);
        const d = S(0x13be4c) + (kind & 0x7f) * 4;
        m.w16(ebp, (m.u16(ebp) + m.u16(d)) & 0xffff);
        m.w16(ebp + 2, (m.u16(ebp + 2) + m.u16(d + 2)) & 0xffff);
      }
      if (g.b(0xfe91b) !== 0) continue;
      const f = (m.u8(ebp + 4) + 1) & 0xff;
      m.w8(ebp + 4, f);
      if (s8(f) >= 6) m.w16(ebp, 0xffff);
    } else if (m.u16(ebp + 2) & 0x8000) {
      if (spriteRoom(g, edi)) {
        const spr = ((((kind << 2) & 0xff) + m.u8(ebp + 4)) & 0xff) + 0x4f4;
        put(m.u16(ebp) - g.w(0xf3f60), -m.u16(ebp + 2) - g.w(0xf3f64), spr);
      }
      if (g.b(0xfe91b) !== 0) continue;
      const f = (m.u8(ebp + 4) + 1) & 0xff;
      m.w8(ebp + 4, f);
      if (f !== 4) continue;
      m.w8(ebp + 4, 5);
      m.w16(ebp + 2, -m.u16(ebp + 2) & 0xffff);
    } else {
      if (spriteRoom(g, edi)) {
        const spr = (((((kind << 3) & 0xff) - kind) & 0xff) + m.u8(ebp + 4) & 0xff) + 0x580;
        put(m.u16(ebp) - g.w(0xf3f60), m.u16(ebp + 2) - g.w(0xf3f64), spr);
      }
      if (g.b(0xfe91b) !== 0) continue;
      const f = (m.u8(ebp + 4) + 1) & 0xff;
      m.w8(ebp + 4, f);
      if (s8(f) >= 7) m.w16(ebp, 0xffff);
    }
  }
  g.setd(0xf4010, edi);
}

// ---------------------------------------------------------------- do_sand_spurts 0x59e01
// 20 records of 8 bytes at 0x177ed4: +0 x, +2 y, +4 frame, +6 bit 0 = water splash
export function doSandSpurts(g) {
  const m = g.m;
  let edi = g.d(0xf4010);
  let ebp = S(0x177ed4);
  for (let n = 0x14; n > 0; n--, ebp += 8) {
    if (m.u16(ebp) === 0xffff) continue;
    // FUN_00059e2d
    const water = m.u8(ebp + 6) & 1;
    draw: {
      const ax = s16(m.u16(ebp) - g.w(0xf3f60));
      if (ax < -8 || ax >= g.sw(0xf4104)) break draw;
      const bx = s16(m.u16(ebp + 2) - g.w(0xf3f64));
      if (bx <= -8 || bx >= g.sw(0xf4108)) break draw;
      if (!spriteRoom(g, edi)) break draw;
      g.setw(0xf3e93, ax & 0xffff);
      g.setw(0xf3e95, bx & 0xffff);
      m.w16(edi, ax & 0xffff);
      m.w16(edi + 2, bx & 0xffff);
      m.w16(edi + 4, (m.u16(ebp + 4) + g.w(water ? 0x133070 : 0x133082)) & 0xffff);
      m.w16(edi + 6, 0xff);
      edi += 8;
    }
    if (g.b(0xfe91b) !== 0) continue;
    const f = (m.u8(ebp + 4) + 1) & 0xff;
    m.w8(ebp + 4, f);
    const lim = g.b(water ? 0x13307e : 0x13307c);
    if (!(s8(f) < s8(lim))) m.w16(ebp, 0xffff);
  }
  g.setd(0xf4010, edi);
}

// ---------------------------------------------------------------- do_missile_trails 0x59465
// 400 records of 10 bytes at 0x16e424: +0 x, +2 y, +4 frame, +5 frame countdown, +6 start
// delay, +7 bit 0 = angle from the caller's EBP+0x18. Visible ones are drawn at once with the
// rotozoom routine [0xf4308] (src/game/subsys/draw.js Draw).
export function doMissileTrails(g) {
  const m = g.m;
  let esi = S(0x16e424);
  for (let n = 0x190; n > 0; n--, esi += 0xa) {
    if (m.u16(esi) === 0xffff) continue;
    const d = m.u8(esi + 6);
    if (d !== 0) {
      m.w8(esi + 6, d - 1);
      continue;
    }
    const ax = s16(m.u16(esi) - g.w(0xf3f60));
    const bx = s16(m.u16(esi + 2) - g.w(0xf3f64));
    if (ax > -8 && bx > -8 && ax < g.sw(0xf4104) && bx < g.sw(0xf4108)) {
      // 0x594e1: sprite 0x65a + frame, angle 0, zoom 1, through the rotozoom [0xf4308]; with
      // +7 bit 0 (0x594c6) the angle 0xff - [EBP + 0x18] of the main loop's EBP, which do_bullets
      // leaves one entry past its table (0x17fd54 + 200 * 0x1c = 0x181334, where the stationary
      // effects table starts: EBP + 0x18 = 0x18134c); FUN_0001a37a (destroy_forts) keeps EBP
      // [static; oracle: level 18 pass 4693, EBP = 0x37f334 live at 0x594cc]
      let angle = 0;
      if (m.u8(esi + 7) & 1) {
        angle = (0xff - g.b(0x18134c)) >>> 0;
      }
      g.setd(0xf4130, angle);
      g.setw(0xd052c, 1);
      const d = new Draw(g);
      d.rotozoom(ax & 0xffff, bx & 0xffff, (m.u8(esi + 4) + 0x65a) & 0xffff);
      d.done();
    }
    const c = (m.u8(esi + 5) - 1) & 0xff;
    m.w8(esi + 5, c);
    if (!(c & 0x80)) continue;
    m.w8(esi + 5, 2);
    const f = (m.u8(esi + 4) + 2) & 0xff;
    m.w8(esi + 4, f);
    if (s8(f) >= 7) m.w16(esi, 0xffff);
  }
}

// ---------------------------------------------------------------- fort_doors 0x135d9
// On odd animation passes slide the door word 0xf3d55 by the step 0xf3d57 between 0 and 5.
export function fortDoors(g) {
  if (g.b(0xfe91b) === 0) return;
  const m = g.m;
  const esi = S(0xf3d55);
  const ax = m.u16(esi + 2);
  if (ax === 0) return;
  const r = (m.u16(esi) + ax) & 0xffff;
  m.w16(esi, r);
  if (r === 0) {
    m.w16(esi + 2, 0);
    return;
  }
  if (!(r & 0x8000)) {
    const lo = s8(r & 0xff);
    if (lo < 5) return;
    if (lo > 5) m.w16(esi, (r - ax) & 0xffff);
    m.w16(esi + 2, 0);
    return;
  }
  m.w16(esi, (r - ax) & 0xffff);
  m.w16(esi + 2, 0);
}

// ---------------------------------------------------------------- do_explosions 0x841a3
// 50 records of 10 bytes at 0x16f3c4: +0 x, +2 y, +4 frame, +5 size, +6 team that is spared
// (0xff = none), +7 attacker unit (0xff = none), +8 flags (1 big, 2 small, 4 shrinking).
export function doExplosions(g) {
  const st = { edi: g.d(0xf4010) };
  let ebp = S(0x16f3c4);
  for (let n = 0x32; n > 0; n--, ebp += 0xa) {
    if (g.m.u16(ebp) !== 0xffff) explosion(g, st, ebp);
  }
  g.setd(0xf4010, st.edi);
}

// FUN_000841cf
function explosion(g, st, ebp) {
  const m = g.m;
  const fl = m.u8(ebp + 8);
  const size = s8(m.u8(ebp + 5));
  draw: {
    const ax = s16(m.u16(ebp) - g.w(0xf3f60));
    if (ax < -0x20 || ax >= g.sw(0xf4104)) break draw;
    const bx = s16(m.u16(ebp + 2) - g.w(0xf3f64));
    if (bx <= -0x20 || bx >= g.sw(0xf4108)) break draw;
    let edi = st.edi;
    if (!spriteRoom(g, edi)) break draw;
    m.w16(edi, ax & 0xffff);
    const frame = m.u8(ebp + 4);
    const lift = fl & 2 ? 0 : m.u8(S(0x13c934) + frame);
    m.w16(edi + 2, (lift + bx + 0x10) & 0xffff);
    if (s8(g.b(0xff36d)) > 1 && size > 0x30) {
      // 0x84311: big explosion: chain record drawn higher with a y offset
      m.w16(edi + 4, (g.d(0xf401c) - S(0xf55fa)) & 0xffff);
      m.w16(edi + 6, 0xffff);
      const cx = (frame + (fl & 1 ? g.w(0x133074) : 0x18b)) & 0xffff;
      const c = g.d(0xf401c);
      m.w16(c, m.u16(edi));
      m.w16(c + 2, (m.u16(edi + 2) - 0x10) & 0xffff);
      m.w16(c + 4, cx);
      const al = (((m.u8(ebp + 5) - 0x30) & 0xff) >> 3) & 0xff;
      m.w8(c + 6, -al & 0xff);
      m.w16(c + 2, (m.u16(c + 2) - al * 2) & 0xffff);
      m.w8(c + 7, 1);
      g.setd(0xf401c, c + 0x10);
      st.edi = edi + 8;
      break draw;
    }
    let spr = frame;
    if (fl & 2) spr += 0x1707;
    else if (fl & 1) spr += g.w(size > 0x18 ? 0x133074 : 0x133076);
    else spr += 0x18b;
    m.w16(edi + 4, spr & 0xffff);
    m.w16(edi + 6, 0xf0ff);
    st.edi = edi + 8;
  }
  // 0x842aa: advance on even animation passes
  if (g.b(0xfe91b) !== 0) return;
  if (fl & 4) {
    const f = (m.u8(ebp + 4) - 1) & 0xff;
    m.w8(ebp + 4, f);
    if (f === 0) m.w16(ebp, 0xffff);
    return;
  }
  const f = (m.u8(ebp + 4) + 1) & 0xff;
  m.w8(ebp + 4, f);
  if (f === 3) {
    explosionBlast(g, st, ebp);
    return;
  }
  let lim;
  if (fl & 1) lim = s8(g.w(size > 0x18 ? 0x133078 : 0x13307a) & 0xff);
  else lim = fl & 2 ? 7 : 0xc;
  if (s8(f) < lim) return;
  m.w16(ebp, 0xffff);
}

// 0x84384: frame 3: the blast kills critters around it and damages units
function explosionBlast(g, st, ebp) {
  const m = g.m;
  const ax = (m.u16(ebp) - 6) & 0xffff;
  const bx = (m.u16(ebp + 2) + 0xa) & 0xffff;
  const cx = (ax + 0x2c) & 0xffff;
  const dx = (bx + 0x20) & 0xffff;
  crittersInBlast(g, ax, bx);
  unitsInBox(g, ax, bx, cx, dx);
  const spare = m.u8(ebp + 6), attacker = m.u8(ebp + 7);
  let p = S(0x1b0f95);
  for (;;) {
    const u = m.u8(p++);
    if (u === 0xff) return;
    const unit = S(0x162e54) + ((u * 0xb8) & 0xffff);
    const a = m.u8(unit + 0x31);
    if (!(a & 4)) continue;
    if (spare !== 0xff) {
      if ((a & 3) === spare) continue;
      if (attacker !== 0xff) {
        // 0x843ea: the hit unit's turret / group turn on the attacker, its CPU list and call
        const esi = S(0x162e54) + ((0xb8 * attacker) & 0xffff);
        g.setd(0xf4134, esi);
        vehicleTarget(g, unit, esi); // FUN_00075635
        cpuTargetList(g, unit, attacker); // FUN_0009c181 (DH = the attacker)
        callForHelp(g, unit, esi); // FUN_0009b513 with EBP = the attacker
      }
    }
    // the particle counts: CX is 0 after FUN_0006381d, plus 4/8/16/32 (vehicles) or
    // 1/2/4/8 (soldiers) by detail
    const det = g.b(0xff36d);
    const parts = () => {
      g.setw(0xf3d47, m.u16(unit + 0x2c) - 0x92);
      g.setw(0xf3d49, m.u16(unit + 0x2e) - 0x52);
      g.setb(0xff32f, 0);
      g.setb(0xff32d, 4);
      g.setb(0xff32e, 0);
      g.setw(0xf3ebf, 0xfa);
    };
    if (m.u8(unit + 0x79) === 1) {
      parts();
      spawnDebris(g, det === 0 ? 4 : det === 1 ? 8 : det === 2 ? 0x10 : 0x20); // FUN_0006a7f5
      if (damageUnit(g, unit, m.u8(ebp + 5))) {
        vehicleDestroyed(g, unit); // FUN_000845fe
        unitDies(g, unit); // FUN_000604cc
      }
      continue;
    }
    if (m.u8(unit + 0x35) === 0x12) continue;
    parts();
    spawnBlood(g, det === 0 ? 1 : det === 1 ? 2 : det === 2 ? 4 : 8); // FUN_0006a869
    if (!damageUnit(g, unit, m.u8(ebp + 5))) continue;
    if (m.u8(unit + 0x79) === 2) {
      // 0x8455c: a gun: FUN_000845fe with [0x1c543e] = 1, FUN_000604cc, sparks (sprite 0x22d, 2 / 4 / 8 / 16 by detail)
      g.setb(0x1c543e, 1);
      vehicleDestroyed(g, unit);
      g.setb(0x1c543e, 0);
      unitDies(g, unit);
      g.setw(0xf3d47, m.u16(unit + 0x2c) - 0x9a);
      g.setw(0xf3d49, m.u16(unit + 0x2e) - 0x50);
      g.setb(0xff32f, 0);
      g.setb(0xff32d, 0xc);
      g.setb(0xff32e, m.u8(unit + 0x62) & 3);
      g.setw(0xf3ebf, 0x22d);
      g.setb(0xff342, 5);
      spawnSparks(g, det === 0 ? 2 : det === 1 ? 4 : det === 2 ? 8 : 0x10); // FUN_0006aa11
      continue;
    }
    unitKilled(g, unit); // FUN_0008479d
  }
}

// FUN_00087143: critters within 0x18 of (AX, BX) die; AX/BX follow each killed critter
export function crittersInBlast(g, ax, bx) {
  const m = g.m;
  let esi = S(0x182f54);
  for (let n = 0x64; n > 0; n--, esi += 0x40) {
    if (m.u16(esi) === 0xffff) continue;
    if (m.u8(esi + 0x27) !== 0) continue;
    if (m.u8(esi + 0x36) & 0x30) continue;
    if (m.u8(esi + 0x3d) === 6) continue;
    if (m.u8(esi + 0x20) === 0) continue;
    let cx = (m.u16(esi) - ax) & 0xffff;
    let dx = (m.u16(esi + 2) - bx) & 0xffff;
    if (cx & 0x8000) cx = -cx & 0xffff;
    if (dx & 0x8000) dx = -dx & 0xffff;
    if (cx > 0x18 || dx > 0x18) continue;
    ({ ax, bx } = critterDeathAt(g, esi));
  }
}

// 0x87199 / 0x87233: kill critter ESI (frame reset, record freed, death effects)
export function critterDeathAt(g, esi) {
  const m = g.m;
  m.w8(esi + 0x2e, 0);
  m.w8(esi + 0x35, 0);
  m.w8(esi + 0x36, 0x10);
  m.w8(esi + 0x3a, 0);
  const ax = m.u16(esi);
  m.w16(esi, 0xffff);
  const bx = m.u16(esi + 2);
  let c = m.u16(esi + 0x16);
  if (c & 0x8000) c = -c & 0xffff;
  critterDeath(g, ax, bx, c);
  return { ax, bx };
}

// FUN_00085fce: death of a critter: two samples (if near the view) and burning debris
function critterDeath(g, ax, bx, cx) {
  if (nearView(g, ax, bx)) {
    for (const id of [7, 0x73]) {
      g.setb(0x134471, 0xff);
      if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, id));
      panToScreenX(g, g.b(0x134471));
    }
  }
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, 0);
  g.setb(0xff342, 0);
  g.setw(0xf3ebf, cx);
  g.setw(0xf3d47, ax - 0xa0);
  g.setw(0xf3d49, bx - 0x5c);
  spawnBurning(g, 1);
}

// FUN_0006381d: units whose (x, y) + 8 (+8 more for vehicles) lie in [AX..CX] x [BX..DX],
// from the 3x3 sectors around (AX, BX) (offsets 0x139170) into the list 0x1b0f95
export function unitsInBox(g, ax, bx, cx, dx) {
  const m = g.m;
  g.setw(0xf3de5, ax);
  g.setw(0xf3de7, bx);
  g.setw(0xf3dbb, cx);
  g.setw(0xf3dbd, dx);
  const sector = (((ax & 0xffff) >> 7) + ((((bx & 0xffff) >> 7) << 4) & 0xffff)) & 0xff;
  let ebp = S(0x139170);
  let edi = S(0x1b0f95);
  for (let n = 0; n < 9; n++) {
    const s = sector + s8(m.u8(ebp));
    ebp = (ebp & 0xffff0000) | ((ebp + 1) & 0xffff); // INC BP
    const cnt = m.u8(S(0x1b5df0) + s);
    if (cnt === 0) continue;
    let esi = (S(0x1b3df0) + ((s << 5) | 0)) >>> 0;
    for (let k = cnt; k > 0; k--) {
      const u = m.u8(esi++);
      const unit = S(0x162e54) + ((u * 0xb8) & 0xffff);
      const big = m.u8(unit + 0x79) === 1 ? 8 : 0;
      const x = s16(m.u16(unit + 0x2c) + big + 8);
      if (x < g.sw(0xf3de5) || x > g.sw(0xf3dbb)) continue;
      const y = s16(m.u16(unit + 0x2e) + big + 8);
      if (y < g.sw(0xf3de7) || y > g.sw(0xf3dbd)) continue;
      m.w8(edi++, u);
    }
  }
  m.w8(edi, 0xff);
}

register(0x7e34c, doExhaustFumes);
register(0x59e01, doSandSpurts);
register(0x59465, doMissileTrails);
register(0x135d9, fortDoors);
register(0x841a3, doExplosions);
