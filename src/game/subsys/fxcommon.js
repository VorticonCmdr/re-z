// Helpers shared by the effect subsystems: RNG call forms, code-pointer callbacks, sprite-list
// room check, sector unit lists.
import { S, D_CODE } from '../memory.js';
import { rand, randAlt } from '../core.js';

// FUN_0006f215 as seen by callers that use all of EAX: the high word is that of [0x11d530]
// (the last 32-bit load inside the routine before MOV AX,[0xf3cdf]).
export function randEax(g, ret) {
  const hi = g.d(0x11d530) & 0xffff0000;
  return (hi | rand(g, ret)) >>> 0;
}
export function randAltEax(g) {
  const hi = g.d(0x11d530) & 0xffff0000;
  return (hi | randAlt(g)) >>> 0;
}

// FUN_0006f2f1: map AX into [BX, CX] (16-bit DIVs). Returns EAX: high word of the input EAX.
export function rangeMap(g, eax, bx, cx) {
  bx &= 0xffff;
  cx &= 0xffff;
  if (!(bx < cx)) [bx, cx] = [cx, bx];
  cx = (cx - bx + 1) & 0xffff;
  if (cx === 0) return g.divideError(0x6f313, 'FUN_0006f2f1: random number in a range of 0 (DIV CX)');
  const q1 = Math.floor(0xffff / cx); // DX:AX = 0:0xffff
  const c2 = (q1 + 1) & 0xffff;
  if (c2 === 0) return g.divideError(0x6f322, 'FUN_0006f2f1: range of one value (DIV CX)');
  const q = Math.floor((eax & 0xffff) / c2);
  return ((eax & 0xffff0000) | ((q + bx) & 0xffff)) >>> 0;
}

// FUN_0006f2ec: CALL 0x6f215 falling through into FUN_0006f2f1 (the RNG ring logs 0x6f2f1)
export function randRange(g, bx, cx) {
  return rangeMap(g, randEax(g, 0x6f2f1), bx, cx);
}

// FUN_0006f329: FUN_0006f178 then FUN_0006f2f1, result & 0xffff
export function randAltRange(g, bx, cx) {
  return rangeMap(g, randAltEax(g), bx, cx) & 0xffff;
}

// Code pointers stored in effect records (live addresses) -> ported routine (static address).
// fn(g, regs) receives the register arguments the original sets up before `CALL [reg+off]`.
export const CODE_CALLBACKS = new Map();
export function callCode(g, live, regs, site) {
  const st = (live - D_CODE) >>> 0;
  const f = CODE_CALLBACKS.get(st);
  if (!f) {
    g.unsupported(site, `indirect call to 0x${st.toString(16)} (live 0x${(live >>> 0).toString(16)}) not ported`);
    return undefined;
  }
  return f(g, regs);
}

// Sprite-list room check used before appending to the per-pass list 0xf4978..0xf55f8 and the
// 16-byte chain records 0xf55fa..0xf68ba; on overflow sets 0x1c4c6c (sticky).
export function spriteRoom(g, edi) {
  if (g.b(0x1c4c6c) !== 0 || edi >= S(0xf55f8) || g.d(0xf401c) >= S(0xf68ba)) {
    g.setb(0x1c4c6c, 1);
    return false;
  }
  return true;
}

// FUN_000776ce/FUN_000776d3: list the units of the 3x3 sectors around sector DL into the byte
// list 0x1b0f95 (0xff-terminated). Sector unit counts 0x1b5df0, 32-byte unit lists 0x1b3df0;
// offsets 9 signed words at 0xf47b8. Lists are skipped once the running total exceeds 0x120.
export function unitsNearSector(g, edx) {
  const m = g.m;
  edx &= 0xffff;
  let edi = S(0x1b0f95);
  let esi = S(0xf47b8);
  let ebp = 0;
  for (let n = 0; n < 9; n++) {
    const e = (edx + m.s16(esi)) | 0;
    esi += 2;
    if (e < 0 || e >= 0x100) continue;
    const cl = m.u8(S(0x1b5df0) + e);
    if (cl === 0) continue;
    ebp += cl;
    if (ebp > 0x120) continue;
    m.copy(edi, S(0x1b3df0) + e * 32, cl);
    edi += cl;
  }
  m.w8(edi, 0xff);
}

// FUN_0005f36d: map pixel (AX, BX) -> live address of its plane0 cell
export function mapCell(ax, bx) {
  return S(0xf6910) + ((ax & 0xffff) >>> 4) + (bx & 0xfff0) * 8;
}

export const s16 = (v) => (v << 16) >> 16;
export const s8 = (v) => (v << 24) >> 24;
