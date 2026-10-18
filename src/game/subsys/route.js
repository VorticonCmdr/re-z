// Route planner of a move order (FUN_0004b9a2). The map is divided into regions (records of
// 0x88 bytes at [0xf40a8]: +0..+6 box x0, y0, x1, y1, +8 road cell index, +0x28.. next-hop
// region per destination region, 0xff = unreachable). A long move (>= 120 px) snaps both
// ends to the road network (map plane-1 classes 7, 0x33, 0x17) and chains one waypoint per
// region on the way, built from the unit's end. Static addresses in comments.
import { S } from '../memory.js';

const s16 = (v) => (v << 16) >> 16;
const isRoad = (c) => c === 7 || c === 0x33 || c === 0x17;
const cellAt = (ax, bx) => S(0xf6910) + ((ax & 0xffff) >>> 4) + (bx & 0xfff0) * 8; // FUN_0005f36d

// FUN_0004b9a2: EBP = unit, rec = the target record (x, y, next; next = 0). Returns CF.
export function planRoute(g, ebp, rec) {
  const m = g.m;
  g.setd(0xf41e8, S(m.u8(ebp + 0x79) === 1 ? 0x1058b3 : 0x105870));
  g.setb(0xff34f, 0);
  g.setd(0xf40e8, S(0x134f90));
  g.setd(0x1ee3b4, rec);
  g.setd(0x1ee3b8, ebp);
  // squared distance with 16-bit IMULs (DX:AX joined into EDX)
  const tx = m.u16(rec), ty = m.u16(rec + 2);
  const dx = s16((tx - m.u16(ebp + 0x2c)) & 0xffff);
  g.setw(0x1dc281, ty);
  const dy = s16((ty - m.u16(ebp + 0x2e)) & 0xffff);
  const d2 = ((dx * dx) >>> 0) + ((dy * dy) >>> 0);
  if ((d2 >>> 0) < 0x3840) return true;
  const t = nearestRoad(g, ebp, tx, ty); // FUN_0004bec2
  if (!t) return true;
  g.setd(0x134f8c, g.d(0x134f88));
  const u = nearestRoad(g, ebp, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
  if (!u) return true;
  g.setw(0xf3edd, t.ax);
  g.setw(0xf3edf, t.bx);
  const dh = regionAt(g, t.ax, t.bx); // FUN_0004b969
  if (dh === null) return true;
  const dl = regionAt(g, u.ax, u.bx);
  if (dl === null) return true;
  if (dl === dh) return true;
  if (nextHop(g, dh, dl) === 0xff) return true; // FUN_0004bb07
  // 0x4baa3: the target record is reused for the route; its x/y are kept on the stack
  const saved = m.u32(rec);
  m.w32(rec + 4, 0xffffffff);
  let esi = rec;
  if (g.d(0x134f88) === 0) {
    esi = addWaypoint(g, esi, u.ax, u.bx);
    if (esi === null) return routeFail(g);
  }
  esi = viaRegions(g, esi, dh, dl); // FUN_0004bd1d
  if (esi === null) return routeFail(g);
  if (g.d(0x134f8c) === 0) {
    esi = addWaypoint(g, esi, g.w(0xf3edd), g.w(0xf3edf));
    if (esi === null) return routeFail(g);
  }
  esi = addWaypoint(g, esi, saved & 0xffff, saved >>> 16);
  if (esi === null) return routeFail(g);
  shortcut(g); // FUN_0004bde7
  if (g.b(0x135211) === 0) g.unsupported(0x4bafb, 'route smoothing FUN_0004bc51');
  return false;
}

function routeFail(g) {
  g.unsupported(0x4bac1, 'route planner failure after the target record was reused');
  return true;
}

// FUN_0004bec2: road point for (ax, bx): the cell itself when it is a road (0x134f88 = 1),
// else the nearest road hit by 8 rays (cost = cells, +16 when a blocked cell was crossed,
// diagonals x1.5), snapped by FUN_0004c3ab. null = no road found (CF).
export function nearestRoad(g, ebp, ax, bx) {
  const m = g.m;
  for (let i = 0; i < 8; i++) g.setw(0x135030 + i * 2, 0xffff);
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  g.setd(0x134f88, 0);
  const esi = cellAt(ax, bx) + 0x4000;
  if (isRoad(m.u8(esi) & 0x7f)) {
    g.setd(0x134f88, 1);
    return snapToRoad(g, g.w(0xf3e93), g.w(0xf3e95));
  }
  const table = m.u32(ebp + 0x18);
  const rays = [[-0x80, 0, 0xfff0, false], [0x80, 0, 0x10, false], [1, 0x10, 0, false], [-1, 0xfff0, 0, false],
    [-0x7f, 0x10, 0xfff0, true], [0x81, 0x10, 0x10, true], [0x7f, 0xfff0, 0x10, true], [-0x81, 0xfff0, 0xfff0, true]];
  rays.forEach(([step, sx, sy, diag], i) => {
    const x0 = g.w(0xf3e93), y0 = g.w(0xf3e95);
    g.setw(0xf3e97, sx);
    g.setw(0xf3e99, sy);
    g.setw(0xf3e9d, 0);
    const { cl, dl } = ray(g, esi, step, table);
    if (cl) {
      let di = (g.w(0xf3e9d) + ((dl << 4) & 0xff)) & 0xffff;
      if (diag) di = (di + (di >>> 1)) & 0xffff;
      g.setw(0x135030 + i * 2, di);
      g.setw(0x135040 + i * 4, g.w(0xf3e93));
      g.setw(0x135042 + i * 4, g.w(0xf3e95));
    }
    g.setw(0xf3e95, y0);
    g.setw(0xf3e93, x0);
  });
  let best = 0xffff;
  let dh = 0;
  for (let i = 0; i < 8; i++) {
    const v = g.w(0x135030 + i * 2);
    if (v < best) { best = v; dh = i; }
  }
  if (best === 0xffff) return null;
  g.setw(0xf3e95, (dh << 2) & 0xff);
  const k = g.w(0xf3e95);
  return snapToRoad(g, g.w(0x135040 + k), g.w(0x135042 + k));
}

// FUN_0004c4e1: walk one ray from the cell `esi` (map position 0xf3e93/0xf3e95, steps
// 0xf3e97/0xf3e99) inside 0 < x, y < 0x800 until a road cell (CL = 1); DL = 1 once a cell
// blocked in the unit's terrain table was crossed; 0xf3e9d counts the cells.
function ray(g, esi, step, table) {
  const m = g.m;
  let cl = 0, dl = 0;
  for (let guard = 0; ; guard++) {
    if (guard > 0x1000) { g.unsupported(0x4c4e2, 'ray does not terminate'); break; }
    const x = g.w(0xf3e93), y = g.w(0xf3e95);
    if (x === 0 || x >= 0x800 || y === 0 || y >= 0x800) break;
    const al = m.u8(esi) & 0x7f;
    if (isRoad(al)) {
      cl = 1;
      g.setw(0xf3e9d, g.w(0xf3e9d) + 1);
      break;
    }
    if (m.u8((table + al) >>> 0) !== 0) dl = 1; // XLAT
    g.setw(0xf3e9d, g.w(0xf3e9d) + 1);
    esi = (esi + step) >>> 0;
    g.setw(0xf3e93, x + g.w(0xf3e97));
    g.setw(0xf3e95, y + g.w(0xf3e99));
  }
  return { cl, dl };
}

// FUN_0004c3ab: centre a point on a road of width 2 or 4 cells (0x134f80/0x134f84); a point
// off the road is returned unchanged
function snapToRoad(g, ax, bx) {
  const m = g.m;
  let eax = ax & 0xfff0;
  let ebx = bx & 0xfff0;
  g.setd(0x134f80, eax);
  g.setd(0x134f84, ebx);
  const cell = cellAt(eax, ebx) + 0x4000;
  if (!isRoad(m.u8(cell) & 0x7f)) return { ax, bx };
  // horizontal
  let esi = cell;
  let ecx = 0;
  for (;;) {
    if (!isRoad(m.u8(esi) & 0x7f)) break;
    ecx++;
    esi--;
    eax = (eax - 0x10) | 0;
    if (!(eax > 0)) break;
  }
  if (ecx <= 4) {
    ecx = 0;
    esi++;
    eax = (eax + 0x10) | 0;
    for (;;) {
      if (!isRoad(m.u8(esi) & 0x7f)) break;
      ecx++;
      esi++;
      eax = (eax + 0x10) | 0;
      if (!(s16(eax & 0xffff) < g.sw(0xf3d17))) break;
    }
    if (ecx === 4) g.setd(0x134f80, (eax - 0x30) >>> 0);
    else if (ecx === 2) g.setd(0x134f80, (eax - 0x20) >>> 0);
  }
  // vertical
  esi = cell;
  ecx = 0;
  for (;;) {
    if (!isRoad(m.u8(esi) & 0x7f)) break;
    ecx++;
    esi -= 0x80;
    ebx = (ebx - 0x10) | 0;
    if (!(ebx > 0)) break;
  }
  if (ecx <= 4) {
    ecx = 0;
    esi += 0x80;
    ebx = (ebx + 0x10) | 0;
    for (;;) {
      if (!isRoad(m.u8(esi) & 0x7f)) break;
      ecx++;
      esi += 0x80;
      ebx = (ebx + 0x10) | 0;
      if (!(s16(ebx & 0xffff) < g.sw(0xf3d19))) break;
    }
    if (ecx === 4) g.setd(0x134f84, (ebx - 0x30) >>> 0);
    else if (ecx === 2) g.setd(0x134f84, (ebx - 0x20) >>> 0);
  }
  return { ax: (g.d(0x134f80) + 0xf) & 0xffff, bx: (g.d(0x134f84) + 0xf) & 0xffff };
}

// FUN_0004b969: region (0x60 records of 0x88 bytes at [0xf40a8]) whose box contains (ax, bx)
export function regionAt(g, ax, bx) {
  const m = g.m;
  let esi = g.d(0xf40a8);
  for (let dl = 0; dl < 0x60; dl++, esi += 0x88) {
    if (m.u16(esi) === 0) continue;
    if (ax < m.u16(esi) || ax > m.u16(esi + 4)) continue;
    if (bx < m.u16(esi + 2) || bx > m.u16(esi + 6)) continue;
    return dl;
  }
  return null;
}

// FUN_0004bb07: next region from `from` towards `to`
export function nextHop(g, from, to) {
  return g.m.u8(((0x88 * from + g.d(0xf40a8)) >>> 0) + 0x28 + to);
}

// FUN_0004bd84: take the first free waypoint record from `esi` on, set it to (ax, bx, 0) and
// link it after `esi` (unless it is `esi` itself); linked records are listed at [0xf40e8].
// Returns the new tail or null (CF).
function addWaypoint(g, esi, ax, bx) {
  const m = g.m;
  let edi = esi;
  for (;;) {
    if (m.u32(edi + 4) === 0xffffffff) break;
    edi += 8;
    // past the order pool 0xd7adb..0xe10db only the path preview (0x10cbe3 = 1, FUN_0005eefa)
    // may continue, up to the end of its records 0x139394..0x139484
    if (edi >= S(0xe10db) && !(g.b(0x10cbe3) === 1 && edi < S(0x139484))) return null;
  }
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  m.w32(edi + 4, 0);
  if (esi === edi) return edi;
  m.w32(esi + 4, edi);
  g.setb(0xff34f, g.b(0xff34f) + 1);
  let ebx = g.d(0xf40e8);
  m.w32(ebx, esi);
  ebx += 4;
  g.setd(0xf40e8, ebx);
  if (ebx >= S(0x135030)) return null;
  return edi;
}

// FUN_0004bd1d: one waypoint (the road cell +8 of each region) per region from `dl` to `dh`
function viaRegions(g, esi, dh, dl) {
  const m = g.m;
  const bl = dh;
  for (;;) {
    if (bl === dl) return esi;
    let edi = ((0x88 * dl) & 0xffff) + g.d(0xf40a8);
    dl = m.u8((bl + edi + 0x28) >>> 0);
    if (dl === 0xff) return null;
    edi = (0x88 * dl + g.d(0xf40a8)) >>> 0;
    if (bl === dl) return esi;
    const w = m.u16(edi + 8);
    const ax = ((w & 0x7f) << 4) + 0xf;
    const bx = ((w & 0xff80) >>> 3) + 0xf;
    esi = addWaypoint(g, esi, ax, bx);
    if (esi === null) return null;
  }
}

// FUN_0004bde7: with more than 5 links, drop the first and last intermediate points when
// there is a free line (FUN_0006c89c)
function shortcut(g) {
  if (g.sb(0xff34f) <= 5) return;
  g.unsupported(0x4bdf4, 'route shortcut FUN_0006c89c');
}
