// Control panel / radar set-up of the level start: ZED.EXE FUN_000368b8, 356a1, 3581c, 35678,
// 3f612 and their callees. The radar works on heap bitmaps of [0x12a970] x [0x12a974] bytes
// (pointers 0x129f24..0x129f44); map pixel -> bitmap offset through the column table 0x12a982
// and the row table 0x12c986 (one dword per pixel).
import { S } from './memory.js';
import { randAlt, rand } from './core.js';

// targets of CALL [video table] translated here (static address -> function)
export const VIDEO_TARGETS = {};

const s32 = (v) => v | 0;
const colOfs = (g, x) => g.d((0x12a982 + x * 4) >>> 0);
const rowOfs = (g, y) => g.d((0x12c986 + y * 4) >>> 0);
const pixOfs = (g, x, y) => (Math.imul(rowOfs(g, y), g.d(0x12a970)) + colOfs(g, x)) >>> 0;
const area = (g) => Math.imul(g.d(0x12a970), g.d(0x12a974)) >>> 0;

// REP MOVSB (forward byte copy, live addresses)
function movsb(m, dst, src, n) {
  if (dst <= src || dst >= src + n) { m.copy(dst, src, n); return; }
  for (let i = 0; i < n; i++) m.w8(dst + i, m.u8(src + i));
}

// FUN_00035678: clear the radar marker table 0x12a144 (0x82 dwords)
export function fn35678(g) {
  g.m.fill(S(0x12a144), 0x82 * 4, 0xff);
  g.setb(0x12a021, 0);
  g.setb(0x12a022, g.b(0x107363 + 0x23));
}

// FUN_000356a1: clear the building bitmap [0x129f24], list the buildings' bitmap offsets at
// 0x12a024 (pointer to the building record at +0x90)
export function fn356a1(g) {
  const m = g.m;
  m.fill(g.d(0x129f24), (area(g) >>> 2) * 4, 0xff);
  let edi = S(0x12a024);
  let esi = S(0x17c0d8);
  for (let ecx = 0x23; ecx > 0; ecx--, esi += 0x50) {
    if (m.u8(esi + 4) === 0xff) continue;
    m.w32(edi + 0x90, esi);
    m.w32(edi, pixOfs(g, m.u16(esi), m.u16(esi + 2)));
    edi += 4;
  }
  m.w32(edi, 0xffffffff);
}

// FUN_0003581c: build the terrain radar image [0x129f2c] (priority bytes at [0x129f44]) from
// map plane 1, top half downwards and bottom half upwards
export function fn3581c(g) {
  const m = g.m;
  m.fill(g.d(0x129f40), g.b(0xff352) !== 0 ? 0x22f0 : 0x8bc, 0);
  m.fill(g.d(0x129f44), area(g), 0);
  g.setd(0x12f024, g.w(0xf690c) << 4);
  g.setd(0x12f028, g.w(0xf690e) << 4);
  g.setd(0x12f034, 0);
  const prio3 = [0x1e, 0x3e, 0x3f, 0x40, 0x41, 0x20, 0x14, 0x15, 0x3c, 0x3d, 0x1f, 0x1a, 0x2c, 0x10];
  const prio2 = [0x33, 0x07, 0x17, 0x2b];
  do {
    let esi = S(0xfa910);
    let edx;
    if (g.d(0x12f034) === 0) {
      g.setd(0x12f02c, 0x80);
      g.setd(0x12f030, 0x10);
      g.setd(0x12f038, g.w(0xf690e) >>> 1);
      edx = 0;
    } else {
      g.setd(0x12f02c, 0xffffff80);
      g.setd(0x12f030, 0xfffffff0);
      const h = g.w(0xf690e);
      esi = (esi + Math.imul(h - 1, 0x80)) >>> 0;
      g.setd(0x12f038, (h - (h >>> 1) + 1) >>> 0);
      edx = ((h << 4) - 1) >>> 0;
    }
    const ebx = g.d(0x129f44);
    do {
      let ecx = 0;
      const rowStart = esi;
      do {
        const ebp = g.d(0x129f2c);
        const edi = pixOfs(g, ecx, edx);
        let al = m.u8(esi++) & 0x7f;
        let ah;
        if (prio3.includes(al)) ah = 3;
        else if (prio2.includes(al)) ah = 2;
        else ah = 1;
        if (ah === 3) al = 0;
        const p = (ebx + edi) >>> 0;
        if (m.s8(p) < ah) {
          m.w8(p, ah);
          m.w8((ebp + edi) >>> 0, g.b(0x107363 + al));
        }
        ecx = (ecx + 0x10) >>> 0;
      } while (ecx < g.d(0x12f024));
      esi = (rowStart + g.d(0x12f02c)) >>> 0;
      edx = (edx + g.d(0x12f030)) >>> 0;
      g.setd(0x12f038, g.d(0x12f038) - 1);
    } while (g.d(0x12f038) !== 0);
    g.setd(0x12f034, g.d(0x12f034) + 1);
  } while (g.d(0x12f034) !== 2);
  fn36f06(g);
}

// FUN_00036f06: radar markers for the 64 entries at 0x17fbd4 (6 bytes: x, y, ...)
function fn36f06(g) {
  const m = g.m;
  fn35678(g);
  let esi = S(0x17fbd4);
  for (let n = 0x40; n > 0; n--, esi += 6) {
    const cx = m.u16(esi);
    if (cx === 0xffff) continue;
    const dx = m.u16(esi + 2);
    const edi = pixOfs(g, cx, dx);
    let p = S(0x12a144);
    let found = false;
    for (;;) {
      const eax = m.u32(p);
      p += 4;
      if (eax === edi) { found = true; break; }
      if (eax === 0xffffffff) break;
    }
    if (found) continue;
    m.w32(p - 4, edi);
    fn2b70a(g, cx, dx);
    m.w32(p + 0x100, g.d(0xd6a48));
  }
  g.setb(0x12a021, 1);
}

// FUN_0002b70a: first entry of 0x17fbd4 whose point (+4, +8) lies within 8 of (eax, ebx);
// stores it at [0xd6a48]. CF = found.
function fn2b70a(g, eax, ebx) {
  const m = g.m;
  let ebp = S(0x17fbd4);
  g.setd(0xf4140, 0x40);
  const ecx = s32(eax + 8);
  const edx = s32(ebx + 8);
  eax = s32(eax - 8);
  ebx = s32(ebx - 8);
  for (;;) {
    if (m.u16(ebp) !== 0xffff) {
      const si = (m.u16(ebp) + 4) & 0xffff;
      const di = (m.u16(ebp + 2) + 8) & 0xffff;
      // FUN_00028ffd (signed compares)
      if (si >= eax && si <= ecx && di >= ebx && di <= edx) {
        g.setd(0xd6a48, ebp);
        return true;
      }
    }
    ebp += 6;
    g.setd(0xf4140, g.d(0xf4140) - 1);
    if (g.d(0xf4140) === 0) return false;
  }
}

// FUN_00035a02: fill the rectangle (eax,ebx)-(ecx,edx), clipped to [0x12ea02] x [0x12ea06],
// in the bitmap `edi` with the low byte of `esi`
function fillRect(g, eax, ebx, ecx, edx, esi, edi) {
  const w = g.d(0x12ea02);
  const h = g.d(0x12ea06);
  eax = s32(eax); ebx = s32(ebx);
  if (eax < 0) eax = 0;
  if ((ecx >>> 0) >= w) ecx = w - 1;
  if (ebx < 0) ebx = 0;
  if ((edx >>> 0) >= h) edx = h - 1;
  ecx = s32(ecx - eax + 1);
  if (ecx <= 0) return;
  edx = s32(edx - ebx + 1);
  if (edx <= 0) return;
  edi = (edi + eax + Math.imul(ebx, w)) >>> 0;
  const c = esi & 0xff;
  for (; edx !== 0; edx--) {
    g.m.fill(edi, ecx, c);
    edi = (edi + w) >>> 0;
  }
}

const hline = (g, eax, ebx, ecx, esi, edi) => fillRect(g, eax, ebx, ecx, ebx, esi, edi); // FUN_00035a6c
const vline = (g, eax, ebx, edx, esi, edi) => fillRect(g, eax, ebx, eax, edx, esi, edi); // FUN_00035a76

// FUN_00035a9b: rectangle outline, sides on the bitmap border left out
function outlineClip(g, eax, ebx, ecx, edx, esi, edi) {
  const wm = s32(g.d(0x12ea02) - 1);
  const hm = s32(g.d(0x12ea06) - 1);
  if (s32(ebx) > 0) hline(g, eax, ebx, ecx, esi, edi);
  if (s32(eax) > 0) vline(g, eax, ebx, edx, esi, edi);
  if (s32(ecx) < wm) vline(g, ecx, ebx, edx, esi, edi);
  if (s32(edx) < hm) hline(g, eax, edx, ecx, esi, edi);
}

// FUN_00035a80: rectangle outline
function outline(g, eax, ebx, ecx, edx, esi, edi) {
  hline(g, eax, ebx, ecx, esi, edi);
  vline(g, eax, ebx, edx, esi, edi);
  vline(g, ecx, ebx, edx, esi, edi);
  hline(g, eax, edx, ecx, esi, edi);
}

// FUN_00035ae5 / FUN_00035b09 / FUN_00035b2d: map pixel coordinates -> bitmap coordinates
const scaled = (g, fn) => (eax, ebx, ecx, edx, esi, edi) =>
  fn(g, colOfs(g, eax), rowOfs(g, ebx), colOfs(g, ecx), rowOfs(g, edx), esi, edi);

// the CPU-player zone records at 0x17de88 (64 x 0x1e bytes: x0, y0, x1, y1 in cells, +8 owner)
function forZones(g, f) {
  const m = g.m;
  let esi = S(0x17de88);
  for (let n = 0x40; n > 0; n--, esi += 0x1e) {
    if (m.u16(esi) === 0xffff) continue;
    f(m.u16(esi) << 4, m.u16(esi + 2) << 4, m.u16(esi + 4) << 4, m.u16(esi + 6) << 4, m.u8(esi + 8) & 7);
  }
}

// FUN_000368ed: zone map [0x129f30]: filled zones (owner colour, max 4), then outlines
function fn368ed(g) {
  const bmp = g.d(0x129f30);
  g.m.fill(bmp, area(g), 5);
  g.setd(0x12ea02, g.d(0x12a970));
  g.setd(0x12ea06, g.d(0x12a974));
  const fill = scaled(g, fillRect);
  forZones(g, (a, b, c, d, o) => fill(a, b, c, d, o < 4 ? o : 4, g.d(0x129f30)));
  const out = scaled(g, outlineClip);
  forZones(g, (a, b, c, d) => out(a, b, c, d, 5, g.d(0x129f30)));
  g.setd(0x12ea0a, 2);
  fn369be(g);
}

// FUN_000369be: zone outline map [0x129f34]: owner-4 zones first, then the others
function fn369be(g) {
  g.m.fill(g.d(0x129f34), area(g), 5);
  g.setd(0x12ea02, g.d(0x12a970));
  g.setd(0x12ea06, g.d(0x12a974));
  const out = scaled(g, outline);
  forZones(g, (a, b, c, d, o) => { if (o === 4) out(a, b, c, d, o, g.d(0x129f34)); });
  forZones(g, (a, b, c, d, o) => { if (o !== 4) out(a, b, c, d, o, g.d(0x129f34)); });
  g.setd(0x12ea0a, 2);
}

// FUN_00036ae0: copy the two zone maps to their back copies
function fn36ae0(g) {
  const n = area(g);
  movsb(g.m, g.d(0x129f38), g.d(0x129f30), n);
  movsb(g.m, g.d(0x129f3c), g.d(0x129f34), n);
}

// FUN_000368cc (falls through into FUN_000368ed): redraw the zone maps after a territory
// changed owner; [0x12a960] = 0 first copies the maps to their back copies
export function fn368cc(g) {
  if (g.d(0x12a960) === 0) fn36ae0(g);
  g.setd(0x12a960, ((g.d(0x12a960) & 1) | 0x22) >>> 0);
  fn368ed(g);
  fn368ed(g);
}

// FUN_000368b8 (falls through into FUN_000368cc and then into FUN_000368ed)
export function fn368b8(g) {
  fn368ed(g);
  fn36ae0(g);
  g.setd(0x12a960, 0);
  if (g.d(0x12a960) === 0) fn36ae0(g);
  g.setd(0x12a960, ((g.d(0x12a960) & 1) | 0x22) >>> 0);
  fn368ed(g);
  fn368ed(g);
}

// --- buildings ------------------------------------------------------------------------------

// FUN_0008281d: mark the 0x32 records (0x12 bytes) at `edi` free; returns the end
function clearSlots(g, edi) {
  for (let n = 0x32; n > 0; n--) { g.m.w16(edi, 0xffff); edi += 0x12; }
  return edi;
}

// FUN_0009c1c5: the CPU-player zone containing pixel (ax, bx), or null (CF)
function zoneAt(g, ax, bx) {
  const m = g.m;
  ax = (ax & 0xffff) >> 4;
  bx = (bx & 0xffff) >> 4;
  const sw = (v) => (v << 16) >> 16;
  let esi = S(0x17de88);
  for (let cl = 0x40; cl > 0; cl--, esi += 0x1e) {
    if (m.u16(esi) === 0xffff) continue;
    if (ax < m.u16(esi)) continue;
    if (sw(ax) >= m.s16(esi + 4)) continue;
    if (bx < m.u16(esi + 2)) continue;
    if (sw(bx) >= m.s16(esi + 6)) continue;
    return esi;
  }
  return null;
}

// FUN_0003f786: stamp a cols x rows block of terrain bytes from `esi` into map plane 1 at the
// cell of (ax, bx) (bit 7 of the map byte is kept)
export function stampTerrain(g, ax, bx, cl, dl, esi) {
  const m = g.m;
  if (esi !== S(0x1328f8) && esi !== S(0x132a2c) && esi !== S(0x1328e4)) bx = (bx - 0x20) & 0xffff;
  // FUN_0005f36d
  let edi = ((ax & 0xffff) >>> 4) + (bx & 0xfff0) * 8 + S(0xf6910) + 0x4000;
  do {
    const row = edi;
    for (let c = cl; c > 0; c--) {
      const ah = m.u8(edi) & 0x80;
      m.w8(edi++, m.u8(esi++) | ah);
    }
    edi = row + 0x80;
    dl = (dl - 1) & 0xff;
  } while (dl !== 0);
}

// FUN_0008282e + FUN_00082acc: put one animation record into the first free slot at `edi`
function addAnim(g, edi, ax, bx, cx, dx) {
  const m = g.m;
  for (let n = 0x32; ; edi += 0x12) {
    if (m.u16(edi) === 0xffff) break;
    if (--n === 0) return;
  }
  m.w8(edi + 0xe, 0);
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  if (cx & 0x8000) {
    cx = (-cx) & 0xffff;
    m.w8(edi + 0xe, m.u8(edi + 0xe) | 1);
  }
  m.w16(edi + 8, cx);
  m.w16(edi + 0xa, dx);
  m.w8(edi + 0xd, g.w(0xf3e93) & 0xff);
  const al = g.w(0xf3e95) & 0xff;
  m.w8(edi + 0x10, al);
  m.w8(edi + 0xf, al);
  m.w8(edi + 0xc, 0);
}

// FUN_00082a54: the animation list at `esi` (10-byte entries, -1 ends) placed at (ax, bx),
// frame counts scaled by `cx`, into the record block `edi`
function addAnimList(g, ax, bx, cx, esi, edi) {
  const m = g.m;
  g.setw(0x13c7a8, ax);
  g.setw(0x13c7aa, bx);
  g.setw(0x13c7ac, cx);
  g.setd(0x13c7ae, edi);
  for (;;) {
    let a = m.u16(esi);
    esi += 2;
    if (a === 0xffff) return;
    let b = (m.u16(esi) - 0x20) & 0xffff;
    a = (a + g.w(0x13c7a8)) & 0xffff;
    b = (b + g.w(0x13c7aa)) & 0xffff;
    const c = m.u16(esi + 2);
    let d = m.u16(esi + 4);
    if (d !== 0xfffe) d = Math.imul(d, g.w(0x13c7ac)) & 0xffff;
    g.setw(0xf3e93, m.u16(esi + 6));
    g.setw(0xf3e95, m.u16(esi + 8));
    addAnim(g, g.d(0x13c7ae), a, b, c, d);
    esi += 0xa;
  }
}

// FUN_00040ff3 / FUN_00040b4e: building type set-up with terrain stamp and animations
function buildingStamp(g, ebp, esi, rnd, pattern, anims) {
  const m = g.m;
  m.w8(ebp + 5, 8);
  if (!rnd) {
    m.w8(ebp + 0xa, 0);
    m.w8(ebp + 6, m.u8(ebp + 6) & 0xdf);
  }
  m.w32(ebp + 0x22, 0);
  if (rnd) {
    m.w8(ebp + 0x10, 0);
    m.w8(ebp + 0x3b, randAlt(g) & 0xff);
  }
  stampTerrain(g, m.u16(ebp), (m.u16(ebp + 2) + 0x20) & 0xffff, m.u8(esi + 0x30), m.u8(esi + 0x31), S(pattern));
  const cx = Math.floor(m.u16(ebp + 0x1a) / 5) & 0xffff;
  addAnimList(g, m.u16(ebp), m.u16(ebp + 2), cx, S(anims), m.u32(ebp + 0x16));
}

// FUN_0004104e
function fn4104e(g, ebp) {
  const m = g.m;
  m.w8(ebp + 5, 8);
  m.w32(ebp + 0x22, 0);
  m.w8(ebp + 0x10, 0);
  m.w8(ebp + 0x3b, randAlt(g) & 0xff);
  // FUN_00041cd1: [EBP+0x1e] is still -1 here, so the owner byte is read from linear address 7
  // (real-mode IVT) -- an original quirk; 0 in the reference setup
  const owner = m.u8((m.u32(ebp + 0x1e) + 8) >>> 0) & 3;
  const src = [0xf3d2f, 0xf3d2b, 0xf3d33, 0xf3d37][owner];
  m.w16(ebp + 0x1c, g.w(src));
  m.w16(ebp + 0x1a, g.w(src + 2));
}

// FUN_00041d9e (building type 1): as FUN_00040ff3 without the random byte
function fn41d9e(g, ebp, esi) {
  const m = g.m;
  m.w8(ebp + 5, 8);
  m.w32(ebp + 0x22, 0);
  stampTerrain(g, m.u16(ebp), (m.u16(ebp + 2) + 0x20) & 0xffff, m.u8(esi + 0x30), m.u8(esi + 0x31), S(0x13292c));
  const cx = Math.floor(m.u16(ebp + 0x1a) / 5) & 0xffff;
  addAnimList(g, m.u16(ebp), m.u16(ebp + 2), cx, S(0x132e2e), m.u32(ebp + 0x16));
}

// FUN_0004039f (building type 0): stamp 0x1328e4 (FUN_0003f786 does not subtract 0x20 for it, the
// caller does not add it), [EBP+0x11] = (rand & 0x33) + 0x88 from the main RNG
function fn4039f(g, ebp, esi) {
  const m = g.m;
  m.w8(ebp + 5, 8);
  m.w8(ebp + 0x41, 5);
  m.w32(ebp + 0x22, 0);
  stampTerrain(g, m.u16(ebp), m.u16(ebp + 2), m.u8(esi + 0x30), m.u8(esi + 0x31), S(0x1328e4));
  m.w8(ebp + 0x11, ((rand(g, 0x403cd) & 0x33) + 0x88) & 0xff);
  const cx = Math.floor(m.u16(ebp + 0x1a) / 5) & 0xffff;
  addAnimList(g, m.u16(ebp), m.u16(ebp + 2), cx, S(0x132d00), m.u32(ebp + 0x16));
}

export const BUILDING_INIT = {
  0x40ff3: (g, ebp, esi) => buildingStamp(g, ebp, esi, true, 0x132918, 0x132a74),
  0x40b4e: (g, ebp, esi) => buildingStamp(g, ebp, esi, false, 0x13290c, 0x132c0e),
  0x4104e: (g, ebp) => fn4104e(g, ebp),
  0x41d9e: fn41d9e,
  0x4039f: fn4039f,
  0x69ae2: () => {}, // types 3, 5, 6: RET
  0x42611: () => {}, // type 7: RET
};

// FUN_0003f612: initialise the 0x23 building records at 0x17c0d8 (0x50 bytes) and their
// animation record blocks (0x384 bytes each from 0x1703c8)
export function fn3f612(g) {
  const m = g.m;
  let edi = S(0x1703c8);
  g.setd(0xf3f80, edi);
  for (let n = 0x23; n > 0; n--) edi = clearSlots(g, edi);
  let ebp = S(0x17c0d8);
  for (let cx = 0x23; cx > 0; cx--, ebp += 0x50) {
    const type = m.u8(ebp + 4);
    if (type === 0xff) continue;
    m.w32(ebp + 0x1e, 0xffffffff);
    const esi = S(0xd6120) + ((type * 0x4a) & 0xffff);
    m.w16(ebp + 0x1c, m.u16(ebp + 0x1a));
    m.w16(ebp + 8, 0xffff);
    m.w8(ebp + 0x38, m.u8(esi + 0x47));
    for (const o of [0x11, 0x12, 0x13, 0x14, 0x15, 0xa]) m.w8(ebp + o, 0);
    m.w8(ebp + 0x33, 2);
    m.w8(ebp + 7, 0xff);
    m.w16(ebp + 0x39, 0);
    m.w16(ebp + 0x34, 0);
    m.w32(ebp + 0x4b, 0xffffffff);
    m.w8(ebp + 0x4f, 0xff);
    m.w8(ebp + 6, m.u8(ebp + 6) & 0xe0);
    m.w32(ebp + 0x26, 0);
    m.w32(ebp + 0x2a, 0);
    m.w8(ebp + 0x41, 0);
    m.w8(ebp + 0x37, 0);
    const ax = m.u16(ebp + 0x49);
    let edx = 0xffffffff;
    if (ax !== 0xffff) edx = Math.imul(Math.imul(ax, 0x11) & 0xffff, 0x64) >>> 0;
    m.w32(ebp + 0x45, edx);
    // FUN_0003eb68: next animation block
    const blk = g.d(0xf3f80);
    g.setd(0xf3f80, blk + 0x384);
    m.w32(ebp + 0x16, blk);
    m.w32(ebp + 0x3c, blk);
    const target = m.u32(esi + 0x36) - S(0);
    const f = BUILDING_INIT[target];
    if (!f) { g.unsupported(0x3f6ff, `building init CALL [ESI+0x36] -> 0x${target.toString(16)}`); return; }
    f(g, ebp, esi);
    // FUN_0003f745
    const z = zoneAt(g, m.u16(ebp), m.u16(ebp + 2));
    if (z !== null) m.w32(ebp + 0x1e, z);
  }
}
