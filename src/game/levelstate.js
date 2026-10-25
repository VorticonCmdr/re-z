// Level-start game-state setup: the functions called from 0x56018 (FUN_00056018) and from the
// level_start tail 0x13dfd..0x14741 (static addresses). One export per original function,
// fnXXXXX(g, ...): register arguments are parameters, CF results are boolean returns (true = CF
// set unless noted). Multiplayer branches (0xfe91e != 0) stop via g.unsupported().
import { S } from './memory.js';
import { rand } from './core.js';
import { OPS_4F023, COPY_9076C, COPY_8FDE2 } from './levelstate-tables.js';
import { timePoint } from './timepoint.js';

const w16 = (v) => v & 0xffff;
const s16 = (v) => (v << 16) >> 16;
const b8 = (v) => v & 0xff;
const s8 = (v) => (v << 24) >> 24;
// MUL byte ptr [0xf3d63] with EAX = 0xf0: 16-bit product, the level's LEVELS.DAT record offset
const levelRec = (g) => (0xf0 * g.b(0xf3d63)) & 0xffff;
// EAX after CALL 0x6f215: AX = value, upper half left from the last MOV EAX,[0x11d530]
const randEax = (g, ret) => {
  const v = rand(g, ret);
  return ((g.d(0x11d530) & 0xffff0000) | v) >>> 0;
};
// REP STOS helpers on static addresses
const fillS = (g, a, n, v) => g.m.fill(S(a), n, v);
const fillW = (g, a, count, v) => { for (let i = 0; i < count; i++) g.setw(a + i * 2, v); };
const fillD = (g, a, count, v) => { for (let i = 0; i < count; i++) g.setd(a + i * 4, v); };
// strided word/dword stores
const strideW = (g, a, count, step, v) => { for (let i = 0; i < count; i++) g.setw(a + i * step, v); };
const strideD = (g, a, count, step, v) => { for (let i = 0; i < count; i++) g.setd(a + i * step, v); };
// FUN_0005f36d: map cell pointer (live) for pixel x (AX) / y (BX)
const cellPtr = (ax, bx) => S(0xf6910) + (w16(ax) >> 4) + (bx & 0xfff0) * 8;

// ---------------------------------------------------------------------------------------
// called from FUN_00056018

// FUN_000560fd: level byte 0xff36d (meaning unconfirmed; single player: copy of 0x1d5b21, SVGA 0x1d5b22)
export function fn560fd(g) {
  if (g.b(0xfe91e) !== 0) {
    g.unsupported(0x5611f, 'multiplayer 0xff36d negotiation');
    return;
  }
  g.setb(0xff36d, g.b(g.b(0xff352) !== 0 ? 0x1d5b22 : 0x1d5b21));
}

// FUN_00049188: multiplayer RNG sync (single player: nothing)
export function fn49188(g) {
  if (g.b(0xfe91e) !== 0) g.unsupported(0x49191, 'multiplayer RNG seed sync');
}

// FUN_0002a497: validate the bridge records at 0xff3d4 (12 × 0x1a) against the map
export function fn2a497(g) {
  const m = g.m;
  let ebp = S(0xff3d4);
  for (let cl = 0xc; cl > 0; cl--, ebp += 0x1a) {
    const ax = m.u16(ebp);
    const bx = w16(m.u16(ebp + 2) + 0x10);
    m.w8(ebp + 0xf, m.u8(ebp + 0xf) & 0xfb);
    m.w8(ebp + 0x19, 0);
    const esi = cellPtr(ax, bx) + 0x4001;
    let ok = false;
    if ((m.u8(esi) & 0x7f) === 0x17 && (m.u8(esi - 0x81) & 0x7f) === 0x2b) {
      const side = m.u16(ebp + 0xc) !== 0 ? esi - 1 : esi - 0x80;
      if ((m.u8(side) & 0x7f) === 0x2b) {
        const al = m.u8(ebp + 0x12);
        // MUL BX twice: (al*0x11 & 0xffff) * 0x64 as DX:AX
        m.w32(ebp + 0x140, al === 0xff ? 0xffffffff : ((al * 0x11) & 0xffff) * 0x64);
        ok = true;
      }
    }
    if (!ok) m.w32(ebp, 0xffffffff);
  }
}

// FUN_0002a451: bridge record for (BX, DX) in 0xff3d4, else the first free one. Returns
// { edi, cf }; 0x10cdd0 = 1 when an existing record matched.
function fn2a451(g, bx, dx) {
  const m = g.m;
  g.setb(0x10cdd0, 0);
  let edi = S(0xff3d4);
  for (let cl = 0xc; cl > 0; cl--, edi += 0x1a) {
    if (w16(bx) === m.u16(edi) && w16(dx) === m.u16(edi + 2)) {
      g.setb(0x10cdd0, 1);
      return { edi, cf: true };
    }
  }
  edi = S(0xff3d4);
  for (let cl = 0xc; cl > 0; cl--, edi += 0x1a) if (m.u16(edi) === 0xffff) return { edi, cf: false };
  return { edi, cf: true };
}

// FUN_0002a30e: find the bridges on map plane 1 (cell 0x17 with 0x2b at the upper left)
export function fn2a30e(g) {
  const m = g.m;
  fn2a497(g);
  let esi = S(0xfa910);
  let bx = 0, dx = 0;
  for (let ecx = 0x4000; ecx > 0; ecx--) {
    const t = (o) => m.u8(esi + o) & 0x7f;
    if (t(0) === 0x17 && t(-1) !== 0x17 && t(-0x80) !== 0x17 && t(-0x81) === 0x2b) {
      const { edi } = fn2a451(g, w16(bx - 0x10), w16(dx - 0x10));
      g.setd(0xf4134, esi);
      m.w16(edi, bx - 0x10);
      m.w16(edi + 2, dx - 0x10);
      // the JC after 0x2a451 never jumps: CMP byte [0x10cdd0],0 clears CF first
      if (g.b(0x10cdd0) === 0) {
        m.w16(edi + 0xc, 0);
        if (t(-1) === 0x2b) m.w16(edi + 0xc, 0x10);
      }
      // FUN_0002a2e2: run lengths of cell 0x17 to the right and downwards
      let ax = 0, by = 0;
      let p = esi;
      do { ax += 0x10; p++; } while ((m.u8(p) & 0x7f) === 0x17);
      p = esi;
      do { by += 0x10; p += 0x80; } while ((m.u8(p) & 0x7f) === 0x17);
      m.w16(edi + 4, ax + 0x20);
      m.w16(edi + 6, by + 0x20);
      if (g.b(0x10cdd0) === 0) {
        m.w8(edi + 0xf, 0);
        const v = m.u16(edi + 0xa);
        m.w16(edi + 8, v);
        if (v === 0) {
          m.w16(edi + 0xa, 0x258);
          m.w16(edi + 8, 0xffff);
        }
      }
    }
    bx = w16(bx + 0x10);
    esi++;
    if (s16(bx) >= 0x800) { bx = 0; dx = w16(dx + 0x10); }
  }
}

// FUN_00056319
export function fn56319(g) {
  g.setd(0xfe950, 0x3020100);
  const al = g.b(0xfe950 + g.b(0xfe91d));
  g.setb(0xfe948, al);
  g.setb(0xfe949, al === 0 ? 1 : 0);
}

// FUN_00049163: clear 0x10ab88..0x10cae0
export function fn49163(g) { fillS(g, 0x10ab88, 0x10cae0 - 0x10ab88, 0); }

// FUN_0005634a
export function fn5634a(g) { fillD(g, 0xff212, 0x3c, 0); }

// FUN_00056293: initial view position (0xf3f60/0xf3f64) at the player's fort
export function fn56293(g) {
  let ax, bx;
  const p = g.b(0xfe91d);
  if (g.b(0xfe91e) !== 0 && s8(g.b(0xf3d7f)) > 2) {
    bx = g.w(0xf3d1d + p * 4);
    ax = g.w(0xf3d1b + p * 4);
    if (p & 1) bx += 0x3c;
  } else {
    ax = g.w(0xf3d1f);
    bx = g.w(0xf3d21);
    if (p !== 0) {
      ax = g.w(0xf3d1b);
      bx = g.w(0xf3d1d) + 0x3c;
    }
  }
  if (g.b(0xff352) !== 0) { ax -= 0xa0; bx -= 0x64; }
  g.setw(0xf3f60, ax - 0x40);
  g.setw(0xf3f64, bx - 0x40);
}

// FUN_000699b8
export function fn699b8(g) { g.setb(0xff209, g.b(0xfe91d) !== 0 ? 0x78 : 0); }

// FUN_0004e7a4
export function fn4e7a4(g) { fillW(g, 0xff644, 0x64, 0xffff); }

// ---- FUN_0004e4ac and its callees: reset of the game state tables

export function fn61303(g) { fillD(g, 0xf4740, 0x1e, 0xffffffff); }
export function fn6996f(g) { fillD(g, 0xf45fc, 0x50, 0); g.setb(0xfe982, 0); }
export function fn58959(g) { strideW(g, 0x16db8c, 0x32, 0x2c, 0xffff); }
export function fn5944f(g) { strideD(g, 0x16e424, 0x190, 0xa, 0xffffffff); }
export function fn82805(g) { strideW(g, 0x16f3c4, 0x32, 0xa, 0xffff); }
export function fn59d9b(g) { strideW(g, 0x177ed4, 0x14, 8, 0xffff); }
export function fn49b33(g) { strideD(g, 0x1b188c, 0xc8, 0x28, 0xffffffff); }
export function fn59f64(g) { fillW(g, 0x177f74, 0x14a0, 0xffff); }
export function fn4e7d6(g) { fillD(g, 0x162e54, 0x2b20, 0); }
export function fn43502(g) { strideW(g, 0x1c4734, 6, 0x49, 0xffff); }
// FUN_00076631: clear the group table 0x1857a4 (and 0x189b24); 0xff in +0x13..+0x27 of each
export function fn76631(g) {
  fillD(g, 0x1857a4, 0x10e0, 0);
  fillS(g, 0x189b24, 0x4ce0, 0);
  for (let i = 0; i < 0xf0; i++) fillS(g, 0x1857b7 + i * 0x48, 0x15, 0xff);
}
export function fn4e7c7(g) { fillD(g, 0x105734, 0xc, 0); }
// FUN_0006c66f: returns CF set
export function fn6c66f(g) { strideW(g, 0x149714, 0x7d0, 0x2c, 0xfc18); return true; }
export function fn4e780(g) { fillW(g, 0x17a8b4, 0x96, 0); }
export function fn4e7b7(g) { g.m.fill(g.d(0xf4074), 0x190 * 4, 0); }
export function fn4e76e(g) { fillS(g, 0x17a9e0, 0x78, 0xff); }
export function fn4e75c(g) { fillW(g, 0x17b520, 0x5dc, 0xffff); }
export function fn5a6cc(g) { strideW(g, 0x17fd54, 0xc8, 0x1c, 0xffff); }
export function fn2bde6(g) { strideW(g, 0x181334, 0x96, 0x30, 0xffff); }
export function fn87055(g) { strideW(g, 0x182f54, 0x64, 0x40, 0xffff); }
export function fn8706d(g) { strideW(g, 0x184854, 0x32, 0xa, 0xffff); }
export function fn87e51(g) { strideW(g, 0x184a48, 0x20, 0x3c, 0xffff); }
export function fn6d28c(g) { fillS(g, 0x18e804, 0xe4c0, 0xff); }
export function fn967c0(g) { for (let i = 0; i < 0xf0; i++) g.setb(0xd6a68 + i * 0x10 + 0xe, 0xff); }
export function fn127b8(g) { strideD(g, 0x10d4d4, 4, 0x14, 0xffffffff); }
export function fn75b90(g) { fillS(g, 0x10d567, 0xf0, 0); }

// FUN_0004f023: reset the 0x43-byte records from their templates (generated sequence)
export function fn4f023(g) {
  let edi = 0;
  for (const op of OPS_4F023) {
    if (op.length === 2) {
      g.m.copy(S(op[0]), S(op[1]), 0x43);
      edi = op[0] + 0x43;
    } else {
      g.setb(op[0], 0xff);
    }
  }
  return edi;
}

// FUN_0008281d: EDI = static table base, 0x32 records of 0x12 bytes
export function fn8281d(g, edi) { strideW(g, edi, 0x32, 0x12, 0xffff); }

// FUN_00082acc: first free 0x12-byte record of the table at EDI (FUN_0008282e) gets AX, BX,
// CX, DX and the bytes [0xf3e93]/[0xf3e95]; returns CF (true = table full)
export function fn82acc(g, ediLive, ax, bx, cx, dx) {
  const m = g.m;
  let edi = ediLive;
  let found = false;
  for (let ecx = 0x32; ecx > 0; ecx--, edi += 0x12) if (m.u16(edi) === 0xffff) { found = true; break; }
  if (!found) return true;
  m.w8(edi + 0xe, 0);
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  cx = w16(cx);
  if (cx & 0x8000) { cx = w16(-cx); m.w8(edi + 0xe, m.u8(edi + 0xe) | 1); }
  m.w16(edi + 8, cx);
  m.w16(edi + 0xa, dx);
  m.w8(edi + 0xd, g.b(0xf3e93));
  m.w8(edi + 0x10, g.b(0xf3e95));
  m.w8(edi + 0xf, g.b(0xf3e95));
  m.w8(edi + 0xc, 0);
  return false;
}

// FUN_00082843: per fort, the records of the list 0x13c7b2 scaled by the fort's 9-aligned value
export function fn82843(g) {
  const m = g.m;
  g.setw(0x13c95c, Math.floor(g.w(0xf3d2b) / 9));
  g.setw(0x13c95e, Math.floor(g.w(0xf3d2f) / 9));
  g.setw(0x13c960, Math.floor(g.w(0xf3d33) / 9));
  g.setw(0x13c962, Math.floor(g.w(0xf3d37) / 9));
  const forts = [[0x13c95c, 0xf3d1b, 0xf3d1d, 0x16f5b8], [0x13c95e, 0xf3d1f, 0xf3d21, 0x16f93c],
    [0x13c960, 0xf3d23, 0xf3d25, 0x16fcc0], [0x13c962, 0xf3d27, 0xf3d29, 0x170044]];
  for (const [mul, fx, fy, tab] of forts) {
    let esi = S(0x13c7b2);
    for (;;) {
      const lods = m.u16(esi);
      esi += 2;
      if (lods === 0xffff) break;
      let ax = m.u16(esi + 4);
      let dx;
      if (ax & 0x8000) dx = w16(-((w16(-ax) * g.w(mul)) & 0xffff));
      else dx = (ax * g.w(mul)) & 0xffff;
      const bx = w16(m.u16(esi) - 0x20 + g.w(fy));
      ax = w16(lods + g.w(fx));
      const cx = m.u16(esi + 2);
      g.setw(0xf3e93, m.u16(esi + 6));
      g.setw(0xf3e95, m.u16(esi + 8));
      fn82acc(g, S(tab), ax, bx, cx, dx);
      esi += 0xa;
    }
  }
}

// FUN_0004e730
export function fn4e730(g) {
  for (let i = 0; i < 0xf0; i++) {
    g.setd(0x17e734 + i * 0x16, 0xffffffff);
    g.setb(0x17e734 + i * 0x16 + 0x10, 0);
  }
}

// FUN_0004e6b5: map plane-1 border cells (top row, left column, bottom row, right column)
// become tile 0x13 (FUN_0004e722 keeps bit 7)
export function fn4e6b5(g) {
  const m = g.m;
  const edge = (esi, n, step) => {
    do { m.w8(esi, (m.u8(esi) & 0x80) | 0x13); esi += step; n = (n - 1) >>> 0; } while (n !== 0);
  };
  edge(S(0xfa910), g.w(0xf690c), 1);
  edge(S(0xfa910), g.w(0xf690e), 0x80);
  edge(S(0xfa890) + ((0x80 * g.b(0xf690e)) & 0xffff), g.w(0xf690c), 1);
  edge(S(0xfa90f) + g.w(0xf690c), g.w(0xf690e), 0x80);
}

export function fn276af(g) { fillD(g, 0x1e5108, 0x1a4, 0xffffffff); }

// FUN_0004e4ac: reset all per-level game state
export function fn4e4ac(g) {
  fn61303(g); fn6996f(g); fn58959(g); fn5944f(g); fn82805(g); fn59d9b(g); fn49b33(g);
  fn59f64(g); fn4e7d6(g); fn43502(g); fn76631(g); fn4e7c7(g); fn6c66f(g); fn4e780(g);
  fn4e7b7(g); fn4e76e(g); fn4e75c(g); fn5a6cc(g); fn2bde6(g); fn87055(g); fn8706d(g);
  fn87e51(g); fn6d28c(g); fn967c0(g); fn127b8(g); fn75b90(g); fn4f023(g);
  fn8281d(g, 0x16f5b8); fn8281d(g, 0x16f93c); fn8281d(g, 0x16fcc0); fn8281d(g, 0x170044);
  fn82843(g); fn4e730(g); fn4e6b5(g); fn276af(g);
  g.setw(0x132f98, 0x30);
  g.setw(0x132f94, 0x20);
  g.setw(0x132f96, 0x32);
  g.setb(0x135281, g.b(0x135282));
  g.setd(0x1d62fc, 0x13ec);
  for (const a of [0x10d44a, 0x1d62fa, 0x1d5f46, 0x1d5f47, 0xfe92d, 0xfe92e]) g.setb(a, 0);
  g.setd(0x1c5420, 0); g.setd(0x1c5424, 0); g.setd(0xf418c, 0);
  g.setd(0xf41a8, 0xffffffff);
  g.setb(0xfe91b, 0);
  g.setw(0xf3d07, 0);
  for (const a of [0xfe988, 0xff203, 0xff206, 0xff20d, 0xff20b, 0x133048, 0xff325]) g.setb(a, 0);
  g.setd(0xf3fbc, 0xffffffff);
  g.setd(0xf3f90, S(0x162d9c));
  g.setw(0xf3de9, 0); g.setw(0xf3ce1, 0); g.setw(0xf3deb, 0);
  g.setd(0xf3f74, 0);
  g.setb(0xff371, 0);
  g.setd(0xf41c0, 0);
  g.setb(0x1fb12c, 0); g.setb(0x133049, 0);
  g.setd(0x11eab4, 0);
  g.setb(0x11ed82, 0); g.setb(0x11ed83, 0);
  g.setd(0x11eab8, 0);
  g.setd(0xff37d, 0xffffffff);
  g.setb(0x11ed86, 0xff); g.setb(0x11ed88, 0xff);
  g.setd(0x1ee578, S(0x1857a4));
  g.setd(0x1ee57c, S(0x1857a4));
  g.setd(0x1ee580, S(0x17c0d8));
  // MUL dword / DIV dword: 64-by-32 division
  const div = g.d(0xf3d81);
  const prod = 0xddn * BigInt(g.d(0x17e72c));
  if (div === 0 || prod / BigInt(div) > 0xffffffffn) {
    return g.divideError(0x4e6a9, 'level start: credits * 0xdd / [0xf3d81] (DIV dword)');
    return;
  }
  g.setd(0x17e72c, Number(prod / BigInt(div)));
}

// ---------------------------------------------------------------------------------------
// called from the level_start tail 0x13dfd..0x14741

// FUN_00011f1b: special-date flag (INT 21h/2Ah): 1 = 25 Dec, 2 = 17 Sep, 3 = 1 Apr, else 0.
// Environment input g.env.date = { day, month }; default 1 Jan (the oracle's answer).
export function fn11f1b(g) {
  const { day, month } = g.env.date || { day: 1, month: 1 };
  if (month === 0xc && day === 0x19) return 1;
  if (month === 9 && day === 0x11) return 2;
  if (month === 4 && day === 1) return 3;
  return 0;
}

// FUN_0002b228: multiplayer with 3 players: CPU player records of class 3 become class 4
export function fn2b228(g) {
  if (g.b(0xfe91e) === 0) return;
  if (g.w(0xf3d7f) !== 3) return;
  for (let i = 0, esi = 0x17de88; i < 0x40; i++, esi += 0x1e) {
    if (g.w(esi) !== 0xffff && g.b(esi + 8) === 3) g.setb(esi + 8, 4);
  }
}

// FUN_0004ef35: per-tileset patches of the templates, then FUN_0004f023
export function fn4ef35(g) {
  const set3 = g.b(0xd2402 + levelRec(g)) === 3;
  const v = set3
    ? [[0x10639a, 0xff], [0x1063b7, 0xff], [0x1063b8, 0xff], [0x1063bb, 0xff], [0x1063b9, 0xff],
      [0x105879, 0xc], [0x105812, 0xf6], [0x107435, 0], [0x107452, 0], [0x107453, 0], [0x107456, 0],
      [0x1066bf, 0xff], [0x1066de, 0xff], [0x106813, 0xff], [0x106832, 0xff]]
    : [[0x10639a, 0], [0x1063b7, 0], [0x1063b8, 0], [0x1063bb, 0], [0x1063b9, 0xff],
      [0x105812, 0xf6], [0x105879, 8], [0x107435, 7], [0x107452, 4], [0x107453, 0xb], [0x107456, 0x10],
      [0x1066bf, 0], [0x1066de, 0], [0x106813, 0], [0x106832, 0]];
  for (const [a, x] of v) g.setb(a, x);
  fn4f023(g);
}

// FUN_00018d40
export function fn18d40(g) {
  // FUN_0006a317 with ESI = 0x107dca
  if (g.b(0x10d360) !== 1) {
    for (let esi = 0x107dca; ; esi++) {
      const al = g.b(esi);
      if (al === 0xff) break;
      g.setb(0x162d54 + al, 0);
    }
  }
  const k = g.b(0xd2402 + levelRec(g));
  g.m.copy(S(0x107dd2), g.d(0x107de2 + k * 4), 0x107de2 - 0x107dd2);
  fn4ef35(g);
}

export function fn466a6() {}

// FUN_0004ed01
export function fn4ed01(g) {
  g.setw(0xf3db7, 0);
  g.setb(0x1a4709, 0);
  fillD(g, 0x1a477c, 0x200, 0);
  g.setd(0x1d6271, 0); g.setd(0x1d6275, 0); g.setd(0x1d6289, 0); g.setd(0x1d628d, 0);
  g.setd(0x10cd31, 0xffffffff);
  g.setd(0x1dc283, 0);
  for (const a of [0xfe974, 0xfe97a]) g.setb(a, 0);
  g.setw(0xf3daf, 0);
  for (const a of [0xfe97b, 0xfe984, 0xfe968, 0xff36a]) g.setb(a, 0);
  // CALL 0x4d12a is a bare RET
  g.setw(0xf3ce3, 0xffff);
  g.setd(0xf4030, 0);
  g.setb(0xfe928, 0);
  g.setw(0xf3e37, 0x1a);
  g.setb(0xff305, 0);
  g.setw(0xf3e3b, 0xffff);
  g.setw(0xf3e41, 0xffff);
  g.setd(0xf3f68, 0);
  g.setb(0xfe933, 0);
  g.setd(0x1c517b, 0); g.setd(0x1c5177, 0);
  g.setb(0x1d5b1b, 0); g.setb(0x1d5b25, 0); g.setb(0x1d5b2b, 0);
  g.setw(0xf3d57, 0); g.setw(0xf3d5b, 0); g.setw(0xf3d55, 0); g.setw(0xf3d59, 0);
  g.setd(0x115e60, 0x32);
}

export function fn69ab6() {}

// FUN_00082005: (once) SVGA layout patches by screen height [0xf412c], after FUN_0008f95b
export function fn82005(g) {
  if (g.b(0x1d59cf) !== 0) return;
  g.setb(0x1d59cf, 1);
  fn8fdca(g);
  const tall = g.d(0xf412c) === 0x1e0;
  const a = tall ? 0x1c6 : 0x176, b = tall ? 0x1de : 0x18e, c = tall ? 0x1e0 : 0x190, d = tall ? 0x1c0 : 0x170;
  for (const [adr, v] of [[0xd085a, a], [0xd085e, b], [0xd086e, a], [0xd0872, b], [0xd0882, a],
    [0xd0886, b], [0xd0896, a], [0xd089a, b], [0xd08aa, a], [0xd08ae, b], [0xd08be, a], [0xd08c2, b],
    [0xd08fa, b], [0xd08fe, c], [0xd0912, c], [0xd0926, c], [0xd07fa, d], [0xd094a, b], [0xd094e, c],
    [0xd0962, c], [0xd0976, c], [0xd08d2, a], [0xd08d6, b], [0xd07e6, d]]) g.setw(adr, v);
}

// FUN_0008fdca (via FUN_0008f95b): copy the VGA (FUN_0008fde2) or SVGA (FUN_0009076c) layout
export function fn8fdca(g) {
  const t = g.b(0xff352) !== 0 ? COPY_9076C : COPY_8FDE2;
  for (let i = 0; i < t.length; i += 2) g.setw(t[i + 1], g.w(t[i]));
}

// FUN_00069ab7: copy the -1-terminated dword list (VGA 0xd05fc / SVGA 0xd07cc) to 0x1b10b8
export function fn69ab7(g) {
  let esi = 0xd05fc;
  if (g.b(0xff352) !== 0) {
    fn82005(g);
    esi = 0xd07cc;
  }
  let edi = 0x1b10b8;
  for (;;) {
    const v = g.d(esi);
    g.setd(edi, v);
    esi += 4; edi += 4;
    if (v === 0xffffffff) break;
  }
}

// FUN_00076514: 5 rows of 0xe1 bytes at 0xd63d4 -> word offsets in 5 tables at 0x14964c
export function fn76514(g) {
  const m = g.m;
  for (let i = 0; i < 5; i++) {
    const cl = g.b(0x13ad31 + i);
    g.setb(0xfe989, cl);
    // FUN_0007654a
    let esi = S(0xd63d4 + i * 0xe1);
    const ebp = S(0x14964c + i * 0x28);
    let dl = 0xf9, dh = 0xf9;
    for (let ecx = 0xe1; ecx > 0; ecx--) {
      const al = m.u8(esi++);
      if (al !== 0 && !(al & 0x80)) {
        const off = ((al - 1) & 0xff) * 2;
        const sh = cl & 0x1f;
        m.w8(ebp + off, (dl << sh) & 0xff);
        m.w8(ebp + off + 1, (dh << sh) & 0xff);
      }
      dl = b8(dl + 1);
      if (s8(dl) > 7) { dl = 0xf9; dh = b8(dh + 1); }
    }
  }
}

// FUN_0004e34f: first free building record (+4 == 0xff, 0x23 records of 0x50 at 0x17c0d8)
// becomes a fort at (AX, BX + 0x10); returns CF (true = none free)
export function fn4e34f(g, ax, bx) {
  const m = g.m;
  let ebp = S(0x17c0d8);
  for (let ecx = 0x23; ecx > 0; ecx--, ebp += 0x50) {
    if (m.u8(ebp + 4) !== 0xff) continue;
    m.w16(ebp, ax);
    m.w16(ebp + 2, w16(bx + 0x10));
    const v = g.b(0x11d895 + g.b(0xf3d63) * 2);
    m.w32(ebp + 0xc, (v * 0x3e8) & 0xffff);
    m.w8(ebp + 4, 2);
    return false;
  }
  return true;
}

// FUN_00012d6a: maximum view position; returns { ax, bx }
export function fn12d6a(g) {
  let ax = w16((g.w(0xf690c) << 3) - 0xa0);
  let bx = w16((g.w(0xf690e) << 3) - 0x64);
  if (g.b(0xff352) !== 0) { ax = w16(ax - 0xa0); bx = w16(bx - 0x64); }
  return { ax, bx };
}

// FUN_00012d99
export function fn12d99(g) {
  g.setw(0xf3ce7, g.w(0xf3f60));
  g.setw(0xf3ce9, g.w(0xf3f64));
  const p = g.b(0xfe91d);
  let ax = g.w(0xf3d1f), bx = g.w(0xf3d21);
  if (p !== 0) {
    if (p === 2) { ax = g.w(0xf3d23); bx = g.w(0xf3d25); }
    else if (p === 3) { ax = g.w(0xf3d27); bx = g.w(0xf3d29); }
    else { ax = g.w(0xf3d1b); bx = g.w(0xf3d1d); }
  }
  ax -= 0x40; bx -= 0x20;
  if (g.b(0xff352) !== 0) { ax -= 0xa0; bx -= 0x64; }
  g.setw(0xf3ce3, ax);
  g.setw(0xf3ce5, bx);
}

// FUN_0004e7f7: build the map object list at 0x15eed4 (0x10-byte records) from the object
// type table 0xd09cc (20 types of 0x22 bytes, up to 16 tile numbers each)
export function fn4e7f7(g) {
  const m = g.m;
  fillD(g, 0x15eed4, 0xfa0, 0);
  fillD(g, 0x1a4208, 0xf0, 0xffffffff);
  let esi = 0xd09cc;
  for (let dl = 0; dl < 0x14; dl++, esi += 0x22) {
    let p = esi + 2;
    for (let ecx = 0x10; ecx > 0; ecx--, p += 2) {
      if (g.w(p) === 0xffff) break;
      const t = (((g.b(p + 1) << 1) & 0x100) | g.b(p)) & 0x1ff;
      g.setb(0x1a4208 + t, dl);
    }
  }
  let edi = S(0x15eed4);
  let s = 0xf6910;
  let al = 0;
  for (let ecx = 0x4000; ecx > 0; ecx--, s++) {
    const t = (((g.b(s + 0x4000) << 1) & 0x100) | g.b(s)) & 0x1ff;
    const k = g.b(0x1a4208 + t);
    if (k === 0xff) continue;
    const ebp = S(0xd09cc) + ((0x22 * k) & 0xffff);
    g.setd(0xf3f4c, g.d(0xf3f4c) + 1);
    m.w32(edi, ebp);
    m.w16(edi + 8, s - 0xf6910);
    const d = m.u8(ebp);
    m.w8(edi + 4, d);
    m.w8(edi + 7, d);
    m.w8(edi + 6, 0);
    m.w8(edi + 0xa, m.u8(ebp + 0x1c));
    m.w8(edi + 0xb, m.u8(ebp + 0x1d));
    al = 0;
    if (m.u8(ebp + 1) === 0xff) al = rand(g, 0x4e8c8) & 0xfe;
    m.w8(edi + 5, al);
    if (m.u8(ebp + 0x1a) !== 0) al = rand(g, 0x4e8d8) & 0xf;
    m.w8(edi + 0xc, al);
    edi += 0x10;
    if (edi >= S(0x162d54)) break;
  }
}

// FUN_00085548
export function fn85548(g) {
  g.setb(0xff327, 0);
  for (const [tab, cnt] of [[0x1ec81c, 0xf4078], [0x1ecd9c, 0xf407c], [0x1ed31c, 0xf4080], [0x1ed89c, 0xf4084]]) {
    g.setd(cnt, 0);
    fillD(g, tab, 0x40, 0);
  }
  g.setb(0xff33d, 0);
}

// FUN_0009c1c5: CPU player area (0x40 records of 0x1e at 0x17de88) containing cell
// (AX>>4, BX>>4); returns the live record pointer or null (CF)
export function fn9c1c5(g, ax, bx) {
  const m = g.m;
  ax = w16(ax) >> 4;
  bx = w16(bx) >> 4;
  let esi = S(0x17de88);
  for (let cl = 0x40; cl > 0; cl--, esi += 0x1e) {
    if (m.u16(esi) === 0xffff) continue;
    if (ax < m.u16(esi)) continue;
    if (s16(ax) >= m.s16(esi + 4)) continue;
    if (bx < m.u16(esi + 2)) continue;
    if (s16(bx) >= m.s16(esi + 6)) continue;
    return esi;
  }
  return null;
}

// FUN_0009c10d: each group with a leader unit gets the CPU area of the leader's position.
// Returns EBX: the caller's, with BX = the y word of the last unit handled (MOV BX,[EBP+0x2e];
// FUN_0009c1c5 preserves EBX)
export function fn9c10d(g, ebx = 0) {
  const m = g.m;
  let edi = S(0x1857a4);
  let edx = S(0x17e734);
  for (let ecx = 0xf0; ecx > 0; ecx--, edx += 0x16, edi += 0x48) {
    if (m.u8(edx + 0x15) === 0) continue;
    const u = m.u8(edi + 0x13);
    if (u === 0xff) continue;
    const ebp = S(0x162e54) + ((0xb8 * u) & 0xffff);
    ebx = ((ebx & 0xffff0000) | m.u16(ebp + 0x2e)) >>> 0;
    const r = fn9c1c5(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
    m.w32(edi + 0xc, r === null ? 0xffffffff : r);
  }
  return ebx;
}

// FUN_000854a6: classify the tiles listed at [0x107825] (three 0xffff-terminated lists)
export function fn854a6(g) {
  const m = g.m;
  fillD(g, 0x107625, 0x80, 0xffffffff);
  let esi = g.d(0x107825);
  for (let cls = 0; cls < 3; cls++) {
    for (;;) {
      const ax = m.u16(esi);
      esi += 2;
      if (ax === 0xffff) break;
      g.setb(0x107625 + ax, cls);
    }
  }
}

// FUN_0004389f: [0xff314] = type byte +0x23 of unit [0xf3ce1]-1
export function fn4389f(g) {
  const ax = w16(g.w(0xf3ce1) - 1);
  g.setb(0xff315, ax);
  const e = (0xb8 * g.b(0xff315)) & 0xffff;
  const t = (g.b(0x162eb2 + e) * 0x2c) & 0xffff;
  g.setb(0xff314, g.m.u8((t + g.d(0xf3f94) + 0x23) >>> 0));
}

// FUN_00043d3a: selection state for unit [0xf4174]/[0xf3ce1] (0xf3ce1/0xf3deb preserved)
export function fn43d3a(g) {
  const saveCe1 = g.w(0xf3ce1), saveDeb = g.w(0xf3deb);
  if (g.d(0xf3f68) === 0) {
    if (g.d(0xf4174) !== 0) {
      const off = (g.d(0xf4174) - S(0x162e54)) >>> 0;
      // DIV DL with DL = 0xb8: AX / 0xb8
      const q = Math.floor((off & 0xffff) / 0xb8);
      if (q > 0xff) return g.divideError(0x43d6c, 'DIV DL');
      g.setw(0xf3ce1, q + 1);
      g.setw(0xf3deb, q + 1);
    }
    fn4389f(g);
    let al = g.b(0xff314);
    if (s8(al) >= 5) al = 4;
    g.setd(0x129dc5, al);
    if (g.w(0xf3ce1) !== 0) {
      // FUN_000676b2
      const ebp = S(0x162e54) + ((w16(g.w(0xf3ce1) - 1) * 0xb8) & 0xffff);
      g.setd(0xf4174, ebp);
      g.setd(0x129dc9, g.b(0x107dc7));
      if (g.m.u8(ebp + 0x79) === 1) g.setd(0x129dc9, 2);
      if (g.m.u8(ebp + 0x5c) !== 0) g.setd(0xf416c, (((0x48 * g.m.u8(ebp + 0x5d)) & 0xffff) + S(0x1857a4)) >>> 0);
      else g.setd(0xf416c, 0);
    }
  }
  g.setw(0xf3deb, saveDeb);
  g.setw(0xf3ce1, saveCe1);
}

// FUN_0002cebe: EAX = mode (>= 5 -> 0), EBX = selector byte for mode 4
export function fn2cebe(g, eax, ebx) {
  ebx &= 0xff;
  if (eax >>> 0 >= 5) {
    eax = 0;
    g.setd(0x129dbb, 0xffffffff);
  }
  g.setd(0x129d94, eax);
  g.setd(0x129d98, 0);
  timePoint(g, 0x2cee9); // the tick counter is read: a recorded environment's ticks before it
  g.setw(0x129dac, g.d(0xf3f13));
  if (eax !== 4) return;
  const edi = 0x10cef1 + ebx * 4;
  const rec = S(0x12138c) + g.b(edi) * 0x228;
  g.setd(0x129dbb, rec);
  const v = g.m.u32(rec + 4);
  if (v === 0) {
    g.setd(0x129d94, 3);
    g.setd(0x129dbb, 0xffffffff);
    return;
  }
  g.setd(0x129db7, v);
  timePoint(g, 0x2cf42); // the phrase frame counter (advanced by the 70 Hz tick) is reset
  g.setd(0x129db3, 0);
  g.setd(0x129dbf, g.b(edi + 1));
  g.setd(0x10cc02, g.b(edi + 2));
  if (g.b(0x129dbf) !== 0xff) {
    // FUN_0002ce3d: speech playback through the sound code (0x22930, 0x2375e)
    if (g.d(0x129d8c) === 1) g.unsupported(0x2ce4a, 'FUN_0002ce3d sound calls (0x22930/0x2375e)');
  }
}

// FUN_00043e70: EAX = mode, EBX = parameter (the level start passes EAX = 2 with the EBX
// left by the preceding code)
export function fn43e70(g, eax, ebx) {
  eax >>>= 0; ebx >>>= 0;
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x129d8c) === 0) { fn2cebe(g, eax, ebx); return; }
  if (g.d(0x129d94) === 0) {
    if (eax === 0) return;
    g.setd(0xf4164, eax);
    g.setd(0xf4168, ebx);
    fn43d3a(g);
    g.setd(0xf41bc, ebx);
    fn2cebe(g, 1, ebx);
    return;
  }
  if (eax === 4 && g.b(0x133048) === 0 && g.d(0x129d94) === 4) {
    const edx = g.d(0xf41bc) & 0xff00;
    if (edx === 0x400 || edx === 0x500) return;
  }
  g.setb(0x133048, 0);
  fn43d3a(g);
  g.setd(0xf41bc, ebx);
  fn2cebe(g, eax, ebx);
  if (eax !== 4) return;
  // every case of the 0x43f34 compare chain ends at 0x43f88
  g.setd(0xf4164, 0);
  g.setd(0xf4168, ebx);
}

// FUN_0006f2f1 (entered from FUN_0006f2ec after CALL 0x6f215): value in [BX, CX] from AX
function range(g, eaxRand, bx, cx) {
  bx = w16(bx); cx = w16(cx);
  if (!(bx < cx)) [bx, cx] = [cx, bx];
  cx = w16(cx - bx + 1);
  if (cx === 0) return g.divideError(0x6f313, 'FUN_0006f2f1: random number in a range of 0 (DIV CX)');
  cx = w16(Math.floor(0xffff / cx) + 1);
  if (cx === 0) return g.divideError(0x6f322, 'FUN_0006f2f1: range of one value (DIV CX)');
  const ax = w16(Math.floor((eaxRand & 0xffff) / cx) + bx);
  return ((eaxRand & 0xffff0000) | ax) >>> 0;
}
const fn6f2ec = (g, bx, cx) => range(g, randEax(g, 0x6f2f1), bx, cx);

// FUN_00087d60: new effect record (0x20 × 0x3c at 0x184a48) at AX, BX; CL = kind, CH, DL,
// ESI = script pointer or -1 (only when [0xff36d] == 3)
export function fn87d60(g, ax, bx, cx, dx, esi) {
  const m = g.m;
  if (g.w(0xf3f1b) === 0 || g.b(0xff36d) !== 3) return;
  let edi = S(0x184a48);
  let found = false;
  for (let ecx = 0x20; ecx > 0; ecx--, edi += 0x3c) if (m.u16(edi) === 0xffff) { found = true; break; }
  if (!found) return;
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  m.w16(edi + 0x1a, 0);
  m.w8(edi + 0x2a, g.b(0xf3e93));
  g.setw(0xf3e97, cx);
  const t = S(0x13cb55) + ((cx & 0xff) << 4);
  const tax = m.u16(t), tbx = m.u16(t + 2);
  m.w8(edi + 0x29, tbx & 0xff);
  m.w16(edi + 0x12, tax);
  m.w16(edi + 0x14, tax);
  m.w16(edi + 0x16, tbx + tax);
  m.w16(edi + 0x22, m.u16(t + 4));
  m.w16(edi + 0x24, m.u16(t + 6));
  m.w16(edi + 8, m.u16(t + 8));
  m.w8(edi + 0x32, 0);
  m.w8(edi + 0x33, 0);
  m.w8(edi + 0x39, 8);
  m.w8(edi + 0x2b, 0);
  m.w8(edi + 0x35, 0);
  m.w8(edi + 0x2c, dx & 0xff);
  m.w8(edi + 0x2e, dx & 0xff);
  m.w8(edi + 0x2d, (cx >> 8) & 0xff);
  m.w8(edi + 0x2f, 0);
  m.w8(edi + 0x30, 0);
  m.w8(edi + 0x31, 0);
  m.w8(edi + 0x1e, 0);
  esi >>>= 0;
  if (esi === 0xffffffff) return;
  m.w8(edi + 0x32, m.u8(edi + 0x32) | 0x44);
  const w = m.u16(esi); // reads wherever ESI points (the level start passes a tileset number)
  if (w !== 0x7e && w !== 0x7d && w !== 0x7c) {
    esi += 2;
    m.w8(edi + 0x30, w >> 8);
  }
  m.w32(edi + 0xe, esi);
}

// FUN_00085c8b: new particle record (100 × 0x40 at 0x182f54). AX, BX (sign = flags), CX
// (CL = kind), DX, ESI (stored when DH >= 0), script = the caller's EDI (or -1); returns CF
export function fn85c8b(g, ax, bx, cx, dx, esi, script) {
  const m = g.m;
  if (g.w(0xf3f17) === 0) return false;
  let edi = S(0x182f54);
  let found = false;
  for (let ecx = 0x64; ecx > 0; ecx--, edi += 0x40) if (m.u16(edi) === 0xffff) { found = true; break; }
  if (!found) return true;
  ax = w16(ax); bx = w16(bx); cx = w16(cx); dx = w16(dx);
  g.setb(0x1c5185, 0);
  if (bx & 0x8000) { bx = w16(-bx); g.setb(0x1c5185, 1); }
  if (ax & 0x8000) ax = w16(-ax);
  m.w16(edi, ax); m.w16(edi + 4, ax); m.w16(edi + 8, ax);
  m.w16(edi + 2, bx); m.w16(edi + 0xa, bx);
  m.w16(edi + 0x27, g.w(0xf3e95));
  m.w8(edi + 0x2d, g.b(0xf3e93));
  m.w8(edi + 0x3b, g.b(0xf3e93));
  m.w8(edi + 0x34, g.b(0xf3e97));
  m.w8(edi + 0x3a, 0);
  m.w16(edi + 0x10, 0);
  m.w8(edi + 0x2f, 1);
  m.w8(edi + 0x35, 0); m.w8(edi + 0x36, 0); m.w8(edi + 0x37, 0);
  g.setw(0xf3e97, cx);
  const t = S(0x13cc15) + (cx & 0xff) * 16;
  m.w16(edi + 0x1e, m.u16(t + 4));
  m.w16(edi + 0x18, m.u16(t + 6));
  m.w16(edi + 0x1a, m.u16(t + 8));
  if (m.u16(t + 0xa) !== 0) m.w8(edi + 0x37, 1);
  m.w8(edi + 0x3d, m.u8(t + 0xc));
  m.w16(edi + 6, m.u16(t + 0xe));
  const tax = m.u16(t), tbx = m.u16(t + 2);
  m.w8(edi + 0x20, tbx >> 8);
  m.w8(edi + 0x21, tbx & 0xff);
  m.w16(edi + 0x1c, tax);
  let v = w16((((m.u8(edi + 0x2d) & 0xe0) >> 5) * m.u8(edi + 0x21)) + m.u16(edi + 0x1c));
  m.w16(edi + 0x16, v);
  v = w16(v + m.u8(edi + 0x21));
  m.w16(edi + 0x23, v);
  if (g.b(0x1c5185) !== 0) m.w8(edi + 0x35, m.u8(edi + 0x35) | 0x10);
  const dh = dx >> 8, dl = dx & 0xff;
  m.w8(edi + 0x25, 0);
  m.w8(edi + 0x38, dh);
  if (!(dh & 0x80)) {
    m.w8(edi + 0x35, m.u8(edi + 0x35) | 0x20);
    m.w32(edi + 0x12, esi);
    m.w8(edi + 0x25, 0);
  }
  m.w8(edi + 0x2e, 0);
  m.w8(edi + 0x39, 0x10);
  m.w8(edi + 0x2f, dl);
  m.w8(edi + 0x31, dl);
  m.w8(edi + 0x30, cx >> 8);
  m.w8(edi + 0x32, 0);
  m.w8(edi + 0x33, 0);
  // 0x85de3 POP ESI takes the EDI pushed at entry
  script >>>= 0;
  if (script !== 0xffffffff) {
    m.w8(edi + 0x35, m.u8(edi + 0x35) | 0x44);
    const w = m.u16(script);
    if (w !== 0x7e && w !== 0x7d && w !== 0x7c) m.w8(edi + 0x33, w >> 8);
  }
  return false;
}

// FUN_00086074: explosion particle at AX, BX if the plane-1 cell is empty (CX = parameter)
export function fn86074(g, ax, bx, cx) {
  // FUN_00086feb
  const p = S(0xfa910) + (w16(ax) >> 4) + (bx & 0xfff0) * 8;
  if ((g.m.u8(p) & 0x7f) !== 0) return true;
  ax = w16(ax) & 0xfff0;
  bx = w16(bx) & 0xfff0;
  g.setw(0xf3e95, cx);
  g.setw(0xf3e93, 0);
  g.setb(0xf3e97, 0);
  return fn85c8b(g, ax, bx, 6, 0x7f02, S(0x860b3), 0xffffffff);
}

// FUN_000870a8: free record of 0x184854 (0x32 × 0xa) gets AX, BX, CL; returns CF
function fn870a8(g, ax, bx, cl) {
  const m = g.m;
  let edi = S(0x184854);
  for (let ecx = 0x32; ecx > 0; ecx--, edi += 0xa) {
    if (m.u16(edi) !== 0xffff) continue;
    m.w16(edi, ax); m.w16(edi + 2, bx); m.w8(edi + 5, cl);
    return false;
  }
  return true;
}

// FUN_00085ad4: random scenery effects, then the special objects of the 0x1b188c table
export function fn85ad4(g) {
  const m = g.m;
  randEax(g, 0x85ad9); // MOV CX,AX; AND ECX,0xf; overwritten by MOV CX,0x14
  for (let ecx = 0x14; ecx > 0; ecx--) {
    g.setw(0xf3e93, randEax(g, 0x85ae9) & 0x3f);
    const cl = randEax(g, 0x85af7) & 1;
    const bx = randEax(g, 0x85b02) & 0x3ff;
    const ax = randEax(g, 0x85b0e) & 0x3ff;
    const esi = g.b(0xd2402 + levelRec(g));
    const dl = esi === 2 ? 1 : 2;
    fn87d60(g, ax, bx, 0xff00 | cl, dl, esi);
  }
  let esi = S(0x1b188c);
  for (let ecx = 0xc8; ecx > 0; ecx--, esi += 0x28) {
    if (m.u16(esi) === 0xffff) continue;
    const ebp = m.u32(esi + 4);
    const ax = m.u16(ebp);
    // FUN_00085c55
    let k = -1;
    for (let i = 0; i < 0x10; i++) if (ax === g.w(0x13cb11 + i * 4)) { k = i; break; }
    if (k >= 0) {
      g.setw(0xf3e97, k);
      g.setw(0xf3e99, g.w(0x13cb11 + k * 4 + 2));
      special(g, esi);
      continue;
    }
    if (ax !== 0x8ed) continue;
    const cx = fn6f2ec(g, 0x14, 0x50);
    const x = m.u16(esi), y = m.u16(esi + 2);
    m.w16(esi, 0xffff);
    fn86074(g, x, y, cx);
  }
}

// 0x85b89: object found in the 0x13cb11 list
function special(g, esi) {
  const m = g.m;
  const ax = m.u16(esi), bx = m.u16(esi + 2);
  m.w8(esi + 0xd, m.u8(esi + 0xd) & 0x7f);
  const idx = Math.floor((esi - S(0x1b188c)) / 0x28); // DIV BL: remainder 0 (AH)
  fn870a8(g, ax, bx, idx & 0xff);
  g.setw(0x13cada, 1);
  for (let ecx = 6; ecx !== 0; ecx = w16(ecx - 1)) {
    if (ecx < 3 && (randEax(g, 0x85bce) & g.w(0x13cada) & 0xffff) !== 0) continue;
    g.setw(0x13cada, (g.w(0x13cada) << 1) | 1);
    g.setw(0xf3e95, fn6f2ec(g, 0x20, 0x2a));
    g.setw(0xf3e93, 2);
    const r = randEax(g, 0x85c1c) & 3;
    const cx = 0xff00 | (g.w(0x13cae1 + r * 2) & 0xff);
    g.setw(0xf3e93, 0x80);
    g.setw(0xf3e97, 6);
    // FUN_00085ab4: plane-1 cell becomes tile 0x11
    const p = cellPtr(ax, bx) + 0x4000;
    m.w8(p, (m.u8(p) & 0x80) | 0x11);
    fn85c8b(g, ax, bx, cx, 0xff02, esi, S(0x13cae1));
  }
}

// FUN_0002bdfe: first free record of 0x181334 (0x96 × 0x30) or null
function fn2bdfe(g) {
  let edi = S(0x181334);
  for (let ecx = 0x96; ecx > 0; ecx--, edi += 0x30) if (g.m.u16(edi) === 0xffff) return edi;
  return null;
}

// FUN_0002c3ab: new animation record at AX, BX; CL, CH, DL, DH; returns CF
export function fn2c3ab(g, ax, bx, cx, dx) {
  const m = g.m;
  const edi = fn2bdfe(g);
  if (edi === null) return true;
  ax = w16(ax); bx = w16(bx);
  m.w8(edi + 0x21, 0);
  m.w16(edi, ax);
  m.w8(edi + 0x29, 0);
  m.w16(edi + 8, ax); m.w16(edi + 4, ax);
  m.w16(edi + 2, bx); m.w16(edi + 0xa, bx); m.w16(edi + 6, bx);
  m.w8(edi + 0x20, dx & 0xff);
  m.w8(edi + 0x22, dx & 0xff);
  m.w8(edi + 0x27, 0);
  m.w8(edi + 0x28, 0);
  m.w8(edi + 0x26, (cx >> 8) & 0xff);
  const mode = g.b(0x11f0d6);
  if (mode !== 0) {
    if (mode !== 1) {
      m.w16(edi + 4, g.w(0x11f0d2));
      m.w16(edi + 6, g.w(0x11f0d4));
    }
    // FUN_0002c4a3: another record at the same (x, y) with the same +4/+6
    const x = m.u16(edi), y = m.u16(edi + 2);
    let esi = S(0x181334);
    for (let ecx = 0x96; ecx > 0; ecx--, esi += 0x30) {
      if (m.u16(esi) !== x || esi === edi) continue;
      if (m.u16(esi + 4) !== x || m.u16(esi + 6) !== y) continue;
      m.w16(edi, 0xffff);
      return true; // 0x2c4a1: POPAD keeps the CF set by 0x2c4a3
    }
  }
  g.setb(0x11f0d6, 0);
  let v = g.w(0xf3e95);
  m.w16(edi + 0x1a, v);
  if (v & 0x8000) {
    m.w8(edi + 0x28, 4);
    v = w16(-v);
    m.w16(edi + 0x1a, v);
    m.w16(edi + 0x1c, v);
  }
  const a = g.w(0xf3e93);
  m.w16(edi + 0x14, a);
  let b = g.w(0xf3e97);
  if (b & 0x8000) { b = w16(-b); m.w8(edi + 0x21, 0xff); }
  m.w16(edi + 0x16, w16(b + a));
  m.w8(edi + 0x23, (dx >> 8) & 0xff);
  const e = g.w(0xf3e99);
  if (e !== 0) {
    m.w8(edi + 0x24, e & 0xff);
    m.w8(edi + 0x27, m.u8(edi + 0x27) | 8);
  }
  if ((cx & 0xff) !== 0) {
    m.w8(edi + 0x29, cx & 0xff);
    m.w8(edi + 0x27, m.u8(edi + 0x27) | 0x20);
    m.w32(edi + 0xc, g.d(0xf40c0));
  }
  m.w8(edi + 0x1f, 0);
  return false;
}

// FUN_0002c094: animated objects of the 0x1b188c table (list 0x11f0d7) become animations
export function fn2c094(g) {
  const m = g.m;
  if (g.w(0xf3f37) === 0) return;
  let esi = S(0x1b188c);
  for (let ecx = 0xc8; ecx > 0; ecx--, esi += 0x28) {
    if (m.u16(esi) & 0x8000) continue;
    const ebp = m.u32(esi + 4);
    const w = m.u16(ebp);
    // FUN_0002c1d0
    let k = -1;
    for (let i = 0; i < 0x10; i++) if (w === g.w(0x11f0d7 + i * 4)) { k = i; break; }
    if (k < 0) continue;
    g.setw(0xf3e97, k);
    g.setw(0xf3e99, g.w(0x11f0d7 + k * 4 + 2));
    let ax = m.u16(esi), bx = m.u16(esi + 2);
    m.w16(esi, 0xffff);
    const c = g.w(0xf3e97);
    let dx = g.w(0xf3e99);
    g.setw(0xf3e95, 1);
    if (dx & 0x8000) {
      dx = w16(-dx);
      g.setw(0xf3e95, w16(-(randEax(g, 0x2c0fd) & 0x7f)));
    }
    g.setw(0xf3e93, g.w(0x11f117 + c * 4));
    g.setw(0xf3e97, w16(-g.w(0x11f117 + c * 4 + 2)));
    g.setw(0xf3e99, 0);
    fn2c3ab(g, ax, bx, 0, dx & 0xff);
    const f = g.w(0xf3e93);
    if (f === 0xa52 || f === 0xa5a) {
      ax = w16(ax + 0x10); bx = w16(bx + 0x10);
      g.setw(0xf3e93, f === 0xa52 ? 0xaa3 : 0xaa4);
      g.setw(0xf3e97, 0xffff);
      g.setw(0xf3e99, 0);
      fn2c3ab(g, ax, bx, 0, 1);
    }
  }
}

// FUN_0004b969: zone (0x60 × 0x88 at [0xf40a8]) containing AX, BX: { esi, dl } or null
function fn4b969(g, ax, bx) {
  const m = g.m;
  let esi = g.d(0xf40a8);
  ax = w16(ax); bx = w16(bx);
  for (let dl = 0; dl < 0x60; dl++, esi += 0x88) {
    if (m.u16(esi) === 0) continue;
    if (ax < m.u16(esi) || ax > m.u16(esi + 4) || bx < m.u16(esi + 2) || bx > m.u16(esi + 6)) continue;
    return { esi, dl };
  }
  return null;
}

// FUN_0002ad2a: draw the raised bridge cells (tiles 0x32/0x2f) on plane 1; returns the ECX
// the original leaves (cell count - 1 in CL)
function fn2ad2a(g, rec) {
  const m = g.m;
  const set = (p, t) => m.w8(p, (m.u8(p) & 0x80) | t);
  let ebx = cellPtr(m.u16(rec), m.u16(rec + 2)) + 0x4000;
  let ecx;
  if (m.u16(rec + 0xc) === 0) {
    ebx += 0x80;
    ecx = m.u16(rec + 4) >> 4;
    set(ebx, 0x32); set(ebx + 0x80, 0x32);
    ebx++;
    ecx = (ecx & ~0xff) | b8(ecx - 1);
    let cl = ecx & 0xff;
    do {
      const t = cl === 1 ? 0x32 : 0x2f;
      set(ebx, t); set(ebx + 0x80, t);
      ebx++;
      cl = b8(cl - 1);
    } while (cl !== 0);
  } else {
    ebx++;
    ecx = m.u16(rec + 6) >> 4;
    set(ebx, 0x32); set(ebx + 1, 0x32);
    ebx += 1 + 0x7f;
    ecx = (ecx & ~0xff) | b8(ecx - 1);
    let cl = ecx & 0xff;
    do {
      const t = cl === 1 ? 0x32 : 0x2f;
      set(ebx, t); set(ebx + 1, t);
      ebx += 1 + 0x7f;
      cl = b8(cl - 1);
    } while (cl !== 0);
  }
  return ecx;
}

// FUN_0002b0d5: clear the water tiles under the bridge's zone and move the bridge rectangle
// into the zone record; `edi` = the caller's EDI (only read on the no-zone path)
function fn2b0d5(g, rec, edi) {
  const m = g.m;
  const z = fn4b969(g, m.u16(rec), m.u16(rec + 2));
  if (z === null) {
    if (edi === undefined) { g.unsupported(0x2b1a0, 'no zone: assert reads [EDI+0x15] of the caller'); return; }
    if (m.u32(edi + 0x15) === 0xfffffffc) g.unsupported(0x2b1ad, 'DIV AX trap');
    return;
  }
  const zp = (((0x88 * z.dl) & 0xffff) + g.d(0xf40a8)) >>> 0;
  let eax = (m.u16(zp) - 0x10) >>> 0;
  let ebx = (m.u16(zp + 2) - 0x10) >>> 0;
  let esi = cellPtr(eax, ebx) + 0x4000;
  const ecx = m.u16(zp + 4);
  do {
    let p = esi, x = eax;
    do {
      const dl = m.u8(p) & 0x7f;
      if (dl === 7 || dl === 0x33 || dl === 0x17) m.w8(p, m.u8(p) & 0x80);
      p++;
      x = (x + 0x10) >>> 0;
    } while (x <= ecx);
    esi += 0x80;
    ebx = (ebx + 0x10) >>> 0;
  } while (w16(ebx) <= m.u16(zp + 6));
  // 0x2b152 POP ESI / POP EDI: ESI = zone, EDI = bridge record (pushed in that order)
  m.w16(rec + 0x138, m.u16(zp));
  m.w16(rec + 0x13a, m.u16(zp + 2));
  m.w16(rec + 0x13c, m.u16(zp + 4));
  m.w16(rec + 0x13e, m.u16(zp + 6));
  m.w32(rec + 0x15, zp);
  m.w16(zp, 0); m.w16(zp + 2, 0); m.w16(zp + 4, 0); m.w16(zp + 6, 0);
  g.setb(0x1f21bc, 1);
  if (m.u32(rec + 0x15) === 0xfffffffc) g.unsupported(0x2b1ad, 'DIV AX trap');
}

// FUN_0002a3fc: bridges whose timer +0xa is 0 start raised (timer 600); `edi` = entry EDI
export function fn2a3fc(g, edi) {
  const m = g.m;
  let esi = S(0xff3d4);
  for (let cl = 0xc; cl > 0; cl--, esi += 0x1a) {
    if (m.u16(esi) === 0xffff) continue;
    if (m.u16(esi + 0xa) !== 0) {
      m.w16(esi + 8, m.u16(esi + 0xa));
      continue;
    }
    m.w16(esi + 0xa, 0x258);
    m.w16(esi + 8, 0xffff);
    m.w8(esi + 0xf, m.u8(esi + 0xf) | 2);
    const ecx = fn2ad2a(g, esi);
    m.w8(esi + 0xe, ecx & 0xff);
    fn2b0d5(g, esi, edi);
  }
}

// FUN_0004259d
export function fn4259d(g) {
  g.setd(0x132890, S(0x1ebce8));
  g.setd(0x13288c, S(0x1ebd74));
  fillD(g, 0x1ebce8, 0x23, 0xffffffff);
  fillD(g, 0x1ebd74, 0x23, 0xffffffff);
}

// FUN_00013552
export function fn13552(g) { g.setw(0xf3d57, 1); }

// FUN_0001aecf: [0xf41ac] = 500 * ([0xff36d] + 1)  (INC BL wraps at 8 bits)
export function fn1aecf(g) { g.setd(0xf41ac, (0x1f4 * b8(g.b(0xff36d) + 1)) & 0xffff); }

// FUN_00047aef: network message wait (single player: CLC); returns CF
export function fn47aef(g) {
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x47afc, 'multiplayer message exchange'); return true; }
  return false;
}

// FUN_00048fbc: network error exit (single player: nothing)
export function fn48fbc(g) {
  if (g.b(0xfe91e) !== 0) g.unsupported(0x48fc5, 'multiplayer error exit');
}

// FUN_0006f732: touches one byte per 4 KB page of several blocks (reads only); no state change
export function fn6f732() {}

// FUN_0001c454
export function fn1c454(g) {
  g.setb(0x11587b, 0);
  g.setd(0x11587d, 0);
  fillS(g, 0x115881, 0x3d, 0);
  g.setw(0x1c48a1 + 0xa, 0);
  g.setw(0x1c48a1, 0xffff);
}

// FUN_00049178: network receive (single player: nothing)
export function fn49178(g) {
  if (g.b(0xfe91e) !== 0) g.unsupported(0x49182, 'multiplayer receive (FUN_00055e5f)');
}

// FUN_00049358: AX = player count
export function fn49358(g, ax) {
  g.setw(0xf3d7f, ax);
  let al = ax & 0xff;
  g.setb(0x1d5b24, al);
  g.setb(0x1d5b26, 1);
  al = b8(al - 1); if (al === 0) return;
  g.setb(0x1d5b27, 1);
  al = b8(al - 1); if (al === 0) return;
  g.setb(0x1d5b28, 1);
  al = b8(al - 1); if (al === 0) return;
  g.setb(0x1d5b29, 1);
}
