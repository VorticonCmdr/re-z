// Placing a produced gun: the factory keeps finished guns in its queue +0x4b..+0x4e
// (FUN_000424eb, FUN_00042579); Ok in its panel with a queued gun issues command 0xf7
// (FUN_00047383: the first queued gun becomes the team's held object [0xff37d + team], with its
// factory [0x1ee584 + team * 4] and the factory's territory [0x11eac4 + team * 4]); the held gun
// follows the pointer (draw_cursor_object 0x4d79b: the gun on its 16-pixel cell, a red cross
// where it cannot stand); a click on a free cell of that territory issues command 0xfc
// (0x6872b -> FUN_000472f8: the gun unit is created there); an invalid click shows the grid of
// free cells around the pointer (FUN_0004d639, [0x13529f]). Static addresses.
import { S } from '../memory.js';
import { Draw } from './draw.js';
import { findTerritory } from '../territory.js';
import { markerNear } from './walk.js';
import { spawnProduced } from '../spawn.js';
import { compMessage } from './speech.js';
import { rand } from '../core.js';
import { mapCell } from './fxcommon.js';

const s16 = (v) => (v << 16) >> 16;
const w16 = (v) => v & 0xffff;
// FUN_00028ffd: (SI, DI) inside [EAX, ECX] x [EBX, EDX] (signed)
const inside = (si, di, eax, ebx, ecx, edx) => (si | 0) >= (eax | 0) && (si | 0) <= (ecx | 0) && (di | 0) >= (ebx | 0) && (di | 0) <= (edx | 0);

// the gun class byte of item AL (ROBOTS.DAT record -> kind -> weapon +1), 8-bit MULs
export function gunClass(g, al) {
  const m = g.m;
  const base = g.d(0xf3f94);
  const rec = ((al * 0x52) + base + 0x4650) >>> 0;
  const kind = (((0x2c * m.u8(rec + 0x1c)) & 0xffff) + base) >>> 0;
  const wpn = (((0x2a * m.u8(kind + 0x22)) & 0xffff) + base + 0x55f0) >>> 0;
  return m.u8(wpn + 1);
}

// FUN_0009c1c5 as a CF test: the territory record holding (AX, BX), compared by the callers
const territoryAt = (g, ax, bx) => findTerritory(g, ax, bx);

// FUN_0004db5e: the fort slot (0..5) of the offset (AX, BX) from the fort's corner
function fortSlot(ax, bx) {
  ax = s16(ax); bx = s16(bx);
  if (ax < 0x40) return bx < 0x1f ? 3 : bx > 0x50 ? 0 : 5;
  return bx < 0x1f ? 1 : bx > 0x50 ? 2 : 4;
}

// FUN_0004dda6: CF = a gun unit (+0x79 = 2) of any team covers the 32 x 32 box at (AX, BX)
function gunsInBox(g, eax, ebx) {
  const m = g.m;
  for (let i = 0, u = S(0x162e54); i < 0xf0; i++, u += 0xb8) {
    if (!(m.u8(u + 0x31) & 4) || m.u8(u + 0x79) !== 2) continue;
    const x = (m.u16(u + 0x2c) + 7) & 0xfff0, y = (m.u16(u + 0x2e) + 7) & 0xfff0;
    for (const [dx, dy] of [[0, 0], [0x20, 0], [0, 0x20], [0x20, 0x20]]) {
      if (inside(x + dx, y + dy, eax, ebx, eax + 0x20, ebx + 0x20)) return true;
    }
  }
  return false;
}

// FUN_0004de84: CF = a building (not free, not type 2) covers a corner of the 32 x 32 box
function buildingsInBox(g, eax, ebx) {
  const m = g.m;
  for (let i = 0, b = S(0x17c0d8); i < 0x23; i++, b += 0x50) {
    const t = m.u8(b + 4);
    if (t === 0xff || t === 2) continue;
    g.setb(0x10d4bf, t);
    const ty = S(0xd6120) + ((0x4a * t) & 0xffff);
    const w = m.u8(ty + 0x30) << 4;
    let h = ((m.u8(ty + 0x31) << 4) - 0x11) | 0;
    if (t === 1) h += 8;
    g.setd(0xf4138, w >>> 0);
    g.setd(0xf413c, h >>> 0);
    g.setd(0xf4140, m.u16(b));
    g.setd(0xf4144, m.u16(b + 2));
    const x0 = m.u16(b), y0 = m.u16(b + 2);
    for (const [dx, dy] of [[0, 0], [0x20, 0], [0, 0x20], [0x20, 0x20]]) {
      if (inside(eax + dx, ebx + dy, x0, y0, x0 + w, y0 + h)) return true;
    }
  }
  return false;
}

// FUN_00029137: CF = an object of the list 0x1b188c (200 x 0x28: x, y, its record's size
// +0x14 / +0x15) overlaps the 32 x 32 box (FUN_00029011: the box's corners and centre)
function objectsInBox(g, eax, ebx) {
  const m = g.m;
  const x0 = eax & 0xfff0, y0 = ebx & 0xfff0;
  g.setd(0x11f0b0, x0); g.setd(0x11f0b4, y0); g.setd(0x11f0b8, 0x20); g.setd(0x11f0bc, 0x20);
  for (let i = 0, esi = S(0x1b188c); i < 0xc8; i++, esi += 0x28) {
    if (m.u16(esi) === 0xffff) continue;
    const ax = m.u16(esi), bx = m.u16(esi + 2);
    const rec = m.u32(esi + 4);
    const cx = ax + m.u8(rec + 0x14), dx = bx + m.u8(rec + 0x15);
    for (const [px, py] of [[x0, y0], [x0 + 0x20, y0], [x0, y0 + 0x20], [x0 + 0x20, y0 + 0x20], [x0 + 0x10, y0 + 0x10]]) {
      if (inside(px, py, ax, bx, cx, dx)) {
        g.setd(0x11f0b0, esi);
        // EDI: the caller's (POP EDI), [0x13528e] zero-extended at every caller here
        g.setd(0x11f0b4, g.w(0x13528e));
        return true;
      }
    }
  }
  return false;
}

// FUN_000690d3 with [0xf415c] = the terrain table 0x10582d: CF = a corner (+0 / +0x10) of the
// cell is impassable (FUN_0006911b)
function blockedCell(g, ax, bx) {
  const m = g.m;
  g.setd(0xf415c, S(0x10582d));
  for (const [cx, dx] of [[0, 0], [0x10, 0], [0, 0x10], [0x10, 0x10]]) {
    const x = (ax + cx) & 0xffff, y = (bx + dx) & 0xffff;
    const esi = S(0xf6910) + (x >>> 4) + (y & 0xfff0) * 8;
    const c = m.u8(esi + 0x4000) & 0x7f;
    if (m.u8((c + g.d(0xf415c)) >>> 0) === 0xff) return true;
  }
  return false;
}

// FUN_0004db9f (EAX, EBX map; DL class, CX sprite): CF = the gun cannot stand on that cell
// (another territory, the fort's slots in single player, guns, buildings, a marker, objects,
// impassable ground); else [0x13529b] / [0x13529d] = the cell
export function cellInvalid(g, eax, ebx, dl, cx) {
  g.setb(0x1352a1, 0);
  g.setd(0x1352a8, (eax & 0xfff0) >>> 0);
  g.setd(0x1352ac, (ebx & 0xfff0) >>> 0);
  const rec = territoryAt(g, eax & 0xfff0, ebx & 0xfff0);
  const team = g.b(0x1437cf) !== 0 ? 0 : g.b(0xfe91d);
  if (rec !== g.d(0x11eac4 + team * 4)) return true;
  g.setb(0x13529a, dl);
  g.setw(0x135298, cx);
  const si = g.d(0x1352a8) & 0xfff0, di = g.d(0x1352ac) & 0xfff0;
  const fx = g.w(0x1352a4), fy = g.w(0x1352a6);
  if (inside(si, di, fx, fy, fx + 0x90, fy + 0x90)) {
    g.setb(0x1352a1, 1);
    const slot = fortSlot(w16(si - fx), w16(di - fy));
    g.setw(0xf3e97, slot);
    let ax = g.w(0x135244 + slot * 4), bx = g.w(0x135246 + slot * 4);
    if (g.b(0x13529a) !== 2) { ax = w16(ax - 2); bx = w16(bx - 8); }
    ax = w16(ax + fx); bx = w16(bx + fy);
    g.setw(0x13529b, ax);
    g.setw(0x13529d, bx);
    if (gunsInBox(g, ax, bx)) return true;
    if (g.b(0x1437cf) === 0) return true; // single player: the fort's slots are not used here
    g.unsupported(0x4dcd8, 'gun placement in the fort (multiplayer, FUN_000826f9)');
    return true;
  }
  const x = g.w(0x1352a8), y = g.w(0x1352ac);
  if (buildingsInBox(g, x, y)) return true;
  if (gunsInBox(g, x, y)) return true;
  if (markerNear(g, g.d(0x1352a8), g.d(0x1352ac)) !== null) return true; // FUN_0002b70a
  if (objectsInBox(g, x, y)) return true;
  if (blockedCell(g, g.d(0x1352a8), g.d(0x1352ac))) return true;
  g.setw(0x13529b, g.d(0x1352a8) & 0xffff);
  g.setw(0x13529d, g.d(0x1352ac) & 0xffff);
  return false;
}

function pointer(g) {
  if (g.b(0xfe97b) !== 0) return [g.w(0xf3d51), g.w(0xf3d53)];
  return [g.w(0xf3cdb), g.w(0xf3cdd)];
}

// draw_cursor_object 0x4d79b (EDX of the caller is not used: DL is set first)
export function drawCursorObject(g) {
  if (g.drawn) g.drawn.cursorObject = []; // this pass ran draw_cursor_object
  const team = g.b(0xfe91d);
  const item = g.b(0xff37d + team);
  if (((item << 24) >> 24) < 0) return;
  const d = new Draw(g);
  d.log = [];
  d.colour(g.b(0xfe948)); // set_team_colours
  if (g.b(0xfe91e) !== 0 && (team & 3) !== 0) { g.unsupported(0x4d7c4, 'held gun: the fort of another team (multiplayer)'); return; }
  g.setw(0x1352a4, g.w(0xf3d1f));
  g.setw(0x1352a6, g.w(0xf3d21));
  const dl = gunClass(g, item);
  const cx = g.d(0x11ead8 + dl * 4) & 0xffff;
  let [ax, bx] = pointer(g);
  const mx = (ax + g.d(0xf3f60)) & 0xfff0, my = (bx + g.d(0xf3f64)) & 0xfff0;
  g.setw(0x13528a, mx);
  g.setw(0x13528e, my);
  const sx = (mx - g.d(0xf3f60)) | 0, sy = (my - g.d(0xf3f64)) | 0;
  let ex = sx - 0x10, ey = sy - 0x10;
  g.setb(0x1352a0, dl);
  if (dl === 2) { ex += 4; ey += 4; }
  g.setb(0x13529a, dl);
  g.setw(0x135298, cx);
  const si = g.w(0x13528a), di = g.w(0x13528e);
  const fx = g.w(0x1352a4), fy = g.w(0x1352a6);
  const cross = (x, y) => { d.sprite(0xf42ec, x - 8, y - 8, 8); g.setw(0x13529b, 0xffff); };
  if (!inside(si, di, fx, fy, fx + 0x90, fy + 0xa0)) { // 0x4daca: outside the fort's box
    d.sprite(0xf42ec, ex, ey, g.w(0x135298));
    const mxe = (ex + g.d(0xf3f60)) | 0, mye = (ey + g.d(0xf3f64)) | 0;
    g.setw(0x13529b, mxe & 0xffff);
    g.setw(0x13529d, mye & 0xffff);
    // [approx] 0x4dafc passes DL / CX as the blitter [0xf42ec] left them (the oracle: CX = 0x260,
    // DL = 0 for this 32-pixel sprite); they only land in [0x13529a] / [0x135298], which are set
    // again before their next use in single player
    if (cellInvalid(g, mxe, mye, dl, g.w(0x135298)) ||
      buildingsInBox(g, g.w(0x13529b), g.w(0x13529d)) ||
      blockedCell(g, g.w(0x13529b), g.w(0x13529d))) cross(sx, sy);
    finish(g, d);
    return;
  }
  // 0x4d91e: inside the fort's box: the gun on the fort slot under the pointer
  const slot = fortSlot(w16(si - fx), w16(di - fy));
  g.setw(0xf3e97, slot);
  let px = g.w(0x135244 + slot * 4), py = g.w(0x135246 + slot * 4);
  if (g.b(0x13529a) !== 2) { px = w16(px - 2); py = w16(py - 8); }
  px = w16(px + fx); py = w16(py + fy);
  const add = { 5: 0x13bde0, 6: 0x13be00, 4: 0x13bdc0 }[g.b(0x1352a0)];
  if (add !== undefined) { px = w16(px + g.w(add)); py = w16(py + g.w(add + 2)); }
  d.sprite(0xf42ec, (px - g.d(0xf3f60)) | 0, (py - g.d(0xf3f64)) | 0, g.w(0x135298));
  g.setw(0x13529b, px);
  g.setw(0x13529d, py);
  const rec = territoryAt(g, px & 0xfff0, py & 0xfff0);
  let ok = rec === g.d(0x11eac4 + team * 4);
  if (ok) ok = !gunsInBox(g, (px + 4) & 0xffff, (py + 4) & 0xffff) && !objectsInBox(g, (px + 4) & 0xffff, (py + 4) & 0xffff);
  if (!ok) { // 0x4da30: the cross 8 to the right and below the gun's corner
    d.sprite(0xf42ec, (px - 8 - g.d(0xf3f60) + 0x10) | 0, (py - 8 - g.d(0xf3f64) + 0x10) | 0, 8);
    g.setw(0x13529b, 0xffff);
  }
  finish(g, d);
}
function finish(g, d) {
  d.done();
  if (g.drawn) g.drawn.cursorObject = d.log; // replayed by the renderer at this step
}

// FUN_0004d639: the free cells of a 4 x 4 block around the pointer (sprite 0x4e7), while
// [0x13529f] and in the first half of the 8-pass cycle [0xfe92e]; not inside the fort's box
export function gunPlacementGrid(g) {
  if (g.drawn) g.drawn.gunGrid = []; // this pass ran FUN_0004d639 (nothing drawn unless filled below)
  if (g.b(0x13529f) === 0) return;
  if (g.sb(0xfe92e) >= 4) return;
  const team = g.b(0xfe91d);
  if (((g.b(0xff37d + team) << 24) >> 24) < 0) {
    g.unsupported(0x4d757, 'gun grid without a held gun ([0x13529a] / [0x135298] keep the caller\'s EDX / ECX)');
    return;
  }
  let [ax, bx] = pointer(g);
  const mx = (ax + g.d(0xf3f60)) & 0xfff0, my = (bx + g.d(0xf3f64)) & 0xfff0;
  g.setw(0x13528a, mx);
  g.setw(0x13528e, my);
  const fx = g.w(0xf3d1f), fy = g.w(0xf3d21);
  if (inside(mx, my, fx, fy, fx + 0x90, fy + 0xa0)) return;
  const x0 = w16(((mx - g.d(0xf3f60)) | 0) - 0x20), y0 = w16(((my - g.d(0xf3f64)) | 0) - 0x20);
  g.setw(0x135284, x0);
  g.setw(0x135286, y0);
  g.setw(0x13528c, 8);
  g.setb(0x135288, 4);
  g.setb(0x135289, 0);
  g.setw(0xf3e99, x0);
  const d = new Draw(g);
  d.log = [];
  let y = y0;
  for (let r = 0; r < 4; r++, y = w16(y + 0x10)) {
    let x = g.w(0xf3e99);
    for (let c = 0; c < 4; c++, x = w16(x + 0x10)) {
      const k1 = g.w(0x13529b), k2 = g.w(0x13529d);
      // DL / CX of 4db9f are the loop's registers here; draw_cursor_object sets them again
      const bad = cellInvalid(g, w16(x + g.w(0xf3f60)), w16(y + g.w(0xf3f64)), 0, ((4 - r) << 8) | (4 - c));
      g.setw(0x13529d, k2);
      g.setw(0x13529b, k1);
      if (bad || g.b(0x1352a1) !== 0) continue;
      d.sprite(0xf42ec, s16(x), s16(y), 0x4e7);
      g.setb(0x135289, 1);
    }
  }
  d.done();
  if (g.drawn) g.drawn.gunGrid = d.log;
}

// FUN_00042579: item AL enters the factory's queue +0x4b (the others move down)
function queueItem(g, ebp, al) {
  const m = g.m;
  const ax = m.u16(ebp + 0x4c);
  m.w16(ebp + 0x4d, ax);
  m.w8(ebp + 0x4c, m.u8(ebp + 0x4b));
  m.w8(ebp + 0x4b, al);
}

// FUN_000424eb: a finished gun of factory EBP (AL = item). Returns CF (the computer team found no
// place: the caller sets [0x1fb7d8]). A computer team's gun is placed at once (FUN_0009c4ab, with
// [0xff37d] = the item meanwhile); the player's is queued with the "hardware manufactured"
// message ([0x11eab8] = 0xdd for the bar FUN_00027333) and the computer voice (FUN_000463b2(3))
export function gunFinished(g, ebp, al) {
  const m = g.m;
  const team = m.u8(m.u32(ebp + 0x1e) + 8);
  if (g.b(0xfe91e) === 0 && team === 1) {
    const old = g.b(0xff37d); // XCHG [0xff37d], AL
    g.setb(0xff37d, al);
    const saved = g.d(0x11eac4);
    // DL at FUN_0004db9f: what the production rate FUN_00041ca9 (DIV word) left in DX: 100 * hit points
    // modulo the maximum [static]
    const dl = (100 * m.u16(ebp + 0x1c)) % m.u16(ebp + 0x1a) & 0xff;
    const cf = cpuPlaceGun(g, old, m.u32(ebp + 0x1e), dl);
    g.setd(0x11eac4, saved);
    g.setb(0xff37d, old);
    return cf;
  }
  if ((team & 3) === g.b(0xfe91d) && (g.d(0x11eab8) | 0) < 0x88) {
    g.setd(0x10cc0e, 0);
    g.setd(0x11eab8, 0xdd);
    g.setd(0x11eabc, S(0x11edb3));
    g.setd(0x11eac0, ebp);
    if (g.d(0xf3f68) === 0) compMessage(g, 3);
  }
  queueItem(g, ebp, al);
  return false;
}

// FUN_0009c4ab (AL = [0xff37d]'s old value, ESI = EDI = the building's region): the computer
// player's finished gun [0xff37d] is placed. A region with the fort bit (+0x18) first tries the six
// fort slots of the level (letters 0x10d1a3 -> 0x10d299, offsets 0x135244 from the fort corner
// [0xf3d1b]) not covered by a gun (FUN_0004dda6); else the random search over the terrain classes
// 0x2d, 0x35, 0x36, 0x37 (FUN_0009c707: the first cell of the region with the class that
// FUN_0004db9f accepts, its class cleared) accepted when the main RNG & 0x7f is below [0x1f94b0].
// CF: no place [static]
function cpuPlaceGun(g, al, region, dl) {
  const m = g.m;
  g.setb(0xf4138, al);
  g.setd(0xf4140, (m.u16(region + 4) << 4) >>> 0);
  g.setd(0xf4144, (m.u16(region + 6) << 4) >>> 0);
  if (m.u8(region + 0x18) & 1) {
    for (let n = 0; n < 6; n++) {
      const letter = (g.b(0x10d1a3 + 6 * g.b(0xf3d63) + n) - 0x41) & 0xff;
      const slot = (g.b(0x10d299 + letter) - 0x41) & 0xff;
      const ax = w16(g.w(0x135244 + slot * 4) + g.w(0xf3d1b) + 0xc);
      const bx = w16(g.w(0x135246 + slot * 4) + g.w(0xf3d1d) + 0xc);
      if (gunsInBox(g, ax, bx)) continue;
      g.setd(0x11eac4, region);
      g.setb(0x1437cf, 0);
      cpuSpawnGun(g, ax, bx);
      return false;
    }
  }
  g.setw(0x143814, 0xffff);
  g.setw(0x143816, 0xffff);
  g.setw(0x143818, g.b(0x1f94b0));
  for (const cl of [0x2d, 0x35, 0x36, 0x37]) {
    const cell = findGunCell(g, cl, region, dl);
    if (cell === null) continue;
    g.setw(0x143814, cell[0]);
    g.setw(0x143816, cell[1]);
    if (s16(rand(g, 0x9c5a4) & 0x7f) < s16(g.w(0x143818))) return cpuSpawnGun(g, g.w(0x143814), g.w(0x143816)) || false;
  }
  if (g.w(0x143814) === 0xffff) return true;
  return cpuSpawnGun(g, g.w(0x143814), g.w(0x143816)) || false;
}

// FUN_0009c707: the first cell (row by row, 16 pixels) of the region (EDI: x0, y0, x1, y1 in
// 16-pixel units) whose terrain class (+0x4000 of the map cell, low 7 bits) is `cl` and that
// FUN_0004db9f accepts for the computer team ([0x1437cf] = 1); its class bits are cleared
function findGunCell(g, cl, region, dl) {
  const m = g.m;
  g.setb(0x1437d0, cl);
  const x1 = (m.u16(region + 4) << 4) >>> 0, y1 = (m.u16(region + 6) << 4) >>> 0;
  g.setd(0xf4140, x1);
  g.setd(0xf4144, y1);
  let eax = (m.u16(region) << 4) >>> 0, ebx = (m.u16(region + 2) << 4) >>> 0;
  for (;;) {
    const esi = mapCell(eax, ebx);
    if ((m.u8(esi + 0x4000) & 0x7f) === g.b(0x1437d0)) {
      g.setd(0x11eac4, region);
      g.setb(0x1437cf, 1);
      const bad = cellInvalid(g, eax, ebx, dl, cl); // CX = the class (CH = 0), DL from the caller
      g.setb(0x1437cf, 0);
      if (!bad) {
        m.w8(esi + 0x4000, m.u8(esi + 0x4000) & 0x80);
        return [eax & 0xffff, ebx & 0xffff];
      }
    }
    eax = (eax + 0x10) >>> 0;
    if (eax < x1) continue;
    eax = (m.u16(region) << 4) >>> 0;
    ebx = (ebx + 0x10) | 0;
    if (ebx < (y1 | 0)) continue;
    return null;
  }
}

// FUN_0009c653: the gun item [0xff37d] stands at (AX - 0xc, BX - 0xc) (a further 4 less unless its
// class is 2), team 1: FUN_0004fb02 with [0xff37b] = [0x1396e4] = 1, +0x81 of the new unit = 0
function cpuSpawnGun(g, ax, bx) {
  const m = g.m;
  const item = g.b(0xff37d);
  const cls = gunClass(g, item);
  ax = w16(ax - 0xc); bx = w16(bx - 0xc);
  if (cls !== 2) { ax = w16(ax - 4); bx = w16(bx - 4); }
  g.setw(0xf3f43, ax);
  g.setw(0xf3f45, bx);
  g.setb(0xff20a, 1);
  g.setb(0xfea7b + item, cls);
  g.setb(0xff37b, 1);
  g.setb(0x1396e4, 1);
  g.setb(0xff209, 0);
  spawnProduced(g, 0, item); // FUN_0004fb02 (ESI = 0, EAX = the item: [static] AL of the caller)
  const ebp = g.d(0x13635c);
  m.w16(ebp + 0x81, 0);
  g.setb(0x1396e4, 0);
  g.setb(0xff37b, 0);
  return false;
}

// command 0xf7 (FUN_00047383): the first queued gun of factory [0xf4048] becomes team
// [0xf3e0f]'s held object
export function takeQueuedGun(g) {
  const m = g.m;
  const team = g.w(0xf3e0f) & 3;
  const ebp = (g.d(0xf4048) + S(0x17c0d8)) >>> 0;
  if (team !== m.u8(m.u32(ebp + 0x1e) + 8)) return;
  const al = m.u8(ebp + 0x4b);
  m.w16(ebp + 0x4b, m.u16(ebp + 0x4c));
  m.w8(ebp + 0x4d, m.u8(ebp + 0x4e));
  m.w8(ebp + 0x4e, 0xff);
  g.setb(0xff37d + team, al);
  g.setd(0x1ee584 + team * 4, ebp);
  g.setd(0x11eac4 + team * 4, m.u32(ebp + 0x1e));
}

// command 0xfc (FUN_000472f8): the held gun [0xf4048] of team [0xf3e13] placed at
// ([0xf3e0f], [0xf3e11]) with class [0xf3e14]
export function placeGun(g) {
  const m = g.m;
  g.setw(0xf3f43, g.w(0xf3e0f));
  g.setw(0xf3f45, g.w(0xf3e11));
  const ax = g.w(0xf3e13);
  g.setb(0xff20a, ax & 0xff);
  const item = g.b(0xf4048);
  g.setb(0xfea7b + item, ax >> 8);
  g.setb(0xff37b, 1);
  g.setb(0x1396e4, 1);
  g.setb(0xff209, 0);
  if (!spawnProduced(g, 0, item)) return; // FUN_0004fb02 (ESI = 0, EAX = the item)
  const ebp = g.d(0x13635c);
  m.w16(ebp + 0x81, 0);
  g.setb(0x1396e4, 0);
  g.setb(0xff37b, 0);
  const team = m.u8(ebp + 0x31) & 3;
  g.setb(0xff37d + team, 0xff);
  if (g.b(0xfe91d) === team) g.setb(0x13529f, 0);
}

// 0x6872b: a click while holding a gun: on a valid cell command 0xfc, else (after two such
// clicks) the grid
export function placementClick(g, issueCommand) {
  const team = g.b(0xfe91d);
  const dl = gunClass(g, g.b(0xff37d + team));
  g.setb(0x1396e2, dl);
  g.setw(0x13528a, g.w(0x13529b) & 0xfff0);
  g.setw(0x13528e, g.w(0x13529d) & 0xfff0);
  if (g.w(0x13529b) === 0xffff) { // 0x68811
    if (g.b(0x11ed93) !== 0) {
      g.setb(0x11ed93, g.b(0x11ed93) - 1);
      if (g.b(0x11ed93) === 0) {
        g.setb(0x13529f, 0x20);
        g.setb(0x11ed93, 2);
      }
    }
    return;
  }
  const ax = g.w(0x13529b);
  let bx = g.w(0x13529d);
  if (dl !== 2 && dl !== 4 && dl !== 5) bx = w16(bx + 4);
  g.setw(0xf3e0f, ax);
  g.setw(0xf3e11, bx);
  g.setw(0xf3e13, team | (dl << 8));
  g.setb(0xf4048, g.b(0xff37d + team)); // MOV [0xf4048],AL (the low byte)
  g.setb(0xff210, 0xfc);
  issueCommand(g); // FUN_00046a75
}
