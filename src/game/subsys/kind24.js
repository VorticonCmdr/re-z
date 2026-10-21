// Units of kind 0x24 (+0x30; the jungle and city levels) in their state 0x3b (FUN_0002515f):
// a vehicle (FUN_00057466 in state 9) with an overlay of sprite parts drawn from the frame
// tables 0x11ded8 / 0x11def4 while +0x83 runs, and the trip counter +0x96 with its record
// +0x28 (a box record of 0xff3d4 when +0x87 bit 6, else an object). The map-position part is
// in src/game/units.js (0x77cc6). Static addresses in comments; untranslated branches stop
// with g.unsupported.
import { S } from '../memory.js';
import { randAlt, rand } from '../core.js';
import { setGroupOrderWord } from '../spawn.js';
import { vehicleUpdate } from './vehicles.js';
import { advancePath, newWaypoint, followPath } from './movement.js';
import { addSprite } from './misc2.js';
import { nearView, playSample } from './sound.js';

// FUN_000256c0: the overlay of frame cx (+0x83 & 0x3f) at (ax, bx) = +0x8e / +0x90: the parts
// of each frame table of the list (0x11ded8, or [0x11def4 + 4 * +0xab] with +0x87 bit 6;
// ended by -1) go into the sprite list when inside the view (images 0x1722 / 0x1724 plus the
// nibbles of dl = +0x92, 0x172a / 0x172c swapped with [0x11dea6] bit 6), each one with a sample
// 0xc when near the view (FUN_00082d00 of the view coordinates). CF (true) when the last
// part's word +6 is -1 (and then, near the view: [0xff35d] = 6, [0x11d732] = its screen x).
function overlay(g, ebp, ax, bx, cx, dl, box) {
  const m = g.m;
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  g.setw(0xf3e97, cx);
  g.setb(0x11dea4, dl & 0xf);
  g.setb(0x11dea5, (dl >> 4) & 0xf);
  g.setw(0xf3e99, 0);
  const ecx = cx & 0xff;
  let esi = box ? m.u32(S(0x11def4) + m.u8(ebp + 0xab) * 4) : S(0x11ded8);
  for (;; esi += 4) {
    const edi = m.u32(esi);
    if (edi === 0xffffffff) break;
    const e = edi + ecx * 8;
    g.setw(0xf3e99, m.u16(e + 6));
    let x = m.u16(e), y = m.u16(e + 2), img = m.u16(e + 4);
    if (img === 0x1722) img = (img + g.b(0x11dea5)) & 0xffff;
    else if (img === 0x1724) img = (img + g.b(0x11dea4)) & 0xffff;
    if (g.b(0x11dea6) & 0x40) {
      if (img === 0x172a) img = 0x172c;
      else if (img === 0x172c) img = 0x172a;
    }
    x = (x + g.w(0xf3e93) - g.w(0xf3f60)) & 0xffff;
    y = (y + g.w(0xf3e95) - g.w(0xf3f64)) & 0xffff;
    const sx = (x << 16) >> 16, sy = (y << 16) >> 16;
    if (sx < 0 || sy < 0 || sx >= g.sw(0xf4104) || sy >= g.sw(0xf4108)) continue;
    addSprite(g, x, y, img, m.u16(ebp + 0x62) & 3); // FUN_0007b882 (PUSHAD around it)
    if (!nearView(g, x, y)) continue; // FUN_00082d00
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0xc) & 0xff); // FUN_00022780
  }
  if (g.w(0xf3e99) !== 0xffff) return false;
  if (nearView(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e))) {
    g.setb(0xff35d, 6);
    g.setw(0x11d732, g.w(0x13c96e));
  }
  return true;
}

// FUN_0002515f: state 0x3b
export function stateKind24(g, ebp) {
  const m = g.m;
  g.setd(0x11dea0, ebp);
  const c83 = m.u8(ebp + 0x83);
  if (c83 !== 0xff && c83 !== 0xfe) {
    g.setb(0x11dea6, c83);
    const cf = overlay(g, ebp, m.u16(ebp + 0x8e), m.u16(ebp + 0x90), c83 & 0x3f, m.u8(ebp + 0x92),
      (m.u8(ebp + 0x87) & 0x40) !== 0);
    if (m.u8(ebp + 0x83) & 0x40) {
      if (g.b(0xfe91b) === 0) {
        let al = ((m.u8(ebp + 0x83) & 0x3f) - 1) & 0xff;
        if (al === 0xff) al = 0xfe;
        m.w8(ebp + 0x83, al | 0x40);
      }
    } else if (!cf) m.w8(ebp + 0x83, (m.u8(ebp + 0x83) + 1) & 0xff);
  }
  // 0x251ea: the nibbles of +0x92 (secondary RNG)
  let bl = m.u8(ebp + 0x92) & 0xf;
  let bh = m.u8(ebp + 0x92) >> 4; // MOV BH,BL; SHR BH,4 (not shifted back when kept)
  if ((randAlt(g) & 0x3f) >= 4) bh = (((bh + 1) & 1) << 4) & 0xff;
  if (g.b(0xfe92e) === 0) {
    if (bl >= 4) bl = 0;
    else {
      bl = (bl + 1) & 7;
      if (bl === 3) { if ((randAlt(g) & 7) !== 0) bl = 1; }
      else if (bl > 3) { if (randAlt(g) & 1) bl = 5; }
    }
  }
  m.w8(ebp + 0x92, bl | bh);
  m.w8(ebp + 0x35, 9);
  vehicleUpdate(g, ebp); // FUN_00057466
  m.w8(m.u32(ebp + 8) + 0x15, (m.u8(ebp + 0x39) + 4) & 7);
  m.w8(ebp + 0x35, 0x3b);
  const c96 = m.u8(ebp + 0x96);
  if (c96 === 0xfe) {
    if (advancePath(g, ebp).al !== 0) return; // FUN_0007a395
    tripEnd(g, ebp); // 0x2549b
    return;
  }
  if (c96 !== 0xff && c96 !== 0) {
    if (!(c96 & 0x40)) {
      const v = (c96 + 1) & 0xff;
      m.w8(ebp + 0x96, v === 7 ? v | 0x40 : v);
    } else {
      const al = ((c96 & 0x3f) - 1) & 0xff;
      m.w8(ebp + 0x96, al !== 0 ? al | 0x40 : 1);
    }
  }
  const v96 = m.u8(ebp + 0x96);
  if (v96 === 0xff || v96 === 0) return;
  if (m.u32(ebp + 0x28) === 0) return;
  tripStep(g, ebp, m.u32(ebp + 0x28)); // 0x252fa
}

// 0x25663: the trip is over: +0x96 = 0, the group's move order is complete
function tripDone(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x96, 0);
  const ebx = g.d(0xf3f84);
  m.w8(ebp + 0xb1, m.u8(ebp + 0xb1) & 0xfe);
  m.w8(ebx + 0x3a, 0);
  setGroupOrderWord(g, ebp); // FUN_00069da3
}

// 0x253d0 / 0x2547e: a single waypoint (ax, bx), then the unit heads there (trip counter 0xfe)
function tripGo(g, ebp, ax, bx) {
  const m = g.m;
  if (newWaypoint(g, ebp, ax & 0xffff, bx & 0xffff, true)) { tripDone(g, ebp); return; } // FUN_000607b9
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) | 2);
  if (followPath(g, ebp)) { tripDone(g, ebp); return; } // FUN_0007a2d3
  const rec = m.u32(ebp + 8);
  m.w8(rec + 0x17, (m.u8(rec + 0x17) | 1) & 0xfd);
  m.w8(ebp + 0x96, 0xfe);
}

// 0x252fa: the unit's loading / unloading progress at its record EDI (+0x28): the record's
// progress word (+8 of a box, +0x39 of an object) grows by the vehicle's speed byte >> 4; when
// full the unit drives to the loading spot (box: by the side +0xab of the box, with the
// quirks of the original's register reuse: only one coordinate comes from the box; object:
// from the building type's door offsets). An object record also releases its slots (0x25682)
// every +0x84 passes.
function tripStep(g, ebp, edi) {
  const m = g.m;
  const ax0 = m.u8(m.u32(ebp + 8) + 6) >> 4;
  if (m.u8(ebp + 0x87) & 0x40) {
    m.w16(edi + 8, m.u16(edi + 8) + ax0);
    if (m.u16(edi + 8) < m.u16(edi + 0xa)) return;
    g.setd(0xf4154, edi);
    const side = m.u8(ebp + 0xab);
    const w = (a) => m.u16(a);
    const by = (m.u16(ebp + 0x2e) + 8) & 0xffff;
    let ax;
    let bx;
    if (side === 2) { ax = (m.u16(ebp + 0x2c) + 8) & 0xffff; bx = (w(edi + 2) - 0x30) & 0xffff; } else if (side === 0) {
      ax = (m.u16(ebp + 0x2c) + 8) & 0xffff; bx = (w(edi + 6) + w(edi + 2) + 0x10) & 0xffff;
    } else if (side === 3) { ax = (w(edi + 4) + w(edi) + 0x30) & 0xffff; bx = by; } else { ax = (w(edi) - 0x30) & 0xffff; bx = by; }
    tripGo(g, ebp, ax, bx);
    return;
  }
  m.w16(edi + 0x39, m.u16(edi + 0x39) + ax0);
  m.w8(ebp + 0x7f, m.u8(ebp + 0x7f) - 1);
  if (m.u8(ebp + 0x7f) === 0) {
    m.w8(ebp + 0x7f, m.u8(ebp + 0x84));
    const rec = m.u32(edi + 0x16);
    releaseSlots(g, rec);
    releaseSlots(g, rec);
  }
  if (m.u16(edi + 0x39) < m.u16(edi + 0x1a)) return;
  const t = S(0xd6120) + m.u8(edi + 4) * 0x4a;
  const bx = ((m.u8(t + 0x31) << 4) + m.u16(edi + 2)) & 0xffff;
  tripGo(g, ebp, (m.u16(ebp + 0x2c) + 8) & 0xffff, (bx + 0x10) & 0xffff);
  // note: AX = (+0x2c) + 8 only; the door x offset is overwritten in the original (MOV AX,[EBP+0x2c])
}

// FUN_00025682: the first of up to 0x32 records of 0x12 bytes (ended by word 0xffff) with +0xe
// bit 1 set, bit 2 clear and word +0xa = -2 gets bit 2
export function releaseSlots(g, edi) {
  const m = g.m;
  for (let n = 0x32; n > 0; n--, edi += 0x12) {
    if (m.u16(edi) === 0xffff) return;
    const f = m.u8(edi + 0xe);
    if (!(f & 4) && (f & 2) && m.u16(edi + 0xa) === 0xfffe) { m.w8(edi + 0xe, f | 4); return; }
  }
}

// FUN_00025954: the first free 0x18-byte record of 0x1c4104 (ESI), or null (CF)
export function freeShwing(g) {
  for (let i = 0; i < 0x40; i++) {
    const e = S(0x1c4104) + 0x18 * i;
    if (g.m.u32(e) === 0) return e;
  }
  return null;
}

// FUN_0002ae01 (ESI = a box record at 0xff3d4, AX/BX its position): the box's map cells become
// bridge cells (0x2b at the ends, 0x17 or 0x07 between: 0x07 at the first and last column /
// row), the box's saved animation words (+0x138..) are copied into the sprite part record
// [ESI+0x15], and the router rebuild is requested
function boxCells(g, ax, bx, esi) {
  const m = g.m;
  g.setd(0xf4138, esi);
  const mark = (p, v) => m.w8(p, (m.u8(p) & 0x80) | v);
  let ebx = (S(0xfa910) + ((((bx & 0xfff0) << 3) + (ax >> 4)) & 0xffff)) >>> 0;
  if (m.u16(esi + 0xc) === 0) {
    ebx--;
    const n = (m.u16(esi + 4) >>> 4) & 0xffffffff;
    let cl = n & 0xff;
    const dl = cl;
    while (cl !== 0) {
      const edge = cl === dl || cl === 1;
      const mid = edge ? 7 : 0x17;
      mark(ebx, 0x2b); ebx += 0x80; mark(ebx, mid); ebx += 0x80; mark(ebx, mid); ebx += 0x80; mark(ebx, 0x2b);
      ebx = ebx - 0x180 + 1;
      cl = (cl - 1) & 0xff;
    }
  } else {
    let cl = (m.u16(esi + 6) >>> 4) & 0xff;
    const dl = cl;
    while (cl !== 0) {
      const edge = cl === dl || cl === 1;
      const mid = edge ? 7 : 0x17;
      mark(ebx, 0x2b); ebx++; mark(ebx, mid); ebx++; mark(ebx, mid); ebx++; mark(ebx, 0x2b);
      ebx += 0x7d;
      cl = (cl - 1) & 0xff;
    }
  }
  g.m.w32(S(0x67193), S(0x2af06));
  const edi = m.u32(esi + 0x15);
  if (edi !== 0xffffffff) {
    m.w16(edi, m.u16(esi + 0x138));
    m.w16(edi + 2, m.u16(esi + 0x13a));
    m.w16(edi + 4, m.u16(esi + 0x13c));
    m.w16(edi + 6, m.u16(esi + 0x13e));
    m.w32(S(0x67193), S(0x2b023));
  }
  g.setb(0x1f21bc, 1);
}

// 0x2549b: the end of the trip: +0x83 = 0xff, +0x92 = 0; a vehicle at an object (+0x28) starts
// the object's sprite part record (FUN_00025954); at a box it lays the bridge cells
// (FUN_0002ae01) and one sprite part record per 16 pixels (images of the table 0x10caf0 /
// 0x10cae0, [0xf3e93] = a main RNG draw, then stepping & 3). No free record: done.
function tripEnd(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x83, 0xff);
  m.w8(ebp + 0x92, 0);
  const edi = m.u32(ebp + 0x28);
  if (!(m.u8(ebp + 0x87) & 0x40)) {
    const esi = freeShwing(g);
    if (esi === null) { tripDone(g, ebp); return; }
    m.w32(esi + 4, edi);
    const ax = m.u16(edi);
    const bx = m.u16(edi + 2);
    const anim = m.u32(edi + 0x2e);
    m.w16(esi + 8, ax);
    m.w16(esi + 0xa, bx);
    m.w32(esi, anim);
    m.w8(esi + 0xc, m.u8(anim + 0xb));
    m.w32(esi + 0x10, g.d(0x11dea0));
    m.w16(anim + 0x14, 0);
    tripDone(g, ebp);
    return;
  }
  const horiz = m.u16(edi + 0xc) === 0;
  let ax = m.u16(edi);
  let bx = m.u16(edi + 2);
  let ecx;
  if (horiz) {
    ecx = ((m.u16(edi + 4) >>> 4) - 2) >>> 0;
    ax = (ax + 0x10) & 0xffff;
    boxCells(g, ax, bx, edi);
  } else {
    ecx = ((m.u16(edi + 6) >>> 4) - 2) >>> 0;
    boxCells(g, ax, bx, edi);
    bx = (bx + 0x10) & 0xffff; // the parts start one row down (BX + 0x10, undone only for the cells)
  }
  m.w8(edi + 0x10, 0);
  g.setw(0xf3e93, rand(g, horiz ? 0x25537 : 0x255ea) & 0xffff);
  const tbl = horiz ? 0x10caf0 : 0x10cae0;
  const pic = horiz ? 0x11dea8 : 0x11deb0;
  for (;;) {
    const esi = freeShwing(g);
    if (esi === null) break;
    g.setw(0xf3e93, (g.w(0xf3e93) + 1) & 3);
    const img = m.u32(S(tbl) + 4 * g.w(0xf3e93));
    m.w16(img, m.u16(img) | 0x80);
    m.w16(esi + 8, ax);
    m.w16(esi + 0xa, bx);
    m.w32(esi, img);
    m.w32(esi + 4, edi);
    m.w8(esi + 0xc, m.u8(img + 0xb));
    m.w32(esi + 0x10, g.d(0x11dea0));
    m.w8(edi + 0x10, m.u8(edi + 0x10) + 1);
    m.w16(esi + 0x14, m.u16(S(pic) + 2 * g.w(0xf3e93)));
    if (horiz) ax = (ax + 0x10) & 0xffff; else bx = (bx + 0x10) & 0xffff;
    ecx = (ecx - 1) >>> 0;
    if (ecx === 0) break;
  }
  tripDone(g, ebp);
}
