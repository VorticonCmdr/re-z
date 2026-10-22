// Main-loop pointer and selection HUD subsystems: state effects (static addresses in
// comments); drawing state through Draw (src/game/subsys/draw.js).
import { S } from '../memory.js';
import { register, IMPL } from '../pass.js';
import { polyline, line as polyLine } from './polyline.js';
import { Draw, s16, digits69d5a, text44211 } from './draw.js';
import { groupSum78d2a, putPixel } from './control.js';
import { drawDragBox as dragBoxCore } from './dragbox.js';
import { markerNear } from './walk.js';
import { targetBlocked, nearOwnFort, mapCursor, fortGate } from './orders.js';
import { enemyBuildingAt } from './attackclick.js';
import { markedBox } from './attackorder.js';
import { terrainClass, objectBox, boxRecordPlain, targetUnit } from './ordercheck.js';
import { beyondRange as beyondRangeEngage, nearestMember } from './engage.js';
import { buildingAt as buildingAtUS } from './unitsprites.js';
import { planRoute } from './route.js';

// ---- selection / pointer HUD ----------------------------------------------------------
// The paths below run only with a selection, a pointed unit/object, a drag box, a held
// object or a debug display. Their entry conditions and the state written before the first
// untranslated step are reproduced; the rest is gated.

// FUN_00067d72: pointer (screen) in AX/BX; 0xfe97b selects the alternative position
function pointerScreen(g) {
  if (g.b(0xfe97b) !== 0) return [g.w(0xf3d51), g.w(0xf3d53)];
  return [g.w(0xf3cdb), g.w(0xf3cdd)];
}

// FUN_000291d1: object under the map point (AX, BX): [record, type] or null; clears 0x11d769
function objectAt(g, ax, bx) {
  const m = g.m;
  ax &= 0xffff;
  bx &= 0xffff;
  let esi = S(0x1b188c);
  for (let n = 0xc8; n > 0; n--, esi += 0x28) {
    if (m.u16(esi) === 0xffff) continue;
    if (g.b(0x11d6f0) === 0 && (m.u8(esi + 0xd) & 0x50) === 0) continue;
    if (s16(ax) < m.s16(esi) || s16(bx) < m.s16(esi + 2)) continue;
    const edi = m.u32(esi + 4);
    let edx;
    if (g.b(0x11d769) === 0) edx = (((m.u8(edi + 0x12) + 1) & 3) << 3) & 0xff;
    else edx = m.u8(edi + 0x14);
    if (s16((ax - edx) & 0xffff) > m.s16(esi)) continue;
    if (s16((bx - edx) & 0xffff) > m.s16(esi + 2)) continue;
    g.setb(0x11d769, 0);
    return [esi, edi];
  }
  g.setb(0x11d769, 0);
  return null;
}

// FUN_00078db3: unit under the pointer (live record) or null; [0xf404c] = 0x13b65c (the
// per-type box offsets, via 0x1394e8; applied by 0x78f25)
function unitAtPointer(g) {
  const m = g.m;
  g.setd(0xf404c, S(0x13b65c));
  let [ax, bx] = pointerScreen(g);
  if (s16(ax) >= s16(g.w(0xf4104))) return null;
  ax = (ax + g.w(0xf3f60)) & 0xffff;
  bx = (bx + g.w(0xf3f64)) & 0xffff;
  const si0 = (ax - 2) & 0xffff;
  const di0 = (bx - 2) & 0xffff;
  const ax0 = (ax - 0xe) & 0xffff;
  const bx0 = (bx - 0xe) & 0xffff;
  let ebp = S(0x162e54);
  for (let n = 0xf0; n > 0; n--, ebp += 0xb8) {
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    if (m.u8(ebp + 0x35) === 0x12) continue;
    if (m.u8(ebp + 0x87) & 0x10) continue;
    let a = ax0, b = bx0, s = si0, d = di0;
    if (m.u8(ebp + 0x30) !== 0xff) {
      const t = (g.d(0xf404c) + ((m.u8(S(0x1394e8) + m.u8(ebp + 0x30)) << 2) & 0xff)) >>> 0;
      a = (a + m.s8(t)) & 0xffff;
      b = (b + m.s8(t + 1)) & 0xffff;
      s = (s + m.s8(t + 2)) & 0xffff;
      d = (d + m.s8(t + 3)) & 0xffff;
    }
    const ux = m.s16(ebp + 0x2c);
    const uy = m.s16(ebp + 0x2e);
    if (s16(a) > ux || s16(s) < ux || s16(b) > uy || s16(d) < uy) continue;
    return ebp;
  }
  return null;
}

// FUN_000192e2 draw_cursor_type: pointer shape and pointed unit/object (0x1dfc89, 0x1dfc8d,
// 0x1dfc91/95), pointer positions 0xf3e9b/0x11d6ec (screen) and 0x11d6f7/0x11d6e8 (map).
// Translated: no pointed unit, no selection -> the plain arrow (0x19caf); the banner hit test.
export function drawCursorType(g) {
  if (g.b(0x1cd2f6) !== 0) {
    g.setb(0x10d361, 1);
    return;
  }
  g.setd(0xf41ec, 0xffffffff);
  g.setd(0xf41f0, 0xffffffff);
  const [sx, sy] = pointerScreen(g);
  g.setw(0xf3e9b, sx);
  g.setw(0xf3e9d, sy);
  g.setw(0x11d6ec, sx);
  g.setw(0x11d6ee, sy);
  g.setd(0x11d6f7, (sx + g.w(0xf3f60)) & 0xffff);
  g.setd(0x11d6fb, (sy + g.w(0xf3f64)) & 0xffff);
  const arrow = () => {
    g.setb(0xfe974, 1);
    g.setw(0xf3d5d, 0);
    g.setw(0xf3db7, 0);
    g.setw(0xf3d5f, 0);
    g.setw(0xf3d61, 0);
  };
  if (g.d(0x11eab8) !== 0) {
    const svga = g.b(0xff352) !== 0;
    g.setw(0x11ed8b, svga ? 0xe0 : 0x40);
    g.setw(0x11ed8d, svga ? 0x188 : 0xe8);
    g.setw(0x11ed8f, 8);
    g.setw(0x11ed91, 0x11);
    const ax = s16(g.w(0x11d6ec));
    const bx = s16(g.w(0x11d6ee));
    if (!(ax < g.sw(0x11ed8b) || ax > g.sw(0x11ed8d) || bx < g.sw(0x11ed8f) || bx > g.sw(0x11ed91))) {
      arrow();
      return;
    }
  }
  if (s16(g.w(0xf3e9b)) >= s16(g.w(0xf4104)) || s16(g.w(0xf3e9d)) >= s16(g.w(0xf4108))) {
    arrow();
    return;
  }
  g.setd(0x1dfc91, 0);
  const mx = (g.w(0xf3e9b) + g.w(0xf3f60)) & 0xffff;
  const my = (g.w(0xf3e9d) + g.w(0xf3f64)) & 0xffff;
  g.setw(0x11d6e8, mx);
  g.setw(0x11d6ea, my);
  const hit = objectAt(g, mx, my);
  if (hit && g.m.u16(hit[1]) !== 0x145f) {
    g.setd(0x1dfc91, hit[0]);
    g.setb(0x1dfc95, 0x32);
  }
  g.setd(0x1dfc89, 0);
  g.setd(0x1dfc8d, 0);
  const ebp = unitAtPointer(g);
  if (ebp !== null) {
    const m = g.m;
    g.setd(0x1dfc89, ebp);
    if (m.u8(ebp + 0xa5) === 0 && !(m.u8(ebp + 0x67) & 0x40) && !unitPointerExcluded(m, ebp)) {
      g.setd(0x1dfc89, ebp);
      g.setd(0x1dfc8d, ebp);
      if ((m.u8(ebp + 0x31) & 3) === g.b(0xfe91d)) {
        if (g.w(0xf3ce1) === 0) {
          arrow();
          return;
        }
        // 0x194ad: an own unit under the pointer with a selection
        const sel = selectedUnit(g);
        if (ebp !== sel) {
          selectCursor(g); // another own unit: 0x1951a -> 0x19c83
          return;
        }
        if (m.u8(sel + 0x30) === 0x20) {
          g.unsupported(0x194c4, 'pointer over the selected unit in state 0x20');
          return;
        }
        if (m.u8(sel + 0x79) !== 2 || (m.u8(m.u32(sel + 0x10) + 0x81) & 0x7f) === 0x10 ||
          (m.u8(m.u32(sel + 0x10)) & 0x7f) === 0x10) {
          selectCursor(g);
          return;
        }
        g.unsupported(0x19cdb, 'gun cursor with path preview (0x5eefa)');
        return;
      }
    }
  }
  if (g.w(0xf3ce1) === 0) {
    arrow();
    return;
  }
  pointerWithSelection(g);
}

// 0x1952b: the pointer decision of FUN_000192e2 with a selection ([0xf3ce1] != 0), translated block by block
// from the listing (labels L<addr> are the original addresses; registers EAX/EBX are the pointer's map position
// as the original carries them). Types / kinds whose blocks call untranslated helpers stop with g.unsupported at
// the block's address: type 0x24 (0x1958d), 0x26 (0x19659), 0x16 and 0x20 on 0x19963 (vehicle engineers).
// [static] [oracle: tests/unit/pointer.test.js]
function pointerWithSelection(g) {
  const m = g.m;
  const rect = (si, di, x0, y0, x1, y1) => si >= x0 && si <= x1 && di >= y0 && di <= y1; // FUN_00028ffd
  let ebp = selectedUnit(g); // 0x19539
  let ax = 0, bx = 0;
  let ecxLow = null; // CL where the original's ECX is known
  const t30 = () => m.u8(ebp + 0x30);
  const kind = () => m.u8(ebp + 0x79);
  const mapCur = () => { [ax, bx] = mapCursor(g); }; // FUN_00067d3c
  const scrolled = () => [(g.w(0xf3e9b) + g.w(0xf3f60)) & 0xffff, (g.w(0xf3e9d) + g.w(0xf3f64)) & 0xffff];
  let L = 'L1952b';
  for (;;) {
    switch (L) {
      case 'L1952b':
        if (t30() === 0x26) { L = 'L19659'; break; }
        if (t30() === 0x16) { L = 'L19a2b'; break; }
        if (groupSum78d2a(g, ebp) !== 0) { L = 'L19579'; break; }
        if (t30() === 0x22) { L = 'L1977b'; break; }
        if (kind() === 0 || kind() === 0x10) { L = 'L19a2b'; break; }
        L = 'L19579';
        break;
      case 'L19579':
        mapCur();
        if (t30() !== 0x24) { L = 'L19659'; break; }
        return g.unsupported(0x1958d, 'pointer with a selected unit of type 0x24');
      case 'L19659':
        if (kind() === 2 || t30() !== 0x26) { L = 'L196eb'; break; }
        return g.unsupported(0x19659, 'pointer with a selected unit of type 0x26');
      case 'L196eb': {
        ebp = selectedUnit(g);
        if (t30() === 0x26) { L = 'L19761'; break; }
        if (!objectBox(g, ax, bx)) { L = 'L19761'; break; } // FUN_00049557 (CF, [0x11d6e4] = the record)
        const t4 = m.u32(g.d(0x11d6e4) + 4);
        if (t4 === S(0xd5a55) || t4 === S(0xd5a6e)) {
          const k = kind();
          if (k !== 0xf && k !== 0x10 && k !== 0) { L = 'L19963'; break; }
          L = groupSum78d2a(g, ebp) !== 0 ? 'L19963' : 'L19761'; // 0x19754
          break;
        }
        const k = kind();
        L = (k === 3 || k === 0xf || k === 0x10 || k === 0) ? 'L19761' : 'L19963';
        break;
      }
      case 'L19761':
        g.setb(0x10cc47, 1);
        { const cf = fortGate(g, ax, bx) !== null; g.setb(0x10cc47, 0); if (cf) { L = 'L19d9f'; break; } }
        L = 'L1977b';
        break;
      case 'L1977b': {
        [ax, bx] = scrolled();
        const r = enemyBuildingAt(g, ax, bx); // FUN_00028baf
        if (r === null) { L = 'L197f8'; break; }
        ax = r.ax; bx = r.bx;
        if (r.cl !== g.b(0xfe91d)) { L = t30() === 0x22 ? 'L19a2b' : 'L197f8'; break; } // 0x197ee
        if (kind() !== 1) { L = 'L197f8'; break; }
        {
          const edi = m.u32(ebp + 8);
          if (m.u16(edi + 8) !== m.u16(edi + 0xa)) { L = 'L19e0b'; break; }
        }
        if (t30() === 0x22) { L = 'L19a2b'; break; }
        if (t30() !== 0x20) { L = 'L19d0c'; break; }
        L = (m.u8(ebp + 0x8b) === 3 || m.u8(ebp + 0x8b) === 0xf) ? 'L19d0c' : 'L19a2b';
        break;
      }
      case 'L197f8': {
        if (terrainClass(g, ebp, ax, bx) === 0) { L = 'L19a2b'; break; } // FUN_00019e97
        if (markedBox(g, ax, bx)) { L = 'L19a2b'; break; } // FUN_0002acb0 CF
        if (kind() === 2) {
          // 0x1982e: a bridge-construction box (class 0x2b) is handled by FUN_0002a1fc (untranslated)
          if ((g.b(0x1d59c5) & 0x7f) === 0x2b && boxRecordPlain(g, ax, bx)) return g.unsupported(0x1983d, 'gun pointer over a bridge construction box (FUN_0002a1fc)');
        }
        // 0x19868: single player: the enemy fort's box test only when that fort is gone ([0x10d43e] = 0xff)
        if (g.b(0xfe91e) !== 0) return g.unsupported(0x19880, 'multiplayer pointer fort test');
        if (g.b(0x10d43e) !== 0xff) { L = 'L19963'; break; }
        {
          const fx = g.w(0xf3d1f), fy = g.w(0xf3d21);
          if (rect(g.w(0x11d6e8), g.w(0x11d6ea), fx, fy, fx + 0xa0, fy + 0xa0)) { L = 'L19a2b'; break; }
          mapCur();
          if (fn1258c(g, ax, bx)) { L = 'L19a2b'; break; }
        }
        L = 'L19963';
        break;
      }
      case 'L19963':
        if (kind() !== 1) { L = 'L199e9'; break; }
        if (t30() === 0x20) return g.unsupported(0x1996d, 'pointer with a selected unit of type 0x20');
        L = 'L199c5';
        break;
      case 'L199c5':
        if (t30() === 0x22) { L = 'L19a2b'; break; }
        if (t30() === 0x24 || t30() === 0x26 || t30() === 0x16) { L = 'L19b09'; break; }
        L = 'L199e9';
        break;
      case 'L199e9':
        if (kind() !== 2) { L = 'L19d0c'; break; }
        {
          const [px, py] = scrolled();
          g.setw(0xf3e93, px);
          g.setw(0xf3e95, py);
        }
        L = beyondRangeEngage(g, ebp) ? 'L19c0c' : 'L19d0c'; // FUN_0005885a CF
        break;
      case 'L19a2b':
        if (t30() === 0x26) { L = 'L19bcd'; break; }
        if (kind() === 2) { L = 'L19a4b'; break; }
        if (markerAtPointer(g)) { L = 'L19d6e'; break; }
        L = 'L19adf';
        break;
      case 'L19a4b': {
        const edi = m.u32(ebp + 8);
        g.setb(0xf3e97, m.u8(edi + 5));
        g.setw(0xf3e93, m.u16(ebp + 0x2c));
        g.setw(0xf3e95, m.u16(ebp + 0x2e));
        const pu = g.d(0x1dfc89);
        if (pu === 0 || (m.u8(pu + 0x31) & 3) === g.b(0xfe91d)) { L = 'L19b09'; break; }
        if (m.u8(pu + 0x79) !== 2) { L = 'L19d0c'; break; }
        return g.unsupported(0x19a7b, 'gun selected, enemy under the pointer (range test, attack pointer)');
      }
      case 'L19adf': {
        const pu = g.d(0x1dfc89);
        if (pu === 0 || m.u8(pu + 0xa5) !== 0 || (m.u8(pu + 0x67) & 0x40) || (m.u8(pu + 0x31) & 3) === g.b(0xfe91d)) { L = 'L19b09'; break; }
        L = 'L19d0c';
        break;
      }
      case 'L19b09': {
        ebp = selectedUnit(g);
        if (kind() === 1) { L = 'L19bc2'; break; }
        if (kind() === 2) { L = 'L19c38'; break; }
        [ax, bx] = scrolled();
        g.setb(0x11d769, 1);
        {
          const hit = objectAt(g, ax, bx); // FUN_000291d1 (clears 0x11d769)
          if (!hit) { L = 'L19bc2'; break; }
          // 0x19b4f: the object's kind from its type record (index = (record - 0xd5974) / 0x19) in table 0x10746f:
          // > 1: the board / enter pointer 0x19d6e; 1: inside the own fort's 0x90 x 0x50 box the "no" pointer, else
          // the pointer 0x19d3d; 0: on to the marker test
          g.setw(0xf3e93, 0);
          const fx = g.w(0xf3d1f), fy = g.w(0xf3d21);
          if (rect(ax, bx, fx, fy, fx + 0x90, fy + 0x50)) g.setw(0xf3e93, 1);
          const idx = Math.floor(((hit[1] - S(0xd5974)) & 0xffff) / 0x19) & 0xff;
          const v = m.s8(S(0x10746f) + idx);
          if (v > 1) { L = 'L19d6e'; break; }
          if (v !== 1) { L = 'L19bc2'; break; }
          L = g.w(0xf3e93) !== 0 ? 'L19c0c' : 'L19d3d';
          break;
        }
      }
      case 'L19bc2':
        if (markerAtPointer(g)) { L = 'L19d6e'; break; }
        L = 'L19bcd';
        break;
      case 'L19bcd': {
        if (g.w(0xf3ce1) === 0) return arrowShape(g);
        ebp = selectedUnit(g);
        if (kind() === 2) { L = 'L19c0c'; break; }
        [ax, bx] = scrolled();
        L = targetBlocked(g, ax, bx) ? 'L19c0c' : 'L19d9f'; // FUN_00068fff CF
        ecxLow = 7; // FUN_00068fff leaves ECX = 7 (the dx of its last corner probe)
        break;
      }
      case 'L19c0c':
        return noPointer(g);
      case 'L19c38':
        if (!(m.u8(ebp + 0x31) & 0x10)) { L = 'L19c0c'; break; }
        return g.unsupported(0x19c3e, 'pointer of a turning gun (FUN_0005885a)');
      case 'L19d0c':
        return shapeWithPreview(g, 1, 4, 0xfff8, 0xfff8);
      case 'L19d6e':
        return shapeWithPreview(g, 2, 0x2d, 0xfff7, 0xfff9);
      case 'L19d3d':
        return shapeWithPreview(g, 2, 6, 0xfff9, 0xfff5);
      case 'L19e0b':
        return shapeWithPreview(g, 3, 0x2b, 0xfff8, 0xfffa);
      case 'L19d9f': {
        // FUN_00029090 with ESI / EDI = the pointer's map position words 0x11d6f7 / 0x11d6fb
        if (nearOwnFort(g, ebp, g.w(0x11d6f7), g.w(0x11d6fb))) { L = 'L19c0c'; break; }
        const b = buildingAtUS(g, g.w(0x11d6f7), g.w(0x11d6fb), false); // FUN_00028cce
        if (b !== null && m.u8(g.d(0xf4154) + 4) === 0) {
          // CMP [0xfe91d],CL: FUN_00028cce keeps ECX (PUSHAD); only the path through FUN_00068fff is known
          if (ecxLow === null) return g.unsupported(0x19dce, 'CL at the own-building test of the move pointer (ECX not tracked on this path)');
          if (g.b(0xfe91d) !== ecxLow) { L = 'L19c0c'; break; }
        }
        // 0x19dda: the move pointer
        g.setb(0xfe974, 1);
        g.setw(0xf3d5d, 0);
        g.setw(0xf3db7, 3);
        g.setw(0xf3d5f, 0xfff8);
        g.setw(0xf3d61, 0xfff8);
        return pathPreview(g);
      }
      default:
        throw new Error(`pointer label ${L}`);
    }
  }
}

function arrowShape(g) {
  g.setb(0xfe974, 1);
  g.setw(0xf3d5d, 0);
  g.setw(0xf3db7, 0);
  g.setw(0xf3d5f, 0);
  g.setw(0xf3d61, 0);
}

// FUN_0001258c (ESI, EDI = the pointer's map position): CF when it lies in one of the fort boxes
// (x range [fx, fx + 0xa0], y range [fx, fx + 0xa0]: the original reads the x word twice) of a fort whose
// state byte ([0x10d43e] for 0xf3d1b, [0x10d43d] for 0xf3d1f) is 0
function fn1258c(g, si, di) {
  const rect = (x0, y0, x1, y1) => si >= x0 && si <= x1 && di >= y0 && di <= y1;
  const a = g.w(0xf3d1b);
  if (rect(a, a, a + 0xa0, a + 0xa0)) return g.b(0x10d43e) === 0;
  const b = g.w(0xf3d1f);
  if (rect(b, b, b + 0xa0, b + 0xa0)) return g.b(0x10d43d) === 0;
  // multiplayer forts 3 / 4 only in multiplayer; single player: CLC
  if (g.b(0xfe91e) === 0) return false;
  g.unsupported(0x125fc, 'multiplayer fort test (FUN_0001258c)');
  return false;
}


// 0x19d0c / 0x19d6e / 0x19cdb / 0x19d3d: a pointer shape (type [0xf3d5d], sprite [0xf3db7], hot spot
// [0xf3d5f] / [0xf3d61]) followed by the path preview FUN_0005eefa
function shapeWithPreview(g, type, sprite, hx, hy) {
  g.setb(0xfe974, 1);
  g.setw(0xf3d5d, type);
  g.setw(0xf3db7, sprite);
  g.setw(0xf3d5f, hx);
  g.setw(0xf3d61, hy);
  pathPreview(g);
}

// 0x19c0c: the "no" pointer
function noPointer(g) {
  g.setb(0xfe974, 1);
  g.setw(0xf3d5d, 6);
  g.setw(0xf3db7, 0xae4);
  g.setw(0xf3d5f, 0xfffa);
  g.setw(0xf3d61, 0xfffa);
}

// FUN_0001bf29: a marker record (FUN_0002b70a) near the pointer's map position? The 32-bit
// sums use the dword scroll variables. 0x11d769 is set around the probe.
function markerAtPointer(g) {
  const ax = (g.w(0xf3e9b) + g.d(0xf3f60)) >>> 0;
  const bx = (g.w(0xf3e9d) + g.d(0xf3f64)) >>> 0;
  g.setb(0x11d769, 1);
  const r = markerNear(g, ax | 0, bx | 0);
  g.setb(0x11d769, 0);
  return r !== null;
}

// FUN_0005eefa: path preview of the selected unit to the cursor: the route planner on the
// preview record 0x139394 (0x1e records filled with -1; 0x10cbe3 = 1 lets FUN_0004bd84 use
// them), then the point list 0xf41ec (unit position, the route, -1 -1) for the radar.
// [0xf41d0] = CL + 4 with ECX as FUN_000676b2 leaves it: ((+0x62 & 3) << 4) + 0x14.
function pathPreview(g) {
  const m = g.m;
  g.setb(0x10cbe3, 1);
  const ebp = selectedUnit(g);
  if (m.u8(ebp + 0x79) !== 2) {
    g.setd(0xf41d0, (((m.u8(ebp + 0x62) & 3) << 4) + 0x14 + 4) & 0xff);
    const rec = S(0x139394);
    m.fill(rec, 0x3c * 4, 0xff);
    let ax = g.w(0xf3cdb), bx = g.w(0xf3cdd);
    if (g.b(0xfe97b) !== 0) {
      ax = g.w(0xf3d51);
      bx = g.w(0xf3d53);
    }
    m.w16(rec, ax + g.w(0xf3f60));
    m.w16(rec + 2, bx + g.w(0xf3f64));
    m.w32(rec + 4, 0);
    g.setb(0x1d5bb5, 1);
    planRoute(g, ebp, rec); // FUN_0004b9a2 (EBX = rec + 4, ECX = 0x13); CF unused
    g.setb(0x1d5bb5, 0);
    let edi = S(0xf41ec);
    m.w32(edi, m.u16(ebp + 0x2c));
    m.w32(edi + 4, m.u16(ebp + 0x2e));
    edi += 8;
    let esi = rec;
    for (let n = 0x1e; esi !== 0;) {
      m.w32(edi, m.u16(esi)); // EAX/EBX high words are 0 (XOR before the first loads)
      m.w32(edi + 4, m.u16(esi + 2));
      edi += 8;
      esi = m.u32(esi + 4);
      if (esi === 0xffffffff) break;
      if (--n === 0) break;
    }
    m.w32(edi, 0xffffffff);
    m.w32(edi + 4, 0xffffffff);
  }
  g.setb(0x10cbe3, 0);
}

// 0x19c83: the "select" pointer
function selectCursor(g) {
  g.setb(0xfe974, 1);
  g.setw(0xf3d5d, 7);
  g.setw(0xf3db7, 0xae8);
  g.setw(0xf3d5f, 0);
  g.setw(0xf3d61, 0);
}

// FUN_00019059 show_selected_name: counter 0x11d6e0; the name of the selected unit for 0x22
// passes after a selection (through draw_pointed_name)
export function showSelectedName(g) {
  if (g.d(0xf3f68) !== 0) return;
  g.setd(0x11d6e0, g.d(0x11d6e0) + 1);
  if (g.d(0x11d6e0) > 0x22) return;
  if (g.w(0xf3ce1) === 0) return;
  const saved = g.d(0x1dfc8d); // PUSH/POP around the call
  g.setd(0x1dfc8d, selectedUnit(g));
  drawPointedName(g);
  g.setd(0x1dfc8d, saved);
}

// FUN_000676b2: the selected unit [0xf3ce1]-1 (MUL CX: AX only)
function selectedUnit(g) {
  return S(0x162e54) + ((((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) & 0xffff);
}

// FUN_00068cae: CF = the unit is not pointable (+0x96 = 0xfe, or state 0x24 in the sub-states
// 0x2f/0x30/0x32/0x38/0x39/0x3a, unless +0x28 = 0x2084)
function unitPointerExcluded(m, ebp) {
  if (m.u8(ebp + 0x96) === 0xfe) return true;
  if (m.u32(ebp + 0x28) === 0x2084) return false;
  if (m.u8(ebp + 0x30) !== 0x24) return false;
  const al = m.u8(m.u32(ebp + 0x10)) & 0x7f;
  return [0x32, 0x2f, 0x30, 0x3a, 0x38, 0x39].includes(al);
}

// FUN_00019098 draw_pointed_name: the unit's name (small font 0x5b9d0) centred above it and
// its rank icon 0x2ce + [+0x43] after the text; the squad record (0x1857a4) in 0xf40c0, the
// half width base in 0x11d6dc. The names "BMT"/"VTB"/"APC" (by language 0x10d44b) come from
// [0x141394]; a "Flamer" name is rewritten to "Pyros" in place (original quirk).
export function drawPointedName(g) {
  const m = g.m;
  if (g.d(0x1dfc8d) === 0) return;
  if (g.d(0xf3f68) !== 0) return;
  let ebp = g.d(0x1dfc8d);
  if (g.b(0xfe91d) !== (m.u8(ebp + 0x31) & 3) && !(m.u8(ebp + 0x87) & 0x80)) return;
  const esi = (S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff)) >>> 0;
  if (m.u8(esi + 0x13) === 0xff) return;
  ebp = S(0x162e54) + ((0xb8 * m.u8(esi + 0x13)) & 0xffff);
  const edi = esi;
  g.setd(0xf40c0, edi);
  let eax = (m.u32(esi) + 2) >>> 0;
  const lang = g.b(0x10d44b);
  const tag = lang === 3 ? [0x4d42, 0x54] : lang === 2 ? [0x5456, 0x42] : [0x5041, 0x43];
  if (m.u16(eax) === tag[0] && m.u8(eax + 2) === tag[1]) eax = g.d(0x141394);
  if (m.u32(eax) === 0x6d616c46 && m.u16(eax + 4) === 0x7265) {
    m.w32(eax, 0x6f727950);
    m.w8(eax + 4, 0x73);
    m.w8(eax + 5, 0);
  }
  const str = eax;
  let ax = 0xfffffff6;
  let bx = 0xfffffff5;
  g.setd(0x11d6dc, 0xe);
  if (m.u8(ebp + 0x79) !== 0 && m.u8(ebp + 0x79) !== 3) {
    ax = 0xfffffff8;
    g.setd(0x11d6dc, 0x12);
  }
  const lo = (r, v) => ((r & 0xffff0000) | (v & 0xffff)) >>> 0; // 16-bit ops on AX/BX
  ax = lo(ax, ax + m.u16(ebp + 0x2c) - 1 - g.w(0xf3f60));
  bx = lo(bx, bx + m.u16(ebp + 0x2e) - 1 - g.w(0xf3f64));
  // FUN_00019235: offsets by unit kind (table 0x11d8fd via 0x1394e8)
  if (m.u8(ebp + 0x30) !== 0xff) {
    const c = g.b(0x1394e8 + m.u8(ebp + 0x30));
    ax = lo(ax, ax + g.w(0x11d8fd + c * 4));
    bx = lo(bx, bx + g.w(0x11d8ff + c * 4));
  }
  ax = lo(ax, ax + 3);
  bx = lo(bx, bx + 2);
  const dx = (g.d(0x11d6dc) - (textWidth(g, str) >>> 1)) >>> 0;
  ax = lo(ax, ax + dx);
  const d = new Draw(g);
  smallText(d, ax, bx, str, 0x1272, 0x80); // 0x5b9d0
  const cx = (m.u8(g.d(0xf40c0) + 0x43) + 0x2ce) >>> 0;
  d.sprite(0xf42ec, g.w(0x138de1) + 2, g.w(0x138de3) + 2, cx);
  d.done();
}

// FUN_0005bba6: width of a string in the small font (advance table 0x138e02)
function textWidth(g, esi) {
  let bp = 0;
  for (;;) {
    let al = g.m.u8(esi++);
    if (al === 0x93) al = 0x6f;
    else if (al === 0x9a) al = 0x75;
    else if (al === 0x84) al = 0x61;
    if (al === 0 || al & 0x80) return bp & 0xffff;
    if (al > 0x5a) al -= 0x20;
    bp = (bp + g.b(0x138e02 + al)) & 0xffff;
  }
}

// characters FUN_0005c439 draws from extra sprites (accents, symbols): not translated
const SMALL_FONT_SPECIAL = new Set([0x84, 0x94, 0x81, 0x85, 0x83, 0x87, 0x82, 0x8a, 0x88, 0x8b, 0x8c,
  0x93, 0x96, 0xa3, 0x91, 0xa0, 0xa1, 0xa2, 0x95, 0x97, 0x92, 0x80, 0x8e, 0x99, 0x9a, 0xf8, 0xe1, 0xae,
  0xaf, 0xa8, 0xad, 0xa5, 0xa4, 0x02, 0x23, 0x24, 0x5f, 0x26, 0x7e, 0x5e, 0x5c, 0x7c, 0x9c]);

// characters FUN_0005be6a draws with sprites of their own (CMP DL chain 0x5be7e..0x5c41b)
const FONT_12EA_SPECIAL = new Set([0x84, 0x94, 0x81, 0x85, 0x83, 0x87, 0x82, 0x8a, 0x88, 0x8b, 0x8c, 0x93, 0x96,
  0xa3, 0x91, 0xa0, 0xa1, 0xa2, 0x95, 0x97, 0x92, 0x80, 0x8e, 0x99, 0x9a, 0xf8, 0xe1, 0xae, 0xaf, 0xa8, 0xad]);

// FUN_0005bd14: text at (EAX, EBX) with the font ECX - 0x20 (0x138dcc), stopping past
// EAX + EDX (0x138dd0); character count 0x138de5, last position 0x138de1/0x138de3
export function smallText(d, eax, ebx, esi, ecx, edx) {
  const g = d.g;
  const m = g.m;
  g.setb(0x138de5, 0);
  ecx = (ecx - 0x20) >>> 0;
  g.setd(0x138dcc, ecx);
  if (g.b(0x1d5b1c) !== 0) {
    if (ecx === 0x1252) {
      g.setd(0x138dcc, 0x1aeb);
      g.setb(0x1d5b1c, 2);
    } else if (ecx === 0x133f) {
      g.setd(0x138dcc, 0x1b40);
      g.setb(0x1d5b1c, 2);
    }
  }
  g.setd(0x138dd0, (edx + eax) >>> 0);
  for (;;) {
    let dl = m.u8(esi++);
    if (dl === 0) return;
    const font = g.d(0x138dcc);
    if (font === 0x1aeb) {
      g.unsupported(0x5bdd6, `small font 0x${font.toString(16)}`);
      return;
    }
    if (font === 0x12ea) {
      // FUN_0005be6a: the menu font's special characters (accents) are drawn by own sprites
      g.setd(0x1cce99, 0);
      g.setd(0x1d59bd, 0);
      if (FONT_12EA_SPECIAL.has(dl)) {
        g.unsupported(0x5be6a, `menu font special character 0x${dl.toString(16)}`);
        return;
      }
    }
    if (font === 0x1252) {
      // FUN_0005c439
      g.setd(0x1cce99, 0);
      g.setd(0x1d59bd, 0);
      if (SMALL_FONT_SPECIAL.has(dl)) {
        g.unsupported(0x5c44d, `small font special character 0x${dl.toString(16)}`);
        return;
      }
    }
    if (((dl << 24) >> 24) > 0x5a) dl -= 6;
    d.sprite(0xf42ec, eax, ebx, (dl + g.d(0x138dcc)) & 0xffff);
    g.setw(0x138de5, g.w(0x138de5) + 1);
    const adv = g.b(0x138e02 + dl);
    eax = (eax + adv) >>> 0;
    if (g.b(0x1d5b1c) === 2) eax = (eax + adv) >>> 0;
    g.setw(0x138de1, eax);
    g.setw(0x138de3, ebx);
    if (!((eax | 0) < (g.d(0x138dd0) | 0))) return;
  }
}

// FUN_00019256 draw_object_name
export function drawObjectName(g) {
  if (g.d(0xf3f68) !== 0) return;
  const ebp = g.d(0x1dfc91);
  if (ebp === 0) return;
  const m = g.m;
  const edi = m.u32(ebp + 4);
  if (!(m.u8(edi + 0x12) & 0x20)) return;
  // 0x1927f: the name (type record + 2) in the small font above the object, centred
  const str = edi + 2;
  const lo = (r, v) => ((r & 0xffff0000) | (v & 0xffff)) >>> 0; // 16-bit ops on AX / BX
  g.setd(0x11d6dc, 0x1c);
  let ax = lo(0xfffffff6, 0xfff6 + m.u16(ebp));
  let bx = lo(0xfffffff5, 0xfff5 + m.u16(ebp + 2));
  ax = lo(ax, ax - 1 - g.w(0xf3f60) + 3);
  bx = lo(bx, bx - 1 - g.w(0xf3f64) + 2);
  const dx = (g.d(0x11d6dc) - (textWidth(g, str) >>> 1)) >>> 0;
  ax = lo(ax, ax + dx);
  const d = new Draw(g);
  smallText(d, ax, bx, str, 0x1272, 0x80); // 0x5b9d0
  d.done();
}

// FUN_0004d79b draw_cursor_object / FUN_0004d639 gun placement grid: src/game/subsys/gunplace.js
import { drawCursorObject as gpDrawCursorObject, gunPlacementGrid as gpGrid } from './gunplace.js';
export { gpDrawCursorObject as drawCursorObject, gpGrid as gunPlacement };

// FUN_0004d149 show_current_order: clears the conf cursor sprite 0x13527c, then with a
// selection and 0x135281 the order path of the selected unit
export function showCurrentOrder(g) {
  g.setd(0x13527c, 0xffffffff);
  if (g.w(0xf3ce1) === 0) return;
  if (g.b(0x135281) === 0) return;
  const m = g.m;
  const ebp = selectedUnit(g); // FUN_000676b2
  // point list (dword x, y pairs) built downwards from 0x1a43fc; -1, -1 terminates it
  let edi = S(0x1a43fc);
  m.w32(edi, 0xffffffff);
  m.w32(edi + 4, 0xffffffff);
  edi -= 8;
  let esi = m.u32(ebp + 0x14); // waypoint chain (+0 x, +2 y words, +4 next)
  g.setb(0x115670, 0);
  if (m.u8(ebp + 0x31) & 0x20) {
    esi = m.u32(ebp + 0xc);
    g.setb(0x115670, 1);
  }
  if (esi === 0 || esi === 0xffffffff) return;
  if (m.u32(esi + 4) === 0xffffffff) return;
  // 0x4d1c0: the unit's own position (+8, +8), then every waypoint; the waypoint loads are
  // 16-bit MOVs into AX/BX, so the high words stay those of the position sums
  let eax = m.u16(ebp + 0x2c) + 8;
  let ebx = m.u16(ebp + 0x2e) + 8;
  m.w32(edi, eax);
  m.w32(edi + 4, ebx);
  edi -= 8;
  while (esi !== 0 && esi !== 0xffffffff) {
    eax = (eax & 0xffff0000) | m.u16(esi);
    ebx = (ebx & 0xffff0000) | m.u16(esi + 2);
    m.w32(edi, eax);
    m.w32(edi + 4, ebx);
    edi -= 8;
    esi = m.u32(esi + 4);
  }
  // 0x4d1f7: the list starts at the last waypoint (ESI = EDI + 8)
  esi = (edi + 8) >>> 0;
  if (m.u8(ebp + 0x35) === 8) {
    // 0x4d247: attacking: the path ends at the target: its position is a new entry below the last waypoint (ESI = EDI)
    esi = edi >>> 0;
    if (m.u16(ebp + 0x50) === 0xd80) {
      m.w32(esi, m.u16(ebp + 0x52));
      m.w32(esi + 4, m.u16(ebp + 0x54));
    } else {
      const t = targetUnit(g, ebp); // FUN_00073324
      if (t.cf) return;
      m.w32(esi, m.u16(t.esi + 0x2c));
      m.w32(esi + 4, m.u16(t.esi + 0x2e));
    }
  } else if (m.u8(ebp + 0x79) === 1 && (m.u8(ebp + 0x31) & 0x10)) {
    // 0x4d210: a vehicle with a turret target: the path's last point is FUN_0004d3bd's position (ESI = EDI)
    esi = edi >>> 0;
    const [cx, dx] = vehicleTargetPos(g, ebp);
    m.w32(esi, cx);
    m.w32(esi + 4, dx);
  }
  m.w32(esi + 4, m.u32(esi + 4) + 6);
  if (g.drawn) g.drawn.orderPath = { phase: g.b(0x13c6fe), points: m.get(esi, S(0x1a4404) - esi).slice() };
  polyline(g, esi, 0x5a, (x, y, dl) => {
    putPixel(g, x, y, dl); // [0xf4328] = 0x3d646 (the colour goes into the SVGA model: the oracle shows the dotted path)
    putPixel(g, x + 1, y, dl);
    putPixel(g, x + 1, y + 1, dl);
    putPixel(g, x, y + 1, dl);
  });
  m.w32(esi + 4, m.u32(esi + 4) - 6);
  if (g.b(0x115670) !== 0) {
    // 0x4d2a1: the unit follows another (+0x31 bit 5): the line from the target FUN_0004d2f8 finds to the path's end
    const t = orderTargetPos(g, ebp);
    if (t === null) { orderEndMarker(g, ebp, m.u32(esi), m.u32(esi + 4)); return; }
    g.setd(0xf4138, t.eax);
    g.setd(0xf413c, t.ebx);
    if (m.u32(esi) !== t.eax || m.u32(esi + 4) !== t.ebx) {
      polyLine(g, t.eax, (t.ebx + 6) >>> 0, m.u32(esi), (m.u32(esi + 4) + 6) >>> 0, 0x5a, (x, y, dl) => {
        putPixel(g, x, y, dl);
        putPixel(g, x + 1, y, dl);
        putPixel(g, x + 1, y + 1, dl);
        putPixel(g, x, y + 1, dl);
      });
    }
    orderEndMarker(g, ebp, t.eax, t.ebx);
    return;
  }
  orderEndMarker(g, ebp, m.u32(esi), m.u32(esi + 4)); // FUN_0004d424
}

// FUN_0004d3bd: the position of a vehicle's order target words +0x50 / +0x52: [CX, DX]
function vehicleTargetPos(g, ebp) {
  const m = g.m;
  const cx = m.u16(ebp + 0x50), dx = m.u16(ebp + 0x52);
  if (cx === 0xef1f) {
    const u = S(0x162e54) + dx;
    return [m.u16(u + 0x2c), m.u16(u + 0x2e)];
  }
  if (cx === 0xfb2e) {
    const grp = S(0x1857a4) + dx;
    const near = nearestMember(g, ebp, grp); // FUN_000636af (CF: none)
    if (near === null) return [m.u16(ebp + 0x2c), m.u16(ebp + 0x2e)];
    return [m.u16(near + 0x2c), m.u16(near + 0x2e)];
  }
  if (cx === 0xd80) return [m.u16(ebp + 0x52), m.u16(ebp + 0x54)];
  return [cx, dx];
}

// FUN_0004d2f8: the position of the unit's order target: {eax, ebx} or null (CF)
function orderTargetPos(g, ebp) {
  const m = g.m;
  let al = m.u8(ebp + 0x5a);
  if (al & 0x80) al = (-al) & 0xff;
  if (al === 1) return { eax: m.u16(ebp + 0x50), ebx: m.u16(ebp + 0x52) };
  if (m.u8(ebp + 0x79) === 1) {
    const edi = m.u32(ebp + 8);
    const ax = m.u16(edi + 0xe), bx = m.u16(edi + 0x10);
    if (ax === 0xfb2e) {
      const esi = S(0x1857a4) + bx;
      const l = m.u8(esi + 0x13);
      if (l === 0xff) return null;
      const u = S(0x162e54) + ((0xb8 * l) & 0xffff);
      return { eax: m.u16(u + 0x2c), ebx: m.u16(u + 0x2e) };
    }
    if (ax === 0xef1f) {
      const u = S(0x162e54) + bx;
      return { eax: m.u16(u + 0x2c), ebx: m.u16(u + 0x2e) };
    }
    g.unsupported(0x4d3b9, 'order target of a vehicle without a unit / group target (EAX / EBX upper words not tracked)');
    return null;
  }
  let ax = m.u16(ebp + 0x50);
  let ahLeft = 0;
  if (ax & 0x8000) {
    ax = (-ax) & 0xffff;
    const prod = (((ax & 0xff) - 1) & 0xff) * 0x48; // DEC AL; MOV AH,0x48; MUL AH
    const esi = S(0x1857a4) + prod;
    const l = m.u8(esi + 0x13);
    if (l === 0xff) return null;
    ahLeft = (prod >> 8) & 0xff; // AH of the product stays above the leader index
    ax = (ahLeft << 8) | l;
  }
  if (ax === 0xd80) return null;
  const u = S(0x162e54) + (((ax & 0xff) * 0xb8) & 0xffff); // MOV AH,0xb8; MUL AH
  return { eax: m.u16(u + 0x2c), ebx: m.u16(u + 0x2e) };
}

// FUN_0004d424: the order's end marker for print_conf_cursor 0x4d580: sprite [+0xa3] (word;
// low byte 0xff: none) animated by the pointer counter 0x1d59ea, at the target - 4 / - scroll
function orderEndMarker(g, ebp, eax, ebx) {
  const m = g.m;
  IMPL.get(0x438d0)(g); // set_team_colours
  if (m.u8(ebp + 0x30) === 0x24) { g.unsupported(0x4d435, 'order end marker of unit type 0x24'); return; }
  let kind = m.u16(ebp + 0xa3);
  if ((kind & 0xff) === 0xff) return;
  if (kind === 0xac3) {
    // 0x4d46a: the marker 0xac3 (an order onto a flag / an object) looks at the objects under the target (every object,
    // [0x11d6f0] = 1): none: the plain marker 0xabb; else by the object's index (type record - 0xd5974) / 0x19 and
    // its kind in table 0x10746f (a vehicle other than type 0x22: by the index range)
    g.setb(0x11d6f0, 1);
    const hit = objectAt(g, eax & 0xffff, ebx & 0xffff); // FUN_000291d1 (EDI = the type record on a hit)
    g.setb(0x11d6f0, 0);
    if (!hit) kind = 0xabb;
    else {
      const idx = Math.floor(((hit[1] - S(0xd5974)) & 0xffff) / 0x19) & 0xff;
      g.setb(0xf3e93, idx);
      const sidx = (idx << 24) >> 24;
      if (m.u8(ebp + 0x30) === 0x22 || m.u8(ebp + 0x79) !== 1) {
        if (idx === 0x1c) kind = 0xac3;
        else {
          const v = m.s8(S(0x10746f) + idx);
          kind = v < 1 ? 0xabb : v > 1 ? 0xac3 : 0xb11;
        }
      } else if (idx === 0x1c) kind = 0xac3;
      else if (sidx < 0x47 || sidx > 0x4d) kind = 0xadf;
      else kind = 0xabb;
    }
  }
  const ecx = ((g.b(0x1d59ea) >>> 1) + kind) >>> 0;
  eax = (eax - 4) >>> 0;
  if (g.b(0x1352a3) !== 0) { eax = g.w(0x1b37ec); ebx = g.w(0x1b37ee); }
  g.setd(0x135274, (eax - g.d(0xf3f60)) >>> 0);
  g.setd(0x135278, (ebx - g.d(0xf3f64)) >>> 0);
  g.setd(0x13527c, ecx);
  g.setd(0x1156a1, ebp);
}

// FUN_0005eb6a print_lock: lock markers of the selection, or of the followed unit 0xf3de9
export function printLock(g) {
  const m = g.m;
  if (g.w(0xf3ce1) !== 0) {
    const ebp = selectedUnit(g);
    const d = new Draw(g);
    let group = null;
    if (m.s8(ebp + 0x5c) < 0) group = squadGroup(g, m.u8(ebp + 0x5d)); // FUN_0006dae1
    if (group === null) {
      lockMarker(g, d, ebp);
    } else {
      for (let i = 1; i <= 0xf0; i++) {
        const b = m.u8(group + i);
        if (b === 0xff) continue;
        const rec = S(0x1857a4) + ((0x48 * b) & 0xffff);
        lockMarker(g, d, S(0x162e54) + ((0xb8 * m.u8(rec + 0x13)) & 0xffff));
      }
    }
    d.done();
    return;
  }
  if (g.w(0xf3de9) === 0) return;
  if (g.sb(0xfe92e) > 4) return;
  g.unsupported(0x5ebf9, 'lock marker of the followed unit');
}

// FUN_0006dae1: the squad group record (0xf0 records of 0xf4 bytes at 0x18e804, first byte
// 0xff = free) that holds AL in its first 0xf1 bytes, or null (CF)
function squadGroup(g, al) {
  const m = g.m;
  if (al === 0xff) return null;
  let esi = S(0x18e804);
  for (let n = 0xf0; n > 0; n--, esi += 0xf4) {
    if (m.u8(esi) === 0xff) continue;
    if (m.u8(esi) === al) return esi;
    for (let i = 1; i <= 0xf0; i++) if (m.u8(esi + i) === al) return esi;
  }
  return null;
}

// FUN_0005ec72: the corner brackets of the lock marker around unit EBP, in the colour
// (+0x62 & 3) * 16 + 0x18, then the colour slot +0x62 & 3; box from FUN_0005ed26 (unit kind
// offsets, table [0xf404c] = 0x13963b, via 0x78f25)
export function lockMarker(g, d, ebp) {
  const m = g.m;
  let ax = (m.u16(ebp + 0x2c) - 1 - g.w(0xf3f60)) & 0xffff;
  let bx = (m.u16(ebp + 0x2e) - 1 - g.w(0xf3f64)) & 0xffff;
  let si = 0;
  let di = 0;
  if (m.u8(ebp + 0x30) !== 0xff) {
    g.setd(0xf404c, S(0x13963b));
    const t = (g.d(0xf404c) + ((m.u8(S(0x1394e8) + m.u8(ebp + 0x30)) << 2) & 0xff)) >>> 0;
    const a = (ax + m.s8(t)) & 0xffff;
    const b = (bx + m.s8(t + 1)) & 0xffff;
    si = (((ax + m.s8(t + 2)) & 0xffff) - a) & 0xffff;
    di = (((bx + m.s8(t + 3)) & 0xffff) - b) & 0xffff;
    ax = a;
    bx = b;
  }
  const team = m.u8(ebp + 0x62) & 3;
  const dl = team * 16 + 0x18; // the pixels (src/render/selection.js drawLock)
  d.hline(ax, bx, 5, dl);
  d.vline(ax, bx, 5, dl);
  ax = (ax + 0xe + si) & 0xffff;
  d.hline(ax, bx, 4, dl);
  ax = (ax + 4) & 0xffff;
  d.vline(ax, bx, 5, dl);
  ax = (ax - 0x12 - si) & 0xffff;
  bx = (bx + 0x12 + di) & 0xffff;
  d.hline(ax, bx, 5, dl);
  bx = (bx - 4) & 0xffff;
  d.vline(ax, bx, 4, dl);
  ax = (ax + 0x12 + si) & 0xffff;
  d.vline(ax, bx, 4, dl);
  ax = (ax - 4) & 0xffff;
  bx = (bx + 4) & 0xffff;
  d.hline(ax, bx, 5, dl);
  d.colour(team);
}

// FUN_00068a38 draw_drag_box (src/game/subsys/dragbox.js): the state effects of the dotted
// rectangle (polyline state, the dots' SVGA bank) and of the brackets of the squads inside
export function drawDragBox(g) {
  if (g.b(0xff37c) === 0) return;
  let d = null;
  dragBoxCore(g, (x, y, dl) => {
    putPixel(g, x, y, dl); // [0xf4328] = 0x3d646: four put pixels (the colour goes into the SVGA model)
    putPixel(g, x + 1, y, dl);
    putPixel(g, x + 1, y + 1, dl);
    putPixel(g, x, y + 1, dl);
  }, (ebp) => {
    if (!d) d = new Draw(g);
    lockMarker(g, d, ebp);
  });
  if (d) d.done();
}

// FUN_00018c6a display_waypoints: numbered waypoints of the unit [0x11d648] (debug, 0x11d633)
export function displayWaypoints(g) {
  const m = g.m;
  if (g.b(0x11d633) === 0) return;
  const ebp = g.d(0x11d648);
  if (ebp === 0) return;
  let esi = m.u32(ebp + 0x14);
  if (m.u8(ebp + 0x31) & 0x20) esi = m.u32(ebp + 0xc);
  while (esi !== 0 && esi !== 0xffffffff) {
    const ax = s16((m.u16(esi) - 8 - g.w(0xf3f60)) & 0xffff);
    const bx = s16((m.u16(esi + 2) - 8 - g.w(0xf3f64)) & 0xffff);
    if (ax > 0 && ax <= s16((g.w(0xf4104) - 0xf) & 0xffff) && bx > 0 && bx <= s16((g.w(0xf4108) - 0xf) & 0xffff)) {
      g.unsupported(0x18cf1, 'waypoint box [0xf4318] and number');
      return;
    }
    esi = m.u32(esi + 4);
  }
}

// FUN_0001aeea show_unit_values (debug 0x11d638)
export function showUnitValues(g) {
  if (g.b(0x11d638) === 0) return;
  g.unsupported(0x1aef7, 'unit values debug display');
}

// FUN_0002bce2 show_objects_values (debug 0xff376)
export function showObjectsValues(g) {
  if (g.b(0xff376) === 0) return;
  g.unsupported(0x2bcef, 'object values debug display');
}

// FUN_0001b212 show_resource (0x11d636, VGA only)
export function showResource(g) {
  if (g.b(0x11d636) === 0) return;
  if (g.b(0xff352) !== 0) return;
  // 0x1b22c: the credit line "<[0x17e72c] * [0xf3d81] / 0xdd> <ratio>" at 0x1a4208, drawn by FUN_00044211
  // (no drawing left in its character loop: the string and the VGA register state remain) [static]
  let edi = S(0x1a4208);
  const q = (BigInt(g.d(0x17e72c)) * BigInt(g.d(0xf3d81))) / 0xddn;
  if (q > 0xffffffffn) { g.unsupported(0x1b241, 'show_resource: DIV overflow'); return; }
  digits69d5a(g, Number(q), 8);
  g.m.copy(edi, S(0xff397), 8);
  edi += 8;
  g.m.w8(edi, 0x20); g.m.w8(edi + 1, 0x20);
  edi += 2;
  g.m.w8(edi, 0);
  const ebx = (g.d(0x14385c) - g.d(0x17e72c)) | 0; // SUB EBX, [..]; JLE (signed; both are small)
  if (ebx > 0) {
    const q1 = Math.floor(g.d(0x17e72c) / ebx);
    if (q1 >= 0x80000000) { g.unsupported(0x1b27d, 'show_resource: CDQ makes the DIV overflow'); return; }
    digits69d5a(g, Math.floor(q1 / 0x11), 5);
    g.m.copy(edi, S(0xff397), 5);
    edi += 5;
    g.m.w8(edi, 0);
  }
  text44211(g, 0x40, 8);
}

// FUN_00025974 draw_building_box: src/game/subsys/building.js

register(0x192e2, drawCursorType);
register(0x19059, showSelectedName);
register(0x19098, drawPointedName);
register(0x19256, drawObjectName);
register(0x4d79b, gpDrawCursorObject);
register(0x4d639, gpGrid);
register(0x4d149, showCurrentOrder);
register(0x5eb6a, printLock);
register(0x68a38, drawDragBox);
register(0x18c6a, displayWaypoints);
register(0x1aeea, showUnitValues);
register(0x2bce2, showObjectsValues);
register(0x1b212, showResource);
