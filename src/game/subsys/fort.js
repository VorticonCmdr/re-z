// Fort effects: damage effects of the four forts (do_fort_fx) and the fort capture/destruction
// sequence (do_fort_sequence). Damage to units, unit deaths, building transfer and the
// end-of-level sequence are unit/game logic of other modules: they stop with unsupported.
import { S } from '../memory.js';
import { rand, randAlt } from '../core.js';
import { register } from '../pass.js';
import { CODE_CALLBACKS, randEax, spriteRoom, s16 } from './fxcommon.js';
import { playSample, stopChannel, nearView } from './sound.js';
import { spawnStationary } from './critters.js';
import { spawnParticles } from './particles.js';

// FUN_0002c251: rising smoke at (AX, BX) (stationary effect with two follow-up stages)
export function smoke(g, ax, bx) {
  ax &= 0xffff;
  bx &= 0xffff;
  g.setw(0xf3e93, (randAlt(g) & 3) + 0xb4d);
  g.setw(0xf3e95, 1);
  g.setw(0xf3e97, 0xffff);
  g.setw(0xf3e99, 0xa);
  g.setd(0xf40c0, S(0x2c30a));
  g.setb(0x11f0d6, 1);
  spawnStationary(g, { ax, bx: (bx + 0x18) & 0xffff, cl: 0x7f, ch: 0xec, dl: 1, dh: 1 });
}
CODE_CALLBACKS.set(0x2c30a, (g, { ax, bx }) => {
  g.setw(0xf3e93, (g.w(0x11f0d0) - 0xb4d + 0xb66) & 0xffff);
  g.setw(0xf3e95, 0);
  g.setw(0xf3e97, 0xffff);
  g.setw(0xf3e99, 4);
  g.setd(0xf40c0, S(0x2c369));
  g.setb(0x11f0d6, 2);
  spawnStationary(g, { ax: (ax - 8) & 0xffff, bx: (bx - 0x10) & 0xffff, cl: 0x7f, ch: 0xec, dl: 1, dh: 1 });
});
CODE_CALLBACKS.set(0x2c369, (g, { ax, bx, dl }) => {
  g.setw(0xf3e93, 0xb6b);
  g.setw(0xf3e95, 0);
  g.setw(0xf3e97, 0xc);
  g.setw(0xf3e99, (dl + 0x10) & 0xff);
  g.setb(0x11f0d6, 2);
  spawnStationary(g, { ax, bx, cl: 0, ch: 0xe2, dl: 1, dh: dl });
});

// ---------------------------------------------------------------- do_fort_fx 0x83850
// Per fort a table of 50 x 0x12-byte effect records: +0 x (0xffff ends the table), +2 y,
// +8 sprite base, +0xa damage threshold (negative = explodes, -2 = only at full loss),
// +0xc frame, +0xd frame count, +0xe flags (1 loop, 2 active, 4 finished), +0xf/+0x10 delay.
export function doFortFx(g) {
  const forts = [[0x16f5b8, 0xf3d2b], [0x16f93c, 0xf3d2f], [0x16fcc0, 0xf3d33], [0x170044, 0xf3d37]];
  for (const [tab, hp] of forts) fortFx(g, S(tab), (g.w(hp + 2) - g.w(hp)) & 0xffff);
}

// FUN_00082b15: AX = damage taken by the fort
function fortFx(g, edi, ax) {
  const m = g.m;
  g.setw(0x13c952, ax);
  for (let cx = 0x32; cx > 0; cx--, edi += 0x12) {
    if (m.u16(edi) === 0xffff) return;
    const lost = g.w(0x13c952);
    const fl = m.u8(edi + 0xe);
    if (fl & 4) continue;
    if (fl & 2) {
      const x = m.u16(edi), y = m.u16(edi + 2);
      const spr = (m.u16(edi + 8) + m.u8(edi + 0xc)) & 0xffff;
      g.setd(0xf40c0, edi);
      const sx = s16(x - g.w(0xf3f60));
      const sy = s16(y - g.w(0xf3f64));
      if (sx >= -0x20 && sx < g.sw(0xf4104) && sy > -0x20 && sy < g.sw(0xf4108)) {
        const p = g.d(0xf4010);
        if (spriteRoom(g, p)) {
          m.w16(p, sx & 0xffff);
          m.w16(p + 2, sy & 0xffff);
          m.w16(p + 4, spr);
          m.w8(p + 6, 0);
          m.w8(p + 7, 0);
          g.setd(0xf4010, p + 8);
        }
      }
      if (spr === 0x6f6 && (randAlt(g) & 0x1f) === 0) {
        const e = g.d(0xf40c0);
        smoke(g, m.u16(e) + 5, m.u16(e + 2));
      }
      const d = (m.u8(edi + 0xf) - 1) & 0xff;
      m.w8(edi + 0xf, d);
      if (d !== 0) continue;
      m.w8(edi + 0xf, m.u8(edi + 0x10));
      const f = (m.u8(edi + 0xc) + 1) & 0xff;
      m.w8(edi + 0xc, f);
      if (m.u8(edi + 0xd) !== f) continue;
      if (m.u8(edi + 0xe) & 1) m.w8(edi + 0xc, 0);
      else m.w8(edi + 0xe, m.u8(edi + 0xe) | 4);
      continue;
    }
    let bx = m.u16(edi + 0xa);
    let c = cx;
    if (bx === 0xfffe) {
      if (lost !== 0xfffe) continue;
      c = 0;
    }
    if (bx & 0x8000) {
      bx = -bx & 0xffff;
      c = 1;
    }
    m.w8(edi + 0xe, m.u8(edi + 0xe) & 0xfd);
    if (bx > lost) continue;
    m.w8(edi + 0xe, m.u8(edi + 0xe) | 2);
    if (c !== 1) continue;
    g.unsupported(0x82c83, 'fort effect explosion damage at a point (FUN_00082e0c: unit/building damage)');
  }
}

// ---------------------------------------------------------------- do_fort_sequence 0x1267b
// Up to 4 running sequences, 0x14-byte records at 0x10d4d4: +0 step (0xffffffff = none),
// +4 new owner, +8 fort. The step counter runs in 0xf3f68 (0x10d441, 0xfe933 per sequence).
export function doFortSequence(g) {
  const save = [g.d(0xf3f68), g.d(0x10d441), g.b(0xfe933)];
  let esi = S(0x10d4d4);
  for (let n = 4; n > 0; n--, esi += 0x14) {
    if (g.m.u32(esi) === 0xffffffff) continue;
    g.setb(0xfe933, g.m.u8(esi + 8));
    g.setd(0xf3f68, g.m.u32(esi));
    g.setd(0x10d441, g.m.u32(esi + 4));
    const done = fortSequenceStep(g);
    g.m.w32(esi, g.d(0xf3f68));
    if (!done) continue;
    g.m.w32(esi, 0xffffffff);
    if (g.b(0xfe91e) === 0) g.unsupported(0x126d8, 'end-of-level sequence (longjmp to 0x1a3a5)');
    g.unsupported(0x126eb, 'multiplayer fort sequence end');
  }
  g.setb(0xfe933, save[2]);
  g.setd(0x10d441, save[1]);
  g.setd(0xf3f68, save[0]);
}

// FUN_000229b5: stop every sample channel
function stopAllSamples(g) {
  if (g.d(0x11de54) === 0) return;
  for (let i = 0; (i | 0) < (g.d(0x11de82) | 0); i++) {
    g.setd(0x10cc06, i === 0 ? 0x11 : 0x1100);
    stopChannel(g, i);
  }
}

// FUN_000454f3 / FUN_000455a5: start the "cheer" / "boo" of team AL
function startCheer(g, al) {
  if (g.d(0x10cc27) !== 0) return;
  g.setb(0x1dccdf, 0xa);
  g.setb(0x10cc2f, al);
  g.setd(0x10cc2b, S(0x162e54));
  g.setd(0x10cc27, 1);
}
function startBoo(g, al) {
  if (g.d(0x10cc30) !== 0) return;
  g.setb(0x10cc38, al);
  g.setd(0x10cc34, S(0x162e54));
  g.setd(0x10cc30, 1);
  g.setb(0x1dccde, 1);
}

// FUN_0001a820: team EAX lost its fort: all its units die
function teamDefeated(g, eax) {
  if (g.b(0x10d439 + eax) === 0) {
    g.setb(0x10d44c, 0);
    return;
  }
  g.setb(0x10d44c, 1);
  g.setb(0x10d439 + eax, 0);
  g.setw(0x10d436, g.w(0x10d436) - 1);
  if (g.w(0x10d436) === 1) g.setd(0xff37d, 0xffffffff);
  let ebp = S(0x162e54);
  for (let n = 0xf0; n > 0; n--, ebp += 0xb8) {
    const ah = g.m.u8(ebp + 0x31);
    if (!(ah & 4) || (ah & 3) !== (eax & 0xff)) continue;
    g.unsupported(0x1a86e, 'unit death of a defeated team (FUN_000604cc: unit logic)');
  }
  g.setb(0x10d44c, 0);
}

// FUN_00012d99: camera target of the fort of team [0xfe91d]
export function fortCamera(g) {
  g.setw(0xf3ce7, g.w(0xf3f60));
  g.setw(0xf3ce9, g.w(0xf3f64));
  const pos = { 0: 0xf3d1f, 2: 0xf3d23, 3: 0xf3d27 }[g.b(0xfe91d)] ?? 0xf3d1b;
  let ax = (g.w(pos) - 0x40) & 0xffff;
  let bx = (g.w(pos + 2) - 0x20) & 0xffff;
  if (g.b(0xff352) !== 0) {
    ax = (ax - 0xa0) & 0xffff;
    bx = (bx - 0x64) & 0xffff;
  }
  g.setw(0xf3ce3, ax);
  g.setw(0xf3ce5, bx);
}

// FUN_00067945: drop the unit selection 0xf3ce1
function dropSelection(g) {
  if (g.w(0xf3ce1) === 0) return;
  const m = g.m;
  const ebp = S(0x162e54) + ((((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) & 0xffff);
  if (!(m.s8(ebp + 0x5c) > 0)) {
    const a = S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
    m.w8(a + 9, m.u8(a + 9) & 0xfd);
  }
  g.setb(0xfe984, 0);
  g.setw(0xf3dcd, 0);
  g.setw(0xf3ce1, 0);
  g.setb(0xfe92b, 0);
  if (g.w(0xf3de9) !== 0) g.setw(0xf3de9, 0); // FUN_00067a4c -> FUN_00067a1d
}

// sample 1 near (AX, BX) once per pass (0x107dc8)
function boomSound(g, ax, bx) {
  if (!nearView(g, ax, bx) || g.b(0x107dc8) !== 0) return;
  g.setb(0x134471, 0xff);
  if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 1));
  g.setb(0x107dc8, 1);
}

const detail = (g, v) => [v[0], v[1], v[2]][g.b(0xff36d)] ?? v[3];

// FUN_00013017: one pass of a fort sequence; returns CF (sequence finished)
function fortSequenceStep(g) {
  if (g.d(0xf3f68) === 0) return false;
  g.setd(0xf3f68, g.d(0xf3f68) + 1);
  const fort = g.b(0xfe933);
  if (g.d(0xf3f68) === 2) {
    stopAllSamples(g);
    if (((g.b(0xfe91d) + 1) & 0xff) === fort) startBoo(g, g.b(0xfe91d));
    else {
      if (g.b(0xfe91e) !== 0 && g.w(0x10d436) > 2) {
        // no cheer
      } else startCheer(g, g.b(0xfe91d));
    }
  }
  const team = fort === 1 ? 0 : fort === 2 ? 1 : fort === 3 ? 2 : 3;
  g.setd(0x1e02bd, team);
  if (g.b(0xfe91e) !== 0) g.unsupported(0x130bc, 'multiplayer fort transfer (0x1a820, 0x1a747)');
  if (team === 1) teamDefeated(g, team);
  const pos = { 2: 0xf3d1b, 3: 0xf3d23, 4: 0xf3d27 }[fort] ?? 0xf3d1f;
  let ax = g.w(pos), bx = g.w(pos + 2);
  const step = g.d(0xf3f68);
  if (step === 2) {
    dropSelection(g);
    g.setb(0xff370, 0xff);
    const saved = g.b(0xfe91d);
    g.setb(0xfe91d, (fort - 1) & 0xff);
    fortCamera(g);
    g.setb(0xfe91d, saved);
    return false;
  }
  if (step === 3) g.unsupported(0x13495, 'fort blast damage (FUN_00063fa7: unit/building damage)');
  if (step === 0xf) {
    g.setb(0x11d5d2, 1);
    boomSound(g, ax, bx);
    g.setb(0xff32f, 0);
    g.setb(0xff32d, 0xc);
    g.setb(0xff32e, 0);
    g.setw(0xf3ebf, 0x1d9);
    g.setb(0xff342, 7);
    for (let n = detail(g, [4, 6, 8, 0xc]); n > 0; n--) {
      const r1 = randEax(g, 0x132d8);
      const r2 = randEax(g, 0x132df);
      let dl = r1 & 0x1f, dh = (r1 >> 8) & 0x3f;
      const x = (((dl + dh) & 0xff) + ax + 0x20 - 0xa0) & 0xffff;
      const y = (bx + (r2 & 0x3f) + 0x10 - 0x5c) & 0xffff;
      g.setw(0xf3d47, x);
      g.setw(0xf3d49, y);
      g.setd(0xf409c, S(0x6ba50)); // FUN_0006ba41
      spawnParticles(g, 1);
    }
    return false;
  }
  if (step === 0x10) {
    boomSound(g, ax, bx);
    g.setb(0xff32f, 0);
    g.setb(0xff32d, 0xc);
    g.setb(0xff32e, 0);
    g.setb(0xff342, 0xb);
    g.setw(0xf3ebf, 0x69c);
    for (let n = detail(g, [8, 0xc, 0x10, 0x18]); n > 0; n--) {
      const r = rand(g, 0x133c0) & 0x301;
      g.setw(0xf3ebf, g.w(0x10d524 + (((r & 0xff) + (r >> 8)) & 0xff) * 2));
      const yb = (bx + (randEax(g, 0x133dd) & 0x7f)) & 0xffff;
      const xa = (ax + (randEax(g, 0x133e7) & 0x7f)) & 0xffff;
      // FUN_00013474
      g.setw(0xf3d47, xa - 0xa0);
      g.setw(0xf3d49, yb - 0x5c);
      g.setd(0xf409c, S(0x6af43)); // FUN_0006af34
      spawnParticles(g, 1);
    }
    g.setb(0xff32f, 0);
    g.setb(0xff32d, 0xc);
    g.setb(0xff32e, 0);
    g.setb(0xff342, 0);
    g.setw(0xf3ebf, [0x4d2, 0x4d6, 0x4de][fort - 1] ?? 0x4e2);
    g.setw(0xf3d47, ax - 0x53);
    g.setw(0xf3d49, bx - 0x3b);
    g.setd(0xf409c, S(0x6af43));
    spawnParticles(g, 1);
    return false;
  }
  if (step === 0x11) {
    const e = (fort - 1) >>> 0;
    if (g.b(0xfe91e) === 0 || g.sw(0x10d436) < 2) g.setb(0x1d5b05, 1);
    g.setb(0x10d43d + e, 0);
    g.setb(0x10d439 + e, 0);
    g.setb(0xfe932, fort);
    g.setb(0x11d634, 0x14);
    g.setb(0x11d635, 0xff);
    return false;
  }
  if (step === 0xaa) {
    if (g.b(0xfe91e) !== 0 && g.sw(0x10d436) >= 2) g.unsupported(0x13194, 'multiplayer fort sequence end');
    g.setb(0x1d5b05, 1);
    return true;
  }
  return false;
}

register(0x83850, doFortFx);
register(0x1267b, doFortSequence);
