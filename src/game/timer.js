// The game's 70 Hz timer callback (0x6e84c, registered with the Miles timer service at
// 0x55ca4), as an injected tick: the host calls timerTick(g) once per elapsed tick.
// Where inside a pass the ticks land is environment input; the original takes them
// asynchronously (see docs/re/NOTES.md, "Timing").
import { S } from './memory.js';

// [ESP] at entry: the return address into the Miles dispatcher, also linked into ZED.EXE
// (static 0xac42a) [obs: 0x2bb42a in every dump of l1s_runA/B/C and select_move].
const DISPATCH_RET = 0xac42a;

export function timerTick(g) {
  g.setd(0x13a5e2, S(DISPATCH_RET));
  g.setb(0x10d4cb, 1);
  if (g.b(0x1d5f4c) === 0 && g.b(0x10d41b) !== 0 && g.b(0x1c51b9) !== 0) {
    g.unsupported(0x50a23, 'timer: FUN_00050a19 overlay draw');
  }
  // [0xf4338] = 0x8119d: interrupt-time pointer redraw, a no-op in VESA mode 0x1b
  const cb = g.d(0xf4338) - 0x20f000;
  if (cb !== 0x8119d) g.unsupported(cb, 'timer: unknown [0xf4338] callback');
  else if (g.b(0x10d361) === 0 && g.w(0x1e6896) !== 0x1b) g.unsupported(0x811b8, 'timer: pointer redraw (non-VESA)');
  if (g.b(0x6593e) === 0 && g.b(0xff352) === 0 && g.b(0x115668) !== 0) g.unsupported(0x6e8a1, 'timer: FUN_000807d8');
  g.setd(0x10d4c6, g.d(0x10d4c6) - 1);
  g.setb(0xfe96a, g.b(0xfe96a) + 1);
  for (const a of [0x129db3, 0x129df4, 0xf3f13, 0x10cbfa, 0x1d59f0]) g.setd(a, g.d(a) + 1);
  g.setb(0x115667, (g.b(0x115667) + 1) & 0x1f);
  for (const a of [0x1f242c, 0x1f242e, 0x1f2430, 0x1f2432]) g.setw(a, g.w(a) + 1);
  if (g.d(0x10cc4f) !== 0) g.setd(0x10cc4f, g.d(0x10cc4f) - 1);
  if (g.b(0x1d5b05) === 0) { // level clock: one second per 70 ticks, capped at 35999
    g.setw(0x1d5b03, g.w(0x1d5b03) + 1);
    if (g.w(0x1d5b03) === 0x46) {
      if ((g.d(0xd6a5c) | 0) < 0x8c9f) g.setd(0xd6a5c, g.d(0xd6a5c) + 1);
      g.setw(0x1d5b03, 0);
    }
  }
  if (g.w(0xf3efd) !== 0 || g.b(0xff346) !== 0) {
    g.setb(0xff345, g.b(0xff345) - 1);
    if (g.b(0xff345) === 0) {
      const al = g.b(0x1d5a2c);
      g.setb(0x1d5a2c, al ^ 7);
      g.setb(0xff345, al);
    } else g.setb(0xff344, 0);
  }
  g.setb(0x10d4cb, 0);
}
