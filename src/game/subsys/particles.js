// Pixel effects ("particles"): pool 0x149714, [0x1c5414] / [0xf41ac] records of 0x2c bytes
// (+0 x / 0xfc18 = free, +2 y, +4 height, +6/+8 world origin, +0xa/+0xb/+0xc velocities,
// +0xd/+0xe drag reload/countdown, +0xf colour, +0x10/+0x11 colour fade countdown/reload,
// +0x12 lifetime, +0x14 expiry routine (live code pointer), +0x18 kind flags, +0x19 frame,
// +0x1a frame limit, +0x1b colour slot / trail flags, +0x1c sprite base, +0x1e/+0x20 angle,
// +0x22..+0x28 trail list). Spawned by FUN_0006beaf with a per-kind init routine [0xf409c].
import { S, D_CODE } from '../memory.js';
import { rand } from '../core.js';
import { register } from '../pass.js';
import { callCode, CODE_CALLBACKS, randEax, s16, s8 } from './fxcommon.js';

const FREE = 0xfc18;

// Draw calls of these subsystems go straight to the SVGA screen and keep draw-time state in
// game memory (bank 0x1e6652 of FUN_00037bb1, remap 0xd0008 / silhouette 0xff324 of the colour
// slots, the rotozoom scratch 0x1e6898). That state is not modelled yet: stop.
export function drawBoundary(g, site, what) {
  g.unsupported(site, `draw-time memory effects of ${what} not modelled (bank 0x1e6652, remap/silhouette, rotozoom scratch)`);
}

// Video-driver entries called for their side effects; only the RET stub 0x69ae2 is known
export function videoCall(g, ptrStatic, site) {
  const t = (g.d(ptrStatic) - D_CODE) >>> 0;
  if (t === 0x69ae2) return; // RET
  g.unsupported(site, `video driver call [0x${ptrStatic.toString(16)}] = 0x${t.toString(16)}`);
}

// FUN_0006c651: first free particle (live) or null
function freeParticle(g) {
  let n = g.d(0x1c5414);
  if (n === 0) g.unsupported(0x6c667, 'LOOP with ECX = 0 in FUN_0006c651');
  let edi = S(0x149714);
  for (; n > 0; n--, edi += 0x2c) if (g.m.u16(edi) === FREE) return edi;
  return null;
}

// FUN_0006beaf: spawn CX particles of the kind whose init routine is in [0xf409c]; position
// and parameters in 0xf3d47/0xf3d49, 0xff32d (+0x18), 0xff32e (+0x1b), 0xf3ebf (+0x1c),
// 0xff342 (+0x1a), 0xff32c (+0xf), 0xff32f (+0x10/+0x11), trail 0x132ff1/0x132ff5/0x132ff9.
export function spawnParticles(g, cx) {
  if (g.b(0xff33a) !== 0) return;
  let ecx = cx & 0xffff;
  if (ecx === 0) g.unsupported(0x6bf60, 'FUN_0006beaf with CX = 0 (DEC/JNZ wraps)');
  const m = g.m;
  for (; ecx > 0; ecx--) {
    const ebp = freeParticle(g);
    if (ebp === null) return;
    m.w16(ebp, 0);
    m.w16(ebp + 2, 0);
    m.w16(ebp + 4, 0);
    m.w16(ebp + 6, g.w(0xf3d47));
    m.w16(ebp + 8, g.w(0xf3d49));
    m.w8(ebp + 0x18, g.b(0xff32d));
    m.w8(ebp + 0x1b, g.b(0xff32e));
    m.w16(ebp + 0x1c, g.w(0xf3ebf));
    m.w8(ebp + 0x1a, g.b(0xff342));
    m.w8(ebp + 0xf, g.b(0xff32c));
    m.w32(ebp + 0x24, g.d(0x132ff1));
    m.w32(ebp + 0x28, g.d(0x132ff5));
    m.w8(ebp + 0x22, g.b(0x132ff9));
    m.w8(ebp + 0x23, 0);
    m.w8(ebp + 0x10, g.b(0xff32f));
    m.w8(ebp + 0x11, g.b(0xff32f));
    m.w16(ebp + 0x20, 0);
    m.w16(ebp + 0x1e, 0);
    callCode(g, g.d(0xf409c), { ebp }, 0x6bf5a);
  }
}

// FUN_0006a7f5: debris particles (init 0x6a804)
export function spawnDebris(g, cx) {
  g.setd(0xf409c, S(0x6a804));
  spawnParticles(g, cx);
}
CODE_CALLBACKS.set(0x6a804, (g, { ebp }) => {
  const m = g.m;
  m.w8(ebp + 0x19, rand(g, 0x6a809) & 3);
  const r1 = rand(g, 0x6a813);
  const bl = r1 & 0xf, bh = (r1 >> 8) & 0xf;
  const r2 = rand(g, 0x6a820) & 0x707;
  m.w8(ebp + 0xa, ((r2 & 0xff) + bl - 0xc) & 0xff);
  m.w8(ebp + 0xb, ((r2 >> 8) + bh - 0xc) & 0xff);
  m.w8(ebp + 0xc, -((rand(g, 0x6a838) & 7) + 4) & 0xff);
  m.w32(ebp + 0x14, g.w(0xf3ebf) === 0x76f ? S(0x6a8dd) : S(0x6c05a));
  m.w16(ebp + 0x12, 0xc8);
  m.w8(ebp + 0xd, 2);
  m.w8(ebp + 0xe, 1);
});

// FUN_0006aa34: generic spark init
function sparkInit(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x19, 0);
  const r = rand(g, 0x6aa41);
  m.w8(ebp + 0xa, ((r & 0x1f) - 0x10) & 0xff);
  m.w8(ebp + 0xb, (((r >> 8) & 0x1f) - 0x10) & 0xff);
  m.w8(ebp + 0xc, -((rand(g, 0x6aa56) & 3) + 2) & 0xff);
  m.w8(ebp + 0xd, 3);
  m.w8(ebp + 0xe, 3);
  m.w32(ebp + 0x14, S(0x6c05a));
  m.w16(ebp + 0x12, 0xc8);
}

// FUN_0006b2b7: burning debris (init 0x6b2c6, expiry 0x6b2fa)
export function spawnBurning(g, cx) {
  g.setd(0xf409c, S(0x6b2c6));
  spawnParticles(g, cx);
}
CODE_CALLBACKS.set(0x6b2c6, (g, { ebp }) => {
  const m = g.m;
  sparkInit(g, ebp);
  m.w8(ebp + 0xc, (m.u8(ebp + 0xc) - 2) & 0xff);
  m.w32(ebp + 0x14, S(0x6b2fa));
  m.w16(ebp + 0x12, 0x190);
  m.w16(ebp + 0x20, ((randEax(g, 0x6b2e1) & 0x3f) - 0x20) & 0xffff);
  m.w16(ebp + 0x1e, 0);
  m.w8(ebp + 0xd, 4);
  m.w8(ebp + 0xe, 4);
});

// 0x6af43 (FUN_0006af34): fort debris, expiry 0x6b734
function fortDebrisInit(g, ebp) {
  const m = g.m;
  sparkInit(g, ebp);
  m.w8(ebp + 0xc, (m.u8(ebp + 0xc) - 2) & 0xff);
  m.w32(ebp + 0x14, S(0x6b734));
  m.w16(ebp + 0x12, 0x190);
  let r = ((randEax(g, 0x6af5e) & 0x3f) - 0x20) | 0;
  if (r === 0) r = 6;
  m.w16(ebp + 0x20, r & 0xffff);
  m.w16(ebp + 0x1e, 0);
  m.w8(ebp + 0xd, 4);
  m.w8(ebp + 0xe, 4);
}
CODE_CALLBACKS.set(0x6af43, (g, { ebp }) => fortDebrisInit(g, ebp));
// 0x6ba50 (FUN_0006ba41): short-lived fort sparks
CODE_CALLBACKS.set(0x6ba50, (g, { ebp }) => {
  const m = g.m;
  fortDebrisInit(g, ebp);
  m.w32(ebp + 0x14, S(0x6c05a));
  m.w8(ebp + 0xc, (m.u8(ebp + 0xc) + 1) & 0xff);
  m.w16(ebp + 0x12, 0x1c);
  m.w8(ebp + 0x19, 0);
  m.w8(ebp + 0x1a, 7);
  m.w8(ebp + 0x10, 4);
  m.w8(ebp + 0x11, 4);
  m.w8(ebp + 0xd, 4);
  m.w8(ebp + 0xe, 4);
});

// 0x6c05a: default expiry: free the particle
CODE_CALLBACKS.set(0x6c05a, (g, { ebp }) => g.m.w16(ebp, FREE));

// FUN_0006c7bf: project (x, y, z) at 0x1398a8 through the camera 0x1398d0..0x1398d8 to the
// screen point 0x1398c0/0x1398c2 (intermediates in 0x13989c..0x1398a4)
function project(g) {
  const m = g.m;
  const ebp = (g.d(0xf4038) + g.w(0x1398d8)) >>> 0;
  const a = s16(g.w(0x1398a8) - g.w(0x1398d0));
  g.setd(0x13989c, a);
  const b = s16(g.w(0x1398aa) - g.w(0x1398d2));
  g.setd(0x1398a0, b);
  const c = s16(g.w(0x1398ac) - g.w(0x1398d4));
  g.setd(0x1398a4, c);
  const cs = m.s16(ebp + 0x100), sn = m.s16(ebp);
  const zr = ((c * cs) >> 10) + ((b * sn) >> 10);
  const yr = ((b * cs) >> 10) - ((c * sn) >> 10);
  g.setd(0x1398a0, yr);
  g.setd(0x1398a4, zr);
  let d = s16(zr);
  if (d === 0) d = 1;
  const div = (n) => {
    const q = Math.trunc(n / d);
    if (q > 0x7fffffff || q < -0x80000000) g.unsupported(0x6c87d, 'IDIV overflow');
    return q;
  };
  g.setw(0x1398c0, (div((a << 8) | 0) + 0xa0) & 0xffff);
  g.setw(0x1398c2, (div((yr << 8) | 0) + 0x64) & 0xffff);
}

// FUN_0006c1b4 do_pixel_fx
export function doPixelFx(g) {
  const m = g.m;
  videoCall(g, 0xf436c, 0x6c1b4);
  g.setw(0x1398d0, 1);
  g.setw(0x1398d2, 0x1d7);
  g.setw(0x1398d4, 0xff00);
  g.setw(0x1398d8, 0x352);
  g.setd(0x1398dc, 0);
  let ebp = S(0x149714);
  let ecx = g.d(0xf41ac);
  if (ecx === 0) g.unsupported(0x6c1fe, 'LOOP with ECX = 0 in do_pixel_fx');
  for (; ecx > 0; ecx--, ebp += 0x2c) {
    if (m.u16(ebp) === FREE) continue;
    g.setd(0x1398dc, g.d(0x1398dc) + 1);
    const life = (m.u16(ebp + 0x12) - 1) & 0xffff;
    m.w16(ebp + 0x12, life);
    let state = life & 0x8000 ? 'expire' : 'move';
    for (;;) {
      if (state === 'move') {
        state = particleStep(g, ebp);
        if (state === 'next') break;
      }
      // 0x6c615: expiry
      if (m.u8(ebp + 0x1b) & 4) {
        const esi = m.u32(ebp + 0x28);
        m.w8(esi + 0xa, m.u8(ebp + 0x23));
        m.w8(esi + 0xb, m.u8(ebp + 0x23));
      }
      const cb = m.u32(ebp + 0x14);
      callCode(g, cb, { ebp }, 0x6c631);
      if (!CODE_CALLBACKS.has((cb - D_CODE) >>> 0)) break; // gated expiry (non-strict): leave the particle
      if (m.s16(ebp + 4) < 0) break;
      if (m.u16(ebp) === FREE) break;
      state = 'move';
    }
  }
}

// 0x6c212..0x6c60f: draw decision and motion of one particle; returns 'next' or 'expire'
function particleStep(g, ebp) {
  const m = g.m;
  g.setw(0x1398a8, m.u16(ebp));
  g.setw(0x1398aa, m.u16(ebp + 2));
  g.setw(0x1398ac, m.u16(ebp + 4));
  project(g);
  let ax = s16(g.w(0x1398c0) + m.u16(ebp + 6) - g.w(0xf3f60));
  let bx = s16(g.w(0x1398c2) + m.u16(ebp + 8) - g.w(0xf3f64));
  const k = m.u8(ebp + 0x18);
  if (!(k & 4)) {
    if (ax > g.sw(0xf40fc) && bx > g.sw(0xf4100)) {
      if (k & 2 || k & 0x80) {
        if (ax < s16(g.w(0xf4104) - 1) && bx < s16(g.w(0xf4108) - 1)) {
          drawBoundary(g, k & 2 ? 0x6c2e2 : 0x6c316, 'particle 2x2 plot');
        }
      } else if (ax < g.sw(0xf4104) && bx < g.sw(0xf4108)) drawBoundary(g, 0x6c2ae, 'particle pixel plot');
    }
  } else if (m.u16(ebp + 0x1c) === 0xfa) {
    if (ax > g.sw(0xf40fc) && bx > g.sw(0xf4100) && ax < g.sw(0xf4104) && bx < g.sw(0xf4108)) {
      drawBoundary(g, 0x6c530, 'particle sprite');
    }
  } else {
    const f1b = m.u8(ebp + 0x1b);
    if (f1b & 4) {
      if (f1b & 8) {
        // trail point record (+0x24 cursor, stride +0x22 * 10)
        const edi = m.u32(ebp + 0x24);
        m.w16(edi, (g.w(0x1398c0) + m.u16(ebp + 6)) & 0xffff);
        m.w16(edi + 2, (g.w(0x1398c2) + m.u16(ebp + 8)) & 0xffff);
        m.w16(edi + 4, (m.u8(ebp + 0x19) + m.u16(ebp + 0x1c)) & 0xffff);
        m.w8(edi + 6, (m.u16(ebp + 0x1e) + m.u16(ebp + 0x20)) & 0xff);
        m.w8(edi + 7, (((-m.u8(ebp + 4)) & 0xff) >> 3));
        m.w8(edi + 8, m.u8(ebp + 0x23));
        m.w8(ebp + 0x23, (m.u8(ebp + 0x23) + 1) & 0xff);
        m.w32(ebp + 0x24, (edi + m.u8(ebp + 0x22) * 10) >>> 0);
      }
      m.w8(ebp + 0x1b, m.u8(ebp + 0x1b) ^ 8);
    }
    ax = s16(ax + 0xc8);
    if (ax > g.sw(0xf40fc)) {
      ax = s16(ax - 0x10e);
      if (ax < g.sw(0xf4104)) {
        bx = s16(bx + 0xc8);
        if (bx > g.sw(0xf4100)) {
          bx = s16(bx - 0x10e);
          if (bx < g.sw(0xf4108)) drawBoundary(g, 0x6c3fe, 'particle colour slot + sprite/rotozoom');
        }
      }
    }
  }
  // 0x6c53e: motion
  m.w16(ebp, (m.u16(ebp) + s8(m.u8(ebp + 0xa))) & 0xffff);
  m.w16(ebp + 2, (m.u16(ebp + 2) + s8(m.u8(ebp + 0xb))) & 0xffff);
  const out = (v) => ((v - 0xffe0) & 0x8000) !== 0;
  let v = (g.w(0x1398c0) + m.u16(ebp + 6)) & 0xffff;
  if (out(v) || g.sw(0xf3d17) <= s16(v)) {
    m.w16(ebp, FREE);
    return 'next';
  }
  v = (g.w(0x1398c2) + m.u16(ebp + 8)) & 0xffff;
  if (out(v) || g.sw(0xf3d19) <= s16(v)) {
    m.w16(ebp, FREE);
    return 'next';
  }
  const z = m.s16(ebp + 4) + s8(m.u8(ebp + 0xc));
  m.w16(ebp + 4, z & 0xffff);
  if (z > 0) {
    m.w16(ebp + 4, 0);
    if (!(m.u8(ebp + 0x18) & 1)) return 'expire';
    const bounce = ((-m.u8(ebp + 0xc)) + 1) & 0xff;
    m.w8(ebp + 0xc, bounce);
    if (bounce === 0) return 'expire';
  }
  // 0x6c5b3: drag
  const e = (m.u8(ebp + 0xe) - 1) & 0xff;
  m.w8(ebp + 0xe, e);
  if (e & 0x80) {
    m.w8(ebp + 0xe, m.u8(ebp + 0xd));
    const k2 = m.u8(ebp + 0x18);
    const toward0 = (b) => (b === 0 ? 0 : (b & 0x80 ? b + 1 : b - 1) & 0xff);
    if (!(k2 & 0x10)) m.w8(ebp + 0xa, toward0(m.u8(ebp + 0xa)));
    if (!(k2 & 0x20)) m.w8(ebp + 0xb, toward0(m.u8(ebp + 0xb)));
    if (!(k2 & 0x40)) m.w8(ebp + 0xc, (m.u8(ebp + 0xc) + 1) & 0xff);
  }
  // 0x6c5f7: colour fade
  const c = (m.u8(ebp + 0x10) - 1) & 0xff;
  m.w8(ebp + 0x10, c);
  if (c & 0x80) {
    m.w8(ebp + 0x10, m.u8(ebp + 0x11));
    const f = (m.u8(ebp + 0xf) - 1) & 0xff;
    m.w8(ebp + 0xf, f === 0x3f ? 0x40 : f);
  }
  return 'next';
}

register(0x6c1b4, doPixelFx);
