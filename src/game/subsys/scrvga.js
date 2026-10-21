// do_scr in VGA mode: FUN_0007e544 ([0xf4314], called at 0x14bf3 when [0xff352] = 0): the terrain
// as 16 x 16 tiles copied by VGA latches (write mode 1, all planes) from the tile cache in video
// memory (0xa81f0.., 64 bytes per tile, 4 bytes per tile row; the second tileset picture at +0x3c00;
// FUN_00080ba9) to the draw page ([0xf3d89] << 4, 82 bytes per pixel row, 4 pixels per byte), at
// 8-pixel steps of the scroll x (bit 3 of [0xf3f60]: half tiles at both ends) with a partial band at
// the top (rows of the first tile row from the scroll y) and one or two at the bottom
// (FUN_0007e604, 0x7e76c, 0x7e8e8, 0x7e82b, 0x7e6bc, 0x7f54c, 0x7f58d, 0x7f5dc). The original's
// runs of identical tiles (0x7eb63..0x7f145, a duplicating store per run) give the same pixels
// as single tiles and the same final counters: the tiles are drawn one by one [static].
// Memory written: [0xf3d41], [0xd6874], [0xf3ff4], [0xf4020], the loop counters [0xfe917] /
// [0xfe918] (both end at 0xff) and the VGA registers (write mode 1, map mask 0xf).
import { S } from '../memory.js';
import { register } from '../pass.js';
import { vgaOf } from '../vga.js';
import { vgaOut, fn8161e, mapMask } from '../screen.js';

const CACHE = 0xa81f0; // MOV ECX,0xa81f; SHL ECX,4

export function doScrVga(g) {
  const m = g.m;
  const v = vgaOf(g);
  g.setb(0xf3d41, 0);
  if (g.w(0xf3d3f) !== 0) g.setb(0xf3d41, g.b(0xf3f60) & 3);
  fn8161e(g);
  mapMask(g, 0xf);
  let esi = S(0xf6910) + (g.w(0xf3f60) >> 4) + (g.w(0xf3f64) & 0xfff0) * 8; // FUN_0005f36d
  const cols = () => ((0x140 - g.w(0xf4104)) << 16 >> 16) >> 4; // MOV AX,0x140; SUB AX,[0xf4104]; SAR AX,4
  const skipAx = () => g.w(0xd052a);
  const bit3 = (g.w(0xf3f60) & 8) !== 0;
  const shift = (g.w(0xf3f60) & 0xf) >> 2;
  const page = g.w(0xf3d89) << 4;

  // LODSB + the tile's cache offset (AX = index << 6, +0x3c00 with plane 1 bit 7); null = skip
  const tile = () => {
    const idx = m.u8(esi);
    esi++;
    let ax = idx << 6;
    if (m.u8(esi + 0x3fff) & 0x80) ax = (ax + 0x3c00) & 0xffff;
    return ax === skipAx() ? null : ax;
  };
  // `rows` pixel rows of `n` bytes from the tile row `row0`, source column `c0` to dst + c0
  const copy = (ax, edx, row0, rows, c0, n) => {
    if (!v) return;
    for (let r = 0; r < rows; r++) {
      const src = CACHE + ax + (row0 + r) * 4 + c0;
      const dst = edx + r * 0x52 + c0;
      for (let k = 0; k < n; k++) { v.read8(src + k); v.write8(dst + k, 0); }
    }
  };
  // [0xf3ff4] is a dword whose low word the original sets (7e604, 7e6bc)
  // full-height rows: 7e76c (first), 7e8e8, 7e82b (last)
  const full = (ed) => { const ax = tile(); if (ax !== null) copy(ax, ed.v, 0, 16, 0, 4); ed.v += 4; };
  const first = (ed) => {
    if (!bit3) { full(ed); return; }
    const ax = tile();
    if (ax !== null) copy(ax, ed.v, 0, 16, 2, 2);
    ed.v += 4;
  };
  const last = (ed) => {
    if (bit3) { full(ed); return; }
    const ax = tile();
    if (ax !== null) copy(ax, ed.v, 0, 16, 0, 2);
    ed.v += 4;
  };
  // partial bands of [0xd6874] + 1 rows from the tile row [0xf3ff4] / 4: 7f58d, 7f54c, 7f5dc
  const prows = () => g.b(0xd6874) + 1;
  const pfull = (ed) => { const ax = tile(); if (ax !== null) copy(ax, ed.v, g.d(0xf3ff4) >>> 2, prows(), 0, 4); ed.v += 4; };
  const pfirst = (ed) => {
    if (!bit3) { pfull(ed); return; }
    const ax = tile();
    if (ax !== null) copy(ax, ed.v, g.d(0xf3ff4) >>> 2, prows(), 2, 2);
    ed.v += 4;
  };
  const plast = (ed) => {
    if (bit3) { pfull(ed); return; }
    const ax = tile();
    if (ax !== null) copy(ax, ed.v, g.d(0xf3ff4) >>> 2, prows(), 0, 2);
    ed.v += 4;
  };
  const setCols = () => g.setb(0xfe918, (0x13 - (cols() & 0xff)) & 0xff);
  // one band of tile rows: the first, the middle ones, the last (DEC [0xfe918] / JNS)
  const band = (ed, f, mid, l) => {
    f(ed);
    let c = (g.b(0xfe918) - 1) & 0xff;
    g.setb(0xfe918, c);
    if (!(c & 0x80)) {
      do {
        mid(ed);
        c = (g.b(0xfe918) - 1) & 0xff;
        g.setb(0xfe918, c);
      } while (!(c & 0x80));
    }
    l(ed);
  };

  // FUN_0007e604: the top partial band
  const d = 0xf - (g.w(0xf3f64) & 0xf);
  g.setb(0xd6874, d);
  g.setw(0xf3ff4, 0x3c);
  g.setd(0xf3ff4, (g.d(0xf3ff4) - 4 * d) >>> 0);
  const next = page + 82 * (d + 1); // PUSH EAX
  const ed = { v: page - shift };
  g.setb(0xfe918, 0x13);
  g.setd(0xf4020, 0x6b);
  setCols();
  g.setd(0xf4020, (g.d(0xf4020) + cols()) >>> 0);
  band(ed, pfirst, pfull, plast);
  let edx = next - shift;
  esi += g.d(0xf4020);

  // the full tile rows (0x7e597..)
  g.setb(0xfe917, 9);
  if (g.b(0xfe97a) === 0) g.setb(0xfe917, 10);
  for (;;) {
    setCols();
    const e = { v: edx };
    band(e, first, full, last);
    edx += 0x520;
    esi += g.d(0xf4020);
    const c = (g.b(0xfe917) - 1) & 0xff;
    g.setb(0xfe917, c);
    if (c & 0x80) break;
  }

  // FUN_0007e6bc: the bottom partial band(s)
  let al = (0x17 - g.b(0xd6874)) & 0xff;
  al = (al - 1) & 0xff;
  if (al & 0x80) return;
  g.setb(0xd6874, (al << 24 >> 24) > 0xf ? 0xf : al);
  g.setw(0xf3ff4, 0);
  setCols();
  band({ v: edx }, pfirst, pfull, plast);
  if ((al << 24 >> 24) <= 0x10) return;
  g.setb(0xd6874, (al - 0x10) & 0xff);
  edx += 0x520;
  esi += g.d(0xf4020);
  setCols();
  band({ v: edx }, pfirst, pfull, plast);
}

register(0x7e544, doScrVga);
