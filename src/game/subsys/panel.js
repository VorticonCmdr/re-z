// Control panel update (main-loop step 0x170a2 -> FUN_00036b19): the status panel buttons,
// counters and the radar, drawn into off-screen panel buffers in the heap ([0x129f10] main
// panel, [0x129f14] lower panel), then copied to the screen. Most items are dirty-checked:
// a cache dword holds the value last drawn and the item is redrawn only when it changes,
// setting a "copy to screen" flag byte (0x12e9e6..0x12e9ee; 3 = copy on this and the next
// page). Static addresses in comments; buffer pointers are live.
import { S } from '../memory.js';
import { register } from '../pass.js';
import { timePoint } from '../timepoint.js';
import { speechStart } from './speech.js';
import { drawPage, svgaOf } from '../svga.js';
import { vgaOf } from '../vga.js';
import { Panels } from '../../render/panel.js';
import { productionRate } from './draw.js';

const svga = (g) => g.b(0xff352) !== 0;

// panel graphics file at [0x129f20]: 8-byte directory entries, +4 = offset of the image
function panelImage(g, eax) {
  const base = g.d(0x129f20);
  return (base + g.m.u32((base + eax * 8 + 4) >>> 0)) >>> 0;
}

function copyRows(g, esi, edi, rows, rowBytes, stride) {
  const m = g.m;
  for (let r = 0; r < rows; r++) {
    m.copy(edi, esi, rowBytes);
    esi += rowBytes;
    edi += stride;
  }
}

// FUN_000331a7: 12x10 (SVGA 24x20) button image EAX into the main panel at offset EDI
function blitMain(g, eax, edi) {
  const s = svga(g);
  copyRows(g, panelImage(g, eax), (edi + g.d(0x129f10)) >>> 0, s ? 0x14 : 0xa, s ? 24 : 12, s ? 0x60 : 0x30);
}

// FUN_000331ea: 12x10 (24x20) image into the lower panel; marks it for copying
function blitLow(g, eax, edi) {
  g.setb(0x12e9e6, 3);
  const s = svga(g);
  copyRows(g, panelImage(g, eax), (edi + g.d(0x129f14)) >>> 0, s ? 0x14 : 0xa, s ? 24 : 12, s ? 0x220 : 0x110);
}

// FUN_0003328e: 28x10 (56x20) image into the lower panel
function blitLowWide(g, eax, edi) {
  g.setb(0x12e9e6, 3);
  const s = svga(g);
  copyRows(g, panelImage(g, eax), (edi + g.d(0x129f14)) >>> 0, s ? 0x14 : 0xa, s ? 56 : 28, s ? 0x220 : 0x110);
}

// blink counter of a highlighted button: byte `a` != 0 counts 1..3,0 and selects image +1
function blink(g, a) {
  const al = g.b(a);
  if (al === 0) return null;
  g.setb(a, (al + 1) & 3);
  return 1;
}

// FUN_00036dee: multiplayer team buttons
function teamButtons(g) {
  if (g.b(0xfe91e) === 0) return;
  if (g.b(0x11587b) === 0) return;
  g.unsupported(0x36e08, 'multiplayer panel team buttons');
}

// FUN_0003332f: the button column (dirty-checked images)
function buttons(g) {
  const s = svga(g);
  // speed / pause button
  let eax = 2;
  if (g.b(0x10cbf5) !== 0 && (g.d(0xf3f78) & 3) !== 0) {
    const b = blink(g, 0x12e9f3);
    eax = b !== null ? b : 0;
  }
  eax += 0x2a;
  if (g.d(0x12e98a) !== eax) {
    g.setd(0x12e98a, eax);
    blitMain(g, eax, s ? 0x246 : 0x93);
    g.setb(0x12e9eb, 3);
  }
  // three radar mode buttons
  const modes = [[0x12e9f0, 0x12e9f4, 0xf, 0x12e98e, 0x1893, 0x6246],
    [0x12e9f1, 0x12e9f5, 0x12, 0x12e992, 0x18a2, 0x6264],
    [0x12e9f2, 0x12e9f6, 0x15, 0x12e996, 0x18b1, 0x6282]];
  for (const [bl, st, img, cache, lo, hi] of modes) {
    const b = blink(g, bl);
    eax = (b !== null ? 1 : g.b(st) * 2) + img;
    if (g.d(cache) !== eax) {
      g.setd(cache, eax);
      blitMain(g, eax, s ? hi : lo);
      g.setb(0x12e9ec, 3);
    }
  }
  // four team buttons of the player's colour slots (0xfe944/0xfe940/0xfe93c/0xfe938)
  const teams = [[0xfe944, 0x12e9f9, 0x18, 0x12e99a, 0x461, 0x1142],
    [0xfe940, 0x12e9fa, 0x1b, 0x12e99e, 0x443, 0x1106],
    [0xfe93c, 0x12e9fb, 0x1e, 0x12e9a2, 0x470, 0x1160],
    [0xfe938, 0x12e9fc, 0x21, 0x12e9a6, 0x452, 0x1124]];
  for (const [flag, bl, img, cache, lo, hi] of teams) {
    const ecx = g.b(0xfe91d) & 3;
    eax = 2;
    if (g.b(flag + ecx) !== 0) {
      const b = blink(g, bl);
      eax = b !== null ? b : 0;
    }
    eax += img;
    if (g.d(cache) !== eax) {
      g.setd(cache, eax);
      blitLow(g, eax, s ? hi : lo);
    }
  }
  // wide button
  {
    const b = blink(g, 0x12e9f7);
    eax = (b !== null ? 1 : 0) + 0x24;
    if (g.b(0xfe91e) !== 0) eax = 0x82;
    if (g.d(0x12e9aa) !== eax) {
      g.setd(0x12e9aa, eax);
      blitLowWide(g, eax, s ? 0x12e0 : 0x530);
    }
  }
  if (g.b(0xfe91e) !== 0) g.unsupported(0x3362a, 'multiplayer panel button');
}

// FUN_0002cbd8: swap the two 0x41-byte speech/face state blocks 0x129d90 <-> 0x129dd1
function swapFaceState(g) {
  const m = g.m;
  for (let i = 0; i < 0x41; i++) {
    const a = S(0x129d90) + i, b = S(0x129dd1) + i;
    const t = m.u8(a);
    m.w8(a, m.u8(b));
    m.w8(b, t);
  }
}

// FUN_0002cbf7 / FUN_0002cc10: select face state block 1 / 0
function faceState1(g) {
  if (g.d(0x129d8c) === 1) return;
  g.setd(0x129d8c, 1);
  swapFaceState(g);
}
function faceState0(g) {
  if (g.d(0x129d8c) === 0) return;
  g.setd(0x129d8c, 0);
  swapFaceState(g);
}

// FUN_0002fe7c: unit portrait (type name word of [0xf418c]) when something is selected
function portrait(g) {
  let eax;
  if (g.b(0xf3d6b) === 0 || (g.m.u16(g.d(0xf418c)) & 0xff) === 0) {
    eax = 0xfffffffe;
    if (g.d(0x12e9b2) === eax) return;
    g.setd(0x12e9b2, eax);
    panelCopy(g, 0x2d, 0x129e86, svga(g) ? 336 : 84); // FUN_0002ec99
    g.setb(0x12e9ea, 3);
    return;
  }
  const dx = g.m.u16(g.d(0xf418c));
  const names = [[0x7950, 0x52], [0x614c, 0x53], [0x6f54, 0x54], [0x7350, 0x55], [0x6e53, 0x56], [0x7247, 0x51]];
  eax = 0x57;
  for (const [w, v] of names) if (dx === w) { eax = v; break; }
  if (g.d(0x12e9b2) === eax) return;
  g.setd(0x12e9b2, eax);
  g.setb(0x12e9ea, 3);
  // unrolled MOVSD runs: 0x2ff28 (SVGA, then JMP 0x300ce), 0x3007a
  panelCopy(g, eax, 0x129e86, svga(g) ? 336 : 84);
}

// panel image `eax` copied as one block of `n` dwords (unrolled MOVSD) into the main panel at
// the offset held in `pos`. FUN_0002ec99: image 0x2d to [0x129e86], 336 / 84 dwords (runs at
// 0x2ecc9 / 0x2ee1b); FUN_0002ee70: image 0x2e to [0x129e7e], 336 / 84 (0x2eea0 / 0x2eff2);
// FUN_0002f047: image 0x73 to [0x129e82], 1872 / 468 (0x2f076..0x2f7c6 / 0x2f7cb..0x2f99f).
// [static: raw bytes decoded with capstone; the listing collapses the runs]
function panelCopy(g, eax, pos, n) {
  g.m.copy((g.d(0x129f10) + g.d(pos)) >>> 0, panelImage(g, eax), n * 4);
}


// ---------------------------------------------------------------------------------------
// Radar (FUN_0003514b). Buffers (live pointers): [0x129f30]/[0x129f38] terrain colours
// (alternating while [0x12a960] counts down), [0x129f40] unit/building layer, [0x129f2c] and
// [0x129f24] building copies, [0x129f28] hover map; the result is composed into the panel at
// [0x12a95c] + [0x12a964] with row stride [0x12a954]. Map pixel -> radar tables 0x12a982 (x)
// and 0x12c986 (y), dwords. Radar size [0x12a970] x [0x12a974].

// FUN_00035a02: clipped rectangle fill (x0, y0, x1, y1 inclusive) of colour `esi` into the
// buffer `edi` of [0x12ea02] x [0x12ea06] bytes
function fillRect(g, eax, ebx, ecx, edx, esi, edi) {
  const W = g.d(0x12ea02);
  const H = g.d(0x12ea06);
  if ((eax | 0) < 0) eax = 0;
  if ((ecx >>> 0) >= W) ecx = (W - 1) >>> 0;
  if ((ebx | 0) < 0) ebx = 0;
  if ((edx >>> 0) >= H) edx = (H - 1) >>> 0;
  ecx = (ecx - eax + 1) | 0;
  if (ecx <= 0) return;
  edx = (edx - ebx + 1) | 0;
  if (edx <= 0) return;
  edi = (edi + eax + Math.imul(ebx, W)) >>> 0;
  const al = esi & 0xff;
  for (; edx > 0; edx--) {
    g.m.fill(edi, ecx, al); // REP STOSD of the colour in all four bytes, then REP STOSB
    edi = (edi + W) >>> 0;
  }
}

// FUN_00035a80: rectangle outline (FUN_00035a6c horizontal, FUN_00035a76 vertical lines)
function outline(g, eax, ebx, ecx, edx, esi, edi) {
  fillRect(g, eax, ebx, ecx, ebx, esi, edi);
  fillRect(g, eax, ebx, eax, edx, esi, edi);
  fillRect(g, ecx, ebx, ecx, edx, esi, edi);
  fillRect(g, eax, edx, ecx, edx, esi, edi);
}

// FUN_00035706: the 0x23 buildings of the list 0x12a024 (radar offset; record at +0x90),
// -1 ends the list: blocks of the owner's colour into [0x129f2c] and [0x129f40], the type
// in both bytes into [0x129f24]. Type 2 (fort factory) 4x4, type 8 2x2, others 2x3.
function radarBuildings(g) {
  const m = g.m;
  let esi = S(0x12a024);
  for (let n = 0; n < 0x23; n++, esi += 4) {
    let edi = m.u32(esi);
    if (edi === 0xffffffff) return;
    const rec = m.u32(esi + 0x90);
    const team = m.u8(m.u32(rec + 0x1e) + 8);
    const dl = m.u8(rec + 4);
    const b2c = g.d(0x129f2c), b40 = g.d(0x129f40), b24 = g.d(0x129f24);
    const s = g.d(0x12a970);
    const dx = dl | (dl << 8);
    const put = (o) => {
      m.w16((b2c + o) >>> 0, ax);
      m.w16((b40 + o) >>> 0, ax);
      m.w16((b24 + o) >>> 0, dx);
    };
    let al, ax;
    if (dl === 2) {
      al = g.b(0x1074d1 + team);
      ax = al | (al << 8);
      for (let r = 0; r < 4; r++) {
        if (r) edi = (edi + s) >>> 0;
        put(edi);
        put((edi + 2) >>> 0);
      }
      continue;
    }
    al = g.b(0x1074cc + team);
    ax = al | (al << 8);
    const rows = dl === 8 ? 2 : 3;
    for (let r = 0; r < rows; r++) {
      if (r) edi = (edi + s) >>> 0;
      put(edi);
    }
  }
}

// FUN_0003549a: buildings, then every 4th pass the blink of the list 0x12a144 (radar
// offsets, -1 ends; record pointers 0x100 bytes after each entry's successor slot)
function radarBlink(g) {
  radarBuildings(g);
  if (g.b(0x12a021) === 0) return;
  let al = (g.b(0x12a020) + 1) & 0x83;
  g.setb(0x12a020, al);
  if (al & 3) return;
  al ^= 0x80;
  g.setb(0x12a020, al);
  const edi = S(0x1074bd) + (al === 0 ? 0 : 5);
  const m = g.m;
  const ebx = g.d(0x129f40), ecx = g.d(0x129f2c);
  for (let esi = S(0x12a144); ; ) {
    const eax = m.u32(esi);
    esi += 4;
    if (eax === 0xffffffff) return;
    const ebp = m.u32(esi + 0x100);
    const dl = m.u8(edi + m.u8(ebp + 4));
    m.w8((ebx + eax) >>> 0, dl);
    m.w8((ecx + eax) >>> 0, dl);
  }
}

// FUN_00033c05: compose the radar: terrain colour through the table 0x12a97c, overlaid by the
// non-zero pixels of the unit layer. Unrolled per pixel; the entry point comes from the jump
// tables 0x33c4c (SVGA: widths 1..0x56) / 0x33da4 (widths 0..0x2b), so other widths jump to
// garbage. The pixel order (right to left) does not matter: the buffers do not overlap.
function radarCompose(g) {
  let esi = g.d(0x129f30); // FUN_00036abe
  if (g.d(0x12a960) !== 0 && (g.d(0x12a960) & 1)) esi = g.d(0x129f38);
  let ebp = g.d(0x129f40);
  let edi = (g.d(0x12a95c) + g.d(0x12a964)) >>> 0;
  const rows = g.d(0x12a974);
  const w = g.d(0x12a970);
  if (svga(g) ? (w < 1 || w > 0x56) : (w > 0x2b)) g.unsupported(0x33c38, `radar width ${w}`);
  const n = w === 0 ? 0x56 : w; // low-res table entry 0 is the 86-pixel entry
  const m = g.m;
  const xl = S(0x12a97c);
  if (rows === 0) g.unsupported(0x34679, 'radar height 0 (DEC ECX / JNZ wraps)');
  for (let r = 0; r < rows; r++) {
    for (let j = n - 1; j >= 0; j--) {
      let al = m.u8(xl + m.u8((esi + j) >>> 0));
      const ah = m.u8((ebp + j) >>> 0);
      if (ah !== 0) al = ah;
      m.w8((edi + j) >>> 0, al);
    }
    ebp = (ebp + w) >>> 0;
    esi = (esi + w) >>> 0;
    edi = (edi + g.d(0x12a954)) >>> 0;
  }
}

// FUN_00034efb: map markers 0x1851c8 ([0xff36b] records of 6 bytes: x, y, colour, hover
// colour); a radar pixel of colour 0x3f is kept. With [0x12e9f5] = 1 the hover map
// [0x129f28] is cleared to 0xff first and gets the hover colours.
function radarMarkers(g) {
  const m = g.m;
  const hover = g.b(0x12e9f5) === 1;
  if (hover) {
    const n = (Math.imul(g.d(0x12a970), g.d(0x12a974)) >>> 2) >>> 0;
    m.fill(g.d(0x129f28), n * 4, 0xff);
  }
  const base = (g.d(0x12a95c) + g.d(0x12a964)) >>> 0;
  let esi = S(0x1851c8);
  const cnt = g.b(0xff36b);
  for (let i = 0; i < cnt; i++, esi += 6) {
    const xt = m.u32(S(0x12a982) + m.u16(esi) * 4);
    const yt = m.u32(S(0x12c986) + m.u16(esi + 2) * 4);
    const edi = (base + Math.imul(yt, g.d(0x12a954)) + xt) >>> 0;
    if (m.u8(edi) !== 0x3f) m.w8(edi, m.u8(esi + 4));
    if (hover) m.w8((xt + Math.imul(yt, g.d(0x12a970)) + g.d(0x129f28)) >>> 0, m.u8(esi + 5));
  }
}

// FUN_000350d1: line list 0xf41ec (map x, y dword pairs, negative x ends; the move pointer's path
// preview from FUN_0005eefa): lines between consecutive radar points (tables 0x12a982 /
// 0x12c986) in colour [0xf41d0], then five clipped dots in colour [0x12a978 + player] + 4 at the
// last point (x, y), (x-1, y-1), (x+1, y-1), (x+1, y+1), (x-1, y+1)
function radarLines(g) {
  const m = g.m;
  let esi = S(0xf41ec);
  if (m.u32(esi) & 0x80000000) return;
  const xt = (v) => m.u32((S(0x12a982) + v * 4) >>> 0);
  const yt = (v) => m.u32((S(0x12c986) + v * 4) >>> 0);
  let eax = xt(m.u32(esi));
  let ebx = yt(m.u32(esi + 4));
  esi += 8;
  for (;;) {
    if (m.u32(esi) & 0x80000000) break;
    const ecx = xt(m.u32(esi));
    const edx = yt(m.u32(esi + 4));
    esi += 8;
    radarLine(g, eax, ebx, ecx, edx);
    eax = ecx;
    ebx = edx;
  }
  const cl = (g.b(0x12a978 + g.b(0xfe91d)) + 4) & 0xff;
  radarDot(g, eax, ebx, cl);
  radarDot(g, eax - 1, ebx - 1, cl);
  radarDot(g, eax + 1, ebx - 1, cl);
  radarDot(g, eax + 1, ebx + 1, cl);
  radarDot(g, eax - 1, ebx + 1, cl);
}

// FUN_00034f8f: Bresenham line in the radar buffer from (EAX, EBX) to (ECX, EDX), drawn from the
// left end (endpoints swapped when EAX > ECX); the major-axis count of pixels, then the right
// end point; equal points draw only that point. Colour [0xf41d0] (AL), no clipping.
function radarLine(g, eax, ebx, ecx, edx) {
  const m = g.m;
  const at = (x, y) => (Math.imul(y, g.d(0x12a954)) + x + g.d(0x12a95c) + g.d(0x12a964)) >>> 0;
  const al = g.d(0xf41d0) & 0xff;
  if (!(eax === ecx && ebx === edx)) {
    if ((eax | 0) > (ecx | 0)) {
      [eax, ecx] = [ecx, eax];
      [ebx, edx] = [edx, ebx];
    }
    let step = g.d(0x12a954) | 0;
    const dx = (ecx - eax) | 0;
    let dy = (edx - ebx) | 0;
    if (dy < 0) {
      dy = -dy;
      step = -step;
    }
    let edi = at(eax, ebx);
    if (dx > dy) {
      let c = dx >>> 1;
      for (let n = dx; n !== 0; n--) {
        m.w8(edi, al);
        edi = (edi + 1) >>> 0;
        c = (c - dy) | 0;
        if (c < 0) {
          c += dx;
          edi = (edi + step) >>> 0;
        }
      }
    } else {
      let c = dy >>> 1;
      for (let n = dy; n !== 0; n--) {
        m.w8(edi, al);
        edi = (edi + step) >>> 0;
        c = (c - dx) | 0;
        if (c < 0) {
          c += dy;
          edi = (edi + 1) >>> 0;
        }
      }
    }
  }
  m.w8(at(ecx, edx), al);
}

// FUN_00035059: radar dot (EAX, EBX) in colour CL, clipped to 0 <= x < [0x12a970], 0 <= y <
// [0x12a974]
function radarDot(g, eax, ebx, cl) {
  if ((eax | 0) < 0 || (ebx | 0) < 0) return;
  if ((eax >>> 0) >= g.d(0x12a970) || (ebx >>> 0) >= g.d(0x12a974)) return;
  g.m.w8((Math.imul(ebx, g.d(0x12a954)) + eax + g.d(0x12a95c) + g.d(0x12a964)) >>> 0, cl);
}

// FUN_00035513: radar tooltip under the mouse ([0xf3cdb]/[0xf3cdd])
function radarHover(g) {
  let eax = g.w(0xf3cdb);
  eax = (eax - (svga(g) ? 0x21e : 0x10f)) | 0;
  if (eax < 0) return;
  eax = (eax - g.d(0x12a968)) | 0;
  if (eax < 0) return;
  const ebx = (g.w(0xf3cdd) - g.d(0x12a96c)) | 0;
  if (ebx < 0) return;
  if ((g.d(0x12a970) | 0) <= eax) return;
  if ((g.d(0x12a974) | 0) <= ebx) return;
  // 0x35572: the radar cell's unit byte (plane [0x129f24]) or, without one (0xff), its
  // object byte (plane [0x129f28]) picks one or two glyphs of the font [0x129f20] (offset
  // table at +4 of 8-byte entries) through the per-language tables [0x129f45 / 0x129ff9 +
  // [0x10d44b] * 4]
  const m = g.m;
  const off = (eax * 1 + Math.imul(ebx, g.d(0x12a970))) >>> 0;
  const font = g.d(0x129f20);
  const glyph = (cl) => (font + m.u32((font + cl * 8 + 4) >>> 0)) >>> 0;
  let dl = m.u8((g.d(0x129f24) + off) >>> 0);
  let esi, edx, ebp;
  if (dl !== 0xff) {
    ebp = svga(g) ? 0x10 : 8;
    const t = m.u32(S(0x129f45) + g.b(0x10d44b) * 4);
    const k = (dl & 0xf) * 2;
    esi = glyph(m.u8((t + k) >>> 0));
    edx = glyph(m.u8((t + k + 1) >>> 0));
  } else {
    dl = m.u8((g.d(0x129f28) + off) >>> 0);
    if (dl === 0xff) return;
    let p = m.u32(S(0x129ff9) + g.b(0x10d44b) * 4);
    if (dl !== 4) {
      p = (p + 1) >>> 0;
      if (dl === 0xfe) p = (p + 1) >>> 0;
    }
    esi = glyph(m.u8(p));
    ebp = svga(g) ? 8 : 4;
    edx = 0;
  }
  // 0x35647: the tooltip sits above the cell (clamped to row 0) and inside the radar width
  let y = (ebx - (svga(g) ? 0xa : 5)) | 0;
  if (y < 0) y = 0;
  const ecx = (g.d(0x12a970) - ebp - eax) | 0;
  let x = eax;
  if (ecx < 0) x = (x + ecx) | 0;
  radarGlyphs(g, x, y, esi, edx);
}

// FUN_00035b51 (low resolution: 5 rows of 4 pixels) / 0x35e2b (SVGA: 10 rows of 8): one
// glyph (EDX = 0) or two side by side into the radar buffer, colour 0 transparent
function radarGlyphs(g, eax, ebx, esi, edx) {
  const m = g.m;
  const w = svga(g) ? 8 : 4;
  const rows = svga(g) ? 10 : 5;
  let edi = (g.d(0x12a95c) + g.d(0x12a964) + eax + Math.imul(ebx, g.d(0x12a954))) >>> 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < w; c++) {
      const a = m.u8(esi + c);
      if (a !== 0) m.w8(edi + c, a);
      if (edx !== 0) {
        const b = m.u8(edx + c);
        if (b !== 0) m.w8(edi + w + c, b);
      }
    }
    edi = (edi + g.d(0x12a954)) >>> 0;
    esi = (esi + w) >>> 0;
    if (edx !== 0) edx = (edx + w) >>> 0;
  }
}

// FUN_00033669: the unit layer [0x129f40] alone, w bytes per row (unrolled copies entered through the jump tables 0x33752 (SVGA, widths 1..0x56) / 0x336a6 (widths 1..0x2b;
// entry 0 is the operand of the JMP before the table: a wild jump)). The buffers do not overlap, so the copy order does not matter.
function radarUnits(g) {
  const w = g.d(0x12a970);
  if (svga(g) ? (w < 1 || w > 0x56) : (w < 1 || w > 0x2b)) g.unsupported(0x33689, `radar width ${w} (FUN_00033669 jump table)`);
  const rows = g.d(0x12a974);
  if (rows === 0) g.unsupported(0x33bc5, 'radar height 0 (DEC ECX / JNZ wraps)');
  const m = g.m;
  let ebp = g.d(0x129f40);
  let edi = (g.d(0x12a95c) + g.d(0x12a964)) >>> 0;
  for (let r = 0; r < rows; r++) {
    for (let j = w - 1; j >= 0; j--) m.w8((edi + j) >>> 0, m.u8((ebp + j) >>> 0));
    ebp = (ebp + w) >>> 0;
    edi = (edi + g.d(0x12a954)) >>> 0;
  }
}

// FUN_00033bcd: the terrain image [0x129f2c] (REP MOVSD / MOVSB of w bytes per row, the source runs on without a gap)
function radarTerrain(g) {
  const w = g.d(0x12a970);
  const rows = g.d(0x12a974);
  if (rows === 0) g.unsupported(0x33c02, 'radar height 0 (DEC EDX / JNZ wraps)');
  const m = g.m;
  let esi = g.d(0x129f2c);
  let edi = (g.d(0x12a95c) + g.d(0x12a964)) >>> 0;
  for (let r = 0; r < rows; r++) {
    for (let j = 0; j < w; j++) m.w8((edi + j) >>> 0, m.u8((esi + j) >>> 0));
    esi = (esi + w) >>> 0;
    edi = (edi + g.d(0x12a954)) >>> 0;
  }
}

// FUN_00034681: the zone outline map (FUN_00036a9c: [0x129f34], or the back copy [0x129f3c] on the odd passes of a blink [0x12a960]) over the terrain image [0x129f2c]
// through the table 0x12a350 (six rows of 256: team colours + 1, 0, identity): AL = table[AH * 256 + AL] with AH = the outline byte and AL = the terrain byte. Jump tables 0x346c9
// (SVGA, widths 1..0x56) and 0x34821 (widths 0..0x2b: entry 0 is the 86-pixel entry, as in FUN_00033c05; SVGA entry 0 is the JMP's operand: a wild jump).
function radarOutlines(g) {
  let esi = g.d(0x129f34);
  if (g.d(0x12a960) !== 0 && (g.d(0x12a960) & 1)) esi = g.d(0x129f3c);
  const w0 = g.d(0x12a970);
  if (svga(g) ? (w0 < 1 || w0 > 0x56) : (w0 > 0x2b)) g.unsupported(0x346ac, `radar width ${w0} (FUN_00034681 jump table)`);
  const n = w0 === 0 ? 0x56 : w0; // low-res entry 0 is the 86-pixel entry
  const rows = g.d(0x12a974);
  if (rows === 0) g.unsupported(0x34ef3, 'radar height 0 (DEC ECX / JNZ wraps)');
  const m = g.m;
  const tab = S(0x12a350);
  let ebp = g.d(0x129f2c);
  let edi = (g.d(0x12a95c) + g.d(0x12a964)) >>> 0;
  for (let r = 0; r < rows; r++) {
    for (let j = n - 1; j >= 0; j--) m.w8((edi + j) >>> 0, m.u8(tab + ((m.u8((esi + j) >>> 0) << 8) | m.u8((ebp + j) >>> 0))));
    esi = (esi + w0) >>> 0;
    ebp = (ebp + w0) >>> 0;
    edi = (edi + g.d(0x12a954)) >>> 0;
  }
}

// exported for tests (radar lines vs a loop-head panel buffer)
export function radar(g) {
  if (g.d(0x12a960) !== 0) g.setd(0x12a960, g.d(0x12a960) - 1); // FUN_00036a8c
  if (g.d(0x12ea0a) !== 0) {
    g.setd(0x12ea0a, g.d(0x12ea0a) - 1);
    g.setd(0x12ea02, g.d(0x12a954));
    g.setd(0x12ea06, g.d(0x12a950));
    const eax = g.d(0x12a968), ebx = g.d(0x12a96c);
    outline(g, (eax - 1) >>> 0, (ebx - 1) >>> 0, (eax + g.d(0x12a970)) >>> 0, (ebx + g.d(0x12a974)) >>> 0, 0,
      g.d(0x12a95c));
  }
  radarBlink(g);
  // 0x351a2: the radar mode buttons ([0x12e9f4], [0x12e9f6]) select the renderer: 0 units only (FUN_00033669), 1 zones + units (FUN_00033c05),
  // 2 the terrain image (FUN_00033bcd), 3 zone outlines on the terrain (FUN_00034681)
  const sel = (((g.b(0x12e9f4) ^ 1) << 1) | g.b(0x12e9f6)) & 0xff;
  if (sel === 1) radarCompose(g);
  else if (sel === 0) radarUnits(g);
  else if (sel === 2) radarTerrain(g);
  else radarOutlines(g);
  radarMarkers(g);
  radarLines(g);
  const xt = (i) => g.d(0x12a982 + i * 4);
  const yt = (i) => g.d(0x12c986 + i * 4);
  const eax = xt(g.w(0xf3f60));
  const ebx = yt(g.w(0xf3f64));
  const ecx = (xt((g.d(0xf4104) - 1) >>> 0) + eax) >>> 0;
  const edx = (yt((g.d(0xf4108) - 1) >>> 0) + ebx) >>> 0;
  outline(g, eax, ebx, ecx, edx, g.d(0xf41cc), (g.d(0x12a95c) + g.d(0x12a964)) >>> 0);
  if (g.b(0x12e9f5) === 1) radarHover(g);
}


// ---------------------------------------------------------------------------------------
// FUN_0002e85a: selection panel (selection kind [0xf3d6b]; the last one shown in 0x10cbf6)
function selectionPanel(g) {
  const al = g.b(0xf3d6b);
  if (al === 4) {
    // 0x2e9e5: one selected unit: redraw when its kind [0xf3d6c] (| 0x80 in 0x10cbf6) or
    // [0xf3d67] (in 0x10cbf7) changed
    const ah = g.b(0xf3d67);
    // AL is only loaded with the kind | 0x80 when AH matched; otherwise it is still 4 (the
    // selection kind loaded at 0x2e860)
    let al = 4;
    if (g.b(0x10cbf7) === ah) {
      al = (g.b(0xf3d6c) | 0x80) & 0xff;
      if (al === g.b(0x10cbf6)) {
        g.setb(0x12e9e8, 1);
        return;
      }
    }
    selectedUnitPanel(g, ah, al);
    return;
  }
  g.setb(0x10cbf7, 0xff);
  if (al === g.b(0x10cbf6)) {
    g.setb(0x12e9e8, 1);
    return;
  }
  g.setb(0x10cbf6, al);
  if (al !== 0) {
    // 0x2e88d: the kind's layout record (0x12ecd0 SVGA / 0x12edc0) with image 0x72
    g.setb(0x12e9e7, 3);
    layoutStrip(g, S(svga(g) ? 0x12ecd0 : 0x12edc0) + al * 4, panelImage(g, 0x72)); // FUN_0002e8c2
    return;
  }
  if (g.b(0x12e9e8) !== 0) {
    g.setb(0x12e9e8, 0);
    panelCopy(g, 0x73, 0x129e82, svga(g) ? 1872 : 468); // FUN_0002f047
    panelCopy(g, 0x2e, 0x129e7e, svga(g) ? 336 : 84); // FUN_0002ee70
    g.setb(0x12e9e7, 3);
  }
  g.setb(0x10cbf6, 0xff);
  g.setb(0x10cbf7, 0xff);
}

// 0x2ea06: redraw the panel of one selected unit: the kind's layout record (4 bytes at 0x12ed70
// SVGA / 0x12ee60, index [0xf3d6c]) with image 0x73, then (unless the record's width byte is
// 0x13, or 0x26 in SVGA) the background image 6 and the number [0xf3d67] in colour 0x57
function selectedUnitPanel(g, ah, al) {
  const m = g.m;
  g.setb(0x12e9e7, 3);
  g.setb(0x10cbf7, ah);
  g.setb(0x10cbf6, al);
  const ebp = S(svga(g) ? 0x12ed70 : 0x12ee60) + g.b(0xf3d6c) * 4;
  layoutStrip(g, ebp, panelImage(g, 0x73));
  const cl = m.u8(ebp + 3);
  if (cl === 0x13 || (svga(g) && cl === 0x26)) {
    g.setb(0x12e9e8, 1);
    return;
  }
  // unrolled MOVSD runs: 20 rows of 6 dwords (SVGA, row skip 0x48) / 10 rows of 3 (skip 0x24)
  const [rows, n] = svga(g) ? [20, 24] : [10, 12];
  const src = panelImage(g, 6);
  const dst = (g.d(0x129f10) + g.d(0x129e7a)) >>> 0;
  for (let r = 0; r < rows; r++) m.copy(dst + r * (n + (svga(g) ? 0x48 : 0x24)), src + r * n, n);
  g.setb(0x12e9fd, 0x57);
  twoDigits(g, g.b(0xf3d67), (g.d(0x129f10) + g.d(0x129e76)) >>> 0, g.d(0x12a954));
  g.setb(0x12e9e8, 1);
}

// FUN_0002e8c2: one panel strip from a 4-byte layout record (+0 image of the second part, +1
// image of the middle, +2 / +3 widths in table units): the source ESI up to width +2, the
// middle image for width +3 (ESI skips it), the rest of ESI up to the full width (0x4e SVGA /
// 0x27), then the second part image ([0x129e7e], 0x150 / 0x54 dwords). Widths are byte counts
// from the word tables 0x12ef2c (SVGA) / 0x12efe6 (dwords) and 0x12eeb0 / 0x12efa8 (bytes).
function layoutStrip(g, ebp, esi) {
  const m = g.m;
  const s = svga(g);
  const dl = m.u8(ebp);
  if (dl === 0) {
    g.setb(0x12e9e8, 1);
    return;
  }
  const dwords = (i) => g.w((s ? 0x12ef2c : 0x12efe6) + i * 2);
  const bytes = (i) => g.w((s ? 0x12eeb0 : 0x12efa8) + i * 2);
  let edi = (g.d(0x129f10) + g.d(0x129e82)) >>> 0;
  const movsd = (src, n) => {
    m.copy(edi, src, n * 4);
    edi += n * 4;
    return (src + n * 4) >>> 0;
  };
  esi = movsd(esi, dwords(m.u8(ebp + 2)));
  const b3 = m.u8(ebp + 3);
  esi = (esi + bytes(b3)) >>> 0;
  movsd(panelImage(g, m.u8(ebp + 1)), dwords(b3));
  const bl = ((s ? 0x4e : 0x27) - b3 - m.u8(ebp + 2)) & 0xff;
  if (bl !== 0 && !(bl & 0x80)) movsd(esi, dwords(bl));
  m.copy((g.d(0x129f10) + g.d(0x129e7e)) >>> 0, panelImage(g, dl), (s ? 0x150 : 0x54) * 4);
  g.setb(0x12e9e8, 1);
}

// FUN_00030155 (and its identical copy FUN_000314e2): digit glyph `eax` (image eax + 0x34,
// source offset `edx`) at `edi`: 16 rows of 12 pixels (SVGA) / 8 of 6, the first 11 / 5
// pixels of a row with colour 0 replaced by BL, the last one with colour 0 transparent. The
// destination stride is 0x60 / 0x30 when ECX is exactly that, else 0x220 / 0x110.
// [static: raw bytes 0x30155..0x314e2 decoded with capstone; the listing collapses them]
function glyph(g, eax, edx, ecx, edi, bl) {
  const m = g.m;
  const s = svga(g);
  const [rows, w] = s ? [16, 12] : [8, 6];
  const stride = s ? (ecx === 0x60 ? 0x60 : 0x220) : (ecx === 0x30 ? 0x30 : 0x110);
  let esi = (panelImage(g, (eax + 0x34) >>> 0) + edx) >>> 0;
  for (let r = 0; r < rows; r++, edi += stride) {
    for (let x = 0; x < w; x++) {
      const al = m.u8(esi++);
      if (al !== 0) m.w8(edi + x, al);
      else if (x < w - 1) m.w8(edi + x, bl);
    }
  }
}

// FUN_000300ee: two decimal digits of `eax` at `edi` in colour [0x12e9fd]; the units digit
// 10 / 5 pixels to the right, its glyph source shifted by one byte unless it is a 4
function twoDigits(g, eax, edi, ecx) {
  const bl = g.b(0x12e9fd);
  const q = Math.floor((eax >>> 0) / 10), r = (eax >>> 0) % 10;
  glyph(g, q, 0, ecx, edi, bl);
  glyph(g, r, r === 4 ? 0 : 1, ecx, (edi + (svga(g) ? 10 : 5)) >>> 0, bl);
}

// FUN_00030124: the units digit of `eax` only, at the units position of FUN_000300ee
function oneDigit(g, eax, edi, ecx) {
  const r = (eax >>> 0) % 10;
  glyph(g, r, r === 4 ? 0 : 1, ecx, (edi + (svga(g) ? 10 : 5)) >>> 0, g.b(0x12e9fd));
}

// FUN_00027985: number of gun slots (+0x4b..+0x4e != 0xff) of the live buildings of team
// `dl`, plus one when [0xff37d + team] is not negative
export function gunCount(g, edx) {
  const m = g.m;
  let eax = 0;
  let ebp = S(0x17c0d8);
  for (let n = 0; n < 0x23; n++, ebp += 0x50) {
    if (m.u8(ebp + 4) === 0xff) continue;
    if (m.u16(ebp + 0x1c) === 0) continue;
    if ((edx & 0xff) !== m.u8(m.u32(ebp + 0x1e) + 8)) continue;
    for (let k = 0x4b; k <= 0x4e; k++) if (m.u8(ebp + k) !== 0xff) eax++;
  }
  if (!(g.b(0xff37d + edx) & 0x80)) eax++;
  return eax;
}

// FUN_0003286f: bar of width EBP at lower-panel offset EDI: the first ECX columns from image
// EAX, the remaining EBP - ECX from image EBX (same columns of its rows). Rows (REP MOVSB per
// row, destination stride 0x220 SVGA / 0x110) take the source rows listed below (in units of
// EBP); the SVGA row lists of the two parts differ in rows 14/15 (0x3296b + 0x329c4 add EBP
// twice to ESI, 0x32add + 0x32b36 add it once to EDX and once to ESI).
const BAR_ROWS = {
  svga: [[0, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 4, 4], [0, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 5]],
  vga: [[0, 1, 1, 1, 1, 1, 1, 2], [0, 1, 1, 1, 1, 1, 1, 2]],
};
function gunBar(g, eax, ebx, ecx, ebp, edi) {
  const m = g.m;
  const s = svga(g);
  const stride = s ? 0x220 : 0x110;
  const rows = BAR_ROWS[s ? 'svga' : 'vga'];
  edi = (edi + g.d(0x129f14)) >>> 0;
  const rest = (ebp - ecx) >>> 0;
  if (ecx > ebp) g.unsupported(0x32886, `gun bar length ${ecx} > width ${ebp} (REP MOVSB count wraps)`);
  const part = (img, off, n, list) => {
    const src = (panelImage(g, img) + off) >>> 0;
    list.forEach((k, r) => m.copy((edi + off + r * stride) >>> 0, (src + k * ebp) >>> 0, n));
  };
  if (ecx !== 0) part(eax, 0, ecx, rows[0]);
  if (rest !== 0) part(ebx, ecx, rest, rows[1]);
}

// FUN_00032b56: counters (dirty-checked)
function counters(g) {
  // the clock: hours (one digit), minutes, seconds into the main panel
  const digits = [[0xf3d68, 0x12e9b6, 0x129e6a, oneDigit], [0xf3d69, 0x12e9ba, 0x129e6e, twoDigits],
    [0xf3d6a, 0x12e9be, 0x129e72, twoDigits]];
  for (const [src, cache, pos, draw] of digits) {
    const edi = (g.d(0x129f10) + g.d(pos)) >>> 0;
    if (src === 0xf3d68 || src === 0xf3d69) g.setb(0x12e9fd, 0x5a);
    const eax = g.b(src);
    if (g.d(cache) === eax) continue;
    g.setd(cache, eax);
    draw(g, eax, edi, g.d(0x12a954));
    g.setb(0x12e9eb, 3);
  }
  if (g.b(0xfe91e) !== 0) {
    const n = g.w(0xf3d7f);
    if (n === 4 || n === 3) g.unsupported(0x32c03, `multiplayer counters (${n} players)`);
  }
  // guns of team 0 / 1 plus the bought ones (0xfe934 / 0xfe935), capped at 50
  const teams = [[0, 0xfe934, 0x12e9c2, 0x32c82, 0x129e46, 0x16], [1, 0xfe935, 0x12e9c6, 0x32d37, 0x129e4a, 0x26]];
  for (const [team, extra, cache, at, pos, colour] of teams) {
    let eax = gunCount(g, team);
    eax = ((eax & ~0xff) | ((eax + g.b(extra)) & 0xff)) >>> 0; // ADD AL
    const cap = g.b(0xfe91e) !== 0 ? 0x63 : 0x32;
    if (eax >= cap) eax = cap;
    if (g.d(cache) === eax) continue;
    g.setd(cache, eax);
    // lower panel; ECX = [0x12a958] for team 0, 0x110 for team 1 (both 0x110 here)
    g.setb(0x12e9fd, colour);
    twoDigits(g, eax, (g.d(0x129f14) + g.d(pos)) >>> 0, team === 0 ? g.d(0x12a958) : 0x110);
    g.setb(0x12e9e6, 3);
    // 0x32c82 / 0x32d37: filled length from the byte tables by count (multiplayer 0x12eba4 /
    // 0x12ea78, else 0x12ea12 / 0x12ea45; SVGA / low-res), width 0x50 / 0x28
    const multi = g.b(0xfe91e) !== 0;
    const s = svga(g);
    const ecx = g.b((s ? (multi ? 0x12eba4 : 0x12ea12) : (multi ? 0x12ea78 : 0x12ea45)) + eax);
    gunBar(g, team === 0 ? 0x45 : 0x46, 0x47, ecx, s ? 0x50 : 0x28, g.d(team === 0 ? 0x129e8a : 0x129e8e));
  }
}

// ---------------------------------------------------------------------------------------
// Talking face and speech scope (speech states 3 and 4: FUN_0002cd6f -> 0x2cfc4). The face
// is composed from parts into the face buffer [0x11f8a8]; the scope is drawn row by row into
// the main panel. Random numbers come from 16-bit LCGs (x * 0x5e5 + 0x29) at 0x120a24..2c.

function lcg(g, a) {
  const v = (Math.imul(g.w(a), 0x5e5) + 0x29) & 0xffff;
  g.setw(a, v);
  return v;
}

// FUN_0002d31f: face part EAX (>= 0x320000: from the second part file) at (EBX, ECX) of the
// face buffer, EDX = 0 opaque and unclipped, else colour 0 transparent and clipped to the
// window 0x120a2e..0x120a3a. Part file: +2 count, 8-byte entries at +4 (offset, height, width).
function facePart(g, eax, ebx, ecx, edx) {
  const s = svga(g);
  if (s) {
    ebx *= 2;
    ecx *= 2;
  }
  g.setd(0x120a2e, s ? 4 : 2);
  g.setd(0x120a32, s ? 0x5e : 0x2d);
  g.setd(0x120a36, s ? 4 : 2);
  g.setd(0x120a3a, s ? 0x4e : 0x27);
  g.setd(0x120a3e, s ? 0x60 : 0x30);
  let x = ebx | 0, y = ecx | 0;
  let esi;
  if (eax >>> 0 < 0x320000) {
    esi = g.d(0x129d8c) === 1 ? g.d(0x12136c) : g.d(0x121374);
  } else {
    esi = g.d(0x129d8c) === 1 ? g.d(0x121388) : g.d(0x121384);
    eax = (eax - 0x320000) >>> 0;
  }
  const m = g.m;
  if ((eax & 0xffff) >= m.u16(esi + 2)) return;
  const ent = (esi + eax * 8) >>> 0;
  const stride = m.u16(ent + 0xa);
  let w = stride;
  let h = m.u16(ent + 8);
  esi = (esi + m.u32(ent + 4)) >>> 0;
  const pitch = g.d(0x120a3e);
  if (edx === 0) {
    let edi = (g.d(0x11f8a8) + Math.imul(y, pitch) + x) >>> 0;
    if (h === 0) g.unsupported(0x2d4d6, 'face part of height 0 (DEC EBX / JNZ wraps)');
    for (let r = 0; r < h; r++) {
      m.copy(edi, esi, w);
      esi = (esi + stride) >>> 0;
      edi = (edi + pitch) >>> 0;
    }
    return;
  }
  const x0 = g.d(0x120a2e) | 0, x1 = g.d(0x120a32) | 0, y0 = g.d(0x120a36) | 0, y1 = g.d(0x120a3a) | 0;
  if (x > x1) return;
  if (x + w <= x0) return;
  if (y > y1) return;
  if (y + h <= y0) return;
  let d = x - x0;
  if (d < 0) {
    w += d;
    esi = (esi - d) >>> 0;
    x = x0;
  }
  d = x + w - (x1 + 1);
  if (d > 0) w -= d;
  d = y - y0;
  if (d < 0) {
    h += d;
    esi = (esi - Math.imul(d, stride)) >>> 0;
    y = y0;
  }
  d = y + h - (y1 + 1);
  if (d > 0) h -= d;
  let edi = (g.d(0x11f8a8) + Math.imul(y, pitch) + x) >>> 0;
  if (h <= 0 || w <= 0) g.unsupported(0x2d4f0, `face part clipped to ${w}x${h} (counter wraps)`);
  for (let r = 0; r < h; r++) {
    for (let i = 0; i < w; i++) {
      const al = m.u8(esi + i);
      if (al !== 0) m.w8(edi + i, al);
    }
    esi = (esi + stride) >>> 0;
    edi = (edi + pitch) >>> 0;
  }
}

// FUN_0002d514: compose the face from the expression word [0x129dc3] (mouth, eyes, brows,
// ...), the voice [0x129dc5] and the speaker kind [0x129dc9]; only when they changed
// (0x129dcd)
function faceCompose(g) {
  const key = ((g.b(0x129dc9) << 24) | (g.b(0x129dc5) << 16) | g.w(0x129dc3)) >>> 0;
  if (key === g.d(0x129dcd)) return;
  g.setd(0x129dcd, key);
  const s = svga(g);
  const c = g.w(0x129dc3);
  const l18 = ((c & 3) << 2) * (s ? 2 : 1);
  let l14 = (c >> 2) & 3;
  const l8 = ((c >> 4) & 3) * (s ? 2 : 1);
  const t = (c >> 6) & 3;
  let l4, l1c;
  if (t < 3) {
    l4 = t;
    l1c = 0xffffffff;
  } else {
    l4 = 0;
    l1c = c & 0xf;
    l14 = 0xffffffff;
  }
  let l10 = (c >> 8) & 0xf;
  let lc = (c >> 12) & 0xf;
  if (l4 !== 0) {
    lc = 0xffffffff;
    l10 = 0xffffffff;
  }
  const esi = g.d(0x129dc5);
  const tb = (a) => g.b(a + esi * 2);
  const kind = g.d(0x129dc9);
  if (kind < 6) facePart(g, kind + 0x320000, 0, 0, 0);
  if (l4 < 3) facePart(g, l4 + 1, tb(0x121306), tb(0x121307) + l8, 1);
  if (lc >>> 0 < 0x10) facePart(g, lc + 4, tb(0x12131a), tb(0x12131b) + l8, 0);
  if (l10 >>> 0 < 0xb) facePart(g, l10 + 0x14, tb(0x121324), tb(0x121325) + l8, 1);
  facePart(g, 0, tb(0x121310), tb(0x121311), 1);
  if (l14 >>> 0 < 2) facePart(g, l14 + 0x1f, tb(0x12132e), tb(0x12132f) + l18, 1);
  if (l1c >>> 0 < 0x10) {
    const e = l1c * 3;
    facePart(g, g.b(0x121338 + e) + 0x21, g.b(0x121339 + e), g.b(0x12133a + e), 1);
  }
}

// colour table of the scope: 0xd0008 (remap) when [0x129d90] = 0, else 0x121206 (= 1) or
// 0x121106
function scopeTable(g, none) {
  const v = g.d(0x129d90);
  if (v < 1) return none;
  return v === 1 ? S(0x121206) : S(0x121106);
}

// FUN_0002c532: one scope row at EDI (returned advanced by the row pitch). EAX < 0x100: a
// flat row of colour AL; 0x100: the source row (ESI + row offset of phase EBX); 0x101: the
// source row ORed with one of 16 noise rows (0x120a42); [0x129da0] shifts the copied row
function scopeRow(g, eax, ebx, esi, edi) {
  const s = svga(g);
  const m = g.m;
  esi = (esi + g.d((s ? 0x120844 : 0x120984) + ebx * 4)) >>> 0;
  const [j0, j1, pitch] = s ? [4, 0x59, 0x60] : [2, 0x2c, 0x30];
  if (eax < 0x100) {
    let al = eax & 0xff;
    const t = scopeTable(g, null);
    if (t !== null) al = m.u8(t + al);
    m.fill(edi + j0, j1 - j0 + 1, al);
    return (edi + pitch) >>> 0;
  }
  const buf = S(0x121042);
  const n = s ? 0x60 : 0x30;
  if (!(g.d(0x129da0) === 0 && eax === 0x100)) {
    if (eax === 0x101) {
      const edx = S(0x120a42) + (lcg(g, 0x120a24) & 0xf) * 0x30;
      for (let i = 0; i < n; i += 4) m.w32(buf + i, (m.u32(esi + i) | m.u32(edx + (i % 0x30))) >>> 0);
      esi = buf;
    } else {
      m.copy(buf, esi, n);
      esi = buf;
      const sh = g.d(0x129da0) | 0;
      if (sh !== 0) {
        const src = buf + (s ? 4 : 2);
        m.copy((src + sh) >>> 0, src, s ? 0x2a : 0x2d); // REP MOVSB, direction chosen as memmove
      }
    }
  }
  const t = scopeTable(g, S(0xd0008));
  for (let j = j0; j <= j1; j++) m.w8(edi + j, m.u8(t + m.u8(esi + j)));
  return (edi + pitch) >>> 0;
}

// FUN_0002cf79: end of a phrase
function phraseEnd(g) {
  g.setd(0x129d9c, 0xffffffff);
  g.setd(0x129da0, 0);
  g.setd(0x129da4, 0xffffffff);
  if (g.d(0x129dbb) !== 0xffffffff) g.setw(0x129dc3, 0xf);
  g.setd(0x129dbb, 0xffffffff);
}

// two blink-like timers: [cnt] = -1 idle (start when LCG byte < [chance]), else the 70 Hz
// ticks since [start] (16-bit), idle again after [0x120840]
// (`sites`: the two reads of the counter, time points for a recorded environment)
function faceTimer(g, cnt, rnd, chance, start, sites) {
  if (g.d(cnt) === 0xffffffff) {
    if ((lcg(g, rnd) & 0xff) < g.b(chance)) {
      g.setd(cnt, 0);
      timePoint(g, sites[0]);
      g.setw(start, g.d(0xf3f13)); // 70 Hz counter (timer input)
    }
    return;
  }
  timePoint(g, sites[1]);
  const eax = ((g.d(0xf3f13) & 0xffff) - g.w(start)) & 0xffff;
  g.setd(cnt, eax);
  if (eax >= g.d(0x120840)) g.setd(cnt, 0xffffffff);
}

// 0x2cfc4: speech states 3/4 (ESI = face source, EDI = scope position in the main panel)
function faceTalk(g, esi, edi) {
  const s = svga(g);
  g.setd(0x120840, s ? 0x4a : 0x25);
  if (g.d(0x129dbb) !== 0xffffffff) {
    const ebx = g.d(0x129dbb);
    timePoint(g, 0x2cff0); // the phrase frame counter (advanced by the 70 Hz tick) is read
    const eax = g.d(0x129db3);
    if (eax < g.d(0x129db7)) g.setw(0x129dc3, g.m.u16((ebx + 0x28 + eax * 2) >>> 0));
    else {
      phraseEnd(g);
      g.setd(0x129d94, 3);
    }
  }
  faceTimer(g, 0x129d9c, 0x120a26, 0x129daf, 0x129da8, [0x2d04f, 0x2d05c]);
  faceTimer(g, 0x129da4, 0x120a2a, 0x129db1, 0x129daa, [0x2d0b8, 0x2d0c5]);
  faceCompose(g);
  if (g.d(0x129d8c) === 0) return;
  let ebx = g.d(0x129d9c);
  if (ebx & 0x80000000) ebx = 0;
  const rows = g.d(0x120840);
  for (let ecx = 0; ecx !== rows; ecx++) {
    g.setd(0x129da0, 0);
    const tbl = g.b(0x129db2) < 0x80 ? 0x2cfb4 : 0x2cfbc;
    if ((lcg(g, 0x120a2c) & 0xff) < g.b(0x129db2)) {
      g.setd(0x129da0, ((g.b(tbl + (lcg(g, 0x120a2c) & 7)) << 24) >> 24) >>> 0);
    }
    let eax;
    if (ecx === g.d(0x129da4)) eax = 0;
    else eax = (lcg(g, 0x120a24) & 0xff) < g.b(0x129dae) ? 0x101 : 0x100;
    edi = scopeRow(g, eax, ebx, esi, edi);
    if ((lcg(g, 0x120a28) & 0xff) >= g.b(0x129db0)) {
      ebx++;
      if (ebx >= rows) ebx = 0;
    }
  }
}

// FUN_0002cd6f on its own (tests)
export function faceFrame(g) { return face(g); }

// FUN_0002cd6f: talking face (state block [0x129d8c]; frame drawer by speech state [0x129d94]
// from the jump table 0x2ce0a, entry 0 = 0x2ce09 = RET)
function face(g) {
  const ebx = g.d(0x129dc5);
  if (g.d(0x129d8c) === 1) {
    g.setb(0x12e9ed, 3);
    g.setd(0x12136c, g.m.u32((S(0x11f8b8) + ebx * 4) >>> 0));
  } else {
    g.setd(0x121374, g.m.u32((S(0x11f8d0) + ebx * 4) >>> 0));
  }
  let esi = g.d(0x129d8c) === 0 ? g.d(0x11f8b0) : g.d(0x11f8ac);
  g.setd(0x11f8a8, esi);
  esi = (esi + (svga(g) ? 0x180 : 0x60)) >>> 0;
  const edi = (g.d(0x129f10) + (svga(g) ? 0xfc2 : 0x3f1)) >>> 0;
  const st = g.d(0x129d94);
  if (st > 4) return g.crash({ wild: { landing: g.m.u32(S(0x2ce0a) + st * 4), why: `The face picture's jump table (CALL [EAX * 4 + 0x2ce0a] at 0x2ce01) with the index ${st} beyond its 5 entries.` }, where: 'status panel face, index beyond the jump table (0x2ce01)', regs: { eax: null, ebx: null, ecx: null, edx: null, esi: null, edi: null, ebp: null, esp: null } });
  const target = g.m.u32(S(0x2ce0a) + st * 4) - (S(0x10000) - 0x10000);
  if (target === 0x2ce09) return; // RET
  if (target === 0x2cfc4) return faceTalk(g, esi, edi);
  if (target === 0x2d2d3) return scopeOpen(g, esi, edi);
  if (target === 0x2d230) return scopeClose(g, esi, edi);
  g.unsupported(target, `face frame drawer (speech state ${st})`);
}

// ticks since the speech state started (16-bit difference of the 70 Hz counter) -> 0x129d98
function speechTicks(g, site) {
  timePoint(g, site); // a recorded environment: the ticks of this step before the read
  const t = ((g.d(0xf3f13) & 0xffff) - g.w(0x129dac)) & 0xffff;
  g.setd(0x129d98, t);
  return t;
}

// FUN_0002d287: the scope as three bands of flat rows: colour 0, colour `eax`, colour 0, with
// the row counts from the table 0x1210d6 (SVGA) / 0x1210a6 by step `ebp` & 0xf (3 bytes each)
function scopeBands(g, eax, ebp, esi, edi) {
  const t = S(svga(g) ? 0x1210d6 : 0x1210a6) + (ebp & 0xf) * 3;
  for (const [k, colour] of [[0, 0], [1, eax], [2, 0]]) {
    const n = g.m.u8(t + k);
    if (n === 0) {
      g.unsupported(0x2d2ac, 'scope band of 0 rows (DEC EBX / JNZ wraps)');
      return;
    }
    // EBX (the phase index of FUN_0002c532) is the remaining count; flat rows do not use ESI
    for (let ebx = n; ebx > 0; ebx--) edi = scopeRow(g, colour, ebx, esi, edi);
  }
}

// 0x2d2d3, speech state 1: the scope opens over 16 ticks (colour 0x50 + t), then state 3
function scopeOpen(g, esi, edi) {
  phraseEnd(g);
  const t = speechTicks(g, 0x2d2d8);
  scopeBands(g, (t >= 0x10 ? 0xf : t) + 0x50, t, esi, edi);
  if (g.d(0x129d98) >= 0x10) speechStart(g, 3, 0);
}

// 0x2d230, speech state 2: the scope closes (colour 0x5f - t, step 0xf - t), then state 0
function scopeClose(g, esi, edi) {
  phraseEnd(g);
  const t = speechTicks(g, 0x2d235);
  let ebp = (0xf - t) | 0;
  if (ebp < 0) ebp = 0;
  scopeBands(g, 0x5f - (t >= 0x10 ? 0xf : t), ebp, esi, edi);
  if (g.d(0x129d98) >= 0x11) speechStart(g, 0, 0);
}

// FUN_0004cb0c: production rings of the player's type-8 buildings on the radar: a circle round
// the building whose radius grows by one per pass while [0xfe91b] (from 2 up to the radius
// given by the production rate, FUN_00041c81), drawn into the radar image by remapping the
// pixels it passes (FUN_0004cf6c -> [0xf4380] = FUN_0008039e)
function productionRings(g) {
  const m = g.m;
  let ebp = S(0x17c0d8);
  for (let n = 0; n < 0x23; n++, ebp += 0x50) {
    if (m.u8(ebp + 4) !== 8) continue;
    if (m.u8(m.u32(ebp + 0x1e) + 8) !== g.b(0xfe91d)) continue;
    // 0x4cb2f
    let eax = Math.imul(productionRate(g, ebp, 0x41c8a), 0x50);
    if (eax >= 0x800) eax = 0x7ff;
    const a = g.d(0x12a982 + eax * 4);
    const r = (a + ((a - g.d(0x12c986 + eax * 4)) >> 1)) | 0; // SAR EBP,1
    let x = g.d(0x12a982 + m.u16(ebp) * 4);
    let y = (g.d(0x12c986 + m.u16(ebp + 2) * 4) + g.d(0x1c51aa) - 2) >>> 0;
    const cx = r & 0xffff;
    m.w8(ebp + 0x32, cx & 0xff);
    g.setw(0xf3e93, cx);
    if (g.b(0xfe91b) !== 0) {
      m.w8(ebp + 0x33, (m.u8(ebp + 0x33) + 1) & 0xff);
      if (m.u8(ebp + 0x33) > ((cx + 1) & 0xff)) m.w8(ebp + 0x33, 2);
    }
    x = (x + g.d(0x12a968) + (svga(g) ? 0x120 + 0x140 : 0x120)) >>> 0;
    y = (y + (svga(g) ? 0x92 + 0x92 : 0x92)) >>> 0;
    ringAt(g, x, y, m.u8(ebp + 0x33));
  }
}

// FUN_0004cf6c: the clip window := the radar on the screen; ring BP when 2 <= BP <= [0xf3e93]
function ringAt(g, eax, ebx, bp) {
  const saved = [0xf4104, 0xf40fc, 0xf4108, 0xf4100].map((a) => g.d(a));
  let x0 = (g.d(0x12a968) + (svga(g) ? 0x260 : 0x120)) >>> 0;
  g.setd(0xf40fc, x0);
  g.setd(0xf4104, (x0 + g.d(0x12a970)) >>> 0);
  g.setd(0xf4100, g.d(0x12a96c));
  g.setd(0xf4108, (g.d(0x12a96c) + g.d(0x12a974)) >>> 0);
  if (bp >= 2 && bp <= g.w(0xf3e93)) {
    const t = (g.d(0xf4380) - S(0x10000) + 0x10000) >>> 0;
    if (t !== 0x803fd && t !== 0x8039e) g.unsupported(0xf4380, `circle drawer -> 0x${t.toString(16)}`); // 0x803fd (SVGA) calls 0x8039e (VGA entry)
    else circle(g, eax, ebx, 7, bp);
  }
  [0xf4104, 0xf40fc, 0xf4108, 0xf4100].forEach((a, i) => g.setd(a, saved[i]));
  void x0;
}

const w16 = (v) => v & 0xffff;
const sw16 = (v) => (v << 16) >> 16;

// FUN_0008039e: midpoint circle at (AX + [0xf3d41], BX), radius BP, colour CL; each step plots
// the eight octant points (FUN_00080403) in the original's order
function circle(g, ax, bx, cl, bp) {
  g.setb(0x13c6fa, cl);
  const si = w16(ax + g.w(0xf3d41));
  const di = w16(bx);
  let cx = w16(bp);
  let dx = 0;
  let a = w16(3 - w16(bp + bp));
  do {
    octants(g, si, di, cx, dx);
    if (sw16(a) < 0) a = w16(a + w16(dx << 2) + 6);
    else {
      a = w16(a + w16((dx - cx) << 2) + 0xa);
      cx = w16(cx - 1);
    }
    dx = w16(dx + 1);
  } while (sw16(cx) >= sw16(dx));
}
function octants(g, ax, bx, x, y) {
  for (const [px, py] of [[ax + x, bx + y], [ax - x, bx + y], [ax + x, bx - y], [ax - x, bx - y],
    [ax - y, bx + x], [ax - y, bx - x], [ax + y, bx - x], [ax + y, bx + x]]) plot(g, w16(px), w16(py));
}
// FUN_0008048e: clipped to [0xf40fc]..[0xf4104] x [0xf4100]..[0xf4108]; [0xf437c] = FUN_0005f7b5:
// the radar pixel under it (FUN_0004cf4e -> FUN_0003508f) remapped through the table
// [0xd2374 + colour * 4] (FUN_0004cf34 -> FUN_00035059)
function plot(g, ax, bx) {
  if (sw16(ax) < sw16(g.w(0xf40fc))) return;
  if (sw16(w16(bx - g.w(0xf4100))) < 0) return;
  if (sw16(ax) >= sw16(g.w(0xf4104))) return;
  if (sw16(bx) >= sw16(g.w(0xf4108))) return;
  const t = (g.d(0xf437c) - S(0x10000) + 0x10000) >>> 0;
  if (t !== 0x5f7b5 && t !== 0x5f783) { g.unsupported(0xf437c, `pixel driver -> 0x${t.toString(16)}`); return; }
  const cl = g.b(0x13c6fa);
  const x = (ax - g.d(0xf40fc)) | 0;
  const y = (bx - g.d(0xf4100)) | 0;
  if (x < 0 || y < 0 || (x >>> 0) >= g.d(0x12a970) || (y >>> 0) >= g.d(0x12a974)) {
    g.unsupported(0x350cc, 'production ring pixel outside the radar (EDX not loaded)');
    return;
  }
  const dl = g.m.u8((Math.imul(y, g.d(0x12a954)) + x + g.d(0x12a95c) + g.d(0x12a964)) >>> 0);
  const colour = g.m.u8((g.d(0xd2374 + cl * 4) + dl) >>> 0);
  radarDot(g, x, y, colour);
}

// ---- copying the panel to the screen (SVGA). Only the SVGA bank state is game memory:
// the pixels go to the video window: into the SVGA model when there is one (the transfer
// code of src/render/panel.js on the draw page [0x131365]).
// FUN_00037bb1 with the VESA chipset (0x38041)
function selectBank(g, eax) {
  const ax = eax & 0xffff;
  if (ax === g.w(0x1e6652) && g.w(0x1e6652) !== 0xffff) return;
  g.setw(0x1e6652, ax);
  if (g.b(0x1e6896) !== 0x1b) g.unsupported(0x37c7d, `SVGA chipset ${g.b(0x1e6896)}`);
  // INT 10h/4F05 for window 0, then 1, through the register block 0x1e6490 (FUN_00037873);
  // the BIOS answer stays in the block (environment value, not rewritten here)
  g.setw(0x1e6494, 0);
  const gran = (g.d(0x1e6656) | 0) >> 16;
  g.setw(0x1e649c, Math.trunc((((ax << 16) >> 16) << 6) / gran));
  g.setw(0x1e6494, 1);
}

// row copy with the bank bookkeeping of 0x2e6d6 / 0x2e746: `rowBytes` per row, then the
// 16-bit DI advances by `stride`; a row ending exactly on a bank start or a carry out of DI
// selects the next bank
function screenCopy(g, edi, bank, rows, rowBytes, stride) {
  selectBank(g, bank);
  if (rows === 0) g.unsupported(0x2e741, 'panel copy with 0 rows (DEC ECX / JNZ wraps)');
  for (let r = 0; r < rows; r++) {
    edi = (edi + rowBytes) >>> 0;
    const di = edi & 0xffff;
    const sum = di + stride;
    edi = ((edi & 0xffff0000) | (sum & 0xffff)) >>> 0;
    if (di === 0 || sum > 0xffff) selectBank(g, g.w(0x1e6652) + 1);
  }
}

// FUN_0002e6d6: main panel strip EBX ([0x11fa80] offsets, screen table 0x131cd1, bank table
// 0x131371) of ECX rows
function copyMainStrip(g, ebx, ecx) {
  if (svgaOf(g)) new Panels(g).mainStrip(drawPage(g), ebx, ecx);
  let edi = g.d(0x131cd1 + ebx * 4);
  const di = (edi & 0xffff) + 0x220;
  const cf = di > 0xffff ? 1 : 0;
  edi = ((edi & 0xffff0000) | (di & 0xffff)) >>> 0;
  const bank = (g.b(0x131371 + ebx) + g.d(0x131365) + cf) >>> 0;
  screenCopy(g, edi, bank, ecx, 0x60, 0x220);
}

// FUN_0002e746: the lower panel, when flagged (0x12e9e6)
function copyLowPanel(g) {
  if (g.b(0xfe91e) !== 0 && g.b(0x11587b) !== 0) {
    g.unsupported(0x2e75f, 'multiplayer lower panel copy');
    return;
  }
  const al = g.b(0x12e9e6);
  g.setb(0x12e9e6, al >> 1);
  if (!(al & 1)) return;
  const ebx = g.d(0x12ea0e);
  if (svgaOf(g)) new Panels(g).lowerPanel(drawPage(g));
  const edi = g.d(0x131cd1 + ebx * 4);
  const bank = (g.b(0x131371 + ebx) + g.d(0x131365)) >>> 0; // ADD DI,0 clears CF
  screenCopy(g, edi, bank, 0x20, 0x220, 0x60);
}

// FUN_0002e5df: copy the flagged panel parts (flags shift right once per call: 3 = this and
// the next page)
function copyPanel(g) {
  const flag = (a) => {
    const al = g.b(a);
    g.setb(a, al >> 1);
    return (al & 1) !== 0;
  };
  if (flag(0x12e9ee)) {
    copyMainStrip(g, 0, g.d(0xf412c));
  } else {
    if (flag(0x12e9ed)) copyMainStrip(g, 0x2a, 0x4a);
    copyMainStrip(g, 0x120, g.d(0x129eb6));
    if (flag(0x12e9ec)) copyMainStrip(g, 0x106, 0x18);
    if (flag(0x12e9eb)) copyMainStrip(g, 6, 0x18);
    if (flag(0x12e9ea)) copyMainStrip(g, 0x7a, 0xe);
    if (flag(0x12e9e7)) {
      flag(0x12e9e9);
      copyMainStrip(g, 0x90, 0x64);
    } else if (flag(0x12e9e9)) {
      copyMainStrip(g, 0xd0, 0xe);
    }
  }
  copyLowPanel(g);
}


// FUN_0002f9a1 (EBX, ECX, EDX = [0xf3d6d], [0xf3d6f], [0xf3d71]): the selection's bar,
// image 0x41 as background, then per column image 0x3e up to EBX/EDX of the length, 0x3f up
// to ECX/EDX, else 0x40 (length 0x4a columns x 10 rows, low-res 0x25 x 5)
export function selectionBar(g, ebx, ecx, edx) {
  const s = svga(g);
  const len = s ? 0x4a : 0x25;
  const rows = s ? 10 : 5;
  const dstride = s ? 0x60 : 0x30;
  const m = g.m;
  const base = g.d(0x129f20);
  const img = (i) => (base + m.u32((base + i * 8 + 4) >>> 0)) >>> 0;
  m.copy((g.d(0x129f10) + (s ? 0x4e00 : 0x1380)) >>> 0, img(0x41), (s ? 336 : 84) * 4);
  const div = (v, site) => {
    if (edx === 0 || Math.floor((v * len) / edx) > 0xffffffff) return g.divideError(site, 'selection bar: maximum 0 or quotient above 32 bits'); // MUL EDX (64-bit), DIV ESI
    return Math.floor((v * len) / edx);
  };
  let l8 = ebx !== 0 ? div(ebx, s ? 0x2fcae : 0x2fa35) : 1;
  if (l8 === 0) l8 = 1;
  const lc = ecx !== 0 ? div(ecx, s ? 0x2fcce : 0x2fa55) : -1;
  const srcA = img(0x3e), srcB = img(0x3f), srcC = img(0x40);
  const edi = (g.d(0x129f10) + (s ? 0x4ecc : 0x13b6)) >>> 0;
  for (let c = 0; c < len; c++) {
    const src = c <= (l8 | 0) ? srcA : c <= (lc | 0) ? srcB : srcC;
    for (let r = 0; r < rows; r++) m.w8(edi + c + r * dstride, m.u8(src + c + r * len));
  }
}

// FUN_0002dc69 (VGA): the panel buffers (linear: [0x129f10] 48 pixels per row, [0x129f14] 272) to
// the draw page in mode X: pixel n of a row goes to plane n & 3, byte n >> 2. FUN_0002dd51 copies the
// 200 rows of the main panel (source row tables 0x120200, destination 0x120520: column 0x44);
// FUN_0002de7b the lower panel (16 rows from row 184) when its flag 0x12e9e6 has bit 0
function copyPanelLow(g) {
  const m = g.m;
  const v = vgaOf(g);
  const page = g.d(0xf4114) >>> 0;
  const rows = (src, dst, n, w) => {
    if (!v) return;
    for (let p = 0; p < 4; p++) {
      v.out(0x3c4, 2); // MOV AL,2; OUT DX,AL
      v.out(0x3c5, 1 << p);
      for (let r = 0; r < n; r++) {
        for (let i = 0; i < w / 4; i++) v.write8(dst(r) + i, m.u8(src(r) + 4 * i + p));
      }
    }
  };
  const main = g.d(0x129f10);
  rows((r) => main + g.d(0x120200 + r * 4), (r) => page + g.d(0x120520 + r * 4), 0xc8, 48);
  if (g.b(0xfe91e) !== 0 && g.b(0x11587b) !== 0) { g.unsupported(0x2de93, 'multiplayer lower panel'); return; }
  const al = g.b(0x12e9e6);
  g.setb(0x12e9e6, al >> 1);
  if (!(al & 1)) return;
  const low = g.d(0x129f14);
  rows((r) => low + r * 0x110, (r) => page + 0x3af0 + r * 0x52, 0x10, 272);
}

// FUN_00036b19
export function panelUpdate(g) {
  let eax = g.d(0x10cc02);
  timePoint(g, 0x36b1f); // a recorded environment: the ticks of this step before the read
  let ecx = g.d(0x10cbfa); // 70 Hz counter (timer input)
  const edx = ecx;
  ecx = (ecx - g.d(0x10cbfe)) >>> 0;
  g.setd(0x10cbfe, edx);
  eax = (eax - ecx) | 0;
  if (eax < 0) eax = 0;
  g.setd(0x10cc02, eax >>> 0);
  teamButtons(g);
  buttons(g);
  g.setd(0x12a958, 0x110);
  g.setd(0x12a95c, g.d(0x129f10));
  g.setd(0x12a954, svga(g) ? 0x60 : 0x30);
  g.setd(0x12a950, svga(g) ? 0x190 : 0xc8);
  radar(g);
  portrait(g);
  selectionPanel(g);
  if (g.b(0xf3d6b) !== 0) {
    selectionBar(g, g.w(0xf3d6d), g.w(0xf3d6f), g.w(0xf3d71));
    g.setb(0x12e9e9, 3);
  }
  counters(g);
  faceState1(g);
  face(g);
  if (g.d(0xf3f68) === 0) productionRings(g); // FUN_0004cf02
  if (svga(g)) copyPanel(g);
  else copyPanelLow(g);
  faceState0(g);
  if (g.d(0x11eab4) !== 0 && g.d(0x129d94) !== 0) {
    const al = g.b(0xff352);
    g.setb(0xff352, 0);
    face(g);
    g.setb(0xff352, al);
  }
  faceState1(g);
}

register(0x36b19, panelUpdate);
