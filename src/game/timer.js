// The game's 70 Hz timer callback (0x6e84c, registered with the Miles timer service at
// 0x55ca4), as an injected tick: the host calls timerTick(g) once per elapsed tick.
// Where inside a pass the ticks land is environment input; the original takes them
// asynchronously (see docs/re/NOTES.md, "Timing").
import { S } from './memory.js';
import { pointerSprite } from './pointer.js';

export { pointerSprite };

// the video table dispatcher (screen.js callPtr), installed by screen.js: importing screen.js
// here would close an import cycle through level.js
let callPtr = (g, ptr) => g.unsupported(ptr, 'video table call before screen.js is loaded');
export function setVideoDispatch(f) { callPtr = f; }

// [ESP] at entry: the return address into the Miles dispatcher, also linked into ZED.EXE
// (static 0xac42a) [obs: 0x2bb42a in every dump of l1s_runA/B/C and select_move].
const DISPATCH_RET = 0xac42a;

const s16 = (v) => (v << 16) >> 16;
// FUN_00080c88: VGA pointer redraw at interrupt time. It saves and restores 15 globals around
// the redraw; the pointer background ([0xf433c] = FUN_00081056) and the sprite (FUN_0005ace1)
// go to video memory. Remaining effects: the sprite choice, the remap copy, the pointer
// background state of FUN_00081056 and the VGA registers it reads (FUN_0008153d, env.video.vga).
function vgaPointer(g) {
  if (g.b(0x10d361) !== 0) return;
  const { ax, bx } = pointerSprite(g);
  const saved = [[0x138db2, 2], [0xf3fd0, 4], [0xf3fd4, 4], [0xd0528, 2], [0xf3d89, 2], [0xf3d9d, 2], [0xf3d9f, 2],
    [0xf4104, 2], [0xf4108, 2], [0xf40fc, 4], [0xf4100, 4], [0xd6872, 2], [0xf4114, 4]].map(([a, n]) => [a, n, n === 2 ? g.w(a) : g.d(a)]);
  g.setw(0xf4104, 0x140); g.setw(0xf4108, 0xc8); g.setd(0xf40fc, 0); g.setd(0xf4100, 0);
  g.setw(0xf3d89, g.w(0xf3d85));
  g.setd(0xf4114, g.w(0xf3d85) << 4);
  vgaRegisters(g); // FUN_0008153d
  callPtr(g, 0xf433c, ax, bx); // FUN_00081056 with the pointer position

  // FUN_0005ace1 (only with [0xfe974]): the sprite to video memory; FUN_000815b4: ports
  for (const [a, n, val] of saved.reverse()) (n === 2 ? g.setw(a, val) : g.setd(a, val));
  g.m.copy(S(0xd0018), S(0x138eb2), 0x10); // FUN_0005f39e
}

// FUN_0008153d: VGA register reads into 0xfe96f..0xfe975 (env.video.vga; the write to video
// memory is hardware)
function vgaRegisters(g) {
  const v = (g.env.video && g.env.video.vga) || {};
  for (const [a, r] of [[0xfe96f, 'gc5'], [0xfe970, 'gc1'], [0xfe971, 'gc3'], [0xfe972, 'gc8'], [0xfe975, 'gc5'], [0xfe973, 'sq2']]) {
    g.setb(a, v[r] ?? 0);
  }
}

// FUN_000807d8: while a loading picture shows ([0x115668]), the animated corner (two saved
// pieces of video memory, FUN_00080a62 / FUN_000808e0, alternating by bit 4 of 0x115667) goes
// back to video memory; game memory: the VGA register reads (FUN_000815b4: ports)
function loadingPictureTick(g) {
  if (g.b(0x6593e) !== 0 || g.b(0x1c51b9) === 0) return;
  if (g.b(0x115668) === 0) return;
  vgaRegisters(g);
}

export function timerTick(g) {
  g.setd(0x13a5e2, S(DISPATCH_RET));
  g.setb(0x10d4cb, 1);
  if (g.b(0x1d5f4c) === 0 && g.b(0x10d41b) !== 0 && g.b(0x1c51b9) !== 0) {
    g.unsupported(0x50a23, 'timer: FUN_00050a19 overlay draw');
  }
  // [0xf4338] = 0x8119d: interrupt-time pointer redraw, a no-op in VESA mode 0x1b;
  // 0x80c88 in VGA mode (the menus)
  const cb = g.d(0xf4338) - 0x20f000;
  if (cb === 0x80c88) vgaPointer(g);
  else if (cb !== 0x8119d) g.unsupported(cb, 'timer: unknown [0xf4338] callback');
  else if (g.b(0x10d361) === 0 && g.w(0x1e6896) !== 0x1b) g.unsupported(0x811b8, 'timer: pointer redraw (non-VESA)');
  if (g.b(0x6593e) === 0 && g.b(0xff352) === 0 && g.b(0x115668) !== 0) loadingPictureTick(g);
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
