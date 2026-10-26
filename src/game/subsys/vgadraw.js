// The drawing entries of the video driver table in VGA mode ([0xff352] = 0, mode X: 320x200, two
// pages, 82 bytes per row, 4 pixels per byte over four planes) that the level draws with and the
// front end does not: the narrow sprites FUN_0005b1b6 / 0x5afbb / 0x5b0b8 / 0x5ae38 ([0xf42fc],
// [0xf42f8], [0xf4300], [0xf42f4]), the silhouette FUN_0005b2a6, the lines FUN_00080245 /
// 0x802fd, the dots FUN_00080009 / 0x8004b / 0x800c2 / 0x8011a / 0x7f9c4 and the ring circle
// FUN_0008039e. Video memory goes to the VGA model (src/game/vga.js) when the environment has one;
// the game-memory effects are the same without it. [static] listing; pixels [oracle: the VGA level
// run of tools/oracle/emu_m2.py --vga] where noted in docs/evidence/vga.md.
import { S, D_CODE } from '../memory.js';
import { vgaOf } from '../vga.js';
import { addVideoTarget, callPtr, mapMask, fn81513, vgaPresent } from '../screen.js';
import { loadSprite } from '../sprites.js';
import { Game } from '../core.js';
import { cover } from '../cover.js';

// the renderer-side Playfield draws through the driver table in VGA mode (src/render/playfield.js vgaDraw)
// the simulation's modules reach the driver table through the game object (screen.js must not be
// imported before level.js: docs/re/NOTES.md module order)
Game.prototype.vgaCallPtr = function vgaCallPtr(ptr, ...args) { return callPtr(this, ptr, ...args); };
Game.prototype.vgaPresent = function vgaPresentMethod() { return vgaPresent(this); };
Game.prototype.vgaCall = function vgaCall(ptr, ax, bx, cx) { return callPtr(this, ptr, ax, bx, cx); };
Game.prototype.vgaBoxFill = function vgaBoxFillMethod(ax, bx, cx, dx, bp) { return vgaBoxFill(this, ax, bx, cx, dx, bp); };

const s16 = (v) => (v << 16) >> 16;
const ROW = 0xd0208; // byte offset of pixel row y (82 * y), dwords

const rowOfs = (g, y) => g.d(ROW + (y & 0xffff) * 4);
const pageBase = (g) => (g.w(0xf3d89) << 4) >>> 0;

// MOV AL,2; MOV AH,mask; OUT DX,AX with DX = 0x3c4
const planeMask = (g, mask) => mapMask(g, mask & 0xff);

// 0x5ae25: the fallback of the narrow sprites to [0xf42ec] with the position they stored
const fallback = (g, bx) => callPtr(g, 0xf42ec, g.w(0xf3d9d), bx, g.w(0xf3d9f));

// the 8 pixel wide entries. kind: 'b1b6' (opaque, one byte per plane row, the sprite's first
// byte of each pair only), 'afbb' (opaque, two bytes), 'b0b8' (two bytes, colour 0 skipped)
function narrow(g, eax, ebx, ecx, kind) {
  const m = g.m;
  const cx = ecx & 0xffff;
  if (cx >= 0x1c2a) return;
  if (g.b(0xff324) !== 0) { silhouette(g, eax, ebx, cx); return; }
  const wide = kind !== 'afbb'; // 32-bit register arithmetic (CWDE / MOVSX) versus 16-bit
  let hi = wide ? (eax & 0x8000 ? 0xffff0000 : 0) : 0; // CWDE: the upper word is the sign of AX
  let ax = ((eax & 0xffff) + g.w(0xf3d41)) & 0xffff; // ADD AX,[0xf3d41]
  let bx = wide ? (s16(ebx & 0xffff) | 0) : (ebx & 0xffff);
  const pass = (a, b) => callPtr(g, 0xf42ec, a, b, cx); // JS 0x5a9cd
  if (ax & 0x8000) { pass(((hi | ax) >>> 0), wide ? (bx >>> 0) : bx); return; }
  if (wide ? bx < 0 : (bx & 0x8000)) { pass(((hi | ax) >>> 0), wide ? (bx >>> 0) : bx); return; }
  const eax32 = (hi | ax) | 0; // EAX after the 16-bit add
  const edx = wide ? ((eax32 + 8) | 0) : ((ax + 8) << 16 >> 16);
  const xmax = wide ? (g.d(0xf4104) | 0) : g.sw(0xf4104);
  if (edx > xmax) { pass(((hi | ax) >>> 0), wide ? (bx >>> 0) : bx); return; }
  g.setw(0xf3d9d, ax);
  g.setw(0xf3d9f, cx);
  callPtr(g, 0xf436c);
  const dl = ax & 0xff;
  let edi = (pageBase(g) + (wide ? (eax32 >> 2) : (s16(ax) >> 2 & 0xffff))) >>> 0;
  let esi = g.d(0x19cd68 + cx * 4);
  const bxArg = wide ? (bx >>> 0) : bx;
  if (esi === 0xffffffff) { fallback(g, bxArg); return; }
  if (m.u8(esi + 1) !== 1) { fallback(g, bxArg); return; }
  const rows = m.u8(esi);
  esi = ((esi + rows + 2 + 3) & ~3) >>> 0;
  if (wide ? ((bx + rows) | 0) > (g.d(0xf4108) | 0) : s16((bx + rows) & 0xffff) > g.sw(0xf4108)) { fallback(g, bxArg); return; }
  edi = (edi + rowOfs(g, bx)) >>> 0;
  let mask = (1 << (dl & 3)) & 0xff;
  g.setb(0xd6873, 1);
  const v = vgaOf(g);
  do {
    if (v) {
      planeMask(g, mask);
      for (let r = 0; r < rows; r++) {
        const a = edi + r * 0x52;
        const b0 = m.u8(esi + 2 * r);
        const b1 = m.u8(esi + 2 * r + 1);
        if (kind === 'b1b6') v.write8(a, b0);
        else if (kind === 'afbb') { v.write8(a, b0); v.write8(a + 1, b1); }
        else { if (b0 !== 0) v.write8(a, b0); if (b1 !== 0) v.write8(a + 1, b1); }
      }
    }
    esi += 2 * rows; // 'b1b6' / 'b0b8': ADD ESI,2 per row; MOVSW the same
    mask <<= 1;
    if (mask > 8) { mask = 1; edi++; }
    g.setb(0xd6873, g.b(0xd6873) + 1);
  } while (g.b(0xd6873) <= 4);
}

// FUN_0005ae38 ([0xf42f4]): 32 pixel wide, remapped, colour 0 skipped. Quirk kept: the eighth byte
// of each plane row is never written (the listing writes bytes 0..6, byte 3 twice)
function wide32(g, eax, ebx, ecx) {
  const m = g.m;
  const cx = ecx & 0xffff;
  if (cx >= 0x1c2a) return;
  if (g.b(0xff324) !== 0) { silhouette(g, eax, ebx, cx); return; }
  const ax = ((eax & 0xffff) + g.w(0xf3d41)) & 0xffff;
  const bx = ebx & 0xffff;
  const pass = () => callPtr(g, 0xf42ec, ax, bx, cx);
  if (ax & 0x8000 || bx & 0x8000) { pass(); return; }
  if (s16((ax + 0x20) & 0xffff) > g.sw(0xf4104)) { pass(); return; }
  g.setw(0xf3d9d, ax);
  g.setw(0xf3d9f, cx);
  callPtr(g, 0xf436c);
  let edi = (pageBase(g) + ((s16(ax) >> 2) & 0xffff)) >>> 0;
  let esi = g.d(0x19cd68 + cx * 4);
  if (esi === 0xffffffff) { fallback(g, bx); return; }
  const rows = m.u8(esi);
  esi = ((esi + rows + 2 + 3) & ~3) >>> 0;
  if (s16((bx + rows) & 0xffff) > g.sw(0xf4108)) { fallback(g, bx); return; }
  edi = (edi + rowOfs(g, bx)) >>> 0;
  let mask = (1 << (ax & 3)) & 0xff;
  g.setb(0xd6873, 1);
  const v = vgaOf(g);
  do {
    if (v) {
      planeMask(g, mask);
      for (let r = 0; r < rows; r++) {
        for (let k = 0; k < 7; k++) {
          const al = m.u8(esi + r * 8 + k);
          if (al !== 0) v.write8(edi + r * 0x52 + k, g.b(0xd0008 + al));
        }
      }
    }
    esi += rows * 8;
    mask <<= 1;
    if (mask > 8) { mask = 1; edi++; }
    g.setb(0xd6873, g.b(0xd6873) + 1);
  } while (g.b(0xd6873) <= 4);
}

// FUN_0005b2a6: a silhouette (every non-zero pixel drawn as 0xff) of sprite `cx`, cleared
// [0xff324]; clipping as FUN_0005a9cd
function silhouette(g, eax, ebx, ecx) {
  const m = g.m;
  const cx = ecx & 0xffff;
  if (cx >= 0x1c2a) return;
  g.setb(0xff324, 0);
  loadSprite(g, cx); // CALL 0x438ed
  let ax = ((eax & 0xffff) + g.w(0xf3d41)) & 0xffff;
  let bx = ebx & 0xffff;
  callPtr(g, 0xf436c);
  g.setd(0xf3fd0, 0);
  g.setd(0xf3fd4, 0);
  g.setw(0xd0528, ax);
  let edi = (pageBase(g) + (s16(ax) >> 2)) >>> 0;
  let esi = g.d(0x19cd68 + cx * 4);
  let rows = m.u8(esi);
  let ch = m.u8(esi + 1);
  esi += 2;
  let ebp = esi;
  esi = ((esi + rows + 3) & ~3) >>> 0;
  const xlow = ax & 0xff;
  g.setd(0xf3fd0, 0);
  let dx = s16((g.w(0xf4108) - rows - bx) & 0xffff);
  if (dx <= 0) {
    rows = (rows + dx) & 0xffff;
    if (rows === 0 || (rows & 0x8000)) return;
    g.setd(0xf3fd0, Math.imul(ch << 1, (-dx) & 0xffff) & 0xffff);
  }
  if (s16(bx) < g.sw(0xf4100)) {
    const above = (s16(bx) - g.sw(0xf4100)) | 0;
    ebp = (ebp - above) >>> 0;
    rows = (rows + above) & 0xffff;
    if (s16(rows) <= 0) return;
    const skip = Math.imul(ch << 1, (-above) & 0xffff) & 0xffff;
    g.setd(0xf3fd0, (g.d(0xf3fd0) + skip) >>> 0);
    esi = (esi + skip) >>> 0;
    bx = g.d(0xf4100) & 0xffff;
  }
  const right = s16((((((ch << 3) + g.w(0xd0528)) & 0xffff) & 0xfff8) - g.w(0xf4104)) & 0xffff);
  if (right > 0) {
    if (g.sw(0xd0528) >= g.sw(0xf4104)) return;
    const units = (right & 0xff) >> 3;
    ch = (ch - units) & 0xff;
    if (ch === 0 || (ch & 0x80)) return;
    g.setd(0xf3fd4, (units << 1) & 0xffff);
  } else if (g.sw(0xd0528) < 0) {
    let e = (-g.sw(0xd0528)) >>> 3;
    ch = (ch - (e & 0xff)) & 0xff;
    if (ch === 0 || (ch & 0x80)) return;
    e <<= 1;
    g.setd(0xf3fd4, e);
    esi = (esi + e) >>> 0;
    edi = (edi + e) >>> 0;
  }
  let mask = (1 << (xlow & 3)) & 0xff;
  g.setb(0xd6873, 1);
  g.setb(0xd6872, mask);
  edi = (edi + rowOfs(g, bx)) >>> 0;
  g.setb(0x138db2, ch);
  if (edi >= 0xb0000) return g.crash({ entry: 0x64675, where: 'silhouette past the video window (CALL 0x5b4cc -> 0x64675 at 0x5b450)', regs: { eax: null, ebx: null, ecx: null, edx: null, esi: null, edi: edi >>> 0, ebp: null, esp: null } }); // [static]
  const v = vgaOf(g);
  const n = rows & 0xff;
  do {
    if (v) {
      mapMask(g, g.b(0xd6872));
      for (let r = 0; r < n; r++) {
        for (let k = 0; k < ch; k++) {
          const lo = m.u8(esi + 2 * k);
          const hi = m.u8(esi + 2 * k + 1);
          if (lo !== 0) v.write8(edi + r * 0x52 + 2 * k, 0xff);
          if (hi !== 0) v.write8(edi + r * 0x52 + 2 * k + 1, 0xff);
        }
        esi = (esi + ch * 2 + g.d(0xf3fd4)) >>> 0;
      }
    } else esi = (esi + n * (ch * 2 + g.d(0xf3fd4))) >>> 0;
    mask = (g.b(0xd6872) << 1) & 0xff;
    if (mask > 8) { mask = 1; edi++; }
    g.setb(0xd6872, mask);
    esi = (esi + g.d(0xf3fd0)) >>> 0;
    g.setb(0xd6873, g.b(0xd6873) + 1);
  } while (g.b(0xd6873) <= 4);
}

// ---- lines and dots ------------------------------------------------------------------------

// FUN_00080245 ([0xf432c]): horizontal line from AX, BX, length CX, colour DL
function hline(g, eax, ebx, ecx, edx) {
  let ax = s16(eax & 0xffff);
  const bx = s16(ebx & 0xffff);
  let cx = s16(ecx & 0xffff);
  if (cx === 0 || bx < 0 || bx >= g.sw(0xf4108)) return;
  if (ax < 0) {
    cx = s16(cx + ax);
    if (cx <= 0) return;
    ax = 0;
  }
  const bp = s16(ax + cx - g.sw(0xf4104));
  if (bp >= 0) {
    cx = s16(cx - bp);
    if (cx <= 0) return;
  }
  callPtr(g, 0xf436c);
  const v = vgaOf(g);
  if (!v) return;
  let edi = (pageBase(g) + rowOfs(g, bx) + (ax >> 2)) >>> 0;
  let ah = (1 << (ax & 3)) & 0xff;
  const dl = edx & 0xff;
  let n = cx & 0xffff;
  // 0x802c4..: single plane writes (LOOP); at a byte boundary with 4 or more left whole bytes
  // (map mask 0xf, 4 pixels); the plane-3 pixel that ends a byte is not counted by the original
  // (0x802e0 skips the LOOP), so a line starting there is one pixel longer [static]
  let bulk = n >= 4 && ah === 1;
  for (;;) {
    if (!bulk) {
      mapMask(g, ah);
      v.write8(edi, dl);
      ah = (ah << 1) & 0xff;
      if (ah <= 8) {
        n = (n - 1) & 0xffff; // LOOP 0x802d5
        if (n === 0) return;
        continue;
      }
      edi++; // 0x802e0
      if (s16(n) < 4) {
        ah = 1;
        n = (n + 1) & 0xffff; // INC CX, then LOOP
        n = (n - 1) & 0xffff;
        if (n === 0) return;
        continue;
      }
      bulk = true;
      continue;
    }
    mapMask(g, 0xf); // 0x802e7
    v.write8(edi, dl);
    n = (n - 4) & 0xffff;
    if (n === 0) return;
    edi++; // JMP 0x802e0
    if (s16(n) < 4) {
      ah = 1;
      n = (n + 1) & 0xffff;
      n = (n - 1) & 0xffff;
      if (n === 0) return;
      bulk = false;
    }
  }
}

// FUN_000802fd ([0xf4330]): vertical line from AX, BX, length CX, colour DL
function vline(g, eax, ebx, ecx, edx) {
  const ax = s16(eax & 0xffff);
  let bx = s16(ebx & 0xffff);
  let cx = s16(ecx & 0xffff);
  if (cx === 0 || ax < 0 || ax >= g.sw(0xf4104)) return;
  if (bx < 0) {
    cx = s16(cx + bx);
    if (cx <= 0) return;
    bx = 0;
  }
  const bp = s16(bx + cx - g.sw(0xf4108));
  if (bp >= 0) {
    cx = s16(cx - bp);
    if (cx <= 0) return;
  }
  callPtr(g, 0xf436c);
  const v = vgaOf(g);
  if (!v) { return; }
  const edi = (pageBase(g) + rowOfs(g, bx) + (ax >> 2)) >>> 0;
  // graphics controller read map select (index 4) = ax & 3, then map mask 1 << (ax & 3)
  const bl = ax & 3;
  v.out(0x3ce, (bl << 8) | 4, 2);
  mapMask(g, 1 << bl);
  for (let i = 0; i < (cx & 0xffff); i++) v.write8(edi + i * 0x52, edx & 0xff);
}

// FUN_0007fb23 ([0xf4318] in VGA, called by the clipping wrapper FUN_0007faa0 for the box (AX, BX)..(CX, DX), AX = BX < DX and AX < CX after the clipping): the box filled with the colour
// BP as planes: the left partial byte column (plane mask of the pixels from AX & 3 on), whole bytes (map mask 0xf, 4 pixels per STOSB), the right partial column; the right and the bottom
// edge are excluded. AX gets [0xf3d41] added once more here (the wrapper already added it: the original's double pan; the byte address uses the sum, the masks the wrapper's AX).
// The row stride is 0x52 bytes. A box narrower than one byte column to the right of its left partial column makes CX wrap (REP STOSB with 0xffff): gated, no caller makes one.
function vgaBoxFill(g, eax, ebx, ecx, edx, bp) {
  const w = (v) => v & 0xffff;
  const ax0 = w(eax), bx0 = w(ebx), cx0 = w(ecx), dx0 = w(edx);
  const axPan = w(ax0 + g.w(0xf3d41));
  callPtr(g, 0xf436c);
  const v = vgaOf(g);
  if (!v) return;
  let edi = (pageBase(g) + rowOfs(g, bx0) + (s16(axPan) >> 2)) >>> 0;
  const col = bp & 0xff;
  let ax = ax0;
  if (ax & 3) { // 0x7fb5f: the left partial column
    cover('vga:boxFillLeft');
    mapMask(g, (0xff << (ax & 3)) & 0xf);
    const rows = w(dx0 - bx0);
    for (let i = 0, e = edi; i < rows; i++, e += 0x52) v.write8(e, col);
    edi++;
    ax = w((ax & 0xfffc) + 4);
  }
  { // 0x7fb9e: the whole bytes
    const n = w(s16(w(cx0 - ax)) >> 2);
    const rows = w(dx0 - bx0);
    if (s16(w(cx0 - ax)) < 0) g.unsupported(0x7fbc3, 'VGA box narrower than the left column: CX wraps (REP STOSB with 0xffff)');
    mapMask(g, 0xf);
    cover('vga:boxFillMiddle');
    if (n !== 0) for (let r = 0, e = edi; r < (rows & 0xff); r++, e += 0x52) for (let k = 0; k < n; k++) v.write8(e + k, col);
    // 0x7fbd9: the right partial column
    if (cx0 & 3) {
      cover('vga:boxFillRight');
      edi = (edi + (s16(w(cx0) - w(ax)) >> 2)) >>> 0; // SAR ECX,2 of the 32-bit difference
      mapMask(g, 0xf >> (4 - (cx0 & 3)));
      for (let i = 0, e = edi; i < rows; i++, e += 0x52) v.write8(e, col);
    }
  }
}

// the dots: x AX (+ [0xf3d41] for FUN_00080009), y BX, colour DL
function plot(g, v, x, y, c) { // one pixel at (x, y) relative to the page
  mapMask(g, 1 << (x & 3));
  v.write8(pageBase(g) + rowOfs(g, y) + (x >> 2), c);
}

// FUN_00080009 ([0xf4324]): one pixel
function dot1(g, eax, ebx, ecx, edx) {
  const v = vgaOf(g);
  const ax = ((eax & 0xffff) + g.w(0xf3d41)) & 0xffff;
  if (v) plot(g, v, ax, ebx & 0xffff, edx & 0xff);
}

// FUN_0008004b ([0xf4328]): a shaded 2x2 dot: (x, y) c + 1, (x, y + 1) c, (x + 1, y) c, (x + 1, y + 1) c - 1
// (c = 0xd5: c - 1, c, c, c + 1 mirrored: the original keeps the colour inside the ramp)
function dot2(g, eax, ebx, ecx, edx) {
  const v = vgaOf(g);
  if (!v) return;
  const x = eax & 0xffff;
  const y = ebx & 0xffff;
  const c = edx & 0xff;
  const up = c !== 0xd5;
  const a = up ? c + 1 : c - 1;
  const b = c;
  const d = up ? c - 1 : c + 1;
  plot(g, v, x, y, a & 0xff);
  v.write8(pageBase(g) + rowOfs(g, y) + (x >> 2) + 0x52, b);
  const x2 = x + 1;
  // the second pixel: its plane mask, then column x + 1 (EDI + 1 on a plane wrap)
  mapMask(g, 1 << (x2 & 3));
  const e = pageBase(g) + rowOfs(g, y) + (x2 >> 2);
  v.write8(e, b);
  v.write8(e + 0x52, d & 0xff);
}

// FUN_000800c2 ([0xf4378], bullets): (x, y) c + 3, (x, y + 1) c, (x + 1, y) c, (x + 1, y + 1) c - 3
function bulletDot(g, eax, ebx, ecx, edx) {
  const v = vgaOf(g);
  if (!v) return;
  const x = eax & 0xffff;
  const y = ebx & 0xffff;
  const c = edx & 0xff;
  plot(g, v, x, y, (c + 3) & 0xff);
  v.write8(pageBase(g) + rowOfs(g, y) + (x >> 2) + 0x52, c);
  const x2 = x + 1;
  mapMask(g, 1 << (x2 & 3));
  const e = pageBase(g) + rowOfs(g, y) + (x2 >> 2);
  v.write8(e, c);
  v.write8(e + 0x52, (c - 3) & 0xff);
}

// FUN_0008011a ([0xf4384]): a dot shaded through the tileset table [0x105e32 + [0x1078bc] * 4] + DL * 4
// (bytes 0..2 = the colours of the four pixels in the order (x,y) (x,y+1)/(x+1,y) (x+1,y+1); 0xff: none)
function shadedDot(g, eax, ebx, ecx, edx) {
  const m = g.m;
  const tb = m.u32(S(0x105e32) + g.w(0x1078bc) * 4);
  const dl = edx & 0xff;
  const c0 = m.u8(tb + dl * 4);
  if (c0 === 0xff) return;
  g.setb(0x13c6fb, c0);
  g.setb(0x13c6fc, m.u8(tb + dl * 4 + 1));
  g.setb(0x13c6fd, m.u8(tb + dl * 4 + 2));
  const v = vgaOf(g);
  if (!v) return;
  const x = eax & 0xffff;
  const y = ebx & 0xffff;
  plot(g, v, x, y, g.b(0x13c6fb));
  v.write8(pageBase(g) + rowOfs(g, y) + (x >> 2) + 0x52, g.b(0x13c6fc));
  const x2 = x + 1;
  mapMask(g, 1 << (x2 & 3));
  const e = pageBase(g) + rowOfs(g, y) + (x2 >> 2);
  v.write8(e, g.b(0x13c6fc));
  v.write8(e + 0x52, g.b(0x13c6fd));
}

// FUN_0007f9c4 ([0xf4374]): the clipped dot through [0xf4328]
function clippedDot(g, eax, ebx, ecx, edx) {
  if (s16(eax) < g.sw(0xf40fc)) return;
  if ((((ebx & 0xffff) - g.w(0xf4100)) & 0x8000) !== 0) return; // CMP BX,[0xf4100]; JS
  if (s16(eax) >= g.sw(0xf4104)) return;
  if (s16(ebx) >= g.sw(0xf4108)) return;
  callPtr(g, 0xf4328, eax, ebx, ecx, edx);
}

const T = (a, f) => addVideoTarget(a, f);
T(0x5b1b6, (g, a, b, c) => narrow(g, a, b, c, 'b1b6'));
T(0x5afbb, (g, a, b, c) => narrow(g, a, b, c, 'afbb'));
T(0x5b0b8, (g, a, b, c) => narrow(g, a, b, c, 'b0b8'));
T(0x5ae38, wide32);
T(0x5b2a6, silhouette);
T(0x80245, hline);
T(0x802fd, vline);
T(0x80009, dot1);
T(0x8004b, dot2);
T(0x800c2, bulletDot);
T(0x8011a, shadedDot);
T(0x7f9c4, clippedDot);

// the bare RETs of the VGA driver table (restore_barbit [0xf435c], [0xf4358], [0xf4364], [0xf4368])
import { register } from '../pass.js';
for (const a of [0x81450, 0x8140b, 0x5b986, 0x5b987]) register(a, () => {});
register(0x81513, (g) => fn81513(g)); // [0xf436c] in the main loop (0x166de.., 0x17032): write mode 0

// ---- FUN_0003e3dc: the VGA rotozoom ([0xf4308] = 0x466a8 -> 0x3e3dc) ------------------------
// The sprite (planar in the VGA cache, FUN_0003d94b) is converted to the linear scratch buffer
// 0x1e6898 (256-byte rows, two zero rows above, two zero bytes either side of each row, remapped
// through 0xd0008 for rows with bit 2, zero rows below), rotated by the angle [0xf4130] & 0xff
// and zoomed by [0xd052c] + 16 (1/16): the four corners as in the SVGA version, the spans per
// COLUMN (0x3e311 -> table 0x1eaca8: y of the upper / lower side per x), each column sampled with a
// 0x3fff index mask (FUN_0003da70), colour 0 transparent, one plane at a time. Sprites of 64+
// pixels (either way) and sprites narrower than tall draw nothing [static].
Game.prototype.vgaRotozoom = function vgaRotozoom(pf, ax, bx, cx) {
  const g = this;
  const m = g.m;
  const st = pf.st;
  const c = cx & 0xffff;
  const p = g.d(0x19cd68 + c * 4);
  // 0x466f1: the centre moves by (width bytes << 2) (8-bit shift)
  const half8 = (m.u8(p + 1) << 2) & 0xff;
  const x = (s16(ax & 0xffff) + half8) | 0;
  const y = (s16(bx & 0xffff) + half8) | 0;
  const zoom = ((st.d052c & 0xffff) + 0x10) | 0;
  const a = st.f4130 & 0xff;
  if (zoom <= 0) return;
  // FUN_0003d94b
  const h = m.u8(p);
  if (h >= 0x40) return;
  const w = m.u8(p + 1) << 3;
  if (w >= 0x40) return;
  if (w === 0 || w < h) return;
  const plane = (w * h) >> 2; // bytes per plane
  // FUN_0003d94b patches its own code with the plane strides (0x3d985.. MOV [0x3d9e8],EAX ...)
  for (const [k, at] of [[1, 0x3d9e8], [1, 0x3da20], [2, 0x3d9f0], [2, 0x3da28], [3, 0x3d9f6], [3, 0x3da30]]) g.setd(at, (plane * k) >>> 0);
  const rowsAt = p + 2;
  const data = ((p + 2 + h + 3) & ~3) >>> 0;
  const buf = pf.scratch;
  let o = 0;
  const zr = () => { buf.fill(0, o, o + w + 4); o += 0x100; };
  zr(); zr();
  const remap = st.remap;
  for (let r = 0; r < h; r++) {
    buf[o] = 0; buf[o + 1] = 0;
    const mapped = (m.u8(rowsAt + r) & 4) !== 0;
    for (let i = 0; i < w; i++) {
      const v = m.u8(data + (i & 3) * plane + r * (w >> 2) + (i >> 2));
      buf[o + 2 + i] = mapped ? g.b(0xd0008 + v) : v;
    }
    buf[o + 2 + w] = 0; buf[o + 3 + w] = 0;
    o += 0x100;
  }
  for (let n = Math.max(w - h, 0) + 2; n > 0; n--) zr();
  void remap;
  const sin = (i) => m.s32(S(0x132488) + (i & 0xff) * 4);
  const div16 = (v) => (v < 0 ? -((-v) >> 4) : v >> 4);
  const hw = w >> 1;
  const A = -hw, B = -hw, C = hw + 2, D = hw + 2;
  const Ss = div16(Math.imul(sin(a), zoom));
  const Cc = div16(Math.imul(sin(a + 0x40), zoom));
  const sinz = Math.trunc((sin(a) << 4) / zoom) | 0;
  const cosz = Math.trunc((sin(a + 0x40) << 4) / zoom) | 0;
  const X = [
    x + ((A * Ss + B * Cc + 0x80) >> 8), x + ((A * Ss + C * Cc + 0x80) >> 8),
    x + ((D * Ss + C * Cc + 0x80) >> 8), x + ((D * Ss + B * Cc + 0x80) >> 8),
  ];
  const Y = [
    y + ((A * Cc - B * Ss + 0x80) >> 8), y + ((A * Cc - C * Ss + 0x80) >> 8),
    y + ((D * Cc - C * Ss + 0x80) >> 8), y + ((D * Cc - B * Ss + 0x80) >> 8),
  ];
  const i0 = a >> 6;
  const i1 = (i0 + 1) & 3;
  const i2 = (i1 + 1) & 3;
  const i3 = (i2 + 1) & 3;
  if (X[i0] >= st.xmax || X[i2] < st.xmin) return;
  if (Y[i1] >= st.ymax || Y[i3] < st.ymin) return;
  // 0x3e311: the y of one side per column
  const edge = (side, x0, y0, x1, y1) => {
    if (x0 === x1 || x0 >= st.xmax || x1 < st.xmin) return;
    const slope = Math.trunc(((y1 - y0) << 8) / (x1 - x0)) | 0;
    let acc = ((y0 << 8) + (side === 0 ? 0x80 : -0x7f)) | 0;
    for (let xx = x0; xx <= x1; xx++) {
      if (xx >= st.xmin && xx < st.xmax) pf.spans[(xx * 2 + side) & 0x3ff] = acc >> 8;
      acc = (acc + slope) | 0;
    }
  };
  edge(0, X[i0], Y[i0], X[i1], Y[i1]);
  edge(0, X[i1], Y[i1], X[i2], Y[i2]);
  edge(1, X[i0], Y[i0], X[i3], Y[i3]);
  edge(1, X[i3], Y[i3], X[i2], Y[i2]);
  const base = (hw << 8) + 0x80;
  g.setd(0x132478, (-sinz) >>> 0);
  g.setd(0x13247c, cosz >>> 0);
  const x0 = X[i0] < st.xmin ? st.xmin : X[i0];
  const x1 = X[i2] >= st.xmax ? st.xmax - 1 : X[i2];
  let edi = ((g.d(0xf4114) | 0) + (x0 < 0 ? -((-x0) >> 2) : x0 >> 2)) >>> 0; // SAR with the SBB rounding
  let mask = (1 << (x0 & 3)) & 0xff;
  g.setd(0x132480, edi);
  g.setb(0x132484, mask);
  const v = vgaOf(g);
  for (let xx = x0; xx <= x1; xx++) {
    let top = pf.spans[(xx * 2) & 0x3ff] | 0;
    let bottom = pf.spans[(xx * 2 + 1) & 0x3ff] | 0;
    if (!(bottom < st.ymin || top >= st.ymax) && top < bottom) {
      if (top < st.ymin) top = st.ymin;
      if (bottom >= st.ymax) bottom = st.ymax - 1;
      let u = (base + Math.imul(xx - x, cosz) - Math.imul(top - y, sinz) + 2) | 0;
      let vv = (base + Math.imul(top - y, cosz) + Math.imul(xx - x, sinz) + 2) | 0;
      g.setd(0x132470, u >>> 0);
      g.setd(0x132474, vv >>> 0);
      // FUN_0003da70
      if (v) {
        mapMask(g, g.b(0x132484));
        let d = (g.d(0x132480) + top * 0x52) >>> 0;
        for (let n = bottom - top + 1; n > 0; n--) {
          const px = buf[((((vv >> 8) & 0xff) << 8) | ((u >> 8) & 0xff)) & 0x3fff];
          if (px !== 0) v.write8(d, px);
          d += 0x52;
          u = (u - sinz) | 0;
          vv = (vv + cosz) | 0;
        }
      }
    }
    mask = (g.b(0x132484) << 1) & 0xff;
    g.setb(0x132484, mask);
    if (mask === 0x10) { g.setd(0x132480, g.d(0x132480) + 1); g.setb(0x132484, 1); }
  }
};
