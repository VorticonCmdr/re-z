// The game's 70 Hz timer callback (0x6e84c, registered with the Miles timer service at
// 0x55ca4), as an injected tick: the host calls timerTick(g) once per elapsed tick.
// Where inside a pass the ticks land is environment input; the original takes them
// asynchronously (see docs/re/NOTES.md, "Timing").
import { S } from './memory.js';
import { pointerSprite } from './pointer.js';
import { vgaOf } from './vga.js';

export { pointerSprite };

// the video table dispatcher (screen.js callPtr), installed by screen.js: importing screen.js
// here would close an import cycle through level.js
let callPtr = (g, ptr) => g.unsupported(ptr, 'video table call before screen.js is loaded');
let video = {}; // functions of screen.js the interrupt code calls directly (fn5ace1)
export function setVideoDispatch(f, direct = {}) { callPtr = f; video = direct; }

// [ESP] at entry: the return address into the Miles dispatcher, also linked into ZED.EXE
// (static 0xac42a) [obs: 0x2bb42a in every dump of l1s_runA/B/C and select_move].
const DISPATCH_RET = 0xac42a;

const s16 = (v) => (v << 16) >> 16;
// FUN_00080c88: VGA pointer redraw at interrupt time. It saves and restores 15 globals around
// the redraw: the VGA registers and the latches (FUN_0008153d / FUN_000815b4), the pointer
// background ([0xf433c] = FUN_00081056) and the sprite (FUN_0005ace1, only with [0xfe974]) at
// the display page. Game-memory effects: the sprite choice, the remap copy, the pointer
// background state of FUN_00081056 and the register bytes 0xfe96f..0xfe975.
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
  if (g.b(0xfe974) !== 0) video.fn5ace1(g, ax, bx, g.d(0x1d59eb));
  vgaRestore(g); // FUN_000815b4
  for (const [a, n, val] of saved.reverse()) (n === 2 ? g.setw(a, val) : g.setd(a, val));
  g.m.copy(S(0xd0018), S(0x138eb2), 0x10); // FUN_0005f39e
}

// FUN_0008153d: the graphics controller registers 5, 1, 3, 8, 5 and the map mask into
// 0xfe96f..0xfe975 (read from the VGA model; 0 without one), then write mode 1, all planes and
// the latches stored at 0xa0000 (MOV [0xa0000],AL)
function vgaRegisters(g) {
  const v = vgaOf(g);
  const gc = (i) => { if (!v) return 0; v.out(0x3ce, i); return v.in(0x3cf); };
  g.setb(0xfe96f, gc(5));
  g.setb(0xfe970, gc(1));
  g.setb(0xfe971, gc(3));
  g.setb(0xfe972, gc(8));
  g.setb(0xfe975, gc(5));
  if (v) v.out(0x3c4, 2);
  g.setb(0xfe973, v ? v.in(0x3c5) : 0);
  if (!v) return;
  v.out(0x3ce, 5);
  v.out(0x3cf, (v.in(0x3cf) & 0xf0) | 1);
  v.out(0x3c4, 0x0f02, 2);
  v.write8(0xa0000, 0);
}

// FUN_000815b4: write mode 0, the latches loaded back from 0xa0000, the registers from
// 0xfe96f..0xfe975
function vgaRestore(g) {
  const v = vgaOf(g);
  if (!v) return;
  v.out(0x3ce, 5);
  v.out(0x3cf, v.in(0x3cf) & 0xf0);
  v.read8(0xa0000);
  for (const [i, a] of [[5, 0xfe96f], [1, 0xfe970], [3, 0xfe971], [8, 0xfe972], [5, 0xfe975]]) { v.out(0x3ce, i); v.out(0x3cf, g.b(a)); }
  v.out(0x3c4, (g.b(0xfe973) << 8) | 2, 2);
}

// FUN_000807d8: while a loading picture shows ([0x115668]), the animated corner (two saved
// pieces of video memory, FUN_00080a62 / FUN_000808e0, alternating by bit 4 of 0x115667) goes
// back to video memory; game memory: the VGA register reads (FUN_000815b4: ports)
function loadingPictureTick(g) {
  if (g.b(0x6593e) !== 0 || g.b(0x1c51b9) === 0) return;
  if (g.b(0x115668) === 0) return;
  vgaRegisters(g);
  const v = vgaOf(g);
  if (v && g.b(0x6593e) === 0) {
    // bit 4 clear: FUN_00080a62 ([0x1d6330] from 0xa9080), set: FUN_000808e0 ([0x115669] from
    // 0xa8080); 13 rows of 20 bytes to the display page, latch copies (FUN_0008161e), all planes
    const [slot, src] = (g.b(0x115667) & 0x10) === 0 ? [0x1d6330, 0xa9080] : [0x115669, 0xa8080];
    let edi = g.d(slot);
    if (edi !== 0) {
      edi = (edi + (g.w(0xf3d85) << 4)) >>> 0;
      v.out(0x3ce, 5);
      v.out(0x3cf, (v.in(0x3cf) & 0xf0) | 1);
      v.out(0x3c4, 0x0f02, 2);
      let esi = src;
      for (let r = 0; r < 0xd; r++, edi += 0x3e) {
        for (let k = 0; k < 0x14; k++, esi++, edi++) { v.read8(esi); v.write8(edi, 0); }
      }
    }
  }
  vgaRestore(g); // FUN_000815b4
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
