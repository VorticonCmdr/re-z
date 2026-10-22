// Routines of the pass tail after swap_wait (0x1772f..0x17954), static addresses.
import { S } from '../memory.js';
import { register } from '../pass.js';
import { deselect } from './orders.js';

const abs16 = (v) => { const s = (v << 16) >> 16; return (s < 0 ? -s : s) & 0xffff; }; // CWD/XOR/SUB

// FUN_00049072 check_rnd_numbers: multiplayer only
function checkRndNumbers(g) {
  if (g.b(0xfe91e) !== 0) g.unsupported(0x4907f, 'multiplayer check_rnd_numbers');
}

// FUN_0001b08f right_button_deselects: a right click (press and release within 15 passes,
// view moved by at most 4 px) deselects
function rightButtonDeselects(g) {
  if (g.b(0xfe968) & 2) {
    if (g.d(0x11d534) === 0xffffffff) {
      g.setd(0x11d534, g.d(0xf3f78));
      g.setw(0x11d644, g.w(0xf3f60));
      g.setw(0x11d646, g.w(0xf3f64));
    }
    return;
  }
  if (g.d(0x11d534) === 0xffffffff) return;
  const held = (g.d(0xf3f78) - g.d(0x11d534)) >>> 0;
  g.setd(0x11d534, 0xffffffff);
  if (held < 0xf) return;
  const moved = (abs16(g.w(0x11d644) - g.w(0xf3f60)) + abs16(g.w(0x11d646) - g.w(0xf3f64))) & 0xffff;
  if (moved > 4 || g.w(0xf3ce1) === 0) return;
  // EBX = EAX after the x distance: the high word of the held pass count, AX = |dx|
  const ebx = ((held & 0xffff0000) | abs16(g.w(0x11d644) - g.w(0xf3f60))) >>> 0;
  deselect(g, ebx);
}

// FUN_0006956c check_rbut: right-button drag scrolling (the drag itself is gated)
function checkRbut(g) {
  if (g.b(0xff37c) !== 0 || g.b(0x11ed81) !== 0) return;
  const ebp = g.d(0xf4158); // obj2 immediates address the DOS-memory copy
  if ((g.m.u8((ebp + S(0xc00ec)) >>> 0) | g.m.u8((ebp + S(0xc00ed)) >>> 0)) !== 0) return;
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x695a0, 'multiplayer check_rbut'); return; }
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x1b10b8) !== 0xffffffff && (g.b(0xfe968) & 2)) {
    if (g.b(0xfe97b) === 0) rbutStart(g); else rbutContinue(g);
    return;
  }
  rbutEnd(g); // 0x6982d: the button is up (or the hot spot list is empty): end a drag
}

const s16 = (v) => (v << 16) >> 16;

// 0x69740: the right button went down inside the playfield (FUN_00067d72 = the cursor): the
// drag begins, the pointer is warped to (0xa0, 0x64) and the view start remembered [static]
function rbutStart(g) {
  const ax = s16(g.w(0xf3cdb)), bx = s16(g.w(0xf3cdd));
  let out;
  if (g.b(0xff352) !== 0) {
    if (g.b(0x10d2a5) !== 0) out = ax > 0x280 || bx > s16(g.w(0xf412c));
    else out = ax > 0x220 || bx > s16(g.w(0xf412c) - 0x20);
  } else if (g.b(0x10d2a5) !== 0) out = ax > 0x140 || bx > 0xc8;
  else out = ax > 0x110 || bx > 0xb8;
  if (out) { rbutEnd(g); return; }
  if (g.b(0xfe92c) !== 0) { // 0x69872
    g.setw(0xf3ce3, g.w(0xf3d0b));
    g.setw(0xf3ce5, g.w(0xf3d0d));
    return;
  }
  g.setb(0xfe97b, 1);
  if (g.w(0xf3de9) !== 0) g.setw(0xf3de9, 0); // FUN_00067a4c -> FUN_00067a1d
  g.setb(0xff331, 0);
  g.setw(0xf3d51, g.w(0xf3cdb));
  g.setw(0xf3ceb, 0xa0);
  g.setw(0xf3d03, g.w(0xf3f60));
  g.setw(0xf3d53, g.w(0xf3cdd));
  g.setw(0xf3ced, 0x64);
  g.setw(0xf3d05, g.w(0xf3f64));
  mouseWarp(g, 0xa0, 0x64);
}

function rbutEnd(g) { // 0x6982d
  if (g.b(0xfe97b) !== 0) {
    mouseWarp(g, g.w(0xf3d51), g.w(0xf3d53));
    g.setw(0xf3d51, 0xfc18);
    g.setb(0xfe97b, 0);
  }
  if (g.b(0xfe92c) !== 0) {
    g.setb(0xfe92c, 0);
    g.setw(0xf3ce3, 0xffff);
  }
}

// FUN_0006edc0: set the mouse position (AX, BX in screen units): the game's cursor and INT 33h/4
function mouseWarp(g, ax, bx) {
  if (g.b(0xfe978) === 0) return;
  g.setw(0xf3cdb, ax);
  g.setw(0xf3cdd, bx);
  let cx = (ax << 3) & 0xffff;
  let dx = (bx << 3) & 0xffff;
  if (g.b(0xff352) === 2) { cx >>= 1; dx >>= 1; }
  const f = g.env.mouse && g.env.mouse.int33;
  if (f) f({ eax: 4, ebx: 0, ecx: cx, edx: dx });
}

// 0x695e8: the drag goes on: the cursor's offset from the centre (0xf3ceb/0xf3ced), shifted
// left by the scroll speed setting 0x140f1d (1: x2, else x4), moves the view start 0xf3d03
// (FUN_00067641: clamped to the map, & ~3 unless 0xf3d3f); the view follows in steps of at
// least 4 (1 with 0xf3d3f) and a quarter of the distance; the pointer is warped back to the
// centre [static]
function rbutContinue(g) {
  for (const a of [0x11d5d0, 0x11d5cf, 0x11d5d2, 0x11d5d1]) g.setb(a, 1);
  const cxc = g.w(0xf3ceb), cyc = g.w(0xf3ced);
  let ax = s16(g.w(0xf3cdb) - cxc);
  g.setw(0xf3cdb, cxc);
  let bx = s16(g.w(0xf3cdd) - cyc);
  g.setw(0xf3cdd, cyc);
  const sh = g.b(0x140f1d);
  if (sh !== 0) {
    ax = s16(ax << 1); bx = s16(bx << 1);
    if (sh !== 1) { ax = s16(ax << 1); bx = s16(bx << 1); }
  }
  const oldX = g.w(0xf3f60), oldY = g.w(0xf3f64);
  // FUN_00067641 with CX = 0xf3d03, DX = 0xf3d05
  let cx = s16(g.w(0xf3d03) + ax), dx = s16(g.w(0xf3d05) + bx);
  if (cx < 0) cx = 0;
  if (dx < 0) dx = 0;
  const maxX = s16(g.w(0xf3d17) - g.w(0xf4104)), maxY = s16(g.w(0xf3d19) - g.w(0xf4108));
  if (cx > maxX) cx = maxX;
  if (dx > maxY) dx = maxY;
  g.setw(0xf3ce7, cx);
  g.setw(0xf3ce9, dx);
  if (g.w(0xf3d3f) === 0) { cx &= 0xfffc; dx &= 0xfffc; }
  g.setw(0xf3f60, cx);
  g.setw(0xf3f64, dx);
  const nx = g.w(0xf3f60), ny = g.w(0xf3f64);
  g.setw(0xf3d03, nx);
  g.setw(0xf3d05, ny);
  const fine = g.w(0xf3d3f) !== 0;
  const lo = fine ? 1 : 4, hi = fine ? -1 : -4, mask = fine ? 0xffff : 0xfffc;
  const step = (nw, old) => {
    let d = s16(nw - old);
    if (d === 0) return null;
    d >>= 2; // SAR 2
    if (d < 0) { if (d > hi) d = hi; } else if (d < lo) d = lo;
    return ((old + d) & mask) & 0xffff;
  };
  const rx = step(nx, oldX);
  if (rx !== null) g.setw(0xf3f60, rx);
  const ry = step(ny, oldY);
  if (ry !== null) g.setw(0xf3f64, ry);
  let wx = (cxc << 3) & 0xffff, wy = (cyc << 3) & 0xffff;
  if (g.b(0xff352) === 2) { wx >>= 1; wy >>= 1; }
  const f = g.env.mouse && g.env.mouse.int33;
  if (f) f({ eax: 4, ebx: 0, ecx: wx, edx: wy });
  g.setw(0xf3ce3, 0xffff);
}

// FUN_000183e5: multiplayer only; in single player it returns with CF clear (CMP byte,0)
function multiplayerTail(g) {
  if (g.b(0xfe91e) !== 0) g.unsupported(0x183ef, 'multiplayer FUN_000183e5');
  return false;
}

register(0x49072, checkRndNumbers);
register(0x1b08f, rightButtonDeselects);
register(0x6956c, checkRbut);
register(0x183e5, multiplayerTail);
