// Pathfinder coroutine (FUN_0004b426 and the body at 0x4a150). Static addresses in comments.
// [0xf3fbc] holds the resume address (live code address; -1 when idle), [0xf3f90] the unit
// being routed. The body runs with its own registers: the wrapper loads EAX..EBP from
// 0x1351f4..0x13520f before CALL [0xf3fbc] and stores them back after the RET, so every
// yield leaves the register values in memory. The port keeps the registers in an explicit
// object `r` (u32 each) with the original's partial-register semantics.
import { S } from '../memory.js';

const CODE = 0x20f000; // live - static for obj1
const REGS = 0x1351f4; // EAX, EBX, ECX, EDX, ESI, EDI, EBP
const NAMES = ['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp'];

// 0x4b433: a search is in progress: resume it for unit [0xf3f90]
export function resumeSearch(g) {
  const m = g.m;
  const ebp = g.d(0xf3f90);
  g.setd(0xf3f84, S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff));
  let ebx = m.u32(ebp + 0x18);
  m.w8(ebx + 0x18, 0xff);
  m.w8(ebx + 0x19, 0xff);
  m.w8((((m.u8(ebp + 0x31) & 3) + 0x18) + m.u32(ebp + 0x18)) >>> 0, 0);
  ebx = m.u32(ebp + 0x18);
  m.w8(ebx + 0x1c, 0xff);
  const st = m.u8(ebp + 0x30);
  if (st !== 0x22 && st !== 0x20 && st !== 0x24 && st !== 0x26) {
    const kind = m.u8(ebp + 0x79);
    if (kind === 1 || kind === 3) m.w8(ebx + 0x1c, 0);
  }
  const eax = m.u32(ebp + 0x1c);
  const saved = m.u16(eax + 0x18);
  m.w16(eax + 0x18, m.u16(ebx + 0x18));
  const r = {};
  NAMES.forEach((n, i) => { r[n] = g.d(REGS + 4 * i); });
  body(g, r, (g.d(0xf3fbc) - CODE) >>> 0);
  NAMES.forEach((n, i) => { g.setd(REGS + 4 * i, r[n]); });
  m.w16(eax + 0x18, saved);
  m.w8(m.u32(ebp + 0x18) + 0x1c, 0xff);
}

const yieldTo = (g, a) => g.setd(0xf3fbc, S(a));

// The coroutine body from resume address `at` up to the next yield (MOV [0xf3fbc],next; RET)
function body(g, r, at) {
  switch (at) {
    case 0x4a150:
      startCell(g, r); // FUN_0004a310
      r.eax = 0;
      r.edi = 0;
      clearScratch(g, r); clearScratch(g, r); clearScratch(g, r);
      yieldTo(g, 0x4a173);
      return;
    case 0x4a173:
      clearScratch(g, r); clearScratch(g, r); clearScratch(g, r);
      yieldTo(g, 0x4a18d);
      return;
    case 0x4a18d:
      clearScratch(g, r); clearScratch(g, r);
      // FUN_0004b569: the four wall-follow traces (0x135060, 4 x 0x64 bytes) = 0xff
      r.edi = S(0x135060);
      r.eax = 0xffffffff;
      g.m.fill(r.edi, 0x190, 0xff);
      r.edi = (r.edi + 0x190) >>> 0;
      r.ecx = 0;
      yieldTo(g, 0x4a1a7);
      return;
    default:
      g.unsupported(at, `pathfinder resume 0x${at.toString(16)}`);
  }
}

// FUN_0004a310: the unit's start cell (plane 0 pointer) -> [0x134f5c]. Robots alternate
// +0xae and take the cell of (x - 7, y - 8) or (x + 8, y + 8).
function startCell(g, r) {
  const m = g.m;
  r.ebp = g.d(0xf3f90);
  if (m.u8(r.ebp + 0x79) !== 1) {
    r.eax = m.u32(r.ebp + 0x10);
    g.setd(0x134f5c, r.eax);
    return;
  }
  const al = (m.u8(r.ebp + 0xae) ^ 1) & 1;
  r.eax = ((r.eax & 0xffffff00) | al) >>> 0;
  m.w8(r.ebp + 0xae, al);
  if (al !== 0) {
    r.eax = (m.u16(r.ebp + 0x2c) - 7) >>> 4;
    r.ebx = (m.u16(r.ebp + 0x2e) - 8) & 0xfff0;
  } else {
    r.eax = (m.u16(r.ebp + 0x2c) + 8) >>> 4;
    r.ebx = (m.u16(r.ebp + 0x2e) + 8) & 0xfff0;
  }
  r.ebx = (r.eax + r.ebx * 8 + S(0xfa910)) >>> 0;
  g.setd(0x134f5c, r.ebx);
}

// FUN_0004b555: clear 0x800 bytes of the scratch plane [0xf3f8c] at offset EDI (EAX dwords)
function clearScratch(g, r) {
  const base = g.d(0xf3f8c);
  const p = (r.edi + base) >>> 0;
  for (let i = 0; i < 0x200; i++) g.m.w32(p + 4 * i, r.eax);
  r.ecx = 0;
  r.edi = (r.edi + 0x800) >>> 0;
}
