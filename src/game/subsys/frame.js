// End of a main-loop pass: present the frame and wait for the 70 Hz timer (static addresses).
import { register } from '../pass.js';
import { gameTick } from '../miles.js';
import { presentFrame } from './present.js';

// FUN_000816a4 (pointer step [0xf4348]) swap_wait. Ticks: g.env.timing.ticksElapsed(g) =
// timer ticks that fell into this pass before the wait (host clock, or a recorded count);
// they are applied here [approximation: the original takes them asynchronously anywhere in
// the pass]. Then the wait itself: until [0xfe96a] > max(1, AL) (CMP AL,[0xfe96a]; JNC), AL
// being the caller's EAX = [0xfe96c] (loaded at 0x17641, preserved up to the call).
export function swapWait(g) {
  // ECX at the call [obs: 0 at 0x176b5 in p200, p400, select_move 200/205/230]
  swapWaitWith(g, g.b(0xfe96c), 0);
  // the frame of this pass is complete: the host renders it now, before the tail's keyboard
  // and mouse commands change what its drawers read (src/host/session.js)
  const v = g.env && g.env.video;
  if (v && v.frameDone) v.frameDone(g);
}

// the same with the caller's AL and ECX (the dialogs call [0xf4348] themselves)
export function swapWaitWith(g, al, ecx) {
  presentFrame(g, ecx);
  const timing = g.env.timing;
  if (!timing || typeof timing.ticksElapsed !== 'function') {
    g.unsupported(0x816dd, 'swap_wait needs env.timing.ticksElapsed');
    return;
  }
  const n = timing.ticksElapsed(g);
  for (let i = 0; i < n; i++) gameTick(g);
  if (al === 0) al = 1;
  while (!(al < g.b(0xfe96a))) gameTick(g);
  g.setb(0x1d62f9, 0); // set to 1 and back to 0 in the loop
  g.setb(0xfe96d, g.b(0xfe96a));
  g.setb(0xfe96a, 0);
}

// FUN_00081712 (VGA [0xf4348]): the same wait after the VGA presentation (page flip through the CRTC
// start, pel panning, the pointer)
export function swapWaitVga(g, alIn) {
  const al = alIn === undefined ? g.b(0xfe96c) : alIn & 0xff; // the main loop's AL, or the dialog's
  if (!g.vgaPresent()) return;
  const timing = g.env.timing;
  if (!timing || typeof timing.ticksElapsed !== 'function') { g.unsupported(0x817d5, 'swap_wait needs env.timing.ticksElapsed'); return; }
  const n = timing.ticksElapsed(g);
  for (let i = 0; i < n; i++) gameTick(g);
  const a = al === 0 ? 1 : al;
  while (!(a < g.b(0xfe96a))) gameTick(g);
  g.setb(0x1d62f9, 0);
  g.setb(0xfe96d, g.b(0xfe96a));
  g.setb(0xfe96a, 0);
  const v = g.env && g.env.video;
  if (v && v.frameDone) v.frameDone(g);
}

register(0x816a4, swapWait);
register(0x81712, (g) => swapWaitVga(g));
// FUN_00046a5c sync_wait and FUN_0001836b: multiplayer only
register(0x46a5c, (g) => { if (g.b(0xfe91e) !== 0) g.unsupported(0x46a65, 'multiplayer sync_wait'); });
register(0x1836b, (g) => { if (g.b(0xfe91e) !== 0) g.unsupported(0x18375, 'multiplayer FUN_0001836b'); });
