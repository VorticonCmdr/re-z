// do_birds (0x87e8c): flying birds, only at detail level 3 (0xff36d) with birds enabled
// (0xf3f1b). 32 records of 0x3c bytes at 0x184a48: +0 x (0xffff = free), +2 y, +4 hover
// countdown, +8 sprite base (gliding), +0xe colour word pointer, +0x12/+0x14/+0x16 frame
// range, +0x1a wait, +0x1e speed/altitude, +0x20 target, +0x22 landing sprite (0xffff = never
// lands), +0x24 walking sprite, +0x29 frames per direction, +0x2a direction, +0x2b frame,
// +0x2c/+0x2e speed countdown/reload, +0x30 colour, +0x31 shadow offset, +0x32/+0x33 flags,
// +0x35 frame toggle, +0x37 target direction, +0x39/+0x3a counters.
import { S } from '../memory.js';
import { rand, randAlt } from '../core.js';
import { register } from '../pass.js';
import { randRange, spriteRoom, mapCell, s16, s8 } from './fxcommon.js';
import { playSample, panToScreenX } from './sound.js';
import { spawnDebris } from './particles.js';
import { lowMemoryWord } from './critters.js';

const BIRDS = 0x184a48;
const tileset = (g) => g.b(0xd2402 + 0xf0 * g.b(0xf3d63));

export function doBirds(g) {
  if (g.w(0xf3f1b) === 0) return;
  if (g.b(0xff36d) !== 3) return;
  const st = { edi: g.d(0xf4010) };
  let esi = S(BIRDS);
  for (let n = 0x20; n > 0; n--, esi += 0x3c) {
    if (g.m.u16(esi) !== 0xffff) bird(g, st, esi);
  }
  g.setd(0xf4010, st.edi);
}

// FUN_00087e69: free bird record or null
function freeBird(g) {
  let edi = S(BIRDS);
  for (let n = 0x20; n > 0; n--, edi += 0x3c) if (g.m.u16(edi) === 0xffff) return edi;
  return null;
}

// FUN_00087d60: spawn a bird. r = {ax, bx, cx, dl, ch, esi}; direction in 0xf3e93
export function spawnBird(g, r) {
  if (g.w(0xf3f1b) === 0 || g.b(0xff36d) !== 3) return;
  const edi = freeBird(g);
  if (edi === null) return;
  const m = g.m;
  m.w16(edi, r.ax);
  m.w16(edi + 2, r.bx);
  m.w16(edi + 0x1a, 0);
  m.w8(edi + 0x2a, g.b(0xf3e93));
  g.setw(0xf3e97, r.cx);
  const t = S(0x13cb55) + (r.cx & 0xff) * 16;
  const ax = m.u16(t), bx = m.u16(t + 2);
  m.w8(edi + 0x29, bx & 0xff);
  m.w16(edi + 0x12, ax);
  m.w16(edi + 0x14, ax);
  m.w16(edi + 0x16, (bx + ax) & 0xffff);
  m.w16(edi + 0x22, m.u16(t + 4));
  m.w16(edi + 0x24, m.u16(t + 6));
  m.w16(edi + 8, m.u16(t + 8));
  m.w8(edi + 0x32, 0);
  m.w8(edi + 0x33, 0);
  m.w8(edi + 0x39, 8);
  m.w8(edi + 0x2b, 0);
  m.w8(edi + 0x35, 0);
  m.w8(edi + 0x2c, r.dl);
  m.w8(edi + 0x2e, r.dl);
  m.w8(edi + 0x2d, (r.cx >> 8) & 0xff);
  m.w8(edi + 0x2f, 0);
  m.w8(edi + 0x30, 0);
  m.w8(edi + 0x31, 0);
  m.w8(edi + 0x1e, 0);
  let esi = r.esi >>> 0;
  if (esi === 0xffffffff) return;
  m.w8(edi + 0x32, m.u8(edi + 0x32) | 0x44);
  const w = esi < 0x1000 ? lowMemoryWord(g, esi) : m.u16(esi);
  if (w !== 0x7e && w !== 0x7d && w !== 0x7c) {
    esi = (esi + 2) >>> 0;
    m.w8(edi + 0x30, w >> 8);
  }
  m.w32(edi + 0xe, esi);
}

// FUN_0006b236: a shot bird: feathers (debris) at its position; the particle slot found
// first (or the end of the pool) gets the origin and is then marked free again
function feathers(g, ax, bx) {
  const m = g.m;
  let n = g.d(0x1c5414);
  if (n === 0) g.unsupported(0x6c667, 'LOOP with ECX = 0 in FUN_0006c651');
  let ebp = S(0x149714);
  for (; n > 0; n--, ebp += 0x2c) if (m.u16(ebp) === 0xfc18) break;
  m.w16(ebp + 6, (ax - 0x9a) & 0xffff);
  m.w16(ebp + 8, (bx - 0x50) & 0xffff);
  g.setw(0xf3d47, m.u16(ebp + 6));
  g.setw(0xf3d49, m.u16(ebp + 8));
  g.setb(0xff32f, 0);
  g.setb(0xff32e, 0);
  g.setb(0xff32d, 4);
  g.setw(0xf3ebf, 0xfa);
  spawnDebris(g, (rand(g, 0x6b2a2) & 0xf) + 0x20);
  m.w16(ebp, 0xfc18);
}

// FUN_000886e1 / FUN_0008868f: step along the direction (take-off / landing glide)
function glide(g, esi, bx, up) {
  const m = g.m;
  const e = (m.u8(esi + 0x2a) & 0xe0) >> 5;
  m.w16(esi, (m.u16(esi) + s8(m.u8(S(0x13cabc) + e)) * bx) & 0xffff);
  const ay = s8(m.u8(S(0x13cabd) + e));
  if (bx !== 0) bx -= 1;
  const d = (ay * bx) & 0xffff;
  m.w16(esi + 2, (m.u16(esi + 2) + (up ? -d : d)) & 0xffff);
  return bx;
}

// FUN_0008861a: landing approach (bit 3 of +0x33); returns CF
function landing(g, esi) {
  const m = g.m;
  if (!(m.u8(esi + 0x33) & 8)) return false;
  const c = m.u8(esi + 0x39);
  const k = s16(c) > 7 ? 3 : s16(c) >= 4 ? 2 : 1;
  const bx = glide(g, esi, k, false);
  const e = (m.u8(esi + 0x2a) & 0xe0) >> 5;
  m.w16(esi, (m.u16(esi) + s8(m.u8(S(0x13cabc) + e)) * bx) & 0xffff);
  const al = ((m.u8(esi + 0x2a) >> 4) & 0xc) + 4;
  m.w8(esi + 0x31, (m.u8(esi + 0x31) + 1) & 0xff);
  const f = (m.u8(esi + 0x2b) + 1) & 0xff;
  m.w8(esi + 0x2b, f);
  if (f !== al) return true;
  m.w8(esi + 0x2b, al - 4);
  const n = (m.u8(esi + 0x39) - 1) & 0xff;
  m.w8(esi + 0x39, n);
  if (n !== 0) return true;
  m.w8(esi + 0x33, (m.u8(esi + 0x33) & 0xf7) | 0x20);
  m.w16(esi + 2, (m.u16(esi + 2) + 1) & 0xffff);
  m.w8(esi + 0x39, (rand(g, 0x88682) & 0xf) | 3);
  return true;
}

// FUN_0008859c: walking on the ground (bit 5); returns CF
function walking(g, esi) {
  const m = g.m;
  if (!(m.u8(esi + 0x33) & 0x20)) return false;
  const al = ((m.u8(esi + 0x2a) >> 4) & 0xc) + 3;
  const f = (m.u8(esi + 0x2b) + 1) & 0xff;
  m.w8(esi + 0x2b, f);
  if (f !== al) return true;
  const r = rand(g, 0x885c2) & 2;
  m.w8(esi + 0x2b, ((al - 3) + r) & 0xff);
  const n = (m.u8(esi + 0x39) - 1) & 0xff;
  m.w8(esi + 0x39, n);
  if (n !== 0) return true;
  m.w8(esi + 0x33, (m.u8(esi + 0x33) & 0xdf) | 0x10);
  const d = m.u8(esi + 0x2a);
  if (d === 0x40) m.w16(esi, (m.u16(esi) + 2) & 0xffff);
  else if (d === 0xc0) m.w16(esi, (m.u16(esi) - 2) & 0xffff);
  m.w8(esi + 0x39, m.u8(esi + 0x3a));
  m.w8(esi + 0x2b, ((m.u8(esi + 0x2a) >> 4) & 0xc) + 3);
  return true;
}

// FUN_00088539: taking off (bit 4); returns CF
function takingOff(g, esi) {
  const m = g.m;
  if (!(m.u8(esi + 0x33) & 0x10)) return false;
  const ax = (9 - m.u8(esi + 0x39)) & 0xffff;
  glide(g, esi, ax >= 5 ? 3 : 2, true);
  const al = (m.u8(esi + 0x2a) >> 4) & 0xc;
  m.w8(esi + 0x31, (m.u8(esi + 0x31) - 1) & 0xff);
  const f = (m.u8(esi + 0x2b) - 1) & 0xff;
  m.w8(esi + 0x2b, f);
  if (f !== al) return true;
  m.w8(esi + 0x2b, al + 3);
  const n = (m.u8(esi + 0x39) - 1) & 0xff;
  m.w8(esi + 0x39, n);
  if (n !== 0) return true;
  if (m.u8(esi + 0x2a) === 0) m.w16(esi + 2, (m.u16(esi + 2) + s8(m.u8(esi + 0x31))) & 0xffff);
  m.w8(esi + 0x33, m.u8(esi + 0x33) & 0xef);
  m.w8(esi + 0x39, 0x14);
  m.w8(esi + 0x2b, 0);
  m.w8(esi + 0x2c, 1);
  return false;
}

// FUN_00088733: turn back near the map edge; CF = turning started
function edgeTurn(g, esi) {
  const m = g.m;
  const cx = s16(g.w(0xf3d17) - 0x40), dx = s16(g.w(0xf3d19) - 0x40);
  const al = m.u8(esi + 0x2a);
  const set = (dir) => {
    m.w8(esi + 0x37, dir);
    m.w8(esi + 0x33, m.u8(esi + 0x33) | 3);
    return true;
  };
  const x = m.s16(esi);
  if (x < 0 || x <= 0x40) {
    if (al === 0x80 || al < 0x80) return false;
    return set(0x80);
  }
  if (s16(x + 0x20) >= cx) {
    if (al === 0 || al > 0x80) return false;
    return set(0);
  }
  const y = m.s16(esi + 2);
  if (y < 0 || y <= 0x40) {
    if (al === 0xc0) return false;
    if (al >= 0x40 && al < 0xc0) return false;
    return set(0xc0);
  }
  if (s16(y + 0x20) >= dx) {
    if (al === 0x40 || al < 0x40 || al > 0xc0) return false;
    return set(0x40);
  }
  return false;
}

// FUN_000887e3: soldiers (+0x35 0/1, not vehicles) near the bird react (unit logic). The
// original stores the random number, not the bird x, as the x of the test (0x88871).
function scareSoldiers(g, bx) {
  const m = g.m;
  const r = rand(g, 0x887e9) & 0x7f;
  if (r > 4) return;
  m.w16(S(0x88871), r); // code-object bytes used as variables
  m.w16(S(0x88873), bx);
  let edi = S(0x162e54);
  for (let n = 0xf0; n > 0; n--, edi += 0xb8) {
    if (!(m.u8(edi + 0x31) & 4)) continue;
    const t = m.u8(edi + 0x79);
    if (t === 1 || t === 2) continue;
    const s = m.u8(edi + 0x35);
    if (s !== 1 && s !== 0) continue;
    const dx = s16(m.u16(S(0x88871)) - m.u16(edi + 0x2c));
    const dy = s16(m.u16(S(0x88873)) - m.u16(edi + 0x2e));
    if (((dx * dx + dy * dy) >>> 0) > 0x100) continue;
    g.unsupported(0x8885f, 'soldier reacts to a bird (FUN_00062979: unit logic)');
  }
}

// descend +0x1e by one towards +0x20 (0x881b1 / 0x881e7)
function descend(m, esi) {
  let ax = (m.u16(esi + 0x1e) - 1) & 0xffff;
  const t = m.u16(esi + 0x20);
  const diff = (ax - t) & 0xffff;
  if (diff & 0x8000 || !(ax > t)) ax = t;
  m.w16(esi + 0x1e, ax);
  return ax === t;
}

// FUN_00087ecb: one bird
function bird(g, st, esi) {
  const m = g.m;
  const wait = m.u16(esi + 0x1a);
  if (wait !== 0) {
    m.w16(esi + 0x1a, wait - 1);
    return;
  }
  if (m.s16(esi + 0x1e) < 0) m.w16(esi + 0x1e, 0);
  let ax = m.u16(esi), bx = m.u16(esi + 2);
  let ecx;
  const f32 = m.u8(esi + 0x32), f33 = m.u8(esi + 0x33);
  if (f32 & 1 || f33 & 0x40) ecx = ((m.u8(esi + 0x2a) >> 6) + m.u16(esi + 8)) & 0xffff;
  else {
    if (f33 & 0x18) {
      bx = (bx + 4) & 0xffff;
      const d = m.u8(esi + 0x2a);
      if (d === 0x40 || d === 0xc0) ax = (ax + 4) & 0xffff;
      ecx = m.u16(esi + 0x22);
    } else if (f33 & 0x20) {
      ecx = m.u16(esi + 0x24);
      ax = (ax + 4) & 0xffff;
      bx = (bx + 4) & 0xffff;
    } else ecx = m.u16(esi + 0x12);
    ecx = (ecx + s8(m.u8(esi + 0x2b))) | 0;
  }
  ax = s16(ax - g.w(0xf3f60));
  bx = s16(bx - g.w(0xf3f64));
  draw: {
    if (ax > g.sw(0xf4104) || bx > g.sw(0xf4108)) break draw;
    if (s16(ax - g.w(0xf40fc)) < -0x80 || s16(bx - g.w(0xf4100)) < -0x80) break draw;
    const edi = st.edi;
    if (!spriteRoom(g, edi)) break draw;
    m.w16(edi, ax & 0xffff);
    m.w16(edi + 2, bx & 0xffff);
    m.w16(edi + 4, ecx & 0xffff);
    if ((randAlt(g) & 0x7f) === 0) {
      g.setb(0x134471, 0xff);
      if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x7a));
      panToScreenX(g, g.b(0x134471));
    }
    if (!(m.u8(esi + 0x32) & 0xc)) {
      m.w8(edi + 6, m.u8(esi + 0x32) & 3);
      m.w8(edi + 7, (m.u8(esi + 0x31) - 0x40) & 0xff);
      st.edi = edi + 8;
      break draw;
    }
    // 0x884ca: chain record (shadow lifted by 0x60)
    const ebp = g.d(0xf401c);
    m.w16(edi + 4, (ebp - S(0xf55fa)) & 0xffff);
    m.w16(edi + 6, 0xffff);
    const by = (bx + 0x60) & 0xffff;
    m.w16(edi + 2, by);
    st.edi = edi + 8;
    m.w16(ebp, ax & 0xffff);
    m.w16(ebp + 2, by);
    m.w16(ebp + 4, ecx & 0xffff);
    m.w8(ebp + 0xe, (m.u8(esi + 0x31) - 0x60) & 0xff);
    m.w8(ebp + 6, 0);
    m.w8(ebp + 7, 0x21);
    if (m.u8(esi + 0x32) & 4) {
      m.w8(ebp + 9, m.u8(esi + 0x30));
      m.w8(ebp + 7, m.u8(ebp + 7) | 0x10);
    }
    if (m.u16(esi + 0x1e) !== 0) m.w8(ebp + 6, -(m.s16(esi + 0x1e) >> 1) & 0xff);
    g.setd(0xf401c, ebp + 0x10);
  }
  // 0x88022: speed countdown
  const c = (m.u8(esi + 0x2c) - 1) & 0xff;
  m.w8(esi + 0x2c, c);
  if (c !== 0 && !(c & 0x80)) return;
  let al = m.u8(esi + 0x2e);
  if (m.u8(esi + 0x33) & 0x20) al = (al << 1) & 0xff;
  m.w8(esi + 0x2c, al);
  if (m.u8(esi + 0x33) & 0x80) {
    // falling after being shot
    m.w8(esi + 0x30, (m.u8(esi + 0x30) + 0x10) & 0xff);
    const h = (m.u16(esi + 0x1e) - 2) & 0xffff;
    m.w16(esi + 0x1e, h);
    if (!(h & 0x8000)) return;
    feathers(g, m.u16(esi), m.u16(esi + 2));
    m.w16(esi, 0xffff);
    g.setw(0xf3e93, 0x80);
    spawnBird(g, { ax: 0x100, bx: 0xffc0, cx: 0xff00, dl: tileset(g) === 2 ? 1 : 2, esi: tileset(g) });
    m.w16(esi + 0x1a, 0x64);
    return;
  }
  if (!(m.u8(esi + 0x33) & 0x38)) {
    m.w8(esi + 0x31, -((m.u16(esi + 0x1e) >> 1) & 0xff) & 0xff);
  } else {
    if (landing(g, esi)) return;
    if (walking(g, esi)) return;
    if (takingOff(g, esi)) return;
  }
  // 0x880e2
  scareSoldiers(g, m.u16(esi + 2));
  const d = m.u8(esi + 0x2a);
  m.w16(esi + 0x30, d & 0x3f);
  const base = ((((d & 0xc0) >> 6) * m.u8(esi + 0x29)) + m.u16(esi + 0x14)) & 0xffff;
  m.w16(esi + 0x12, base);
  m.w16(esi + 0x16, (base + m.u8(esi + 0x29)) & 0xffff);
  if (m.u8(esi + 0x33) & 1) {
    if (m.u8(esi + 0x37) === (m.u8(esi + 0x2a) & 0xf8)) m.w8(esi + 0x33, m.u8(esi + 0x33) & 0xfe);
    else m.w8(esi + 0x2a, (m.u8(esi + 0x2a) + (m.u8(esi + 0x33) & 2 ? -2 : 2)) & 0xff);
  }
  // 0x88151: wing frames
  let adv = false;
  if (!(m.u8(esi + 0x32) & 1)) {
    if (m.u8(esi + 0x32) & 2) adv = true;
    else {
      m.w8(esi + 0x35, m.u8(esi + 0x35) ^ 1);
      adv = m.u8(esi + 0x35) !== 0;
    }
    if (adv && !(m.u8(esi + 0x33) & 0x40)) m.w8(esi + 0x2b, (m.u8(esi + 0x2b) + 1) & 0xff);
  }
  if (((m.u8(esi + 0x2b) + m.u16(esi + 0x12)) & 0xffff) === m.u16(esi + 0x16)) m.w8(esi + 0x2b, 0);
  // 0x88183: altitude changes
  if (m.u8(esi + 0x32) & 2) {
    let a = (m.u16(esi + 0x1e) + 1) & 0xffff;
    if (!(a < m.u16(esi + 0x20))) a = m.u16(esi + 0x20);
    m.w16(esi + 0x1e, a);
    if (m.u16(esi + 0x20) === a) m.w8(esi + 0x32, m.u8(esi + 0x32) & 0xfd);
  } else if (m.u8(esi + 0x32) & 1) {
    if (descend(m, esi)) m.w8(esi + 0x32, m.u8(esi + 0x32) & 0xfe);
  } else if (m.u8(esi + 0x33) & 0x40) {
    const h = (m.u16(esi + 4) - 1) & 0xffff;
    m.w16(esi + 4, h);
    if (h === 0) {
      m.w16(esi + 4, 4);
      if (descend(m, esi)) m.w8(esi + 0x33, m.u8(esi + 0x33) & 0xbf);
    }
  }
  // 0x88209: flying
  if (!(m.u8(esi + 0x32) & 0x40)) return;
  const e = (m.u8(esi + 0x2a) & 0xf8) >> 2;
  const vx = s8(m.u8(S(0x13ca6c) + e)), vy = s8(m.u8(S(0x13ca6c) + e + 1));
  g.setw(0xf3e95, vx & 0xffff);
  g.setw(0xf3e97, vy & 0xffff);
  const sp = s8(m.u8(esi + 0x1e));
  const step = (v) => {
    const p = sp * v; // IMUL r8
    const q = Math.trunc(p / 0x22); // IDIV BL, AL = quotient
    if (q > 127 || q < -128) return g.divideError(0x88245, 'bird step: IDIV BL');
    return (q + v) & 0xffff;
  };
  m.w16(esi, (m.u16(esi) + step(vx)) & 0xffff);
  m.w16(esi + 2, (m.u16(esi + 2) + step(vy)) & 0xffff);
  if (!(m.u8(esi + 0x32) & 3) && !(m.u8(esi + 0x33) & 1) && !edgeTurn(g, esi)) {
    if ((randRange(g, 0, 0x200) & 0xffff) <= 0x10) {
      const r = ((((rand(g, 0x882a7) & 0x30) - 0x20) << 1) & 0xffff);
      const nb = ((m.u8(esi + 0x2a) + r) & 0xc0);
      m.w8(esi + 0x2a, m.u8(esi + 0x2a) & 0xf0);
      m.w8(esi + 0x37, nb);
      m.w8(esi + 0x33, (m.u8(esi + 0x33) | 1) & 0xfd);
      if (r & 0x80) m.w8(esi + 0x33, m.u8(esi + 0x33) | 2);
    }
  }
  // 0x882d4: altitude decisions
  if (m.u8(esi + 0x33) & 1) return;
  if (m.u8(esi + 0x32) & 3) return;
  let r = rand(g, 0x882ee) & 0x1ff;
  if (r <= 0x10 && m.u16(esi + 0x1e) !== 0x22) {
    let t = (m.u16(esi + 0x1e) + randRange(g, 4, 0x14)) & 0xffff;
    if (s16(t) > 0x22) t = 0x22;
    m.w16(esi + 0x20, t);
    m.w8(esi + 0x32, (m.u8(esi + 0x32) & 0xfe) | 2);
    m.w8(esi + 0x33, m.u8(esi + 0x33) & 0xbf);
    return;
  }
  if (m.u16(esi + 0x1e) !== 0 && m.u8(esi + 0x2b) === 0) {
    r = rand(g, 0x8834e) & 0x1ff;
    if (r <= 0x10) {
      let t = (m.u16(esi + 0x1e) - randRange(g, 0xc, 0x14)) & 0xffff;
      if (t & 0x8000) t = 0;
      m.w16(esi + 0x20, t);
      m.w8(esi + 0x32, (m.u8(esi + 0x32) & 0xfd) | 1);
      m.w8(esi + 0x33, m.u8(esi + 0x33) & 0xbf);
      m.w8(esi + 0x2b, 0);
      return;
    }
    if (r <= 0x20) {
      let t = (m.u16(esi + 0x1e) - randRange(g, 2, 0x14)) & 0xffff;
      if (t & 0x8000) t = 0;
      m.w16(esi + 0x20, t);
      m.w8(esi + 0x32, m.u8(esi + 0x32) & 0xfc);
      m.w8(esi + 0x33, m.u8(esi + 0x33) | 0x40);
      m.w16(esi + 4, 4);
      m.w8(esi + 0x2b, 3);
      return;
    }
  }
  // 0x883ce: landing on a 2x2 field of tile 2
  if (m.u8(esi + 0x1e) !== 0) return;
  if (m.u8(esi + 0x33) & 0x31) return;
  if (m.u8(esi + 0x39) !== 0) {
    m.w8(esi + 0x39, m.u8(esi + 0x39) - 1);
    return;
  }
  if (m.u8(esi + 0x32) & 3) return;
  if (m.u8(esi + 0x33) & 0x40) return;
  if (m.u16(esi + 0x22) === 0xffff) return;
  if (m.u8(esi + 0x2a) & 0x3f) return;
  const k = (m.u8(esi + 0x2a) & 0xc0) >> 5;
  const ox = s8(m.u8(S(0x13cac4) + k)), oy = s8(m.u8(S(0x13cac5) + k));
  g.setw(0xf3e93, ox & 0xffff);
  g.setw(0xf3e95, oy & 0xffff);
  const p = mapCell(m.u16(esi) + g.w(0xf3e93), m.u16(esi + 2) + g.w(0xf3e95)) + 0x4000;
  for (const o of [0, 1, 0x80, 0x81]) if ((m.u8(p + o) & 0x7f) !== 2) return;
  m.w8(esi + 0x39, 6);
  m.w8(esi + 0x3a, 6);
  if ((rand(g, 0x884ac) & 0x7f) > 0x3f) return;
  m.w8(esi + 0x2b, (m.u8(esi + 0x2a) >> 4) & 0xc);
  m.w8(esi + 0x33, m.u8(esi + 0x33) | 8);
}

register(0x87e8c, doBirds);
