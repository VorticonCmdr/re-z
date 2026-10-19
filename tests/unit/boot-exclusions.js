// Byte ranges the boot comparisons do not check, each with its reason (docs/evidence/boot.md).
// Every listed range is either environment (DOS/4GW, the UniVBE driver library) or internal
// state of the Watcom C run-time. No game code references any of them: tools/xref.py lists only
// library code (>= 0x9cf00) for each address [static]. The tests assert the exact number of
// capture bytes each class hides.
//
// Addresses are static obj3 addresses unless marked live.
const D = 0x1fe000; // obj3 static -> live

const crt = (a, n, what) => ({ lo: a + D, hi: a + D + n, cls: 'crt', reason: `Watcom C run-time internal: ${what}` });
const uvbe = (a, n, what) => ({ lo: a + D, hi: a + D + n, cls: 'univbe', reason: `UniVBE driver library (UVBELib, SciTech; environment): ${what}` });

export const BOOT_EXCLUSIONS = [
  // --- UniVBE: FUN_0009d630 loads UNIVBE.DRV into the C heap, copies it to DOS memory, calls its
  // real-mode initialisation (S3 detection in DOSBox) and hooks the real-mode INT 10h/2Fh vectors.
  uvbe(0x143b8c, 0x18, 'loader state (DOS block selector/segment, saved real-mode INT 10h/2Fh vectors F000:1340/F000:14E0)'),
  uvbe(0x143ea4, 0x3c, 'text console (window, cursor, BIOS selectors 0x1d0/0x1d8, real-mode call stub selector)'),
  uvbe(0x1fc3e8, 0xa8, 'driver information block (copied from the driver after its initialisation)'),
  uvbe(0x1fdb0c, 0x23e, 'text console state and its printf buffers'),
  // --- Watcom C run-time
  crt(0x143bbc, 0x28, 'raise hook and signal handler table (signal() from FUN_000117df)'),
  crt(0x143c00, 4, 'saved SS (FUN_0009ee88)'),
  crt(0x143c14, 4, '8087 presence flags (FUN_000aadd1)'),
  crt(0x143c1c, 8, 'near heap anchors'),
  // (game code only passes the address &__iob[4] = 0x143ca0 to fprintf, 0x295fa..0x2a1e5)
  crt(0x143c38, 0x9a, 'FILE table __iob (stdin..stdprn: flags, buffers, handles)'),
  crt(0x143e4c, 0x4c, 'start-up variables (stack top/limit, PSP selector, DOS version, environment pointer, environ copy)'),
  crt(0x143f50, 0x20, 'saved INT 1Bh/23h vectors (DOS/4GW 0080:006C/0080:008C, real mode 062E:1168/062E:1188) and the DPMI check flag'),
  crt(0x144db8, 8, 'floating-point exception hooks (FUN_000aab16)'),
  crt(0x144f98, 0x10, 'FPU emulation: lock flag, saved INT 2 vector 0080:0D49'),
  crt(0x149344, 0x4e, 'init/exit routine tables: "done" marks set by FUN_000aa9f0'),
  crt(0x1fc614, 4, 'heap free-list pointer (FUN_000a4b7d)'),
  crt(0x1fca18, 4, 'stream list (FUN_000aa1a6)'),
  crt(0x1fe150, 4, 'stream list head (FUN_000b6639)'),
  crt(0x1ff624, 0x26, 'DOS/4GW selector word (FUN_000ba7a4) and the argv copy of the command line and program name (cstart)'),
  // --- stack: from the run-time's stack limit [0x143e60] = live 0x3fd64a to the top of obj3
  { lo: 0x3fd64a, hi: 0x401630, cls: 'stack', reason: 'stack (frames of cstart, C main and the library calls)' },
  // --- Watcom C heap: DPMI block live 0x402000 (0x8000 bytes): the UniVBE driver image and the
  // run-time's buffers. Not game state (already excluded by the level-init comparisons).
  { lo: 0x402000, hi: 0x40a000, cls: 'heap', reason: 'Watcom C run-time heap (UniVBE driver image, stdio buffers)' },
];

// --- start-level call (0x55e16 CALL 0x5637a, capture call0.out): the main-entry classes plus
// timing (the 70 Hz ISR and what it drives), the Miles library and its heap segment, and the
// game's stream variables written by the Miles end-of-buffer callback.
const isr = (a, n, what) => ({ lo: a + D, hi: a + D + n, cls: 'timer', reason: `70 Hz timer ISR (FUN_0006e84c) or timer driven: ${what}` });
const ail = (a, n, what) => ({ lo: a + D, hi: a + D + n, cls: 'ail', reason: `Miles AIL library data (environment; only library code >= 0x9cf00 references it, tools/xref.py): ${what}` });
export const BOOT_LEVEL_EXCLUSIONS = [
  ...BOOT_EXCLUSIONS,
  crt(0x143c18, 4, 'near heap state (FUN_000a467d, FUN_0009f74f)'),
  crt(0x143c24, 4, 'near heap: largest free block (FUN_000a4a9a, FUN_000a4b7d)'),
  crt(0x1fe5b4, 8, 'run-time state written only by FUN_000b4ca4'),
  // how many ticks fall into the boot and where (the port runs synchronously; the counts follow
  // the frames of the scripted input, not DOSBox's real time)
  isr(0xd6a5c, 4, 'level clock (seconds)'),
  isr(0xf3f13, 4, 'tick counter'),
  isr(0xfe96a, 1, 'ticks since the last frame'),
  isr(0xfe96d, 1, 'elapsed ticks stored by the swap wait FUN_00081712'),
  isr(0xfe96f, 7, 'VGA register reads stored by the pointer redraw FUN_0008153d (ISR callback 0x80c88)'),
  isr(0xff344, 2, 'pointer blink state'),
  isr(0x10cbfa, 4, 'tick counter'),
  isr(0x10cc4f, 4, 'countdown'),
  isr(0x10d4c6, 4, 'wait counter of FUN_0006e83d'),
  isr(0x115667, 1, 'tick counter modulo 32'),
  isr(0x129dac, 2, 'low word of the tick counter copied by FUN_0002cebe'),
  isr(0x129db3, 4, 'tick counter'),
  isr(0x129df4, 4, 'tick counter'),
  isr(0x13a5e2, 4, 'return address of the interrupted code'),
  isr(0x1d59ea, 2, 'pointer animation frame counter (FUN_00080f5c per swap) and sprite (FUN_00080dbb)'),
  isr(0x1d59f0, 4, 'tick counter (double-click window)'),
  isr(0x1d5a2c, 1, 'blink colour toggled every N ticks'),
  isr(0x1d5b03, 2, 'sub-second tick counter'),
  isr(0x1e02e0, 4, 'tick counter at the start of the last film (JV clock base, FUN_0001ff75)'),
  isr(0x1f242c, 8, 'four word tick counters'),
  // stream state of the game's film sound (FUN_00022c51 is the Miles end-of-buffer callback: the
  // driver runs it at interrupt time when a buffer has played; the port's environment does not
  // call it). Read again only by the film code (FUN_00022d21, FUN_00022f7b), not by the level.
  // stream state of the game's film sound: FUN_00022c51 is the end-of-buffer callback the Miles
  // mixer runs at interrupt time (src/game/miles.js); how many buffers it has queued depends on
  // the sound card's DMA period, an approximation of the environment (ail.js dmaHalfUs). Read
  // again only by the film code (FUN_00022d21, FUN_00022f7b), not by the level.
  { lo: 0x11de8a + D, hi: 0x11de8e + D, cls: 'eob', reason: 'buffers queued by the end-of-buffer callback FUN_00022c51 (mixer timing)' },
  { lo: 0x1e4878 + D, hi: 0x1e487c + D, cls: 'eob', reason: 'next stream buffer pointer advanced by FUN_00022c51 (mixer timing)' },
  { lo: 0x1e4880 + D, hi: 0x1e4884 + D, cls: 'eob', reason: 'bytes queued by FUN_00022c51 (mixer timing)' },
  // Miles timer and mixer state that follows the PIT time (src/game/miles.js)
  isr(0x14414c, 0x40, 'Miles timer accumulators (PIT time since each timer last ran)'),
  isr(0x144f74, 0x20, 'Miles mixer statics of the last mix (FUN_000bd1d0)'),
  isr(0x1fe364, 0x18, 'Miles DIG service state of the last mix (0x1fe364..0x1fe37b)'),
  // the HSAMPLE records 0x84c038 + i * 0x894 are checked, except the play positions of the two
  // buffers (+0x18, +0x1c): how far the mixer got before the sound shutdown
  ...Array.from({ length: 16 }, (_, i) => ({ lo: 0x84c038 + i * 0x894 + 0x18, hi: 0x84c038 + i * 0x894 + 0x20, cls: 'timer',
    reason: `70 Hz timer ISR or timer driven: play positions of HSAMPLE ${i} (Miles mixer)` })),
  ail(0x143cd2, 0x18, 'C library / AIL data after the FILE table (0 game references)'),
  ail(0x143f14, 0xc, '0 references (written by library code)'),
  ail(0x144b94, 0xfc, 'AIL driver state (0 references; written by the driver loaders)'),
  ail(0x144d08, 4, 'lock-once flag of the mixer data (FUN_000ad8b0 family)'),
  ail(0x144d94, 4, 'lock-once flag (driver loader)'),
  ail(0x1fe298, 0x18, 'AIL data locked with the start-up data (FUN_000acd53), written by the driver loaders'),
  ail(0x1fe380, 0x6a, 'XMIDI sequence state (TIMB chunk copy of the last sequence; AIL_init_sequence is environment)'),
  { lo: 0x84c000, hi: 0x84c038, cls: 'ailheap', reason: 'Watcom heap segment for Miles (DPMI block grown by malloc): heap and allocation headers before the sample records' },
  { lo: 0x854900, hi: 0x855000, cls: 'ailheap', reason: 'end of the Miles heap segment: allocation bookkeeping and the heap end sentinel 0xffffffff at 0x854ffc' },
];

export function bootMask(lo, len, classes = null, list = BOOT_EXCLUSIONS) {
  const m = new Uint8Array(len);
  for (const x of list) {
    if (classes && !classes.includes(x.cls)) continue;
    const s = Math.max(x.lo, lo) - lo;
    const e = Math.min(x.hi, lo + len) - lo;
    if (e > s) m.fill(1, s, e);
  }
  return m;
}

// number of bytes per class that differ between `got` (a Memory) and `want` inside the class
export function hiddenByClass(mem, want, lo, list = BOOT_EXCLUSIONS) {
  const out = {};
  for (const x of list) {
    let n = 0;
    for (let a = Math.max(x.lo, lo); a < Math.min(x.hi, lo + want.length); a++) if (mem.u8a[a] !== want[a - lo]) n++;
    out[x.cls] = (out[x.cls] || 0) + n;
  }
  return out;
}
