// Critters (animals, dust/puff sprites spawned by them) and stationary effects.
// Critter records: 0x182f54, 100 x 0x40 bytes, +0 x (0xffff = free), +2 y, +4/+8 x, +6, +0xa
// home y, +0x10 idle word, +0x12 callback (live code pointer), +0x16 frame base, +0x18/+0x1a/
// +0x1c/+0x1e sprite bases, +0x20/+0x21 frame counts, +0x22 retry count, +0x23 frame end,
// +0x25 frame counter, +0x27 wait word, +0x2b sector, +0x2d/+0x3b direction, +0x2e frame,
// +0x2f/+0x31 speed countdown/reload, +0x30 loops, +0x33 colour, +0x34 sprite y offset,
// +0x35/+0x36/+0x37 flags, +0x38 callback frame (0x7f = at end), +0x39 step countdown,
// +0x3a pause, +0x3d kind.
// Stationary effects: 0x181334, 150 x 0x30 bytes (FUN_0002c3ab creates, do_stationary_effects
// animates).
import { S } from '../memory.js';
import { rand } from '../core.js';
import { register } from '../pass.js';
import {
  randRange, callCode, CODE_CALLBACKS, spriteRoom, unitsNearSector, mapCell, s16, s8,
} from './fxcommon.js';

const CRITTERS = 0x182f54;

// ---------------------------------------------------------------- spawning

// FUN_000870c0: first free critter record (live) or null
function freeCritter(g) {
  let edi = S(CRITTERS);
  for (let i = 0; i < 0x64; i++, edi += 0x40) if (g.m.u16(edi) === 0xffff) return edi;
  return null;
}

// FUN_000878dd: frame range of the current direction
function critterFrames(m, esi) {
  m.w8(esi + 0x33, 0);
  const ax = ((((m.u8(esi + 0x2d) & 0xe0) >> 5) * m.u8(esi + 0x21)) + m.u16(esi + 0x1c)) & 0xffff;
  m.w16(esi + 0x16, ax);
  m.w16(esi + 0x23, (ax + m.u8(esi + 0x21)) & 0xffff);
}

// FUN_00085c8b: spawn a critter. r = {ax, bx, cx, dl, dh, esi (callback, live), edi (colour
// word pointer, live, or 0xffffffff)}; parameters also in 0xf3e93 (direction), 0xf3e95 (wait),
// 0xf3e97 (sprite y offset). Returns false when no record is free (CF).
export function spawnCritter(g, r) {
  const m = g.m;
  if (g.w(0xf3f17) === 0) return true;
  const edi = freeCritter(g);
  if (edi === null) return false;
  let { ax, bx } = r;
  g.setb(0x1c5185, 0);
  if (s16(bx) < 0) {
    bx = -bx & 0xffff;
    g.setb(0x1c5185, 1);
  }
  if (s16(ax) < 0) ax = -ax & 0xffff;
  m.w16(edi, ax);
  m.w16(edi + 4, ax);
  m.w16(edi + 8, ax);
  m.w16(edi + 2, bx);
  m.w16(edi + 0xa, bx);
  m.w16(edi + 0x27, g.w(0xf3e95));
  m.w8(edi + 0x2d, g.b(0xf3e93));
  m.w8(edi + 0x3b, g.b(0xf3e93));
  m.w8(edi + 0x34, g.b(0xf3e97));
  m.w8(edi + 0x3a, 0);
  m.w16(edi + 0x10, 0);
  m.w8(edi + 0x2f, 1);
  m.w8(edi + 0x35, 0);
  m.w8(edi + 0x36, 0);
  m.w8(edi + 0x37, 0);
  g.setw(0xf3e97, r.cx);
  const t = S(0x13cc15) + (r.cx & 0xff) * 16;
  m.w16(edi + 0x1e, m.u16(t + 4));
  m.w16(edi + 0x18, m.u16(t + 6));
  m.w16(edi + 0x1a, m.u16(t + 8));
  if (m.u16(t + 0xa) !== 0) m.w8(edi + 0x37, 1);
  m.w8(edi + 0x3d, m.u8(t + 0xc));
  m.w16(edi + 6, m.u16(t + 0xe));
  m.w8(edi + 0x20, m.u8(t + 3));
  m.w8(edi + 0x21, m.u8(t + 2));
  m.w16(edi + 0x1c, m.u16(t));
  const ax2 = ((((m.u8(edi + 0x2d) & 0xe0) >> 5) * m.u8(edi + 0x21)) + m.u16(edi + 0x1c)) & 0xffff;
  m.w16(edi + 0x16, ax2);
  m.w16(edi + 0x23, (ax2 + m.u8(edi + 0x21)) & 0xffff);
  if (g.b(0x1c5185) !== 0) m.w8(edi + 0x35, m.u8(edi + 0x35) | 0x10);
  m.w8(edi + 0x25, 0);
  m.w8(edi + 0x38, r.dh);
  if (!(r.dh & 0x80)) {
    m.w8(edi + 0x35, m.u8(edi + 0x35) | 0x20);
    m.w32(edi + 0x12, r.esi);
  }
  m.w8(edi + 0x2e, 0);
  m.w8(edi + 0x39, 0x10);
  m.w8(edi + 0x2f, r.dl);
  m.w8(edi + 0x31, r.dl);
  m.w8(edi + 0x30, (r.cx >> 8) & 0xff);
  m.w8(edi + 0x32, 0);
  m.w8(edi + 0x33, 0);
  if (r.edi >>> 0 !== 0xffffffff) {
    m.w8(edi + 0x35, m.u8(edi + 0x35) | 0x44);
    const w = r.edi >>> 0 < 0x1000 ? lowMemoryWord(g, r.edi) : m.u16(r.edi);
    if (w !== 0x7e && w !== 0x7d && w !== 0x7c) m.w8(edi + 0x33, w >> 8);
  }
  return true;
}

// Some spawn sites pass EDI = 0, so the original reads the word at linear address 0: the
// real-mode interrupt vector table (INT 0 vector) of the DOS environment. It is not part of the
// game's memory captures; it comes from the environment (g.env.lowMemory.u16(addr)).
// Reference setup: 0x1060 (vector F000:1060) [obs: l1s_runA/B/C tick0.mem bytes 0..3 = 60 10 00 f0].
export function lowMemoryWord(g, addr) {
  const lm = g.env.lowMemory;
  if (!lm || typeof lm.u16 !== 'function') {
    g.unsupported(0x85ded, `word at linear 0x${addr.toString(16)} (real-mode IVT) needs env.lowMemory`);
    return 0;
  }
  return lm.u16(addr) & 0xffff;
}

// FUN_00086feb: CF = map plane1 cell at (AX, BX) has a non-zero type
function cellOccupied(g, ax, bx) {
  const p = S(0xfa910) + ((ax & 0xffff) >>> 4) + (bx & 0xfff0) * 8;
  return (g.m.u8(p) & 0x7f) !== 0;
}

// FUN_00086074: dust puff at (AX, BX) with wait CX (death of a kind-1 critter)
function spawnDust(g, ax, bx, cx) {
  if (cellOccupied(g, ax, bx)) return;
  g.setw(0xf3e95, cx);
  g.setw(0xf3e93, 0);
  g.setb(0xf3e97, 0);
  spawnCritter(g, { ax: ax & 0xfff0, bx: bx & 0xfff0, cx: 6, dl: 2, dh: 0x7f, esi: S(0x860b3), edi: 0xffffffff });
}

// 0x860b3 (callback of the dust puff): two follow-up puffs
CODE_CALLBACKS.set(0x860b3, (g, { ax, bx, cx }) => {
  g.setw(0xf3e93, cx);
  g.setw(0xf3e95, 0);
  g.setb(0xf3e97, 0);
  // EDI = 0: the colour word is read from linear address 0 (real-mode IVT)
  spawnCritter(g, { ax, bx, cx: 0xff05, dl: 3, dh: 0x7f, esi: S(0x86147), edi: 0 });
  g.setw(0xf3e93, 0);
  g.setb(0xf3e97, 5);
  spawnCritter(g, { ax, bx: (bx - 5) & 0xffff, cx: 0x100c, dl: 2, dh: 0x7f, esi: S(0x86115), edi: 0xffffffff });
});
function puffTail(cx) {
  return (g, { ax, bx }) => {
    g.setw(0xf3e93, 0);
    g.setw(0xf3e95, 0);
    g.setb(0xf3e97, 0);
    spawnCritter(g, { ax, bx: -bx & 0xffff, cx, dl: 2, dh: 0xff, esi: 0, edi: 0xffffffff });
  };
}
CODE_CALLBACKS.set(0x86115, puffTail(0xd));
CODE_CALLBACKS.set(0x86147, puffTail(0xe));

// FUN_0002bdfe: first free stationary-effect record or null
function freeStationary(g) {
  let edi = S(0x181334);
  for (let i = 0; i < 0x96; i++, edi += 0x30) if (g.m.u16(edi) === 0xffff) return edi;
  return null;
}

// FUN_0002c4a3: CF = another effect (not EDI) with +0 == AX has +4/+6 == AX/BX
function stationaryDuplicate(g, edi, ax, bx) {
  const m = g.m;
  let esi = S(0x181334);
  for (let i = 0; i < 0x96; i++, esi += 0x30) {
    if (m.u16(esi) !== ax) continue;
    if (esi === edi) continue;
    if (m.u16(esi + 4) === ax && m.u16(esi + 6) === bx) return true;
  }
  return false;
}

// FUN_0002c3ab: create a stationary effect at (AX, BX); CL callback frame, CH colour,
// DL speed, DH start frame; 0xf3e93 sprite base, 0xf3e95 repeat delay (negative = repeat),
// 0xf3e97 frame count (negative = loop forever), 0xf3e99 rise steps; callback [0xf40c0].
export function spawnStationary(g, { ax, bx, cl, ch, dl, dh }) {
  const m = g.m;
  const edi = freeStationary(g);
  if (edi === null) return false;
  m.w8(edi + 0x21, 0);
  m.w16(edi, ax);
  m.w8(edi + 0x29, 0);
  m.w16(edi + 8, ax);
  m.w16(edi + 4, ax);
  m.w16(edi + 2, bx);
  m.w16(edi + 0xa, bx);
  m.w16(edi + 6, bx);
  m.w8(edi + 0x20, dl);
  m.w8(edi + 0x22, dl);
  m.w8(edi + 0x27, 0);
  m.w8(edi + 0x28, 0);
  m.w8(edi + 0x26, ch);
  const mode = g.b(0x11f0d6);
  if (mode !== 0) {
    if (mode !== 1) {
      m.w16(edi + 4, g.w(0x11f0d2));
      m.w16(edi + 6, g.w(0x11f0d4));
    }
    if (stationaryDuplicate(g, edi, m.u16(edi), m.u16(edi + 2))) {
      m.w16(edi, 0xffff);
      return false;
    }
  }
  g.setb(0x11f0d6, 0);
  let a = g.w(0xf3e95);
  m.w16(edi + 0x1a, a);
  if (s16(a) < 0) {
    m.w8(edi + 0x28, 4);
    a = -a & 0xffff;
    m.w16(edi + 0x1a, a);
    m.w16(edi + 0x1c, a);
  }
  const base = g.w(0xf3e93);
  m.w16(edi + 0x14, base);
  let n = g.w(0xf3e97);
  if (s16(n) < 0) {
    n = -n & 0xffff;
    m.w8(edi + 0x21, 0xff);
  }
  m.w16(edi + 0x16, (n + base) & 0xffff);
  m.w8(edi + 0x23, dh);
  const rise = g.w(0xf3e99);
  if (rise !== 0) {
    m.w8(edi + 0x24, rise & 0xff);
    m.w8(edi + 0x27, m.u8(edi + 0x27) | 8);
  }
  if (cl !== 0) {
    m.w8(edi + 0x29, cl);
    m.w8(edi + 0x27, m.u8(edi + 0x27) | 0x20);
    m.w32(edi + 0xc, g.d(0xf40c0));
  }
  m.w8(edi + 0x1f, 0);
  return true;
}

// FUN_0002bdb4: water splash where a kind-2 critter walks into water
function splash(g, ax, bx) {
  g.setw(0xf3e93, 0xbda);
  g.setw(0xf3e95, 0);
  g.setw(0xf3e97, 4);
  g.setw(0xf3e99, 0);
  spawnStationary(g, { ax, bx, cl: 0, ch: 0, dl: 2, dh: 0 });
}

// ---------------------------------------------------------------- do_animals 0x872db

export function doAnimals(g) {
  const st = { edi: g.d(0xf4010) };
  let esi = S(CRITTERS);
  for (let i = 0; i < 0x64; i++, esi += 0x40) {
    if (g.m.u16(esi) !== 0xffff) critter(g, st, esi);
  }
  g.setd(0xf4010, st.edi);
}

// FUN_00087944: append the critter's sprite to the per-pass list
function drawCritter(g, st, esi) {
  const m = g.m;
  let ax = m.u16(esi), bx = m.u16(esi + 2);
  let ecx;
  const f36 = m.u8(esi + 0x36);
  if (f36 & 0x10) ecx = (m.u16(esi + 0x1e) + s8(m.u8(esi + 0x2e))) | 0;
  else if (f36 & 0x20) {
    m.w8(esi + 0x34, 0x10);
    ecx = m.u16(esi + 0x18);
  } else if (f36 & 0x40) {
    ecx = (m.u16(esi + 0x1a) + ((m.u8(esi + 0x2d) >> 4) & 0xc) + s8(m.u8(esi + 0x2e))) | 0;
  } else ecx = (m.u16(esi + 0x16) + s8(m.u8(esi + 0x2e))) | 0;
  ax = (ax - g.w(0xf3f60)) & 0xffff;
  bx = (bx - g.w(0xf3f64)) & 0xffff;
  if (s16(ax) > g.sw(0xf4104)) return;
  if (s16(bx) > g.sw(0xf4108)) return;
  if (s16(ax - g.w(0xf40fc)) < -0x80) return;
  if (s16(bx - g.w(0xf4100)) < -0x80) return;
  let edi = st.edi;
  if (!spriteRoom(g, edi)) return;
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  m.w16(edi + 4, ecx);
  const f35 = m.u8(esi + 0x35);
  if (!(f35 & 0xc)) {
    m.w8(edi + 6, f35 & 3);
    m.w8(edi + 7, m.u8(esi + 0x34));
    st.edi = edi + 8;
    return;
  }
  const ebp = g.d(0xf401c);
  m.w16(edi + 4, (ebp - S(0xf55fa)) & 0xffff);
  m.w16(edi + 6, 0xffff);
  st.edi = edi + 8;
  m.w16(ebp, ax);
  m.w16(ebp + 2, bx);
  m.w16(ebp + 4, ecx);
  m.w8(ebp + 0xe, m.u8(esi + 0x34));
  m.w8(ebp + 6, f35 & 3);
  m.w8(ebp + 7, 0x21);
  if (f35 & 4) {
    m.w8(ebp + 9, m.u8(esi + 0x33));
    m.w8(ebp + 7, m.u8(ebp + 7) | 0x10);
  }
  m.w8(ebp + 6, 0); // also with bit 3: MOV AL,[+0x32] is overwritten by MOV AX,0
  g.setd(0xf401c, ebp + 0x10);
}

// FUN_00087c02: scare: a unit (+0x79 == 1 or +0x35 == 0x12) in the box around the critter
function scareCheck(g, ebp) {
  const m = g.m;
  const kind = m.u8(ebp + 0x3d);
  if (kind !== 0 && kind !== 2 && kind !== 1) return;
  const sector = ((m.u16(ebp) >> 7) + ((m.u16(ebp + 2) >> 7) << 4)) & 0xffff;
  unitsNearSector(g, sector & 0xff);
  let ax = m.u16(ebp), bx = m.u16(ebp + 2);
  let cx = (ax + 0x10) & 0xffff, dx = (bx + 0x10) & 0xffff;
  ax = (ax - 8) & 0xffff;
  bx = (bx - 8) & 0xffff;
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  g.setw(0xf3e97, cx);
  g.setw(0xf3e99, dx);
  g.setw(0xf3eaf, (ax - 0xf) & 0xffff);
  g.setw(0xf3eb1, (bx - 0xf) & 0xffff);
  g.setw(0xf3eb3, (cx + 0xf) & 0xffff);
  g.setw(0xf3eb5, (dx + 0xb) & 0xffff);
  g.setd(0xf4154, ebp);
  let p = S(0x1b0f95);
  for (;;) {
    const u = m.u8(p);
    if (u === 0xff) return;
    p++;
    const unit = S(0x162e54) + u * 0xb8;
    if (m.u8(unit + 0x79) !== 1 && m.u8(unit + 0x35) !== 0x12) continue;
    const x = m.s16(unit + 0x2c);
    if (x < g.sw(0xf3e93) || x > g.sw(0xf3e97)) continue;
    const y = m.s16(unit + 0x2e);
    if (y < g.sw(0xf3e95) || y > g.sw(0xf3e99)) continue;
    m.w8(ebp + 0x36, m.u8(ebp + 0x36) | 0x20);
    m.w8(ebp + 0x2e, 0);
    m.w8(ebp + 0x2f, 0x7f);
    return;
  }
}

// FUN_0008790f: speed countdown; returns CF (true = not this pass)
function speedTick(m, esi) {
  const c = (m.u8(esi + 0x2f) - 1) & 0xff;
  m.w8(esi + 0x2f, c);
  if (c !== 0) return true;
  let al = m.u8(esi + 0x31);
  if (m.u8(esi + 0x36) & 0x40) {
    const f = m.u8(esi + 0x2e);
    if (f === 0 || f === 2) {
      al = (al << 3) & 0xff;
      m.w8(esi + 0x2e, (f + 1) & 3);
    }
  } else if (m.u8(esi + 0x35) & 0x80) al >>= 1;
  m.w8(esi + 0x2f, al);
  return false;
}

function cbRegs(m, esi) {
  return { ax: m.u16(esi), bx: m.u16(esi + 2), cx: m.u8(esi + 0x2d) };
}

// FUN_000878b5: callback at frame +0x38 of the frame counter +0x25
function frameCallback(g, esi) {
  const m = g.m;
  if (!(m.u8(esi + 0x35) & 0x20)) return;
  m.w8(esi + 0x25, (m.u8(esi + 0x25) + 1) & 0xff);
  const al = m.u8(esi + 0x38);
  if (al === 0x7f || al !== m.u8(esi + 0x25)) return;
  callCode(g, m.u32(esi + 0x12), { ...cbRegs(m, esi), dl: m.u8(esi + 0x18) }, 0x878d9);
}

// FUN_00087841: forward animation step; CF = critter finished
function animForward(g, esi) {
  const m = g.m;
  if (m.u8(esi + 0x35) & 0x10) return false;
  const f = (m.u8(esi + 0x2e) + 1) & 0xff;
  m.w8(esi + 0x2e, f);
  if (m.u8(esi + 0x36) & 0x10) {
    if (f !== m.u8(esi + 0x20)) return false;
    m.w16(esi, 0xffff);
    return true;
  }
  if (((f + m.u16(esi + 0x16)) & 0xffff) !== m.u16(esi + 0x23)) return false;
  const loops = m.u8(esi + 0x30);
  if (loops !== 0xff) {
    let end = loops === 0;
    if (!end) {
      const l = (loops - 1) & 0xff;
      m.w8(esi + 0x30, l);
      end = (l & 0x80) !== 0;
    }
    if (end) {
      const regs = cbRegs(m, esi);
      m.w16(esi, 0xffff);
      if (m.u8(esi + 0x38) !== 0x7f) return true;
      const p = m.u32(esi + 0x12);
      if (p <= S(0x1001f) || p >= S(0x9cf1c)) return true;
      callCode(g, p, regs, 0x878b0);
      return true;
    }
  }
  m.w8(esi + 0x2e, 0);
  return false;
}

// FUN_0008780d: reverse animation step; CF = critter finished
function animReverse(g, esi) {
  const m = g.m;
  if (!(m.u8(esi + 0x35) & 0x10)) return false;
  const f = (m.u8(esi + 0x2e) - 1) & 0xff;
  m.w8(esi + 0x2e, f);
  if (f !== ((0 - m.u8(esi + 0x21)) & 0xff)) return false;
  const regs = cbRegs(m, esi);
  m.w16(esi, 0xffff);
  if (m.u8(esi + 0x38) === 0x7f) callCode(g, m.u32(esi + 0x12), regs, 0x8783c);
  return true;
}

// FUN_000877c6: move one step along the direction; CF = does not move by itself
function moveStep(g, esi) {
  const m = g.m;
  if (m.u8(esi + 0x3d) !== 4) {
    if (!(m.u8(esi + 0x35) & 0x40)) return true;
    if (m.u8(esi + 0x36) & 0x40) return false;
  }
  const idx = (m.u8(esi + 0x2d) & 0xf0) >> 4;
  let bx = s8(m.u8(S(0x13caac) + idx));
  let cx = s8(m.u8(S(0x13caac) + idx + 1));
  if (m.u8(esi + 0x37) & 1) {
    bx *= 2;
    cx *= 2;
  }
  m.w16(esi, (m.u16(esi) + bx) & 0xffff);
  m.w16(esi + 2, (m.u16(esi + 2) + cx) & 0xffff);
  return false;
}

// FUN_0008776a: a kind-2 critter on a water cell (9/0x26) splashes and vanishes; CF
function intoWater(g, esi) {
  const m = g.m;
  if (m.u8(esi + 0x3d) !== 2 || m.u8(esi + 0x39) !== 0x10) return false;
  const t = m.u8(mapCell(m.u16(esi), m.u16(esi + 2)) + 0x4000) & 0x7f;
  if (t !== 9 && t !== 0x26) return false;
  splash(g, m.u16(esi), m.u16(esi + 2));
  m.w16(esi, 0xffff);
  return true;
}

// FUN_000877ab: step countdown +0x39 (reload 0x10; double speed without bit 6 of +0x36)
function stepTick(m, esi) {
  let c = (m.u8(esi + 0x39) - 1) & 0xff;
  m.w8(esi + 0x39, c);
  if (c !== 0) {
    if (m.u8(esi + 0x36) & 0x40) return;
    if (!(m.u8(esi + 0x37) & 1)) return;
    c = (c - 1) & 0xff;
    m.w8(esi + 0x39, c);
    if (c !== 0) return;
  }
  m.w8(esi + 0x39, 0x10);
}

// FUN_00087755 / FUN_00087a7b: CF = an entry of the 50 x 10-byte table 0x184854 lies at exactly
// the critter's position (kind 1 never)
function onNest(g, esi) {
  const m = g.m;
  if (m.u8(esi + 0x3d) === 1) return false;
  const ax = m.u16(esi), bx = m.u16(esi + 2);
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  let edi = S(0x184854);
  for (let i = 0; i < 0x32; i++, edi += 0xa) {
    if (m.u16(edi) === 0xffff) continue;
    if (((ax - m.u16(edi)) & 0xffff) !== 0) continue;
    if (((bx - m.u16(edi + 2)) & 0xffff) !== 0) continue;
    return true;
  }
  return false;
}

// FUN_00087d19: idle word; CF = units near (sector list not empty)
function unitsAround(g, esi) {
  const m = g.m;
  const w = m.u16(esi + 0x10);
  if (w !== 0) {
    m.w16(esi + 0x10, (w - 1) & 0xffff);
    return false;
  }
  const kind = m.u8(esi + 0x3d);
  if (kind === 5 || kind === 6) return false;
  if (m.u8(esi + 0x35) & 1) return false;
  unitsNearSector(g, m.u16(esi + 0x2b) & 0xff);
  return m.u8(S(0x1b0f95)) !== 0xff;
}

// FUN_000870e3: CF = a bird (0x184a48, 32 x 0x3c bytes) within distance^2 0x1000
function birdNear(g, esi) {
  const m = g.m;
  if (m.u8(esi + 0x39) > 0xf) return false;
  if (m.s16(esi + 6) >= 0) return false;
  if (m.u8(esi + 0x35) & 1) return false;
  let edi = S(0x184a48);
  for (let i = 0; i < 0x20; i++, edi += 0x3c) {
    if (m.u16(edi) === 0xffff) continue;
    const dx = s16(m.u16(esi) - m.u16(edi));
    const dy = s16(m.u16(esi + 2) - m.u16(edi + 2));
    const d = ((dx * dx) + (dy * dy)) >>> 0;
    if (d > 0x1000) continue;
    m.w8(esi + 0x35, m.u8(esi + 0x35) | 0x81);
    return true;
  }
  return false;
}

// FUN_000876b1: CF = at home (+8/+0xa); returns the deltas home - position
function homeDelta(m, esi) {
  const ax = (m.u16(esi + 8) - m.u16(esi)) & 0xffff;
  const bx = (m.u16(esi + 0xa) - m.u16(esi + 2)) & 0xffff;
  return { home: ax === 0 && bx === 0, ax, bx };
}

// FUN_000876e8: direction (+0x3b) towards the delta; CF = zero delta
function headTowards(m, esi, ax, bx) {
  const cx = s16(ax), dx = s16(bx);
  const a = s16(Math.abs(cx)), b = s16(Math.abs(dx));
  let v;
  if (a === b) {
    if (cx === 0) return true;
    if (cx > 0) v = dx < 0 ? 0x20 : 0x60;
    else v = dx < 0 ? 0xe0 : 0xa0;
  } else if (a < b) v = dx < 0 ? 0 : 0x80;
  else v = cx < 0 ? 0xc0 : 0x40;
  m.w8(esi + 0x3b, v);
  return false;
}

// FUN_00087627: maybe start an idle animation or a pause. Returns {cf, ax}.
function idleChoice(g, esi, ax) {
  const m = g.m;
  if (m.u16(esi + 0x1a) === 0xffff) {
    m.w8(esi + 0x36, m.u8(esi + 0x36) & 0xfd);
    return { cf: false, ax: (ax & 0xff00) | 0x20 };
  }
  if (!(m.u8(esi + 0x36) & 1)) {
    const r = rand(g, 0x8763b) & 0xf;
    if (r !== 0) {
      const f = m.u8(esi + 0x2e);
      if ((f === 0 || f === 2) && (m.u8(esi + 0x2d) & 0x3f) === 0) {
        m.w8(esi + 0x36, m.u8(esi + 0x36) | 0x40);
        randRange(g, 2, 4);
        m.w8(esi + 0x39, 6);
        m.w8(esi + 0x2e, rand(g, 0x87679) & 2);
        return { cf: true, ax };
      }
    }
  }
  if (m.u8(esi + 0x2e) !== 0) return { cf: false, ax };
  const r = rand(g, 0x8768e) & 0xf;
  if (r === 0) return { cf: false, ax: 0 };
  m.w8(esi + 0x3a, r | 1);
  m.w8(esi + 0x39, 0x10);
  return { cf: true, ax };
}

// FUN_00087307: one critter
function critter(g, st, esi) {
  const m = g.m;
  m.w16(esi + 0x2b, ((m.u16(esi) >> 7) + ((m.u16(esi + 2) >> 7) << 4)) & 0xffff);
  const wait = m.u16(esi + 0x27);
  if (wait !== 0) {
    m.w16(esi + 0x27, wait - 1);
    return;
  }
  drawCritter(g, st, esi);
  m.w8(esi + 0x22, 0);
  if (m.u8(esi + 0x36) & 0x20) return;
  scareCheck(g, esi);
  if (speedTick(m, esi)) return;
  let path; // label to continue at
  if (!(m.u8(esi + 0x36) & 0x40)) {
    critterFrames(m, esi);
    m.w8(esi + 0x2d, m.u8(esi + 0x3b));
    m.w8(esi + 0x36, m.u8(esi + 0x36) & 0xfe);
    const p = m.u8(esi + 0x3a);
    if (p !== 0) {
      m.w8(esi + 0x3a, p - 1);
      if (p - 1 !== 0) return;
      path = 'L436';
    } else {
      frameCallback(g, esi);
      if (animForward(g, esi)) return;
      if (animReverse(g, esi)) return;
      path = 'L3a0';
    }
  } else path = 'L3a0';

  let ax = 0;
  if (path === 'L3a0') {
    if (moveStep(g, esi)) return;
    if (intoWater(g, esi)) return;
    stepTick(m, esi);
    if (onNest(g, esi)) path = 'L3e1';
    else {
      if (m.u8(esi + 0x39) !== 0x10) return;
      path = 'L3cc';
    }
  }
  for (;;) {
    if (path === 'L3cc') {
      m.w8(esi + 0x36, m.u8(esi + 0x36) & 0xbf);
      m.w8(esi + 0x2e, 0);
      if (m.u8(esi + 0x35) & 1) {
        const h = homeDelta(m, esi);
        if (h.home) path = 'L3e1';
        else if (headTowards(m, esi, h.ax, h.bx)) path = 'L3e1';
        else {
          ax = s8((m.u8(esi + 0x3b) - m.u8(esi + 0x2d)) & 0xff) & 0xffff;
          path = 'L462';
        }
      } else if (unitsAround(g, esi)) {
        m.w8(esi + 0x35, m.u8(esi + 0x35) | 0x81);
        continue; // L3cc
      } else if (birdNear(g, esi)) continue; // L3cc
      else path = 'L436';
    }
    break;
  }
  if (path === 'L3e1') {
    if (m.u8(esi + 0x3d) === 1) {
      // 0x8752a: kind 1 dies in a dust puff and calls its callback
      const cx = randRange(g, 0x20, 0x40) & 0xffff;
      spawnDust(g, m.u16(esi), m.u16(esi + 2), cx);
      const regs = cbRegs(m, esi);
      m.w16(esi, 0xffff);
      callCode(g, m.u32(esi + 0x12), regs, 0x87559);
      return;
    }
    m.w8(esi + 0x35, m.u8(esi + 0x35) & 0x7e);
    const r = ((rand(g, 0x873f4) & 0x7f) + 0xa0) & 0xffff;
    m.w16(esi + 0x27, r);
    m.w16(esi + 0x10, r & 0xf);
    return;
  }
  if (path === 'L436') {
    if (m.u8(esi + 0x3d) === 5) return;
    ax = rand(g, 0x87445) & 3;
    let idle = ax === 0;
    if (!idle) {
      ax = ((ax << 5) - 0x40) & 0xffff;
      idle = ax === 0;
    }
    if (idle) {
      const c = idleChoice(g, esi, ax);
      if (c.cf) return;
      ax = c.ax;
      path = 'L472';
    } else path = 'L462';
  }
  if (path === 'L462') {
    m.w8(esi + 0x36, m.u8(esi + 0x36) & 0xfd);
    if (ax & 0x8000) {
      ax = -ax & 0xffff;
      m.w8(esi + 0x36, m.u8(esi + 0x36) | 2);
    }
  }
  // 0x87472: turn by AL until the cell ahead is walkable and within 0x50 of home
  for (;;) {
    const n = (m.u8(esi + 0x22) + 1) & 0xff;
    m.w8(esi + 0x22, n);
    if (n === 0xa) {
      m.w16(esi, 0xffff);
      return;
    }
    let bl = m.u8(esi + 0x2d);
    bl = (m.u8(esi + 0x36) & 2 ? bl - (ax & 0xff) : bl + (ax & 0xff)) & 0xff;
    m.w8(esi + 0x3b, bl);
    m.w8(esi + 0x2d, bl);
    const idx = (bl & 0xf0) >> 4;
    let bx = ((s8(m.u8(S(0x13caac) + idx)) << 4) + m.u16(esi)) & 0xffff;
    let cx = ((s8(m.u8(S(0x13caac) + idx + 1)) << 4) + m.u16(esi + 2)) & 0xffff;
    const kind = m.u8(esi + 0x3d);
    const t = m.u8(mapCell(bx, cx) + 0x4000) & 0x7f;
    const water = kind === 2 && (t === 9 || t === 0x26);
    if (!water && m.u8(S(0x1072dd) + t) !== 0) continue; // blocked: same turn again
    bx = (bx - m.u16(esi + 8)) & 0xffff;
    cx = (cx - m.u16(esi + 0xa)) & 0xffff;
    if (bx & 0x8000) bx = -bx & 0xffff;
    if (cx & 0x8000) cx = -cx & 0xffff;
    if (s16(bx) >= 0x50 || s16(cx) >= 0x50) {
      ax = (ax + 0x20) & 0xffff;
      continue;
    }
    return;
  }
}

// ---------------------------------------------------------------- do_stationary_effects

// FUN_0002be21 do_stationary_effects
export function doStationaryEffects(g) {
  const st = { edi: g.d(0xf4010) };
  let esi = S(0x181334);
  for (let i = 0; i < 0x96; i++, esi += 0x30) {
    if (g.m.u16(esi) !== 0xffff) stationary(g, st, esi);
  }
  g.setd(0xf4010, st.edi);
}

// FUN_0002be4d
function stationary(g, st, esi) {
  const m = g.m;
  const delay = m.u16(esi + 0x1a);
  if (delay !== 0) {
    m.w16(esi + 0x1a, delay - 1);
    if (!(m.u8(esi + 0x28) & 4)) return;
  }
  let ax = m.u16(esi), bx = m.u16(esi + 2);
  if ((m.u8(esi + 0x27) & 8) && m.u8(esi + 0x23) === 0) ax = (ax + 2) & 0xffff;
  g.setw(0x115778, g.w(0xf4104) + 0x40);
  g.setw(0x11577a, g.w(0xf4108) + 0x40);
  const ecx = (m.u16(esi + 0x14) + s8(m.u8(esi + 0x1f))) | 0;
  ax = (ax - g.w(0xf3f60)) & 0xffff;
  bx = (bx - g.w(0xf3f64)) & 0xffff;
  draw: {
    if (s16(ax) > g.sw(0x115778) || s16(bx) > g.sw(0x11577a)) break draw;
    if (s16(ax - g.w(0xf40fc)) < -0x80) break draw;
    if (s16(bx - g.w(0xf4100)) < -0x80) break draw;
    const edi = st.edi;
    if (!spriteRoom(g, edi)) break draw;
    m.w16(edi, ax);
    m.w16(edi + 2, bx);
    m.w16(edi + 4, ecx);
    const f27 = m.u8(esi + 0x27);
    if (!(f27 & 0xc)) {
      m.w8(edi + 6, f27 & 3);
      m.w8(edi + 7, m.u8(esi + 0x26));
      st.edi = edi + 8;
      break draw;
    }
    const ebp = g.d(0xf401c);
    m.w16(edi + 4, (ebp - S(0xf55fa)) & 0xffff);
    m.w16(edi + 6, 0xffff);
    st.edi = edi + 8;
    m.w16(ebp, ax);
    m.w16(ebp + 2, bx);
    m.w16(ebp + 4, ecx);
    m.w8(ebp + 0xe, m.u8(esi + 0x26));
    m.w8(ebp + 6, f27 & 3);
    m.w8(ebp + 7, 0x21);
    if (f27 & 4) {
      m.w8(ebp + 9, m.u8(esi + 0x25));
      m.w8(ebp + 7, m.u8(ebp + 7) | 0x10);
    }
    if (f27 & 8) m.w8(ebp + 6, -m.u8(esi + 0x23) & 0xff);
    g.setd(0xf401c, ebp + 0x10);
  }
  // 0x2bf38
  if (m.u8(esi + 0x28) & 4) {
    if (m.u16(esi + 0x1a) !== 0) return;
    if (m.u8(esi + 0x2b) !== 0) {
      m.w8(esi + 0x2b, m.u8(esi + 0x2b) - 1);
      return;
    }
  }
  const c = (m.u8(esi + 0x20) - 1) & 0xff;
  m.w8(esi + 0x20, c);
  if (c !== 0) return;
  m.w8(esi + 0x20, m.u8(esi + 0x22));
  let finish = false;
  if (m.u8(esi + 0x27) & 8) {
    m.w16(esi + 2, (m.u16(esi + 2) - 2) & 0xffff);
    const r = (m.u8(esi + 0x23) + 1) & 0xff;
    m.w8(esi + 0x23, r);
    if (r === m.u8(esi + 0x24)) finish = true;
  }
  if (!finish) {
    if (m.u8(esi + 0x27) & 0x20) {
      m.w8(esi + 0x18, (m.u8(esi + 0x18) + 1) & 0xff);
      const al = m.u8(esi + 0x29);
      if (al !== 0x7f && al === m.u8(esi + 0x18)) {
        callCode(g, m.u32(esi + 0xc), { ax: m.u16(esi), bx: m.u16(esi + 2), cx: m.u8(esi + 0x1e) }, 0x2bfa1);
      }
    }
    const f = (m.u8(esi + 0x1f) + (m.u8(esi + 0x27) & 0x10 ? -1 : 1)) & 0xff;
    m.w8(esi + 0x1f, f);
    if (((f + m.u16(esi + 0x14)) & 0xffff) !== m.u16(esi + 0x16)) return;
    const loops = m.u8(esi + 0x21);
    if (loops !== 0xff) {
      if (loops === 0) finish = true;
      else {
        const l = (loops - 1) & 0xff;
        m.w8(esi + 0x21, l);
        if (l & 0x80) finish = true;
      }
    }
    if (!finish) {
      m.w8(esi + 0x1f, 0);
      if (m.u8(esi + 0x28) & 4) m.w16(esi + 0x1a, m.u16(esi + 0x1c));
      return;
    }
  }
  // 0x2bfe6: finished
  const ax0 = m.u16(esi);
  m.w16(esi, 0xffff);
  if (m.u8(esi + 0x29) !== 0x7f) return;
  g.setw(0x11f0d2, m.u16(esi + 4));
  g.setw(0x11f0d4, m.u16(esi + 6));
  g.setw(0x11f0d0, m.u16(esi + 0x14));
  const regs = { ax: ax0, bx: m.u16(esi + 2), cx: m.u8(esi + 0x1e), dl: m.u8(esi + 0x23) };
  m.w8(esi + 0x27, 0);
  m.w16(esi + 0x18, 0);
  callCode(g, m.u32(esi + 0xc), regs, 0x2c02b);
}

register(0x872db, doAnimals);
register(0x2be21, doStationaryEffects);
