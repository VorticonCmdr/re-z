// An explosion at a raised area's cell (FUN_00044288, from the explosion's ground probe 0x831ed:
// plane-1 classes 0x12 (the cliff face) and 1..6): the area cell's entry in the per-cell list
// [0xf40a0] (built by src/game/territory.js buildBaseAreas) loses the strength DL from its +5;
// below zero the cell is blown away: its bit in the area bitmap is cleared, the cliff column
// becomes rubble (FUN_000446fa), the area is rebuilt (FUN_000447b2) and stones and sparks fly
// (FUN_00044505). Static addresses in comments.
import { S } from '../memory.js';
import { rand } from '../core.js';
import { CODE_CALLBACKS, randEax } from './fxcommon.js';
import { spawnParticles, spawnDebris, spawnSparks, sparkInit } from './particles.js';
import { buildArea, cellToPixel, areaBit } from '../territory.js';

const w16 = (v) => v & 0xffff;
const AREAS = 0x17aa58;
const detail = (g, v) => [v[0], v[1], v[2]][g.b(0xff36d)] ?? v[3];

// FUN_00044288: EDI = the plane-1 cell, DL = the strength
export function rockHit(g, edi, dl) {
  const m = g.m;
  g.setb(0x1330c4, 1);
  if ((m.u8(edi) & 0x7f) === 0x12 || (m.u8(edi + 0x80) & 0x7f) === 0x12) {
    do edi += 0x80; while ((m.u8(edi) & 0x7f) === 0x12); // to the foot of the cliff
    edi -= 0x80;
    for (let al = 0x12; al === 0x12;) { // up to the area's cell above it, counting the height
      edi -= 0x80;
      al = m.u8(edi) & 0x7f;
      g.setb(0x1330c4, g.b(0x1330c4) + 1);
    }
  }
  // 0x442d1: the entry of the plane-0 cell in the list (5000 entries of 8 bytes)
  const cell0 = (edi - 0x4000) >>> 0;
  const esi = edi;
  let e = g.d(0xf40a0);
  let found = false;
  for (let n = 0x1388; n > 0; n--, e += 8) if (m.u32(e) === cell0) { found = true; break; }
  if (!found) return;
  const hp = (m.u8(e + 5) - dl) & 0xff;
  m.w8(e + 5, hp);
  if (!(hp & 0x80)) return;
  m.w32(e, 0xffffffff);
  const off = (cell0 - S(0xf6910)) >>> 0;
  const y = (off & 0xff80) >>> 3;
  const x = (off & 0x7f) << 4;
  const ebp = S(AREAS) + ((0x8a * m.u8(e + 4)) & 0xffff);
  const ax = w16((w16(x - m.u16(ebp)) >>> 4) + w16(w16(y - m.u16(ebp + 2)) << 1));
  clearAreaBit(g, ebp, ax); // FUN_00044cfe
  const cl = (m.u8(ebp + 4) + 1) & 0xff;
  rubble(g, cell0, cl); // FUN_000446fa
  if (!rightBlocked(g, cell0)) rubble(g, cell0 + 1, cl); // FUN_00044371
  g.setb(0xff34a, 0);
  buildArea(g, ebp); // FUN_000447b2
  stones(g, esi); // FUN_00044505
}

// FUN_00044cfe: clear bit AX of the area bitmap (MSB first)
function clearAreaBit(g, esi, ax) {
  const a = esi + 0xa + (ax >>> 3);
  g.m.w8(a, g.m.u8(a) & ~(0x80 >>> (ax & 7)));
}

// FUN_000446fa: ECX cells down from the plane-0 cell EDI get a random rubble tile of 0x1333fa
// (plane 1: class 0x16 with the tile's bit 7)
function rubble(g, edi, ecx) {
  const m = g.m;
  do {
    const ax = g.w(0x1333fa + (rand(g, 0x446ff) & 7) * 2);
    m.w8(edi, ax & 0xff);
    m.w8(edi + 0x4000, 0x16 | ((ax >>> 8) & 0x80));
    edi += 0x80;
    ecx = (ecx - 1) >>> 0;
  } while (ecx !== 0);
}

// FUN_00044371: CF = the cell right of EDI (plane 1 + 1) is not blocking (table 0x105764) or lies in
// another area's bitmap ([0x1ebf68] is the area being rebuilt; the probe point is restored)
function rightBlocked(g, edi) {
  const m = g.m;
  if (g.b(0x105764 + (m.u8(edi + 0x4001) & 0x7f)) === 0) return true;
  let [ax0, bx0] = cellToPixel(edi + 0x4001);
  ax0 = w16(ax0 - 8);
  bx0 = w16(bx0 - 6);
  g.setw(0x1ebf64, ax0);
  g.setw(0x1ebf66, bx0);
  for (let n = 0, esi = S(AREAS); n < 0x14; n++, esi += 0x8a) {
    if (esi === g.d(0x1ebf68)) continue;
    const ax = w16(ax0 - m.u16(esi));
    if (ax & 0x8000 || ax >= 0x200) continue;
    const bx = w16(bx0 - m.u16(esi + 2));
    if (bx & 0x8000 || bx >= 0x200) continue;
    if (areaBit(g, esi, (ax >>> 4) + ((bx >>> 4) << 5))) return true;
  }
  return false;
}

// FUN_00044505: over the plane-1 cell EDI: stone pieces (spawner 0x6adb4, sprite [0x133092] /
// [0x133094] by the sign of the RNG; 1 / 1 / 2 / 2 by detail), sparks (0x6aa11, [0x13308e] /
// [0x133090], 2 / 4 / 8 / 16) and more sparks ([0x13308a] / [0x13308c]), each at a random point of
// the cliff's height [0x1330c4] (FUN_0004469c)
function stones(g, edi) {
  const off = (edi - S(0xfa910)) | 0;
  g.setd(0x1330b0, ((off & 0x7f) << 4) >>> 0);
  g.setd(0x1330b4, ((off & 0xffffff80) >>> 3) >>> 0);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, 0);
  const pick = (ret, a, b) => g.setw(0xf3ebf, rand(g, ret) & 0x8000 ? g.w(b) : g.w(a));
  pick(0x44541, 0x133092, 0x133094);
  g.setb(0xff342, 0xb);
  g.setd(0x1330b8, S(0x6adb4));
  const pieces = () => { g.setd(0xf409c, S(0x6adc3)); spawnParticles(g, 1); }; // FUN_0006adb4
  const sparks = () => spawnSparks(g, 1); // FUN_0006aa11
  let n = detail(g, [1, 1, 2, 2]);
  g.setd(0x1330b0, (g.d(0x1330b0) - 8) >>> 0);
  g.setd(0x1330b4, (g.d(0x1330b4) - 8) >>> 0);
  for (; n > 0; n--) at(g, pieces);
  g.setb(0xff32d, 4);
  g.setb(0xff342, 7);
  g.setd(0x1330b8, S(0x6aa11));
  g.setd(0x1330b0, (g.d(0x1330b0) + 4) >>> 0);
  g.setd(0x1330b4, (g.d(0x1330b4) + 4) >>> 0);
  for (n = detail(g, [2, 4, 8, 0x10]); n > 0; n--) { pick(0x44612, 0x13308e, 0x133090); at(g, sparks); }
  g.setd(0x1330b0, (g.d(0x1330b0) + 2) >>> 0);
  g.setd(0x1330b4, (g.d(0x1330b4) + 2) >>> 0);
  for (n = detail(g, [2, 4, 8, 0x10]); n > 0; n--) { pick(0x44679, 0x13308a, 0x13308c); at(g, sparks); }
}

// FUN_0004469c: one particle of the spawner [0x1330b8] at ([0x1330b0] + rand & 0xf, [0x1330b4] +
// rand / (0xffff / (height * 16)))
function at(g, spawn) {
  const bx = (g.b(0x1330c4) << 4) & 0xffff;
  const q = Math.floor(0xffff / bx) & 0xffff;
  const ebx = Math.floor((rand(g, 0x446b8) & 0xffff) / q);
  const eax = ((rand(g, 0x446c9) & 0xf) + g.d(0x1330b0)) >>> 0;
  g.setw(0xf3d47, w16(eax - 0xa0));
  g.setw(0xf3d49, w16(ebx + g.d(0x1330b4) - 0x5c));
  spawn();
}

// 0x6adc3 (FUN_0006adb4): a stone piece, expiry 0x6adef
CODE_CALLBACKS.set(0x6adc3, (g, { ebp }) => {
  const m = g.m;
  sparkInit(g, ebp);
  m.w8(ebp + 0xc, (m.u8(ebp + 0xc) - 2) & 0xff);
  m.w32(ebp + 0x14, S(0x6adef));
  m.w16(ebp + 0x12, 0xc8);
  m.w16(ebp + 0x20, w16((randEax(g, 0x6adde) & 0x3f) - 0x20));
  m.w16(ebp + 0x1e, 0);
});

// 0x6adef: the stone lands: (rand & 3) + 4 debris of sprite [0x13308a] and 2 / 4 / 6 / 8 of
// [0x13308c] at its position; freed
CODE_CALLBACKS.set(0x6adef, (g, { ebp }) => {
  const m = g.m;
  g.setw(0xf3d47, w16(m.u16(ebp + 6) + g.w(0x1398c0) - 0x98));
  g.setw(0xf3d49, w16(m.u16(ebp + 8) + g.w(0x1398c2) - 0x54));
  g.setb(0xff32f, 0);
  g.setb(0xff32e, 0);
  g.setb(0xff32d, 4);
  g.setb(0xff342, 5);
  g.setw(0xf3ebf, g.w(0x13308a));
  spawnDebris(g, (randEax(g, 0x6ae4f) & 3) + 4); // FUN_0006a7f5
  g.setw(0xf3ebf, g.w(0x13308c));
  spawnDebris(g, detail(g, [2, 4, 6, 8]));
  m.w16(ebp, 0xfc18);
});
