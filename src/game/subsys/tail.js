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
    g.unsupported(g.b(0xfe97b) ? 0x695e8 : 0x69740, 'right-button drag scroll');
    return;
  }
  if (g.b(0xfe97b) !== 0) { g.unsupported(0x69836, 'end of right-button drag (pointer warp)'); return; }
  if (g.b(0xfe92c) !== 0) {
    g.setb(0xfe92c, 0);
    g.setw(0xf3ce3, 0xffff);
  }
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
