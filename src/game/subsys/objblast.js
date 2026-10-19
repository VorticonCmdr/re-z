// Objects destroyed by explosions (the fort sequence's debris rains on the objects around a taken
// fort): FUN_000838df's hit path (debris, damage +0xf, the destruction: sparks, the object's
// ground cells, its wreck debris 0x6af81 with the expiry 0x6b541). Static addresses in comments.
import { S } from '../memory.js';
import { CODE_CALLBACKS, randEax } from './fxcommon.js';
import { spawnParticles, spawnDebris, spawnSparks, sparkInit } from './particles.js';
import { playSample, nearView } from './sound.js';
import { blast, explosion } from './blast.js';

const w16 = (v) => v & 0xffff;
const OBJS = 0x1b188c;
const PLANE1 = 0xfa910;
const detail = (g, v) => [v[0], v[1], v[2]][g.b(0xff36d)] ?? v[3];
const cellOf = (ax, bx) => S(0xf6910) + ((ax & 0xffff) >>> 4) + ((bx & 0xfff0) << 3); // FUN_0005f36d

// 0x8394f: the object [0xf4134] hit by an explosion of strength DL at (AX, BX); EBP = the
// caller's record (a particle or an effect: its byte +0x62 colours the sparks)
export function objectHit(g, ax, bx, dl, ebp) {
  const m = g.m;
  // with [0x13c967] = 0 the original computes a unit pointer from [EBP + 0x20] and pops EBP
  // again: no effect
  debrisAt(g, ax, bx, [8, 0x10, 0x20, 0x40]); // 0x8396b: FUN_0006a7f5
  if (g.b(0x134f12) === 0) {
    const esi = g.d(0xf4134);
    const v = (m.u8(esi + 0xf) - dl) & 0xff;
    m.w8(esi + 0xf, v);
    if (v !== 0 && !(v & 0x80)) return; // still standing
  }
  // 0x839f8: destroyed
  g.setw(0xf3d47, w16(ax - 0x9a));
  g.setw(0xf3d49, w16(bx - 0x50));
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, m.u8(ebp + 0x62) & 3);
  g.setw(0xf3ebf, 0x22d);
  g.setb(0xff342, 5);
  spawnSparks(g, detail(g, [8, 0x10, 0x20, 0x40])); // FUN_0006aa11
  crateBlast(g); // FUN_00083cda
  wreck(g); // 0x83a74
  groundCells(g); // FUN_00083c57
}

function debrisAt(g, ax, bx, counts) {
  g.setw(0xf3d47, w16(ax - 0x9a));
  g.setw(0xf3d49, w16(bx - 0x50));
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 4);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0xfa);
  spawnDebris(g, detail(g, counts));
}

// FUN_00083cda: a crate (type word 0x15e / 0x15f) explodes in turn
function crateBlast(g) {
  const t = g.m.u32(g.d(0xf4134) + 4);
  const w = g.m.u16(t);
  if (w !== 0x15e && w !== 0x15f) return;
  g.unsupported(0x83cfe, 'a crate destroyed by an explosion (FUN_00083cda: chain explosion, 0x6b824)');
}

// 0x83a74: the destroyed object's remains. Objects with type flag 4: the ground cell under it
// becomes class 0x16; with flag 8 its sprite flies off (FUN_0006af81); then [0x134ef0] with the
// sprite 0x1748 -> FUN_00049f69 (gated). Other types (by index): 0x1e, 0x19, 0x18, 0x1b, 0x20,
// 0x22, 0x24, 0x26, 6 get their four saved cell classes (+0x14..+0x17, 0x1c -> 0x16) back unless
// [0x13b65a]; type 0x1f kills its units (FUN_00083c05, gated). The object's x = -1.
function wreck(g) {
  const m = g.m;
  const esi = g.d(0xf4134);
  g.setw(0x13c94c, m.u16(esi));
  g.setw(0x13c94e, m.u16(esi + 2));
  const eax = m.u32(esi + 4);
  if (m.u8(eax + 0x12) & 4) {
    g.setw(0xf3e97, m.u16(eax));
    const cl = m.u8(eax + 0x12);
    g.setw(0x13c950, m.u16(esi + 0x20));
    let bx = m.u16(esi + 2);
    const ax = m.u16(esi);
    if (cl & 2) bx = w16(bx + 0x10);
    const c = cellOf(ax, bx) + 0x4000;
    m.w8(c, (m.u8(c) & 0x80) | 0x16); // AND AL,0x80; CMP AL,7 (never equal); OR AL,0x16
    if (cl & 8) {
      g.setw(0xf3e93, ax);
      g.setw(0xf3e95, w16(bx - 8));
      g.setb(0xff32f, 0);
      g.setb(0xff32d, 0xc);
      g.setb(0xff32e, 0);
      g.setw(0xf3ebf, g.w(0xf3e97));
      g.setb(0xff342, 0);
      g.setw(0xf3d47, w16(m.u16(esi) - 0xa0));
      g.setw(0xf3d49, w16(m.u16(esi + 2) - 0x5c));
      g.setd(0xf409c, S(0x6af90)); // FUN_0006af81
      spawnParticles(g, 1);
      if (g.b(0x134ef0) === 1 && g.w(0xf3e97) === 0x1748) g.unsupported(0x83b79, 'FUN_00049f69 (FUN_0006b1d3) for sprite 0x1748');
    }
  } else {
    const idx = Math.floor((eax - S(0xd5974)) / 0x19) & 0xff;
    if (idx === 0x1f) g.unsupported(0x83bb3, 'object type 0x1f destroyed: its units die (FUN_00083c05)');
    else if ([0x1e, 0x19, 0x18, 0x1b, 0x20, 0x22, 0x24, 0x26, 6].includes(idx) && g.b(0x13b65a) === 0) {
      let c = cellOf(m.u16(esi), m.u16(esi + 2)) + 0x4000;
      const put = (k) => { // FUN_00083cc7
        let al = m.u8(esi + 0x14 + k) & 0x7f;
        if (al === 0x1c) al = 0x16;
        m.w8(c, (m.u8(c) & 0x80) | al);
        c++;
      };
      put(0); put(1);
      c += 0x7e;
      put(2); put(3);
    }
  }
  m.w16(esi, 0xffff);
}

// FUN_00083c57: the 2x2 cells at the object's position ([0x13c94c] / [0x13c94e]) of class 0x1c
// become class 0x16 (each counted in [0x13c948])
function groundCells(g) {
  const m = g.m;
  const c = cellOf(g.w(0x13c94c), g.w(0x13c94e)) + 0x4000;
  for (const o of [0, 1, 0x80, 0x81]) {
    if ((m.u8(c + o) & 0x7f) !== 0x1c) continue;
    g.setd(0x13c948, g.d(0x13c948) + 1);
    m.w8(c + o, (m.u8(c + o) & 0x80) | 0x16);
  }
}

// 0x6af90 (FUN_0006af81): a flying piece of the object (sprite [0xf3ebf]), expiry 0x6b541
CODE_CALLBACKS.set(0x6af90, (g, { ebp }) => {
  const m = g.m;
  sparkInit(g, ebp);
  m.w8(ebp + 0xc, (m.u8(ebp + 0xc) - 2) & 0xff);
  m.w32(ebp + 0x14, S(0x6b541));
  m.w16(ebp + 0x12, 0x190);
  m.w16(ebp + 0x20, w16((randEax(g, 0x6afab) & 0x3f) - 0x20));
  m.w16(ebp + 0x1e, 0);
  m.w8(ebp + 0xd, 4);
  m.w8(ebp + 0xe, 4);
});

// 0x6b541: the piece lands: a blast of 0 at its position (FUN_00085003 with [0x13c967]); outside
// the map it is freed; on water (classes 9, 0x26, 0x2a, 0x27, 0x28) sample 8 (near the view) and
// an explosion of 0 (FUN_00082e0c with [0x13c96c] = [0x13c967] = 1); else sample 0xb, the
// explosion and debris (4 / 8 / 16 / 32 by detail)
CODE_CALLBACKS.set(0x6b541, (g, { ebp }) => {
  const m = g.m;
  const pos = () => [w16(m.u16(ebp + 6) + g.w(0x1398c0)), w16(m.u16(ebp + 8) + g.w(0x1398c2))];
  let [ax, bx] = pos();
  g.setb(0x13c967, 1);
  blast(g, ax, bx, 0, ebp);
  g.setb(0x13c967, 0);
  [ax, bx] = pos();
  const esi = cellOf(ax, bx) + 0x4000;
  if ((esi | 0) <= (S(PLANE1) | 0) || (esi | 0) > (S(0xfe910) | 0)) {
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w16(ebp, 0xfc18);
    return;
  }
  const c = m.u8(esi) & 0x7f;
  const water = c === 9 || c === 0x26 || c === 0x2a || c === 0x27 || c === 0x28;
  if (water) {
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w16(ebp, 0xfc18);
  }
  [ax, bx] = pos();
  if (nearView(g, ax, bx)) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, water ? 8 : 0xb));
  }
  g.setb(0x13c96c, 1);
  g.setb(0x13c967, 1);
  explosion(g, ax, bx, 0, ebp);
  g.setb(0x13c967, 0);
  g.setb(0x13c96c, 0);
  if (water) return;
  [ax, bx] = pos();
  debrisAt(g, ax, bx, [4, 8, 0x10, 0x20]);
  m.w16(ebp, 0xfc18);
});

