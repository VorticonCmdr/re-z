// Units of kind 0x24 (+0x30; the jungle and city levels) in their state 0x3b (FUN_0002515f):
// a vehicle (FUN_00057466 in state 9) with an overlay of sprite parts drawn from the frame
// tables 0x11ded8 / 0x11def4 while +0x83 runs, and the trip counter +0x96 with its record
// +0x28 (a box record of 0xff3d4 when +0x87 bit 6, else an object). The map-position part is
// in src/game/units.js (0x77cc6). Static addresses in comments; untranslated branches stop
// with g.unsupported.
import { S } from '../memory.js';
import { randAlt } from '../core.js';
import { vehicleUpdate } from './vehicles.js';
import { advancePath } from './movement.js';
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
    g.unsupported(0x2549b, 'unit kind 0x24 reached the end of its trip (0x2549b: FUN_00025954, FUN_0002ae01)');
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
  g.unsupported(0x252fa, 'unit kind 0x24 loads at its record (0x252fa)');
}
