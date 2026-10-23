// Route planner of a move order (FUN_0004b9a2). The map is divided into regions (records of
// 0x88 bytes at [0xf40a8]: +0..+6 box x0, y0, x1, y1, +8 road cell index, +0x28.. next-hop
// region per destination region, 0xff = unreachable). A long move (>= 120 px) snaps both
// ends to the road network (map plane-1 classes 7, 0x33, 0x17) and chains one waypoint per
// region on the way, built from the unit's end. Static addresses in comments.
import { S, D_CODE } from '../memory.js';
import { setupLine as setupLine6c, lineStep as lineStep6c } from './targeting.js';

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
    const r = addWaypoint(g, esi, u.ax, u.bx); // 0x4bab5: its CF is not looked at (ESI stays as it was on a failure)
    if (r !== null) esi = r;
  }
  esi = viaRegions(g, esi, dh, dl); // FUN_0004bd1d
  if (esi === null) return routeFail(g);
  if (g.d(0x134f8c) === 0) {
    esi = addWaypoint(g, esi, g.w(0xf3edd), g.w(0xf3edf));
    if (esi === null) return routeFail(g);
  }
  const last = addWaypoint(g, esi, saved & 0xffff, saved >>> 16); // 0x4bae8: its CF is not looked at either
  if (last !== null) esi = last;
  shortcut(g); // FUN_0004bde7
  if (g.b(0x135211) === 0) smoothRoute(g); // FUN_0004bc51
  return false;
}

// 0x4bac1 / 0x4bae6: the failure exit (POPAD, STC) after the target record was reused: the writes already made stay
function routeFail() {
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

// FUN_0004bde7: with more than 5 links (signed byte [0xff34f]) the second point of the chain
// list 0x134f90 and the second-to-last one ([0xf40e8] - 0x10 ..) are dropped when the line
// between their neighbours runs on road cells only (FUN_0006c89c); a dropped record is
// freed (x/y and next = -1)
function shortcut(g) {
  const m = g.m;
  if (g.sb(0xff34f) <= 5) return;
  const tryDrop = (esi) => {
    let edi = m.u32(esi);
    g.setw(0xf3e87, m.u16(edi));
    g.setw(0xf3e89, m.u16(edi + 2));
    g.setw(0xf3e8b, 0);
    edi = m.u32(esi + 8);
    g.setw(0xf3e8d, m.u16(edi));
    g.setw(0xf3e8f, m.u16(edi + 2));
    g.setw(0xf3e91, 0);
    if (!roadLine(g)) return;
    m.w32(m.u32(esi) + 4, m.u32(esi + 8));
    edi = m.u32(esi + 4);
    m.w32(edi, 0xffffffff);
    m.w32(edi + 4, 0xffffffff);
    g.setb(0xff34f, g.b(0xff34f) - 1);
  };
  tryDrop(S(0x134f90));
  tryDrop((g.d(0xf40e8) - 0x10) >>> 0);
}

// FUN_0006c89c: true (CLC) when every cell stepped by the 3D line (FUN_0006caef set-up, cells
// of plane 1 at ((y << 7) + x) & 0xffff) up to the end is a road (classes 7, 0x33, 0x17)
function roadLine(g) {
  const [ax, bx, cx] = setupLine6c(g);
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  g.setw(0xf3e97, cx);
  const n = g.w(0xf3e9f);
  if (n === 0) { g.unsupported(0x6c8fb, 'road line of length 0 (LOOP with ECX = 0)'); return false; }
  for (let c = n; c > 0; c--) {
    lineStep6c(g);
    const cell = S(0xfa910) + (((g.w(0xf3e89) << 7) + g.w(0xf3e87)) & 0xffff);
    const k = g.m.u8(cell) & 0x7f;
    if (k !== 7 && k !== 0x33 && k !== 0x17) return false;
  }
  return true;
}

// FUN_0004bc51: compare the cost of the planned route (unit position, then every waypoint)
// with the straight line from the unit to the target (the last point). The straight line wins
// on equal or lower cost: the chain is freed and the first record becomes the single target
// again (FUN_0004bd84). Otherwise (outside the path preview, [0x1d5bb5] = 0) +0x98 bit 7 is
// set. Level 5: a straight line crossing two or more cells of class 0x34 / 0x28 costs
// 0xfffffff. The point list is built at 0x134f90.
function smoothRoute(g) {
  const m = g.m;
  let ebx = g.d(0x1ee3b4);
  let edi = S(0x134f90);
  const ebp = g.d(0x1ee3b8);
  m.w16(edi, m.u16(ebp + 0x2c));
  m.w16(edi + 2, m.u16(ebp + 0x2e));
  edi += 4;
  do {
    m.w32(edi, m.u32(ebx));
    edi += 4;
    ebx = m.u32(ebx + 4);
  } while (ebx !== 0);
  m.w32(edi, 0xffffffff);
  const esi = S(0x134f90);
  const edx = pathCost(g, esi);
  edi -= 4;
  m.w32(esi + 4, m.u32(edi));
  m.w32(esi + 8, 0xffffffff);
  g.setb(0x1e5885, 0);
  let eax = pathCost(g, esi);
  if (g.b(0xf3d63) === 5 && g.b(0x1e5885) >= 2) eax = 0xfffffff;
  if (eax > edx) {
    if (g.b(0x1d5bb5) === 0) m.w8(ebp + 0x98, m.u8(ebp + 0x98) | 0x80);
    return;
  }
  for (ebx = g.d(0x1ee3b4); ebx !== 0;) {
    const next = m.u32(ebx + 4);
    m.w32(ebx + 4, 0xffffffff);
    ebx = next;
  }
  addWaypoint(g, g.d(0x1ee3b4), g.w(0x134f94), g.w(0x134f96)); // CF ignored
}

// FUN_00027b7c: summed FUN_00027bce cost of the segments of a point list (x, y words; a word
// 0xffff ends it), total also in [0x1e5880]
export function pathCost(g, esi) {
  const m = g.m;
  g.setd(0x1e5880, 0);
  for (;;) {
    const ax = m.u16(esi), bx = m.u16(esi + 2), cx = m.u16(esi + 4), dx = m.u16(esi + 6);
    if (ax === 0xffff || cx === 0xffff) break;
    g.setd(0x1e5880, (g.d(0x1e5880) + lineCost(g, ax, bx, cx, dx)) >>> 0);
    esi += 4;
  }
  return g.d(0x1e5880);
}

const s16w = (v) => (v << 16) >> 16;

// FUN_00027bce: terrain cost of the cell line from pixel (ax, bx) to (cx, dx): per cell before
// the end, byte [[0xf41e8] + plane-1 class] (from 0xa on halved when the previous cell was
// also >= 0xa); classes 0x34 / 0x28 count in [0x1e5885]. Line state 0xf3e87..0xf3eab, step
// function [0xf4070]. A negative coordinate returns the stale total [0x1e587c].
function lineCost(g, ax, bx, cx, dx) {
  const m = g.m;
  g.setw(0xf3e8b, 0);
  g.setw(0xf3e91, 0);
  g.setw(0xf3e87, ax);
  g.setw(0xf3e89, bx);
  g.setw(0xf3e8d, cx);
  g.setw(0xf3e8f, dx);
  if (s16w(ax) < 0 || s16w(bx) < 0 || s16w(cx) < 0 || s16w(dx) < 0) return g.d(0x1e587c);
  const r = lineSetup(g); // FUN_00027cd9
  g.setw(0xf3e93, r.ax);
  g.setw(0xf3e95, r.bx);
  g.setw(0xf3e97, r.cx);
  let n = g.w(0xf3e9f);
  if (n === 0) return 0;
  for (; n > 0; n--) {
    const cell = m.u8(S(0xfa910) + ((g.w(0xf3e89) << 7) + g.w(0xf3e87))) & 0x7f;
    if (cell === 0x34 || cell === 0x28) g.setb(0x1e5885, g.b(0x1e5885) + 1);
    let cl = m.u8((cell + g.d(0xf41e8)) >>> 0);
    if (cl >= 0xa) {
      if (g.b(0x1e5884) !== 0) cl >>= 1;
      g.setb(0x1e5884, 1);
    } else g.setb(0x1e5884, 0);
    g.setd(0x1e587c, (g.d(0x1e587c) + cl) >>> 0);
    lineStep(g);
  }
  return g.d(0x1e587c);
}

// FUN_00027cd9: 3D Bresenham set-up over cells (x, y, z words 0xf3e87.. start, 0xf3e8d.. end;
// z is 0 from FUN_00027bce); the start becomes the lower-x end. Returns the deltas.
function lineSetup(g) {
  g.setd(0x1e587c, 0);
  g.setb(0x1e5884, 0);
  if (g.w(0xf3e8b) !== 0) g.setw(0xf3e8b, g.w(0xf3e8b) + 1);
  if (g.w(0xf3e91) !== 0) g.setw(0xf3e91, g.w(0xf3e91) + 1);
  for (const a of [0xf3e87, 0xf3e89, 0xf3e8d, 0xf3e8f]) g.setw(a, g.w(a) >>> 4);
  g.setw(0xf3ea1, 1);
  g.setw(0xf3ea3, 1);
  g.setw(0xf3ea5, 1);
  let ax = g.w(0xf3e8d), bx = g.w(0xf3e8f), cx = g.w(0xf3e91);
  if (!(s16w(ax) > s16w(g.w(0xf3e87)))) {
    const t0 = g.w(0xf3e87); g.setw(0xf3e87, ax); ax = t0; g.setw(0xf3e8d, ax);
    const t1 = g.w(0xf3e89); g.setw(0xf3e89, bx); bx = t1; g.setw(0xf3e8f, bx);
    const t2 = g.w(0xf3e8b); g.setw(0xf3e8b, cx); cx = t2; g.setw(0xf3e91, cx);
  }
  ax = (ax - g.w(0xf3e87)) & 0xffff;
  bx = (bx - g.w(0xf3e89)) & 0xffff;
  if (bx & 0x8000) { g.setw(0xf3ea3, 0xffff); bx = (-bx) & 0xffff; }
  cx = (cx - g.w(0xf3e8b)) & 0xffff;
  if (cx & 0x8000) { cx = (-cx) & 0xffff; g.setw(0xf3ea5, 0xffff); }
  const set = (n, a7, a9, ab, fn) => {
    g.setw(0xf3e9f, n);
    g.setw(0xf3ea7, a7); g.setw(0xf3ea9, a9); g.setw(0xf3eab, ab);
    g.setd(0xf4070, S(fn));
  };
  if (s16w(ax) > s16w(bx)) {
    if (!(s16w(cx) > s16w(ax))) { const h = ax >>> 1; set(ax, 0, h, h, 0x27e59); return { ax, bx, cx }; }
  } else if (!(s16w(cx) > s16w(bx))) { const h = bx >>> 1; set(bx, h, 0, h, 0x27ed3); return { ax, bx, cx }; }
  const h = cx >>> 1;
  set(cx, h, h, 0, 0x27f4d);
  return { ax, bx, cx };
}

// [0xf4070]: one Bresenham step (0x27e59 x-major, 0x27ed3 y-major, 0x27f4d z-major)
function lineStep(g) {
  const fn = (g.d(0xf4070) - D_CODE) >>> 0;
  let ax = g.w(0xf3e87), bx = g.w(0xf3e89), dx = g.w(0xf3e8b);
  const d1 = g.w(0xf3e93), d2 = g.w(0xf3e95), d3 = g.w(0xf3e97);
  const sx = g.w(0xf3ea1), sy = g.w(0xf3ea3), sz = g.w(0xf3ea5);
  const sub = (v, d) => (v - d) & 0xffff;
  if (fn === 0x27e59) {
    let si = g.w(0xf3ea9), di = g.w(0xf3eab);
    ax = (ax + sx) & 0xffff;
    si = sub(si, d2); if (si & 0x8000) { si = (si + d1) & 0xffff; bx = (bx + sy) & 0xffff; }
    di = sub(di, d3); if (di & 0x8000) { di = (di + d1) & 0xffff; dx = (dx + sz) & 0xffff; }
    g.setw(0xf3ea9, si); g.setw(0xf3eab, di);
  } else if (fn === 0x27ed3) {
    let si = g.w(0xf3ea7), di = g.w(0xf3eab);
    bx = (bx + sy) & 0xffff;
    si = sub(si, d1); if (si & 0x8000) { si = (si + d2) & 0xffff; ax = (ax + sx) & 0xffff; }
    di = sub(di, d3); if (di & 0x8000) { di = (di + d2) & 0xffff; dx = (dx + sz) & 0xffff; }
    g.setw(0xf3ea7, si); g.setw(0xf3eab, di);
  } else if (fn === 0x27f4d) {
    let si = g.w(0xf3ea7), di = g.w(0xf3ea9);
    dx = (dx + sz) & 0xffff;
    si = sub(si, d1); if (si & 0x8000) { si = (si + d3) & 0xffff; ax = (ax + sx) & 0xffff; }
    di = sub(di, d2); if (di & 0x8000) { di = (di + d3) & 0xffff; bx = (bx + sy) & 0xffff; }
    g.setw(0xf3ea7, si); g.setw(0xf3ea9, di);
  } else {
    g.unsupported(0x27cbf, `line step [0xf4070] = ${fn.toString(16)}`);
    return;
  }
  g.setw(0xf3e87, ax); g.setw(0xf3e89, bx); g.setw(0xf3e8b, dx);
}
