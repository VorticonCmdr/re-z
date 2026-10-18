// End of a main-loop pass: present the frame and wait for the 70 Hz timer (static addresses).
import { register } from '../pass.js';
import { timerTick } from '../timer.js';

// Presentation half of swap_wait (0x816a4..0x816db: page flip, pointer); provided by the
// drawing modules through setPresentFrame.
let presentFrame = (g) => g.unsupported(0x816a5, 'swap_wait presentation (page flip, pointer)');
export function setPresentFrame(fn) {
  presentFrame = fn;
}

// FUN_000816a4 (pointer step [0xf4348]) swap_wait. Ticks: g.env.timing.ticksElapsed(g) =
// timer ticks that fell into this pass before the wait (host clock, or a recorded count);
// they are applied here [approximation: the original takes them asynchronously anywhere in
// the pass]. Then the wait itself: until [0xfe96a] > max(1, [0xfe974]) (CMP AL,[0xfe96a]; JNC).
export function swapWait(g) {
  let al = g.b(0xfe974);
  presentFrame(g);
  const timing = g.env.timing;
  if (!timing || typeof timing.ticksElapsed !== 'function') {
    g.unsupported(0x816dd, 'swap_wait needs env.timing.ticksElapsed');
    return;
  }
  const n = timing.ticksElapsed(g);
  for (let i = 0; i < n; i++) timerTick(g);
  if (al === 0) al = 1;
  while (!(al < g.b(0xfe96a))) timerTick(g);
  g.setb(0x1d62f9, 0); // set to 1 and back to 0 in the loop
  g.setb(0xfe96d, g.b(0xfe96a));
  g.setb(0xfe96a, 0);
}

register(0x816a4, swapWait);
// FUN_00046a5c sync_wait and FUN_0001836b: multiplayer only
register(0x46a5c, (g) => { if (g.b(0xfe91e) !== 0) g.unsupported(0x46a65, 'multiplayer sync_wait'); });
register(0x1836b, (g) => { if (g.b(0xfe91e) !== 0) g.unsupported(0x18375, 'multiplayer FUN_0001836b'); });
