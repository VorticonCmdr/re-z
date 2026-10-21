// The drag box (selection rectangle): a press on open ground without a selection opens it
// (0x6862a: [0xff37c] = 1, corners 0xf41d4..0xf41e0 in view coordinates); while the button is
// held the click handler moves its end (FUN_00068881) and check_drag_box 0x68899 clamps it to
// the view; the release selects the squads in it (FUN_000688ee, src/game/subsys/orders.js
// dragSelect). draw_drag_box 0x68a38 draws the dotted rectangle (src/game/subsys/polyline.js)
// and the lock brackets of the squads inside. Shared by the simulation and the renderer
// (src/render/selection.js): the callbacks draw.
import { S } from '../memory.js';
import { polyline } from './polyline.js';

const s32 = (v) => v | 0;

// FUN_00068b98: the squads (group records 0x1857a4, 0xf0 x 0x48) of the local team whose
// leader +0x13 (not boarded, not type 0x24, not +0x87 bit 4) is inside the box (map
// coordinates 0xf4138..0xf4144); list of records at 0x1eed5c, count [0x1ef16f]
export function unitsInBox(g) {
  const m = g.m;
  let eax = s32(g.d(0xf41d4) + g.d(0xf3f60));
  let ebx = s32(g.d(0xf41d8) + g.d(0xf3f64));
  let ecx = s32(g.d(0xf41dc) + g.d(0xf3f60));
  let edx = s32(g.d(0xf41e0) + g.d(0xf3f64));
  if (eax > ecx) [eax, ecx] = [ecx, eax];
  if (ebx > edx) [ebx, edx] = [edx, ebx];
  g.setd(0xf4138, eax >>> 0);
  g.setd(0xf413c, ebx >>> 0);
  g.setd(0xf4140, ecx >>> 0);
  g.setd(0xf4144, edx >>> 0);
  let esi = S(0x1857a4);
  let edi = S(0x1eed5c);
  g.setb(0x1ef16f, 0);
  for (let n = 0; n < 0xf0; n++, esi += 0x48) {
    if (m.u8(esi + 0x13) === 0xff) continue;
    if (m.u8(esi + 0x12) === 0) continue;
    const ebp = S(0x162e54) + ((0xb8 * m.u8(esi + 0x13)) & 0xffff);
    if (m.u8(ebp + 0x79) === 2) continue;
    if (m.u8(ebp + 0x30) === 0x24) continue;
    if (m.u8(ebp + 0x87) & 0x10) continue;
    if (g.b(0xff371) === 0 && (m.u8(ebp + 0x31) & 3) !== g.b(0xfe91d)) continue;
    let x = m.u16(ebp + 0x2c) + 8;
    let y = m.u16(ebp + 0x2e) + 8;
    if (m.u8(ebp + 0x30) !== 0xff) {
      x += 4;
      y += 4;
      if (m.u8(ebp + 0x79) === 1) { x += 4; y += 4; }
    }
    if (x < s32(g.d(0xf4138)) || x > s32(g.d(0xf4140))) continue;
    if (y < s32(g.d(0xf413c)) || y > s32(g.d(0xf4144))) continue;
    m.w32(edi, esi);
    edi += 4;
    g.setb(0x1ef16f, g.b(0x1ef16f) + 1);
  }
}

// FUN_00068a38 draw_drag_box: `dot(x, y, dl)` the 2x2 dots of the rectangle, `lock(ebp)` the
// brackets (FUN_0005ec72) of each squad leader in the box (FUN_00068acb)
export function drawDragBox(g, dot, lock) {
  const m = g.m;
  if (g.b(0xff37c) === 0) return;
  const colour = ((g.b(0xfe91d) << 4) + 0x15) & 0xff;
  let eax = s32(g.d(0xf41d4)), ebx = s32(g.d(0xf41d8)), ecx = s32(g.d(0xf41dc)), edx = s32(g.d(0xf41e0));
  if (eax > ecx) [eax, ecx] = [ecx, eax];
  if (ebx > edx) [ebx, edx] = [edx, ebx];
  eax = (eax + g.d(0xf3f60)) >>> 0;
  ebx = (ebx + g.d(0xf3f64)) >>> 0;
  ecx = (ecx + g.d(0xf3f60)) >>> 0;
  edx = (edx + g.d(0xf3f64)) >>> 0;
  const edi = S(0x1a4208);
  [eax, ebx, ecx, ebx, ecx, edx, eax, edx, eax, ebx, 0xffffffff, 0xffffffff].forEach((v, i) => m.w32(edi + i * 4, v));
  polyline(g, edi, colour, dot);
  unitsInBox(g);
  for (let i = 0, esi = S(0x1eed5c); i < g.b(0x1ef16f); i++, esi += 4) {
    const rec = m.u32(esi);
    lock(S(0x162e54) + ((0xb8 * m.u8(rec + 0x13)) & 0xffff));
  }
}
