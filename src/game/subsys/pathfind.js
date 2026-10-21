// Pathfinder coroutine (FUN_0004b426 and the body at 0x4a150). Static addresses in comments.
// [0xf3fbc] holds the resume address (live code address; -1 when idle), [0xf3f90] the unit
// being routed. The body runs with its own registers: the wrapper loads EAX..EBP from
// 0x1351f4..0x13520f before CALL [0xf3fbc] and stores them back after the RET, so every
// yield leaves the register values in memory. The port keeps the registers in an explicit
// object `r` (u32 each) with the original's partial-register semantics.
import { S } from '../memory.js';
import { unitTarget, playerUnitBlocked, walkStep, orderDone } from './walk.js';
import { stopUnit } from './orders.js';
import { startMove, dropChains } from './movement.js';
import { updateMapPosition } from '../units.js';
import { planRoute, pathCost } from './route.js';

const CODE = 0x20f000; // live - static for obj1
const REGS = 0x1351f4; // EAX, EBX, ECX, EDX, ESI, EDI, EBP
const NAMES = ['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp'];

// 0x4b433: a search is in progress: resume it for unit [0xf3f90]
export function resumeSearch(g) {
  const m = g.m;
  const ebp = g.d(0xf3f90);
  g.setd(0xf3f84, S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff));
  let ebx = m.u32(ebp + 0x18);
  m.w8(ebx + 0x18, 0xff);
  m.w8(ebx + 0x19, 0xff);
  m.w8((((m.u8(ebp + 0x31) & 3) + 0x18) + m.u32(ebp + 0x18)) >>> 0, 0);
  ebx = m.u32(ebp + 0x18);
  m.w8(ebx + 0x1c, 0xff);
  const st = m.u8(ebp + 0x30);
  if (st !== 0x22 && st !== 0x20 && st !== 0x24 && st !== 0x26) {
    const kind = m.u8(ebp + 0x79);
    if (kind === 1 || kind === 3) m.w8(ebx + 0x1c, 0);
  }
  const eax = m.u32(ebp + 0x1c);
  const saved = m.u16(eax + 0x18);
  m.w16(eax + 0x18, m.u16(ebx + 0x18));
  const r = {};
  NAMES.forEach((n, i) => { r[n] = g.d(REGS + 4 * i); });
  body(g, r, (g.d(0xf3fbc) - CODE) >>> 0);
  NAMES.forEach((n, i) => { g.setd(REGS + 4 * i, r[n]); });
  m.w16(eax + 0x18, saved);
  m.w8(m.u32(ebp + 0x18) + 0x1c, 0xff);
}

const yieldTo = (g, a) => g.setd(0xf3fbc, S(a));

// The four wall-follow searches of a soldier (0x4a1db..0x4a27b): start (CF = direction not
// possible), trace record, resume address of its yields. Each runs at most 0x13 more passes
// ([0xff329] = 0x14), 0x28 steps (FUN_0004ac8e) per pass.
const SEARCHES = [
  [0x4a1db, 0x4a1f4, 0x4a203, 0x135060, 0xffffff80, false], // FUN_0004a4bd: up
  [0x4a203, 0x4a21c, 0x4a22b, 0x1350c4, 0x80, false], // FUN_0004a5fd: down
  [0x4a22b, 0x4a244, 0x4a253, 0x135128, 1, true], // FUN_0004abde: right
  [0x4a253, 0x4a26c, 0x4a27b, 0x13518c, 0xffffffff, true], // FUN_0004ac36: left
];

// The four searches of a robot (0x4a3b8..0x4a498): start FUN_0004a51d / FUN_0004a555 (from
// the x-blocking cell, FUN_0004a789) and FUN_0004a58d / FUN_0004a5c5 (y, FUN_0004a7b4), the
// follower entry stored in [0xf40cc] (the follower changes it when it turns).
const ROBOT_SEARCHES = [
  [0x4a3b8, 0x4a3e0, 0x4a3f0, 0x135060, 0xffffff80, false, 0x4ad4e],
  [0x4a3f0, 0x4a418, 0x4a428, 0x1350c4, 0x80, false, 0x4ae72],
  [0x4a428, 0x4a450, 0x4a460, 0x135128, 1, true, 0x4af97],
  [0x4a460, 0x4a488, 0x4a498, 0x13518c, 0xffffffff, true, 0x4b0b6],
];

// The coroutine body from resume address `at` up to the next yield (MOV [0xf3fbc],next; RET)
function body(g, r, at) {
  const m = g.m;
  for (;;) {
    const rs = ROBOT_SEARCHES.find((x) => x[0] === at || x[1] === at);
    if (rs) {
      const [start, again, next, rec, edx, yAxis, entry] = rs;
      if (at === start) {
        if (robotSearchStart(g, r, rec, edx, yAxis)) { at = next; continue; }
        g.setd(0xf40cc, S(entry));
        r.edx = edx;
        g.setb(0xff329, 0x14);
        yieldTo(g, again);
        return;
      }
      g.setb(0xff329, g.b(0xff329) - 1);
      if (g.b(0xff329) === 0) { at = next; continue; }
      if (robotFollow(g, r)) { yieldTo(g, again); return; } // CALL [0xf40cc]
      at = next;
      continue;
    }
    const s = SEARCHES.find((x) => x[0] === at || x[1] === at);
    if (s) {
      const [start, again, next, rec, edx, yAxis] = s;
      if (at === start) {
        if (searchStart(g, r, rec, edx, yAxis)) { at = next; continue; }
        g.setb(0xff329, 0x14);
        yieldTo(g, again);
        return;
      }
      g.setb(0xff329, g.b(0xff329) - 1);
      if (g.b(0xff329) === 0) { at = next; continue; }
      if (follow(g, r)) { yieldTo(g, again); return; } // FUN_0004ac8e
      at = next;
      continue;
    }
    switch (at) {
      case 0x4a130: // retry from FUN_0004a7f1 (ADD ESP,4 drops its return address)
        r.ebp = g.d(0xf3f90);
        g.setb(0xff338, 2);
        if (m.u8(r.ebp + 0x79) === 1) { at = 0x4a388; continue; }
        g.setb(0xff338, g.b(0xff338) - 1);
        at = 0x4a150;
        continue;
      case 0x4a150:
        startCell(g, r); // FUN_0004a310
        r.eax = 0;
        r.edi = 0;
        clearScratch(g, r); clearScratch(g, r); clearScratch(g, r);
        yieldTo(g, 0x4a173);
        return;
      case 0x4a173:
        clearScratch(g, r); clearScratch(g, r); clearScratch(g, r);
        yieldTo(g, 0x4a18d);
        return;
      case 0x4a18d:
        clearScratch(g, r); clearScratch(g, r);
        // FUN_0004b569: the four wall-follow traces (0x135060, 4 x 0x64 bytes) = 0xff
        r.edi = S(0x135060);
        r.eax = 0xffffffff;
        m.fill(r.edi, 0x190, 0xff);
        r.edi = (r.edi + 0x190) >>> 0;
        r.ecx = 0;
        yieldTo(g, 0x4a1a7);
        return;
      case 0x4a1a7:
        if (m.u8(r.ebp + 0x79) === 1) { at = 0x4a388; continue; }
        r.ebp = g.d(0xf3f90);
        r.eax = m.u32(r.ebp + 0x18);
        m.w8(r.eax + 0x1e, 0xff);
        markTargetLine(g, r); // FUN_0004b699 (CF not tested)
        r.ebp = g.d(0xf3f90);
        r.eax = m.u32(r.ebp + 0x18);
        m.w8(r.eax + 0x1e, 0);
        yieldTo(g, 0x4a1db);
        return;
      case 0x4a27b:
        yieldTo(g, 0x4a286);
        return;
      case 0x4a286:
        if (finish(g, r)) { at = 0x4a130; continue; } // FUN_0004a7f1
        r.ebp = g.d(0xf3f90);
        m.w8(r.ebp + 0x65, 0);
        g.setd(0xf3fbc, 0xffffffff);
        return;
      case 0x4a388: // robots: the line to the target, then four searches with a 2x2 footprint
        r.ebp = g.d(0xf3f90);
        r.eax = m.u32(r.ebp + 0x18);
        m.w8(r.eax + 0x1e, 0xff);
        {
          const cf = markTargetLine(g, r); // FUN_0004b699
          r.ebp = g.d(0xf3f90);
          r.eax = m.u32(r.ebp + 0x18);
          m.w8(r.eax + 0x1e, 0);
          if (cf) { at = 0x4a2a0; continue; }
        }
        yieldTo(g, 0x4a3b8);
        return;
      case 0x4a2a0:
        noWay(g, r); // FUN_0004a2ba
        r.ebp = g.d(0xf3f90);
        m.w8(r.ebp + 0x65, 0);
        g.setd(0xf3fbc, 0xffffffff);
        return;
      case 0x4a498:
        yieldTo(g, 0x4a4a3);
        return;
      case 0x4a4a3:
        if (finish(g, r)) { at = 0x4a130; continue; } // FUN_0004a7f1
        r.ebp = g.d(0xf3f90);
        m.w8(r.ebp + 0x65, 0);
        g.setd(0xf3fbc, 0xffffffff);
        return;
      default:
        g.unsupported(at, `pathfinder resume 0x${at.toString(16)}`);
        return;
    }
  }
}

// ---- register helpers (x86 partial registers) ----
const AL = (r) => r.eax & 0xff;
const AH = (r) => (r.eax >>> 8) & 0xff;
const setAL = (r, v) => { r.eax = ((r.eax & 0xffffff00) | (v & 0xff)) >>> 0; };
const setAH = (r, v) => { r.eax = ((r.eax & 0xffff00ff) | ((v & 0xff) << 8)) >>> 0; };
const lo16 = (x, v) => ((x & 0xffff0000) | (v & 0xffff)) >>> 0;
const s16 = (v) => (v << 16) >> 16;
const s8 = (v) => (v << 24) >> 24;
// MOV AL,[p]; AND AL,0x7f; XLAT (EBX = height table): true when the result is negative
function xlatBlocked(g, r, p) {
  setAL(r, g.m.u8(p) & 0x7f);
  setAL(r, g.m.u8((r.ebx + AL(r)) >>> 0));
  return (AL(r) & 0x80) !== 0;
}

// FUN_0004a4bd / FUN_0004a5fd / FUN_0004abde / FUN_0004ac36: set up one search. The trace
// record `rec` (byte 0 = steps, byte 1 = cells (negated when the target line was reached),
// cell offsets from +2) starts empty; the first cell is the blocking cell's free side next to
// the start (FUN_0004a65d for the x-blocking cell [0xf40e0], FUN_0004a6ef for the y one
// [0xf40e4]), tried from the start cell and its two neighbours across the direction.
// Returns CF (true = no start).
function searchStart(g, r, rec, edx, yAxis) {
  const m = g.m;
  blockingCells(g, r); // FUN_0004ab70
  m.w16(S(rec), 0);
  g.setd(0xf40d0, S(rec));
  g.setd(0xf40d4, S(rec) + 2);
  g.setb(0xff323, 0);
  const check = yAxis ? checkY : checkX;
  const step = yAxis ? 1 : 0x80;
  if (check(g, r)) {
    g.setb(0xff323, 1);
    r.esi = (r.esi + step) >>> 0;
    if (check(g, r)) {
      r.esi = (r.esi - 2 * step) >>> 0;
      if (check(g, r)) return true;
    }
  }
  // FUN_0004aba3: EBP = the scratch cell of ESI, marked 0
  r.ebp = (r.esi - S(0xfa910) + g.d(0xf3f8c)) >>> 0;
  m.w8(r.ebp, 0);
  setAH(r, 1);
  r.edx = edx;
  return false;
}

// FUN_0004a51d / FUN_0004a555 (x: FUN_0004a789) and FUN_0004a58d / FUN_0004a5c5 (y:
// FUN_0004a7b4): a robot's search starts at the start cell's column on the x-blocking cell's
// row, or at the start cell's row on the y-blocking cell's column (one row up when that is the
// cell right above the blocking one). Returns CF (true = no such blocking cell).
function robotSearchStart(g, r, rec, edx, yAxis) {
  const m = g.m;
  blockingCells(g, r); // FUN_0004ab70
  m.w16(S(rec), 0);
  g.setd(0xf40d0, S(rec));
  g.setd(0xf40d4, S(rec) + 2);
  const base = S(0xfa910);
  if (!yAxis) {
    r.edi = g.d(0xf40e0);
    if (r.edi === 0) return true;
    r.eax = ((r.edi - base) & 0xff80) >>> 0;
    r.esi = ((((r.esi - base) & 0x7f) + r.eax) + base) >>> 0;
  } else {
    r.edi = g.d(0xf40e4);
    if (r.edi === 0) return true;
    r.eax = (r.edi - base) & 0x7f;
    r.esi = ((((r.esi - base) & 0xff80) | r.eax) + base) >>> 0;
    if (r.esi < r.edi) {
      r.eax = (r.edi - 0x80) >>> 0;
      if (r.esi === r.eax) r.esi = (r.esi - 0x80) >>> 0;
    }
  }
  // FUN_0004aba3
  r.ebp = (r.esi - base + g.d(0xf3f8c)) >>> 0;
  m.w8(r.ebp, 0);
  setAH(r, 1);
  r.edx = edx;
  return false;
}

// The robot wall follower (entries 0x4ad4e up, 0x4ae72 down, 0x4af97 right, 0x4b0b6 left;
// [0xf40cc] = the entry of the current direction, so the next pass resumes there): up to 0x28
// steps with the budget [0xf3e79] = 0x4b. The footprint is 2x2 cells: two cells ahead, two
// wall cells (EDI, EDI + 0x80 / + 1); each step marks the four scratch cells EBP, +1, +0x80,
// +0x81 with AH (a 0xff there: the line to the target is reached). Blocked ahead: step back,
// append the cell and turn away from the wall; the wall ends: append the cell and turn around
// it (both without counting a step). CF = not finished.
const RF = {
  up: { d: 0xffffff80, entry: 0x4ad4e, ahead: [0, 1], wall: [0, 0x80] },
  down: { d: 0x80, entry: 0x4ae72, ahead: [0x80, 0x81], wall: [0, 0x80] },
  right: { d: 1, entry: 0x4af97, ahead: [1, 0x81], wall: [0, 1] },
  left: { d: 0xffffffff, entry: 0x4b0b6, ahead: [0, 0x80], wall: [0, 1] },
};
// [blocked ahead: EDI from ESI, dir if ESI >= EDI, else], [wall end: ...]
const RF_TURN = {
  up: [[-0x80, 'right', 'left'], [0x100, 'left', 'right']],
  down: [[0x100, 'right', 'left'], [-0x80, 'left', 'right']],
  right: [[2, 'down', 'up'], [-1, 'up', 'down']],
  left: [[-1, 'down', 'up'], [2, 'up', 'down']],
};
function robotFollow(g, r) {
  const m = g.m;
  const at = (g.d(0xf40cc) - CODE) >>> 0;
  let dir = Object.keys(RF).find((k) => RF[k].entry === at);
  if (!dir) { g.unsupported(at, 'robot wall follower entry [0xf40cc]'); return false; }
  r.ecx = 0x28;
  r.ebx = m.u32(g.d(0xf3f90) + 0x18);
  g.setw(0xf3e79, 0x4b);
  const turn = (k) => { // k = 0 blocked ahead (after the step back), 1 the wall ends
    const [off, ge, lt] = RF_TURN[dir][k];
    const ndir = r.esi >= r.edi ? ge : lt;
    r.edi = (r.esi + off) >>> 0;
    dir = ndir;
    r.edx = RF[dir].d;
  };
  for (;;) {
    g.setd(0xf40cc, S(RF[dir].entry));
    g.setw(0xf3e79, g.w(0xf3e79) - 1);
    if (g.w(0xf3e79) & 0x8000) return true;
    r.esi = (r.esi + r.edx) >>> 0;
    r.edi = (r.edi + r.edx) >>> 0;
    r.ebp = (r.ebp + r.edx) >>> 0;
    if (((r.ebp - g.d(0xf3f8c)) >>> 0) >= 0x4000) return false;
    if (AH(r) >= 0xfa) return false;
    const f = RF[dir];
    if (xlatBlocked(g, r, r.esi + f.ahead[0]) || xlatBlocked(g, r, r.esi + f.ahead[1])) {
      r.esi = (r.esi - r.edx) >>> 0;
      r.edi = (r.edi - r.edx) >>> 0;
      r.ebp = (r.ebp - r.edx) >>> 0;
      const ebx = r.ebx;
      const cf = addCell(g, r); // FUN_0004b1e1
      r.ebx = ebx;
      if (cf) return false;
      turn(0);
      continue;
    }
    if (!xlatBlocked(g, r, r.edi + f.wall[0]) && !xlatBlocked(g, r, r.edi + f.wall[1])) {
      const ebx = r.ebx;
      addCell(g, r); // CF not tested
      r.ebx = ebx;
      turn(1);
      continue;
    }
    for (const o of [0, 1, 0x80, 0x81]) {
      const old = m.u8(r.ebp + o);
      m.w8(r.ebp + o, AH(r));
      setAL(r, old);
      if (old === 0xff) { // 0x4b1cc
        m.w8(r.ebp, 0xff);
        m.w8(r.ebp + 0x80, 0xff);
        addCell(g, r);
        m.w8(r.ebx + 1, -m.u8(r.ebx + 1));
        return false;
      }
    }
    setAH(r, AH(r) + 1);
    r.ecx = lo16(r.ecx, r.ecx - 1);
    if ((r.ecx & 0xffff) === 0) return true;
  }
}

// FUN_0004ab70: [0xf40e0] / [0xf40e4] = the blocking cells (+0x56 / +0x58, plane-1 offsets,
// 0 = none) as pointers; ESI = the start cell [0x134f5c]
function blockingCells(g, r) {
  const m = g.m;
  r.ebp = g.d(0xf3f90);
  r.eax = m.u16(r.ebp + 0x56);
  r.ebx = m.u16(r.ebp + 0x58);
  if (r.eax !== 0) r.eax = (r.eax + S(0xfa910)) >>> 0;
  if (r.ebx !== 0) r.ebx = (r.ebx + S(0xfa910)) >>> 0;
  g.setd(0xf40e0, r.eax);
  g.setd(0xf40e4, r.ebx);
  r.esi = g.d(0x134f5c);
}

// FUN_0004a65d (x: [0xf40e0], neighbours -1 / +1, across +-0x80) and FUN_0004a6ef (y:
// [0xf40e4], neighbours -0x80 / +0x80, across -+1): when ESI is diagonal to the blocking
// cell next to a free neighbour, or (from the second try on, [0xff323]) next to it in line,
// that neighbour becomes the first cell (AH = 0, FUN_0004b1e1). Returns CF.
function checkSide(g, r, cell, n, a) {
  const m = g.m;
  r.edi = g.d(cell);
  if (r.edi === 0) return true;
  const take = (off) => { // 0x4a6c6 / 0x4a6d2
    r.esi = (r.edi + off) >>> 0;
    setAH(r, 0);
    addCell(g, r);
    return false;
  };
  r.eax = (r.edi - n) >>> 0;
  if (r.esi === r.eax) return g.b(0xff323) === 0 ? false : take(-n);
  r.eax = (r.eax + 2 * n) >>> 0;
  if (r.esi === r.eax) return g.b(0xff323) === 0 ? false : take(n);
  r.ebx = m.u32(g.d(0xf3f90) + 0x18);
  if (!xlatBlocked(g, r, r.edi - n)) {
    r.eax = (r.edi - n - a) >>> 0;
    if (r.eax === r.esi) return take(-n);
    r.eax = (r.eax + 2 * a) >>> 0;
    if (r.eax === r.esi) return take(-n);
  }
  if (xlatBlocked(g, r, r.edi + n)) return true;
  r.eax = (r.edi + n - a) >>> 0;
  if (r.eax === r.esi) return take(n);
  r.eax = (r.eax + 2 * a) >>> 0;
  if (r.eax === r.esi) return take(n);
  return true;
}
const checkX = (g, r) => checkSide(g, r, 0xf40e0, 1, 0x80);
const checkY = (g, r) => checkSide(g, r, 0xf40e4, 0x80, 1);

// FUN_0004b1e1: append cell ESI (pointer) with step AH to the trace [0xf40d0] (write pointer
// [0xf40d4]); stepping back onto the last cell undoes the step, onto the one before drops the
// last cell. A full trace (0x30 cells) is first shortened (FUN_0004b256). CF = full. ESI and
// EDI are preserved, EBX = the record.
function addCell(g, r) {
  const m = g.m;
  const si = (r.esi - S(0xfa910)) & 0xffff;
  const ebx = g.d(0xf40d0);
  const edi = g.d(0xf40d4);
  r.ebx = ebx;
  if (m.u8(ebx + 1) !== 0) {
    if (si === m.u16(edi - 2)) { setAH(r, AH(r) - 1); return false; }
    if (s8(m.u8(ebx + 1)) >= 2 && si === m.u16(edi - 4)) {
      g.setd(0xf40d4, g.d(0xf40d4) - 2);
      m.w8(ebx + 1, m.u8(ebx + 1) - 1);
      setAH(r, AH(r) - 2);
      m.w8(ebx, AH(r));
      return false;
    }
  }
  if (m.u8(ebx + 1) >= 0x30) {
    m.w8(ebx + 1, -m.u8(ebx + 1));
    const edi0 = r.edi;
    shorten(g, r); // FUN_0004b256 (PUSHAD inside; its EDI = the new end is popped here)
    r.edi = edi0;
    m.w8(ebx + 1, -m.u8(ebx + 1));
    if (m.u8(ebx + 1) >= 0x30) return true;
  }
  const w = g.d(0xf40d4);
  m.w16(w, si);
  g.setd(0xf40d4, w + 2);
  m.w8(ebx, AH(r));
  m.w8(ebx + 1, m.u8(ebx + 1) + 1);
  return m.u8(ebx + 1) >= 0x30;
}

// FUN_0004ac8e: up to 0x28 steps of the wall follower (ESI = map cell, EDI = the wall cell
// beside it, EBP = scratch cell, EDX = direction, AH = step, EBX = height table), at most
// 0x4b of budget [0xf3e79] (the shortening walks take 5 each). A step onto a cell marked
// 0xff (the line to the target, FUN_0004b699) ends the search with the trace negated.
// CF = not finished (continue next pass).
function follow(g, r) {
  const m = g.m;
  r.ecx = 0x28;
  r.ebx = m.u32(g.d(0xf3f90) + 0x18);
  g.setw(0xf3e79, 0x4b);
  const mark = () => { // XCHG [EBP],AL with AL = AH; INC AH; 1 = reached the line
    const old = m.u8(r.ebp);
    m.w8(r.ebp, AH(r));
    setAL(r, old);
    setAH(r, AH(r) + 1);
    if (old === 0) return 0;
    setAL(r, old + 1);
    return old === 0xff ? 1 : 0;
  };
  const reached = () => { // 0x4acf0
    m.w8(r.ebp, 0xff);
    addCell(g, r);
    m.w8(r.ebx + 1, -m.u8(r.ebx + 1));
    return false;
  };
  for (;;) {
    g.setw(0xf3e79, g.w(0xf3e79) - 1);
    if (g.w(0xf3e79) & 0x8000) return true;
    r.esi = (r.esi + r.edx) >>> 0;
    r.edi = (r.edi + r.edx) >>> 0;
    r.ebp = (r.ebp + r.edx) >>> 0;
    if (((r.ebp - g.d(0xf3f8c)) >>> 0) >= 0x4000) return false;
    if (AH(r) >= 0xfa) return false;
    if (xlatBlocked(g, r, r.esi)) { // 0x4acfe: blocked ahead: turn away from the wall
      r.esi = (r.esi - r.edx) >>> 0;
      r.edi = (r.edi - r.edx) >>> 0;
      r.ebp = (r.ebp - r.edx) >>> 0;
      const ebx = r.ebx;
      if (addCell(g, r)) { r.ebx = ebx; return false; }
      const d = (r.esi - r.edi) >>> 0;
      r.edi = (r.esi + r.edx) >>> 0;
      r.edx = d;
      r.ebx = ebx;
      r.ecx = (r.ecx - 1) >>> 0;
      if (r.ecx !== 0) continue;
      return true;
    }
    if (!xlatBlocked(g, r, r.edi)) { // 0x4ad1d: the wall ends: turn around it
      r.edi = (r.edi - r.edx) >>> 0;
      const ebx = r.ebx;
      if (addCell(g, r)) { r.ebx = ebx; return false; }
      const esi = (r.esi - r.edx) >>> 0;
      r.edx = (r.edi - esi) >>> 0;
      r.edi = (r.edi - r.edx) >>> 0;
      r.ebx = ebx;
      if (mark()) return reached();
      r.ecx = lo16(r.ecx, r.ecx - 1); // DEC CX
      if ((r.ecx & 0xffff) !== 0) continue;
      return true;
    }
    if (mark()) return reached();
    r.ecx = (r.ecx - 1) >>> 0; // LOOP
    if (r.ecx !== 0) continue;
    return true;
  }
}

// ---- the line to the target (FUN_0004b699 with the walker FUN_0004b870) ----

// FUN_0004b870: line walker set-up from the unit (EBP) to (CX, DX), 16-pixel cells. The
// start goes to [0xf3e49]/[0xf3e4b], the x direction to [0xf3e4f], the major length to
// [0xf3e4d], the stepper (0x4b94a x-major / 0x4b92b y-major) to [0xf3fcc]; BP, SI, CX, DX
// keep the Bresenham state.
function walkerSetup(g, r) {
  const m = g.m;
  const unit = r.ebp;
  r.eax = lo16(r.eax, m.u16(unit + 0x2c) + 8);
  r.ebx = lo16(r.ebx, m.u16(unit + 0x2e) + 8);
  r.ecx = lo16(r.ecx, r.ecx + 8);
  r.edx = lo16(r.edx, r.edx + 8);
  if (m.u8(unit + 0x79) === 1 && m.u8(unit + 0xae) !== 0) {
    r.eax = lo16(r.eax, r.eax - 0xf);
    r.ebx = lo16(r.ebx, r.ebx - 0x10);
  }
  r.esi = 0xfff0;
  r.eax &= 0xfff0; r.ebx &= 0xfff0; r.ecx &= 0xfff0; r.edx &= 0xfff0;
  g.setw(0xf3e49, r.eax);
  g.setw(0xf3e4b, r.ebx);
  if (s16(r.eax) > s16(r.ecx)) {
    [r.eax, r.ecx] = [r.ecx, r.eax];
    [r.edx, r.ebx] = [r.ebx, r.edx];
    g.setw(0xf3e4f, 0xffff);
  } else g.setw(0xf3e4f, 1);
  r.ecx = lo16(r.ecx, r.ecx - r.eax);
  r.esi = lo16(r.esi, 1);
  r.edx = lo16(r.edx, r.edx - r.ebx);
  if (r.edx & 0x8000) {
    r.edx = lo16(r.edx, -r.edx);
    r.esi = lo16(r.esi, -r.esi);
  }
  if (g.w(0xf3e4f) & 0x8000) r.esi = lo16(r.esi, -r.esi);
  if ((r.ecx & 0xffff) >= (r.edx & 0xffff)) {
    r.ebp = lo16(r.ebp, (r.ecx & 0xffff) >>> 1);
    g.setw(0xf3e4d, r.ecx);
    g.setd(0xf3fcc, S(0x4b94a));
  } else {
    r.ebp = lo16(r.ebp, (r.edx & 0xffff) >>> 1);
    g.setw(0xf3e4d, r.edx);
    g.setd(0xf3fcc, S(0x4b92b));
  }
}

// 0x4b94a / 0x4b92b: [0xf3dc1] Bresenham steps (AX = x direction)
function walkerStep(g, r) {
  const yMajor = g.d(0xf3fcc) === S(0x4b92b);
  const cx = r.ecx & 0xffff, dx = r.edx & 0xffff;
  do {
    if (yMajor) {
      g.setw(0xf3e4b, g.w(0xf3e4b) + r.esi);
      r.ebp = lo16(r.ebp, r.ebp - cx);
      if (r.ebp & 0x8000) {
        g.setw(0xf3e49, g.w(0xf3e49) + r.eax);
        r.ebp = lo16(r.ebp, r.ebp + dx);
      }
    } else {
      g.setw(0xf3e49, g.w(0xf3e49) + r.eax);
      r.ebp = lo16(r.ebp, r.ebp - dx);
      if (r.ebp & 0x8000) {
        r.ebp = lo16(r.ebp, r.ebp + cx);
        g.setw(0xf3e4b, g.w(0xf3e4b) + r.esi);
      }
    }
    g.setb(0xf3dc1, g.b(0xf3dc1) - 1);
  } while (g.b(0xf3dc1) !== 0);
}

// FUN_0004b699: mark the cells of the straight line from the unit to its target point
// (FUN_0004b57b) with 0xff in the scratch plane, with the neighbours across the line;
// [0xff30b..0xff30d] suppress the marks for the first steps (2 on the line, [0xff338] beside
// it) and after a blocked cell (classes with table byte 0xff, except 0x1e). The height table
// byte +0x42 is 0 while marking for units with +0xb1 bit 0. Returns CF (no target).
function markTargetLine(g, r) {
  const m = g.m;
  r.ebp = g.d(0xf3f90);
  r.eax = m.u32(r.ebp + 0x18);
  g.setd(0xf415c, r.eax);
  m.w8(r.eax + 0x42, 0xff);
  if (m.u8(r.ebp + 0xb1) & 1) m.w8(r.eax + 0x42, 0);
  setAL(r, g.b(0xff338));
  g.setb(0xff30b, 2);
  g.setb(0xff30c, AL(r));
  g.setb(0xff30d, AL(r));
  const t = unitTarget(g, r.ebp); // FUN_0004b57b
  r.ecx = t.cx;
  r.edx = t.dx;
  r.edi = t.edi;
  if (t.eax !== undefined) r.eax = t.eax;
  if (t.ebx !== undefined) r.ebx = t.ebx;
  const tbl = () => g.d(0xf415c);
  if (t.cf) {
    r.eax = tbl();
    m.w8(r.eax + 0x42, 0xff);
    return true;
  }
  walkerSetup(g, r);
  g.setw(0xf3e4d, g.w(0xf3e4d) + 0x10);
  // a cell is free when its class is 0x1e or its table byte is not 0xff (EBX left as used)
  const free = (p) => {
    r.ebx = m.u8(p) & 0x7f;
    if (r.ebx === 0x1e) return true;
    r.ebx = (r.ebx + tbl()) >>> 0;
    return m.u8(r.ebx) !== 0xff;
  };
  const side = (p, q, flag) => {
    if (free(p)) {
      if (g.b(flag) !== 0) return;
      m.w8(q, 0xff);
    }
    g.setb(flag, 0);
  };
  for (;;) {
    const esi0 = r.esi;
    let e = (g.w(0xf3e49) >>> 4) & 0xffff;
    r.edi = e;
    r.eax = (g.w(0xf3e4b) & 0xfff0);
    r.eax = (r.eax << 3) & 0xffff;
    r.edi = (r.edi + r.eax) >>> 0;
    r.esi = r.edi;
    r.edi = (r.edi + g.d(0xf3f8c)) >>> 0;
    r.esi = (r.esi + S(0xfa910)) >>> 0;
    side(r.esi, r.edi, 0xff30b);
    if (g.d(0xf3fcc) === S(0x4b92b)) {
      side(r.esi + 1, r.edi + 1, 0xff30c);
      side(r.esi - 1, r.edi - 1, 0xff30d);
    } else {
      side(r.esi + 0x80, r.edi + 0x80, 0xff30c);
      side(r.esi - 0x80, r.edi - 0x80, 0xff30d);
    }
    r.esi = esi0;
    if (s16(g.w(0xf3e4d)) <= 0) {
      r.eax = tbl();
      m.w8(r.eax + 0x42, 0xff);
      return false;
    }
    g.setb(0xf3dc1, 0x10);
    r.eax = lo16(r.eax, g.w(0xf3e4f));
    walkerStep(g, r);
    g.setw(0xf3e4d, g.w(0xf3e4d) - 0x10);
    for (const f of [0xff30c, 0xff30d, 0xff30b]) {
      g.setb(f, g.b(f) - 1);
      if (g.b(f) & 0x80) g.setb(f, 0);
    }
  }
}

// FUN_0004b3e9: cell pointer EAX -> AX = x * 16 + 8, BX = y * 16 + 6 (robots +7 / +2); the
// upper halves: EAX 0, EBX kept
function cellPixel(g, r) {
  const off = (r.eax - S(0xfa910)) >>> 0;
  const q = Math.floor((off & 0xffff) / 0x80);
  let ax = ((off & 0x7f) << 4) + 8;
  let bx = (q << 4) + 6;
  if (g.m.u8(g.d(0xf3f90) + 0x79) === 1) { bx += 2; ax += 7; }
  r.eax = ((off & 0xffff0000) | (ax & 0xffff)) >>> 0;
  r.ebx = lo16(r.ebx, bx);
}

// FUN_0004a310: the unit's start cell (plane-1 pointer) -> [0x134f5c]. Robots alternate
// +0xae and take the cell of (x - 7, y - 8) or (x + 8, y + 8).
function startCell(g, r) {
  const m = g.m;
  r.ebp = g.d(0xf3f90);
  if (m.u8(r.ebp + 0x79) !== 1) {
    r.eax = m.u32(r.ebp + 0x10);
    g.setd(0x134f5c, r.eax);
    return;
  }
  const al = (m.u8(r.ebp + 0xae) ^ 1) & 1;
  r.eax = ((r.eax & 0xffffff00) | al) >>> 0;
  m.w8(r.ebp + 0xae, al);
  if (al !== 0) {
    r.eax = (m.u16(r.ebp + 0x2c) - 7) >>> 4;
    r.ebx = (m.u16(r.ebp + 0x2e) - 8) & 0xfff0;
  } else {
    r.eax = (m.u16(r.ebp + 0x2c) + 8) >>> 4;
    r.ebx = (m.u16(r.ebp + 0x2e) + 8) & 0xfff0;
  }
  r.ebx = (r.eax + r.ebx * 8 + S(0xfa910)) >>> 0;
  g.setd(0x134f5c, r.ebx);
}

// FUN_0004b555: clear 0x800 bytes of the scratch plane [0xf3f8c] at offset EDI (EAX dwords)
function clearScratch(g, r) {
  const base = g.d(0xf3f8c);
  const p = (r.edi + base) >>> 0;
  for (let i = 0; i < 0x200; i++) g.m.w32(p + 4 * i, r.eax);
  r.ecx = 0;
  r.edi = (r.edi + 0x800) >>> 0;
}

// ---- the end of a search (FUN_0004a7f1) ----

// FUN_0004a7f1: pick the finished trace (negative count) with the fewest steps (the later
// one on a tie). With none: retry once with [0xff338] = 1 (true: continue at 0x4a130), else
// the fallbacks. With one: append the target cell (FUN_0004aaf5), shorten (FUN_0004b256),
// compare with the route planner (FUN_0004bb2b), and store the trace as the unit's secondary
// chain +0xc (order pool from 0xe10db) or the planner's route as its path +0x14.
function finish(g, r) {
  const m = g.m;
  r.ebp = g.d(0xf3f90);
  if (!(m.u8(r.ebp + 0x31) & 4)) {
    m.w8(r.ebp + 0x31, m.u8(r.ebp + 0x31) & 0xbf);
    return false;
  }
  r.esi = S(0x135060);
  r.ecx = 4;
  setAL(r, 0xff);
  do {
    if (m.u8(r.esi + 1) & 0x80) {
      setAH(r, m.u8(r.esi));
      if (!(AL(r) < AH(r))) {
        setAL(r, AH(r));
        r.ebx = r.esi;
      }
    }
    r.esi = (r.esi + 0x64) >>> 0;
    r.ecx = (r.ecx - 1) >>> 0;
  } while (r.ecx !== 0);
  if (AL(r) === 0xff) {
    if (g.b(0xff338) === 0x7f) return true;
    m.w8(r.ebp + 0x31, m.u8(r.ebp + 0x31) & 0xbf);
    if (blockedOrder(g, r)) return false; // FUN_0004c55d
    if (targetBlocked(g, r)) { failed(g, r); return false; } // FUN_0004aa31
    if (g.d(0xf40e4) === 0) { // 0x4a9c5
      r.eax = lo16(r.eax, m.u16(r.ebp + 0x2c));
      r.ebx = lo16(r.ebx, m.u16(r.ebp + 0x2e));
      if ((r.ebx & 0xf) === 0) { failed(g, r); return false; }
      r.ebx = lo16(r.ebx, (r.ebx & 0xfff0) + 0x10);
      alignWaypoint(g, r);
      return false;
    }
    if (g.d(0xf40e0) === 0) { // 0x4a97c
      r.eax = lo16(r.eax, m.u16(r.ebp + 0x2c));
      if ((r.eax & 0xf) === 0) { failed(g, r); return false; }
      r.eax &= 0xfff0;
      r.ebx = lo16(r.ebx, m.u16(r.ebp + 0x2e));
      alignWaypoint(g, r);
      return false;
    }
    failed(g, r);
    return false;
  }
  appendTarget(g, r); // FUN_0004aaf5 (PUSHAD)
  shorten(g, r); // FUN_0004b256
  g.setd(0xf41e8, S(m.u8(g.d(0xf3f90) + 0x79) === 1 ? 0x1058b3 : 0x105870));
  if (routeCheaper(g, r)) { useRoute(g, r); return false; } // FUN_0004bb2b (PUSHAD)
  // 0x4a89c: the trace cells become a chain of waypoints (cell centres) in free order-pool
  // slots (0xe10db.., 8 bytes: x, y, next)
  r.esi = r.ebx;
  r.edi = S(0xe10db);
  r.edx = ((r.edx & 0xffffff00) | ((-m.u8(r.esi + 1)) & 0xff)) >>> 0;
  r.esi = (r.esi + 2) >>> 0;
  r.ebx = 0xffffffff;
  r.ecx = 0x2580;
  for (;;) {
    if (m.u32(r.edi + 4) === 0xffffffff) {
      if (r.ebx !== 0xffffffff) m.w32(r.ebx, r.edi);
      else r.ebp = r.edi;
      r.eax = m.u16(r.esi);
      r.esi = (r.esi + 2) >>> 0;
      r.eax = (r.eax + S(0xfa910)) >>> 0;
      cellPixel(g, r); // EBX is pushed around it
      m.w16(r.edi, r.eax);
      m.w16(r.edi + 2, r.ebx);
      r.ebx = (r.edi + 4) >>> 0;
      r.edx = ((r.edx & 0xffffff00) | ((r.edx - 1) & 0xff)) >>> 0;
      if ((r.edx & 0xff) === 0) break;
    }
    r.edi = (r.edi + 8) >>> 0;
    r.ecx = (r.ecx - 1) >>> 0;
    if (r.ecx === 0) {
      m.w8(r.ebp + 0x31, m.u8(r.ebp + 0x31) & 0xbf); // 0x4a92b (EBP may be the first node)
      return false;
    }
  }
  m.w32(r.ebx, 0);
  r.ebx = r.ebp;
  r.ebp = g.d(0xf3f90);
  m.w8(r.ebp + 0x31, (m.u8(r.ebp + 0x31) & 0xbf) | 0x20);
  m.w8(r.ebp + 0x98, m.u8(r.ebp + 0x98) & 0x7d);
  m.w32(r.ebp + 0xc, r.ebx);
  m.w8(r.ebp + 0x66, 0x64);
  leaderGroupFlag(g, r);
  return false;
}

// 0x4a90e: a leader's group +8 = 0xff (EAX = the group)
function leaderGroupFlag(g, r) {
  const m = g.m;
  if (m.u8(r.ebp + 0x5c) !== 0xff) return;
  r.eax = (S(0x1857a4) + ((0x48 * m.u8(r.ebp + 0x5d)) & 0xffff)) >>> 0;
  m.w8(r.eax + 8, 0xff);
}

// 0x4a98d: one waypoint at (AX + 8, BX + 8) as the secondary chain
function alignWaypoint(g, r) {
  const m = g.m;
  r.eax = lo16(r.eax, r.eax + 8);
  r.ebx = lo16(r.ebx, r.ebx + 8);
  r.edi = S(0xe10db);
  r.ecx = 0x2580;
  for (;;) {
    if (m.u32(r.edi + 4) === 0xffffffff) break;
    r.edi = (r.edi + 8) >>> 0;
    r.ecx = (r.ecx - 1) >>> 0;
    if (r.ecx === 0) return;
  }
  m.w16(r.edi, r.eax);
  m.w16(r.edi + 2, r.ebx);
  m.w32(r.edi + 4, 0);
  m.w8(r.ebp + 0x31, m.u8(r.ebp + 0x31) | 0x20);
  m.w32(r.ebp + 0xc, r.edi);
  leaderGroupFlag(g, r);
}

// FUN_0004c55d (PUSHAD): a unit in state 0xf (or a robot with record +0x17 bit 1) without a
// way around takes an order at the blocking cells (FUN_00063190 with [0x135210] = 1); CF =
// done (the order was given, or not such a unit)
function blockedOrder(g, r) {
  const m = g.m;
  const ebp = r.ebp;
  const robotFlag = m.u8(ebp + 0x79) === 1 && (m.u8(m.u32(ebp + 8) + 0x17) & 2);
  if (m.u8(ebp + 0x35) !== 0xf && !robotFlag) return true;
  g.setd(0xf40d8, g.d(0xf40e0));
  g.setd(0xf40dc, g.d(0xf40e4));
  g.setb(0x135210, 1);
  const cf = playerUnitBlocked(g, ebp);
  g.setb(0x135210, 0);
  return cf;
}

// FUN_0004aa31: CF = the target point (when it is the path node) has a blocked cell among
// the four cells of its 16x16 (robots 32x32) box
function targetBlocked(g, r) {
  const m = g.m;
  r.ebp = g.d(0xf3f90);
  r.eax = m.u32(r.ebp + 0x18);
  g.setd(0xf415c, r.eax);
  const t = unitTarget(g, r.ebp); // FUN_0004b57b
  r.ecx = t.cx;
  r.edx = t.dx;
  r.edi = t.edi;
  if (t.eax !== undefined) r.eax = t.eax;
  if (t.ebx !== undefined) r.ebx = t.ebx;
  if (r.edi !== m.u32(r.ebp + 0x14)) return false;
  const robot = m.u8(r.ebp + 0x79) === 1;
  const cellPtr = () => { // FUN_0005f36d
    r.eax = (r.eax & 0xffff) >>> 4;
    r.esi = (r.eax + (r.ebx & 0xfff0) * 8 + S(0xf6910)) >>> 0;
    r.ebx &= 0xfff0;
  };
  const blocked = () => {
    r.ecx = m.u8(r.esi + 0x4000) & 0x7f;
    r.ecx = (r.ecx + g.d(0xf415c)) >>> 0;
    return m.u8(r.ecx) === 0xff;
  };
  r.eax = (r.ecx - 8) >>> 0;
  r.ebx = (r.edx - 8) >>> 0;
  const [ea, eb] = [r.eax, r.ebx];
  cellPtr();
  [r.eax, r.ebx] = [ea, eb];
  if (blocked()) return true;
  r.eax = (r.eax + 0xf + (robot ? 0x10 : 0)) >>> 0;
  g.setd(0xf4138, r.eax);
  cellPtr();
  const b2 = blocked();
  [r.eax, r.ebx] = [ea, eb];
  if (b2) return true;
  r.ebx = (r.ebx + 0xf + (robot ? 0x10 : 0)) >>> 0;
  g.setd(0xf413c, r.ebx);
  cellPtr();
  if (blocked()) return true;
  r.eax = g.d(0xf4138);
  r.ebx = g.d(0xf413c);
  cellPtr();
  return blocked();
}

const failed = (g, r) => noWay(g, r);

// FUN_0004a2ba: no way found: the unit stops (FUN_000775fd after FUN_0007a326); a leader
// first takes an order 1 at its own position (FUN_00057379), a member clears +0x87 bit 3, a
// robot its record's +0x17 bits 0/1 and +0x62 bit 6. The coroutine stores the registers this
// leaves, so they are modelled: FUN_0007a366's EAX / EBX, FUN_000775fd's EBX = [0xf3f84]
// (BX = 0xc, CX, EAX and EDX from the two RNG calls of a soldier), FUN_00057379's BX.
function noWay(g, r) {
  const m = g.m;
  r.ebp = g.d(0xf3f90);
  const ebp = r.ebp;
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xbf);
  const c = m.u8(ebp + 0x5c);
  if (c !== 0 && !(c & 0x80)) { // 0x4a2fe: a member
    m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xf7);
    dropChainsRegs(g, r);
    stopRegs(g, r);
    return;
  }
  if (c & 0x80) { // a leader: order 1 at its own position (FUN_00057379)
    r.eax = (S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff)) >>> 0;
    m.w8(ebp + 0x5a, 1);
    m.w8(r.eax + 0x3a, 1);
    r.ebx = lo16(r.ebx, m.u16(ebp + 0x2c) + 8);
    m.w16(ebp + 0x50, r.ebx);
    m.w16(r.eax + 0x2c, r.ebx);
    r.ebx = lo16(r.ebx, m.u16(ebp + 0x2e) + 8);
    m.w16(ebp + 0x52, r.ebx);
    m.w16(r.eax + 0x2e, r.ebx);
    g.setd(0xf3f84, r.eax);
    orderDone(g, ebp); // FUN_0007b3b5 (PUSHAD)
  }
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xf7);
  dropChainsRegs(g, r);
  stopRegs(g, r);
  if (m.u8(ebp + 0x79) === 1) {
    r.eax = m.u32(ebp + 8);
    m.w8(r.eax + 0x17, m.u8(r.eax + 0x17) & 0xfc);
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xbf);
  }
}

// FUN_0007a366 with its registers: EBX walks the chain at `p` (ends 0 or out of the pool),
// EAX = the last link read
function freeChainRegs(g, r, p) {
  const m = g.m;
  r.ebx = m.u32(p);
  while (r.ebx !== 0 && r.ebx >= S(0xd7adb) && r.ebx < S(0xf3cdb)) {
    r.eax = m.u32(r.ebx + 4);
    m.w32(r.ebx + 4, 0xffffffff);
    r.ebx = r.eax;
  }
  m.w32(p, 0);
}

// FUN_0007a326 with its registers (EBX pushed around the record access)
function dropChainsRegs(g, r) {
  const m = g.m;
  const ebp = r.ebp;
  if ((m.u8(ebp + 0x31) & 4) || m.u8(ebp + 0x5c) !== 0xff) {
    freeChainRegs(g, r, ebp + 0x14);
    const rec = m.u32(ebp + 8);
    m.w8((rec + 0x17) >>> 0, m.u8((rec + 0x17) >>> 0) & 0xfe);
  }
  freeChainRegs(g, r, ebp + 0xc);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xdf);
}

// FUN_000775fd (stopUnit) with its registers, for the paths without a pending order to
// continue (+0x5a >= 0, or < 0 without a path); the others are gated at their addresses
function stopRegs(g, r) {
  const m = g.m;
  const ebp = r.ebp;
  const a = m.u8(ebp + 0x5a);
  if ((a & 0x80) && a === 0xfb) { g.unsupported(0x7767d, 'FUN_000775fd: attack order pending (registers not modelled)'); return; }
  if ((a & 0x80) && m.u32(ebp + 0x14) !== 0) { g.unsupported(0x77668, 'FUN_000775fd: pending order continues its path (registers not modelled)'); return; }
  const k = m.u8(ebp + 0x79);
  const hi = g.d(0x11d530) & 0xffff0000; // EAX upper half left by the RNG's debug record
  stopUnit(g, ebp);
  r.ebx = g.d(0xf3f84);
  if (k === 1 || k === 2) return;
  // MOV BX,0xc; MOV CX,0x40; FUN_0006f2ec: CX = 0xffff / 0x35 + 1, AX = word / CX + BX, DX = rest
  const w = g.w(0xf3cdf);
  r.ebx = lo16(r.ebx, 0xc);
  r.ecx = lo16(r.ecx, 0x4d5);
  r.edx = w % 0x4d5;
  r.eax = (hi | ((Math.floor(w / 0x4d5) + 0xc) & 0xffff)) >>> 0;
}

// FUN_0004aaf5 (PUSHAD): the trace EBX gets the target point's cell when all 8 neighbours
// of it (offsets 0x134f60) are free
function appendTarget(g, r0) {
  const m = g.m;
  const r = { ...r0 };
  const rec = r.ebx;
  g.setd(0xf40d0, rec);
  m.w8(rec + 1, -m.u8(rec + 1));
  g.setd(0xf40d4, rec + m.u8(rec + 1) * 2 + 2);
  const t = unitTarget(g, r.ebp);
  if (!t.cf) {
    const off = (((t.cx & 0xfff0) >>> 4) + (((t.dx & 0xfff0) << 3) & 0xffff)) & 0xffff;
    r.esi = (off + S(0xfa910)) >>> 0;
    r.ebx = m.u32(g.d(0xf3f90) + 0x18);
    let free = true;
    for (let i = 0; i < 8; i++) {
      if (xlatBlocked(g, r, (r.esi + m.u32(S(0x134f60) + 4 * i)) >>> 0)) { free = false; break; }
    }
    if (free) {
      setAH(r, m.u8(rec));
      addCell(g, r);
    }
  }
  m.w8(rec + 1, -m.u8(rec + 1));
}

// FUN_0004b256: shorten the trace EBX ([0xf413c] = it; count byte negated on entry and exit):
// a cell is dropped when the spare unit 0x16dad4 walks straight from the cell after it to
// the one before it (the unit's position before the first; FUN_0004b2eb). EDI = [0xf40d4] =
// the new end.
function shorten(g, r) {
  const m = g.m;
  const rec = r.ebx;
  g.setd(0xf413c, rec);
  m.w8(rec + 1, -m.u8(rec + 1));
  if (m.u8(rec + 1) > 2) {
    let esi = rec;
    let edi = rec + 4;
    let ecx = m.u8(rec + 1) - 1;
    for (;;) {
      const w = ghostWalk(g, esi, edi); // FUN_0004b2eb
      const ghost = S(0x16dad4);
      if (!w.cf && w.ax === m.u16(ghost + 0x2c) && w.bx === m.u16(ghost + 0x2e)) {
        m.w8(rec + 1, m.u8(rec + 1) - 1);
        const n = 0x2f - ((esi - rec) >>> 1);
        let d = esi + 2;
        let s = edi;
        for (let i = 0; i < n; i++, d += 2, s += 2) m.w16(d, m.u16(s));
        m.w16(s - 2, 0xffff);
      } else {
        edi += 2;
        esi += 2;
      }
      const al = ((((edi - rec) & 0xffff) >>> 1) - 1) & 0xff;
      if (al >= m.u8(rec + 1)) break;
      if (--ecx === 0) break;
    }
  }
  const end = rec + m.u8(rec + 1) * 2 + 2;
  g.setd(0xf40d4, end);
  r.edi = end >>> 0;
  m.w8(rec + 1, -m.u8(rec + 1));
}

// FUN_0004b2eb: put the spare unit 0x16dad4 (the routed unit's tables, group, facing, team)
// on the cell [EDI] and walk it towards the cell [ESI] (the routed unit's position when ESI
// is the record, [0xf413c]) through the walk code, 5 of the step budget [0xf3e79]. Returns
// the destination (AX, BX) and CF (true = already there).
function ghostWalk(g, esi, edi) {
  const m = g.m;
  const unit = g.d(0xf3f90);
  const ghost = S(0x16dad4);
  const robot = m.u8(unit + 0x79) === 1;
  const edx = m.u32(unit + 0x18);
  const bl = m.u8(unit + 0x31);
  const tbl = m.u32(unit + 0x1c);
  const cl = m.u8(unit + 0x5d);
  const ch = m.u8(unit + 0x39);
  m.w8(ghost + 0x79, robot ? 1 : 0);
  m.w32(ghost + 0x1c, tbl);
  m.w32(ghost + 0x18, edx);
  m.w8(ghost + 0x5d, cl);
  m.w8(ghost + 0x39, ch);
  m.w8(ghost + 0x35, robot ? 9 : 2);
  m.w8(ghost + 0x5c, 0);
  m.w8(ghost + 0x5a, 0);
  m.w8(ghost + 0x30, robot ? 6 : 0);
  m.w32(ghost + 0x14, 0);
  m.w8(ghost + 0x31, bl & 3);
  const pix = (p) => {
    const r = { eax: (m.u16(p) + S(0xfa910)) >>> 0, ebx: 0 };
    cellPixel(g, r);
    return [(r.eax - 8) & 0xffff, (r.ebx - 8) & 0xffff];
  };
  const [gx, gy] = pix(edi);
  m.w16(ghost + 0x2c, gx);
  m.w16(ghost + 0x2e, gy);
  updateMapPosition(g, ghost); // FUN_0007868f
  let ax, bx;
  if (esi === g.d(0xf413c)) {
    ax = m.u16(unit + 0x2c);
    bx = m.u16(unit + 0x2e);
  } else [ax, bx] = pix(esi);
  if (startMove(g, ghost, ax, bx)) return { cf: true, ax, bx }; // FUN_0007a04e
  m.w8(ghost + 0x60, 1);
  g.setw(0xf3e79, g.w(0xf3e79) - 5);
  for (let guard = 0; ; guard++) {
    if (guard > 0x10000) { g.unsupported(0x4b3ba, 'spare unit walk does not end'); break; }
    walkStep(g, ghost); // FUN_0007a269
    const st = m.u8(ghost + 0x35);
    if (st === 9) {
      if (!(m.u8(ghost + 0x31) & 0x40)) continue;
      m.w8(ghost + 0x31, m.u8(ghost + 0x31) & 0xbf);
      break;
    }
    if (st === 0 || st === 0xf) break;
    m.w8(ghost + 0x35, 2);
  }
  return { cf: false, ax, bx };
}

// FUN_0004bb2b (PUSHAD): CF = the route planner (FUN_0004b9a2 with [0x135211] = 1 on the
// preview records 0x139394) gives a cheaper way (FUN_00027b7c) to the trace's last cell than
// the trace (only when that costs more than 0x1e; not for units with +0x98 bit 1)
function routeCheaper(g, r) {
  const m = g.m;
  const rec = r.ebx;
  let cl = (-m.u8(rec + 1)) & 0xff;
  let esi = rec + 2;
  let edi = S(0x1ee3bc);
  const ebp = g.d(0xf3f90);
  if (m.u8(ebp + 0x98) & 2) return false;
  m.w16(edi, m.u16(ebp + 0x2c));
  m.w16(edi + 2, m.u16(ebp + 0x2e));
  edi += 4;
  do {
    const p = { eax: (m.u16(esi) + S(0xfa910)) >>> 0, ebx: 0 };
    cellPixel(g, p);
    m.w16(edi, p.eax);
    g.setw(0x1ee3b0, p.eax);
    m.w16(edi + 2, p.ebx);
    g.setw(0x1ee3b2, p.ebx);
    esi += 2;
    edi += 4;
    cl = (cl - 1) & 0xff;
  } while (cl !== 0);
  m.w32(edi, 0xffffffff);
  const traceCost = pathCost(g, S(0x1ee3bc)); // FUN_00027b7c
  if ((traceCost | 0) <= 0x1e) return false;
  g.setb(0x10cbe3, 1);
  const pr = S(0x139394);
  m.fill(pr, 0x3c * 4, 0xff);
  m.w16(pr, g.w(0x1ee3b0));
  m.w16(pr + 2, g.w(0x1ee3b2));
  m.w32(pr + 4, 0);
  g.setb(0x135211, 1);
  const cf = planRoute(g, ebp, pr); // FUN_0004b9a2 (EBX = pr + 4, ECX = 0x13)
  g.setb(0x135211, 0);
  if (cf) {
    g.setb(0x10cbe3, 0);
    return false;
  }
  edi = S(0x1ee3bc);
  m.w16(edi, m.u16(ebp + 0x2c));
  m.w16(edi + 2, m.u16(ebp + 0x2e));
  edi += 4;
  esi = pr;
  for (let n = 0x1e; esi !== 0 && n > 0; n--) {
    if (esi === 0xffffffff) { g.unsupported(0x4bc15, 'route chain ends with -1'); break; }
    m.w16(edi, m.u16(esi));
    m.w16(edi + 2, m.u16(esi + 2));
    edi += 4;
    esi = m.u32(esi + 4);
  }
  m.w32(edi, 0xffffffff);
  const routeCost = pathCost(g, S(0x1ee3bc));
  g.setb(0x10cbe3, 0);
  return (routeCost >>> 0) < (traceCost >>> 0);
}

// 0x4a932: the planner's route (copied from 0x1ee3c0 into free order-pool slots, FUN_0004a9e1)
// becomes the unit's path +0x14 (FUN_0001b130); +0x98 bits 1 and 7 set
function useRoute(g, r) {
  const m = g.m;
  r.ebp = g.d(0xf3f90);
  dropChains(g, r.ebp); // FUN_0007a326
  r.esi = S(0x1ee3c0);
  r.edi = S(0xd7adb);
  r.ebx = 0xffffffff;
  r.ecx = 0x2580;
  for (;;) {
    if (m.u32(r.edi + 4) === 0xffffffff) {
      if (r.ebx !== 0xffffffff) m.w32(r.ebx, r.edi);
      else r.ebp = r.edi;
      r.eax = m.u32(r.esi);
      m.w32(r.edi, r.eax);
      r.esi = (r.esi + 4) >>> 0;
      r.ebx = (r.edi + 4) >>> 0;
      if (m.u32(r.esi) === 0xffffffff) { m.w32(r.ebx, 0); break; }
    }
    r.edi = (r.edi + 8) >>> 0;
    r.ecx = (r.ecx - 1) >>> 0;
    if (r.ecx === 0) break;
  }
  r.ebx = r.ebp;
  r.ebp = g.d(0xf3f90);
  m.w8(r.ebp + 0x31, m.u8(r.ebp + 0x31) & 0xbf & 0xdf);
  m.w8(r.ebp + 0x98, m.u8(r.ebp + 0x98) | 2 | 0x80);
  m.w32(r.ebp + 0x14, r.ebx); // FUN_0001b130 (its duplicate check only executes a NOP)
  m.w8(r.ebp + 0x66, 0x64);
  if (m.u8(r.ebp + 0x5c) === 0xff) {
    r.eax = (S(0x1857a4) + ((0x48 * m.u8(r.ebp + 0x5d)) & 0xffff)) >>> 0;
    r.ecx = ((r.ecx & 0xffffff00) | m.u8(r.eax + 0x3c)) >>> 0;
    m.w8(r.eax + 8, r.ecx & 0xff);
  }
}
